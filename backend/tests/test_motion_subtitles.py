import os
import re
import tempfile
import unittest
from pathlib import Path

from shorts_generator.local.clipper import create_ass_subtitle_file
from shorts_generator.local.motion_subtitles import (
    FONTS_DIR,
    MOTION_PRESETS,
    FontMetrics,
    build_motion_ass,
    get_metrics,
    is_motion_style,
    pick_keyword,
)

CUES = [
    {
        "start": 0.0,
        "end": 1.6,
        "text": "THIS CHANGES EVERYTHING TODAY",
        "words": [
            {"word": "THIS", "duration_cs": 30},
            {"word": "CHANGES", "duration_cs": 40},
            {"word": "EVERYTHING", "duration_cs": 60},
            {"word": "TODAY", "duration_cs": 30},
        ],
    },
    {
        "start": 1.7,
        "end": 2.5,
        "text": "STAY {TUNED}",
        "words": [
            {"word": "STAY", "duration_cs": 40},
            {"word": "{TUNED}\\N", "duration_cs": 40},
        ],
    },
]

DIALOGUE_RE = re.compile(r"^Dialogue: (\d+),([\d:.]+),([\d:.]+),Default,,0,0,0,,(.*)$", re.M)


def _events(doc):
    return DIALOGUE_RE.findall(doc)


def _pos_of(text):
    m = re.search(r"\\(?:pos|move)\((-?\d+),(-?\d+)", text)
    return (int(m.group(1)), int(m.group(2))) if m else None


class FontMetricsTest(unittest.TestCase):
    def test_bundled_fonts_resolve_by_family(self):
        for family in ("Montserrat Black", "Anton", "Bangers", "Poppins", "Cinzel"):
            m = get_metrics(family, FONTS_DIR)
            self.assertIsInstance(m, FontMetrics, family)
            self.assertGreater(m.width("HELLO", 100), m.width("HI", 100))

    def test_wider_glyphs_measure_wider(self):
        m = get_metrics("Anton", FONTS_DIR)
        self.assertGreater(m.width("WWW", 100), m.width("III", 100))

    def test_unknown_family_falls_back(self):
        m = get_metrics("No Such Font 123", FONTS_DIR)
        self.assertNotIsInstance(m, FontMetrics)
        self.assertGreater(m.width("ABC", 50), 0)


