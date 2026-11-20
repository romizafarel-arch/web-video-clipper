import os
import shutil
import subprocess
import tempfile
import unittest

from shorts_generator.transcript_edit import (
    apply_cuts_to_clip,
    collect_words,
    is_filler,
    keep_intervals,
    map_time,
    merge_ranges,
    parse_cut_ranges,
    retime_segments,
    retime_spans,
)


def _words(spec, t0=10.0):
    """spec: list of (text, dur). Words are back-to-back from t0."""
    out, t = [], t0
    for text, dur in spec:
        out.append({"word": text, "start": t, "end": t + dur})
        t += dur
    return out


class TestFillers(unittest.TestCase):
    def test_detects_common_fillers_only(self):
        for w in ("eee", "Eh,", "emm", "hmm", "um", "uhh", "anu", "Mmm."):
            self.assertTrue(is_filler(w), w)
        for w in ("em" + "pat", "umum", "her", "hari", "a", "ini", "anuan", ""):
            self.assertFalse(is_filler(w), w)

    def test_collect_words_windows_and_flags(self):
        seg = [{"start": 10, "end": 14, "text": "x", "words": _words([("halo", 1), ("eee", 1), ("dunia", 1), ("lagi", 1)])}]
        words = collect_words(seg, 11.0, 13.0)
        self.assertEqual([w["word"] for w in words], ["eee", "dunia"])
        self.assertTrue(words[0]["filler"])
        self.assertEqual([w["i"] for w in words], [0, 1])


class TestRanges(unittest.TestCase):
    def test_parse_validates_clamps_and_merges(self):
        out = parse_cut_ranges(
            [{"start": 9, "end": 12}, {"start": 12.1, "end": 13}, {"start": 40, "end": 50}, {"start": 20, "end": 20.01}],
            10.0, 30.0,
        )
        self.assertEqual(out, [(10.0, 13.0)])  # clamped, merged (gap 0.1 < 0.15), out-of-window and tiny dropped

    def test_parse_rejects_garbage(self):
        for bad in ("x", [1], [{"start": "a", "end": 2}], [{"start": float("nan"), "end": 2}], [{"start": True, "end": 2}]):
            with self.assertRaises(ValueError):
                parse_cut_ranges(bad, 0, 10)
        with self.assertRaises(ValueError):
            parse_cut_ranges([{"start": 0, "end": 1}] * 501, 0, 10)

    def test_map_time_and_keep_intervals(self):
        ranges = [(12.0, 13.0), (15.0, 16.5)]
        self.assertEqual(map_time(11.0, ranges), 11.0)
        self.assertEqual(map_time(12.5, ranges), 12.0)   # inside a cut → collapses to its start
        self.assertEqual(map_time(14.0, ranges), 13.0)
        self.assertEqual(map_time(20.0, ranges), 17.5)
        self.assertEqual(keep_intervals(10.0, [(2.0, 3.0), (6.0, 7.5)]), [(0.0, 2.0), (3.0, 6.0), (7.5, 10.0)])

    def test_merge_ranges(self):
        self.assertEqual(merge_ranges([(5, 6), (1, 2), (2.1, 3)]), [(1, 3), (5, 6)])


class TestRetime(unittest.TestCase):
    def test_removed_words_vanish_and_rest_shift(self):
        words = _words([("satu", 1), ("eee", 1), ("dua", 1), ("tiga", 1)])  # 10-14
        seg = [{"start": 10, "end": 14, "text": "satu eee dua tiga", "words": words}]
        out = retime_segments(seg, [(11.0, 12.0)])
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["text"], "satu dua tiga")
        w = out[0]["words"]
        self.assertEqual([(x["word"], x["start"], x["end"]) for x in w], [("satu", 10, 11), ("dua", 11, 12), ("tiga", 12, 13)])
        self.assertEqual((out[0]["start"], out[0]["end"]), (10, 13))

    def test_segment_fully_removed_is_dropped(self):
        seg = [{"start": 10, "end": 11, "text": "eee", "words": _words([("eee", 1)])},
               {"start": 11, "end": 12, "text": "ok", "words": _words([("ok", 1)], t0=11.0)}]
        out = retime_segments(seg, [(10.0, 11.0)])
        self.assertEqual([s["text"] for s in out], ["ok"])
        self.assertEqual(out[0]["start"], 10.0)

    def test_segments_without_words_are_shifted(self):
        out = retime_segments([{"start": 20, "end": 22, "text": "later"}], [(10.0, 15.0)])
        self.assertEqual((out[0]["start"], out[0]["end"]), (15.0, 17.0))

    def test_no_ranges_is_passthrough(self):
        seg = [{"start": 1, "end": 2, "text": "a"}]
        self.assertEqual(retime_segments(seg, []), seg)

    def test_spans_are_retimed(self):
        self.assertEqual(retime_spans([{"start": 20, "end": 25}], [(10.0, 15.0)]), [{"start": 15.0, "end": 20.0}])


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg not available")
class TestApplyCutsFfmpeg(unittest.TestCase):
    def test_real_cut_shortens_clip(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "clip.mp4")
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error",
                 "-f", "lavfi", "-i", "testsrc=size=160x90:rate=25:duration=6",
                 "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
                 "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path],
                check=True,
            )
            # Clip covers source 100s..106s; remove 101-102 and 104-104.5.
            kept = apply_cuts_to_clip(path, 100.0, 106.0, [(101.0, 102.0), (104.0, 104.5)])
            self.assertAlmostEqual(kept, 4.5, places=2)
            out = subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                capture_output=True, text=True, check=True,
            ).stdout.strip()
            self.assertAlmostEqual(float(out), 4.5, delta=0.15)
            self.assertFalse(os.path.exists(path + ".tcut.mp4"))

    def test_rejects_when_too_little_remains(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "clip.mp4")
            open(path, "wb").write(b"x")
            with self.assertRaises(RuntimeError):
                apply_cuts_to_clip(path, 0.0, 5.0, [(0.0, 4.8)])


if __name__ == "__main__":
    unittest.main()
