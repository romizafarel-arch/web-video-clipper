import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from shorts_generator.pipeline import _analyze_local, _render_local, _run_local

TRANSCRIPT = {"duration": 10.0, "segments": [{"start": 0, "end": 10, "text": "hello"}]}
HIGHLIGHTS = [
    {"score": 50, "start_time": 5, "end_time": 8, "title": "Low"},
    {"score": 90, "start_time": 0, "end_time": 4, "title": "High"},
]


class TestPipelineSplit(unittest.TestCase):
    def setUp(self):
        self.test_dir = tempfile.mkdtemp(prefix="test_split_")
        self.source = Path(self.test_dir) / "source_vid123_720p.mp4"
        self.source.write_bytes(b"dummy source video")
        self.short = Path(self.test_dir) / "short_01.mp4"
        self.short.write_bytes(b"dummy short clip")
        signals = patch("shorts_generator.pipeline._start_viewer_signals", return_value=lambda: None)
        signals.start()
        self.addCleanup(signals.stop)

    def tearDown(self):
        shutil.rmtree(self.test_dir, ignore_errors=True)

    @patch("shorts_generator.local.clipper.crop_highlights_local")
    @patch("shorts_generator.pipeline.get_highlights")
    @patch("shorts_generator.local.llm.create_llm_callable")
    @patch("shorts_generator.local.transcriber.transcribe_local")
    @patch("shorts_generator.local.downloader.download_youtube_local")
    def test_analyze_renders_nothing_and_keeps_source(
        self, mock_download, mock_transcribe, _mock_llm, mock_highlights, mock_crop
    ):
        mock_download.return_value = str(self.source)
        mock_transcribe.return_value = TRANSCRIPT
        mock_highlights.return_value = {"highlights": HIGHLIGHTS}

        out = _analyze_local("https://youtu.be/vid123", 1, "720", "en", self.test_dir)

        self.assertEqual(out["source_path"], str(self.source))
        self.assertEqual(out["transcript"], TRANSCRIPT)
        self.assertEqual(out["highlights"], HIGHLIGHTS)
        mock_crop.assert_not_called()
        self.assertTrue(self.source.exists())

    @patch("shorts_generator.local.clipper.crop_highlights_local")
    @patch("shorts_generator.pipeline.get_highlights")
    @patch("shorts_generator.local.transcriber.transcribe_local")
    @patch("shorts_generator.local.downloader.download_youtube_local")
    def test_render_uses_analysis_without_redownloading(
        self, mock_download, mock_transcribe, mock_highlights, mock_crop
    ):
        mock_crop.return_value = [{"clip_url": str(self.short), "score": 90}]

        res = _render_local(
            str(self.source), TRANSCRIPT, HIGHLIGHTS, 1, "9:16", self.test_dir,
            auto_delete_source_video=True,
        )

        mock_download.assert_not_called()
        mock_transcribe.assert_not_called()
        mock_highlights.assert_not_called()
        picked = mock_crop.call_args.args[1]
        self.assertEqual([h["title"] for h in picked], ["High"])
        self.assertEqual(res["stats"], {"total": 1, "success": 1, "failed": 0})
        self.assertTrue(res["source_deleted"])
        self.assertFalse(self.source.exists())

    @patch("shorts_generator.local.clipper.crop_highlights_local")
    @patch("shorts_generator.pipeline.get_highlights")
    @patch("shorts_generator.local.llm.create_llm_callable")
    @patch("shorts_generator.local.transcriber.transcribe_local")
    @patch("shorts_generator.local.downloader.download_youtube_local")
    def test_run_local_chains_analyze_then_render(
        self, mock_download, mock_transcribe, _mock_llm, mock_highlights, mock_crop
    ):
        mock_download.return_value = str(self.source)
        mock_transcribe.return_value = TRANSCRIPT
        mock_highlights.return_value = {"highlights": HIGHLIGHTS}
        mock_crop.return_value = [{"clip_url": str(self.short), "score": 90}]

        res = _run_local(
            "https://youtu.be/vid123", 1, "9:16", "720", "en",
            out_dir=self.test_dir, auto_delete_source_video=False,
        )

        self.assertEqual(res["mode"], "local")
        self.assertEqual(res["highlights"], HIGHLIGHTS)
        self.assertEqual(res["out_dir"], self.test_dir)
        self.assertEqual(res["stats"]["success"], 1)
        self.assertTrue(self.source.exists())


if __name__ == "__main__":
    unittest.main()