class MotionPresetTest(unittest.TestCase):
    def test_registry(self):
        self.assertTrue(is_motion_style("pop_highlight"))
        self.assertTrue(is_motion_style("  Big_Word "))
        self.assertFalse(is_motion_style("hormozi"))
        self.assertEqual(len(MOTION_PRESETS), 5)

    def test_every_preset_builds_valid_ass(self):
        for style in MOTION_PRESETS:
            doc = build_motion_ass(CUES, style, 1080, 1920, margin_v=307)
            self.assertIn("[Events]", doc, style)
            self.assertIn("PlayResX: 1080", doc)
            events = _events(doc)
            self.assertGreater(len(events), 0, style)
            for _layer, t0, t1, text in events:
                self.assertTrue(text.startswith("{"), style)
                self.assertIsNotNone(_pos_of(text), f"{style}: every event is positioned")
                self.assertLess(t0, t1)

    def test_unsafe_characters_are_stripped(self):
        doc = build_motion_ass(CUES, "pop_highlight")
        for _l, _a, _b, text in _events(doc):
            visible = re.sub(r"\{[^}]*\}", "", text)
            self.assertNotIn("\\", visible)
            self.assertNotIn("{", visible)
        self.assertIn("}TUNED", doc)

    def test_block_layout_is_stable_and_active_word_animates(self):
        doc = build_motion_ass(CUES[:1], "pop_highlight", 1080, 1920, margin_v=307)
        events = _events(doc)
        positions = {}
        for _l, _a, _b, text in events:
            word = re.sub(r"\{[^}]*\}", "", text)
            positions.setdefault(word, set()).add(_pos_of(text))
        # Each word keeps one position whether it is idle or active: no reflow.
        for word, pos in positions.items():
            self.assertEqual(len(pos), 1, word)
        xs = [next(iter(positions[w]))[0] for w in ("THIS", "CHANGES", "EVERYTHING", "TODAY")]
        rows = {}
        for w in ("THIS", "CHANGES", "EVERYTHING", "TODAY"):
            x, y = next(iter(positions[w]))
            rows.setdefault(y, []).append(x)
        for row_xs in rows.values():
            self.assertEqual(row_xs, sorted(row_xs), "words read left to right")
        for x in xs:
            self.assertTrue(0 < x < 1080)
        animated = [t for _l, _a, _b, t in events if "\\t(" in t]
        self.assertEqual(len(animated), 4, "one animated event per spoken word")
        self.assertTrue(all("&H00E6FF&" in t for t in animated), "active word is yellow")

    def test_word_spans_cover_cue_without_gaps(self):
        doc = build_motion_ass(CUES[:1], "pop_highlight")
        spans = sorted(
            (a, b) for _l, a, b, t in _events(doc) if re.sub(r"\{[^}]*\}", "", t) == "EVERYTHING"
        )
        self.assertEqual(spans[0][0], "0:00:00.00")
        self.assertEqual(spans[-1][1], "0:00:01.60")
        for (_a, b), (c, _d) in zip(spans, spans[1:]):
            self.assertEqual(b, c)

    def test_single_layout_centres_and_fits_long_words(self):
        cues = [{"start": 0.0, "end": 1.0, "text": "X", "words": [{"word": "INCOMPREHENSIBILITIES", "duration_cs": 100}]}]
        doc = build_motion_ass(cues, "big_word", 1080, 1920)
        (_l, _a, _b, text), = [e for e in _events(doc) if e[0] == "1"]
        self.assertEqual(_pos_of(text), (540, int(round(1920 * 0.47))))
        fs = int(re.search(r"\\fs(\d+)", text).group(1))
        self.assertLess(fs, int(1920 * 0.105), "long word is shrunk to fit the frame")

        bottom = build_motion_ass(cues, "big_word", 1080, 1920, margin_v=500, allow_center=False)
        _x, y = _pos_of(_events(bottom)[0][3])
        self.assertGreater(y, 1920 * 0.6)

    def test_reveal_layout_keeps_words_until_cue_end_with_keyword_font(self):
        doc = build_motion_ass(CUES[:1], "editorial_mix")
        events = _events(doc)
        self.assertEqual(len(events), 4)
        self.assertTrue(all(b == "0:00:01.60" for _l, _a, b, _t in events))
        key = [t for *_x, t in events if "\\fnCinzel" in t]
        self.assertEqual(len(key), 1)
        self.assertTrue(key[0].endswith("EVERYTHING"))
        self.assertTrue(any(t.endswith("}this") for *_x, t in events), "non-keywords are lowercase")

    def test_neon_adds_glow_layer(self):
        doc = build_motion_ass(CUES[:1], "neon_pulse")
        layers = [l for l, *_r in _events(doc)]
        self.assertEqual(layers.count("0"), layers.count("1"))
        self.assertIn("\\blur", doc)

    def test_font_override(self):
        doc = build_motion_ass(CUES[:1], "pop_highlight", font_family="Anton")
        self.assertIn("Style: Default,Anton,", doc)

    def test_empty_input(self):
        self.assertEqual(build_motion_ass([], "pop_highlight"), "")
        self.assertEqual(build_motion_ass(CUES, "hormozi"), "")

    def test_pick_keyword_skips_stopwords(self):
        self.assertEqual(pick_keyword(["yang", "sangat", "penting"]), 2)
        self.assertEqual(pick_keyword(["THIS", "CHANGES", "EVERYTHING"]), 2)


class ClipperIntegrationTest(unittest.TestCase):
    def test_create_ass_subtitle_file_routes_motion_styles(self):
        segments = [{"start": 0.0, "end": 2.0, "text": "ini sangat luar biasa sekali"}]
        with tempfile.TemporaryDirectory() as tmp:
            for style in MOTION_PRESETS:
                path = os.path.join(tmp, f"{style}.ass")
                self.assertTrue(create_ass_subtitle_file(segments, 0.0, 2.0, path, subtitle_style=style))
                content = Path(path).read_text(encoding="utf-8")
                self.assertIn(f"Reef Clipper Motion - {style}", content)
                self.assertRegex(content, r"\\(pos|move)\(")

            legacy = os.path.join(tmp, "legacy.ass")
            self.assertTrue(create_ass_subtitle_file(segments, 0.0, 2.0, legacy, subtitle_style="hormozi"))
            self.assertNotIn("Motion", Path(legacy).read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
