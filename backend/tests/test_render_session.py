import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

import web_app
from shorts_generator.job_manager import JobStatus, job_manager
from shorts_generator.pipeline import ANALYSIS_FILENAME, render_analyzed_shorts

TRANSCRIPT = {"duration": 30.0, "segments": [{"start": 0, "end": 30, "text": "hello"}]}
HIGHLIGHTS = [
    {"score": 40, "start_time": 0, "end_time": 5, "title": "A"},
    {"score": 90, "start_time": 6, "end_time": 12, "title": "B"},
    {"score": 70, "start_time": 13, "end_time": 20, "title": "C"},
]
SESSION = "20260101_000000_abcd1234"


class TestRenderSession(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp(prefix="test_render_session_")
        self.output_dir = Path(self.temp_dir) / "output"
        self.session = self.output_dir / SESSION
        self.session.mkdir(parents=True)
        self.source = self.session / "source_abc_720p.mp4"
        self.source.write_bytes(b"x")
        self.orig_output_dir = web_app.OUTPUT_DIR
        web_app.OUTPUT_DIR = self.output_dir
        with job_manager._admission_lock:
            job_manager._jobs.clear()
        web_app.jobs.clear()
        web_app.app.config["TESTING"] = True
        self.client = web_app.app.test_client()

    def tearDown(self):
        with job_manager._admission_lock:
            job_manager._jobs.clear()
        web_app.jobs.clear()
        web_app.OUTPUT_DIR = self.orig_output_dir
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def _write_analysis(self, source_path=None):
        payload = {
            "version": 1,
            "url": "https://youtu.be/abc",
            "source_path": str(source_path or self.source),
            "language": "en",
            "framing_mode": "podcast",
            "download_format": "720",
            "num_clips": 2,
            "transcript": TRANSCRIPT,
            "highlights": HIGHLIGHTS,
        }
        (self.session / ANALYSIS_FILENAME).write_text(json.dumps(payload), encoding="utf-8")

    def _render(self, body, folder=SESSION):
        return self.client.post(f"/api/sessions/{folder}/render", json=body)

    def test_unanalyzed_session_returns_404(self):
        self.assertEqual(self._render({"highlight_indexes": [0]}).status_code, 404)

    def test_unknown_session_returns_404(self):
        self.assertEqual(self._render({"highlight_indexes": [0]}, folder="nope").status_code, 404)

    def test_missing_source_returns_410(self):
        self._write_analysis()
        self.source.unlink()
        self.assertEqual(self._render({"highlight_indexes": [0]}).status_code, 410)

    def test_bad_indexes_return_400(self):
        self._write_analysis()
        for bad in (None, [], "0", [3], [-1], [0, 0], [True], [1.5], list(range(11))):
            with self.subTest(bad=bad):
                self.assertEqual(self._render({"highlight_indexes": bad}).status_code, 400)

    def test_bad_render_option_returns_400(self):
        self._write_analysis()
        resp = self._render({"highlight_indexes": [0], "aspect_ratio": "4:3"})
        self.assertEqual(resp.status_code, 400)

    def test_valid_request_starts_job_in_same_session_folder(self):
        self._write_analysis()
        with patch("web_app.run_generation_job"):
            resp = self._render({"highlight_indexes": [2, 0], "aspect_ratio": "1:1", "subtitle_style": "classic"})
        self.assertEqual(resp.status_code, 200)
        job_id = resp.get_json()["job_id"]
        job = job_manager.get_job(job_id)
        self.assertEqual(job.session_folder, SESSION)
        self.assertEqual(job.params["highlight_indexes"], [2, 0])
        self.assertEqual(job.params["aspect_ratio"], "1:1")
        self.assertEqual(job.params["num_clips"], 2)
        self.assertTrue((self.session / f"job_{job_id}.json").exists())
        self.assertNotIn("gemini_api_key", job.params["config"])

    def test_render_rejected_while_another_job_is_active(self):
        self._write_analysis()
        with patch("web_app.run_generation_job"):
            first = self._render({"highlight_indexes": [0]})
            second = self._render({"highlight_indexes": [1]})
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 409)

    def test_job_runs_render_only_and_completes(self):
        self._write_analysis()
        with patch("web_app.run_generation_job"):
            job_id = self._render({"highlight_indexes": [1]}).get_json()["job_id"]
        job = job_manager.get_job(job_id)
        result = {"shorts": [{"clip_url": str(self.session / "short_01.mp4"), "score": 90}]}

        with patch("web_app.render_analyzed_shorts", return_value=result) as render, \
             patch("web_app.generate_shorts") as full:
            web_app.run_generation_job(job_id, {"url": job.url, **job.params})

        full.assert_not_called()
        self.assertEqual(render.call_args.kwargs["highlight_indexes"], [1])
        self.assertEqual(render.call_args.kwargs["out_dir"], str(self.session))
        self.assertEqual(job.status, JobStatus.COMPLETED)

    def test_render_analyzed_shorts_crops_only_picked_highlights(self):
        self._write_analysis()
        with patch("shorts_generator.local.clipper.crop_highlights_local", return_value=[]) as crop, \
             patch("shorts_generator.local.downloader.download_youtube_local") as download, \
             patch("shorts_generator.local.transcriber.transcribe_local") as transcribe:
            render_analyzed_shorts(str(self.session), [2, 0], "9:16", auto_delete_source_video=False)

        download.assert_not_called()
        transcribe.assert_not_called()
        picked = crop.call_args.args[1]
        self.assertEqual([h["title"] for h in picked], ["C", "A"])
        self.assertTrue(self.source.exists())

    def test_render_analyzed_shorts_fails_clearly_without_source(self):
        self._write_analysis()
        self.source.unlink()
        with self.assertRaisesRegex(RuntimeError, "sudah dihapus"):
            render_analyzed_shorts(str(self.session), [0], "9:16")


if __name__ == "__main__":
    unittest.main()
