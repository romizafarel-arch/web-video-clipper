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
from shorts_generator.pipeline import ANALYSIS_FILENAME, analyze_shorts

TRANSCRIPT = {"duration": 10.0, "segments": [{"start": 0, "end": 10, "text": "hello"}]}
HIGHLIGHTS = [{"score": 90, "start_time": 0, "end_time": 4, "title": "High"}]


class TestAnalyzeEndpoint(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp(prefix="test_analyze_")
        self.output_dir = Path(self.temp_dir) / "output"
        self.output_dir.mkdir()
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

    def test_analyze_rejects_api_mode(self):
        resp = self.client.post(
            "/api/analyze", json={"url": "https://youtu.be/abc", "mode": "api"}
        )
        self.assertEqual(resp.status_code, 400)
        self.assertIsNone(job_manager.get_active_job())

    def test_analyze_starts_job_flagged_analyze_only(self):
        with patch("web_app.run_generation_job"):
            resp = self.client.post("/api/analyze", json={"url": "https://youtu.be/abc"})
        self.assertEqual(resp.status_code, 200)
        job = job_manager.get_job(resp.get_json()["job_id"])
        self.assertTrue(job.params["analyze_only"])

    def test_generate_is_not_analyze_only(self):
        with patch("web_app.run_generation_job"):
            resp = self.client.post("/api/generate", json={"url": "https://youtu.be/abc"})
        job = job_manager.get_job(resp.get_json()["job_id"])
        self.assertFalse(job.params["analyze_only"])

    def test_analyze_job_ends_analyzed_and_frees_the_lock(self):
        summary = {"mode": "local", "source_video_url": "x.mp4", "highlights": HIGHLIGHTS}
        with patch("web_app.run_generation_job"):
            resp = self.client.post("/api/analyze", json={"url": "https://youtu.be/abc"})
        job_id = resp.get_json()["job_id"]
        job = job_manager.get_job(job_id)

        with patch("web_app.analyze_shorts", return_value=summary), \
             patch("web_app.generate_shorts") as render:
            web_app.run_generation_job(job_id, {"url": job.url, **job.params})

        render.assert_not_called()
        self.assertEqual(job.status, JobStatus.ANALYZED)
        self.assertEqual(job.result, summary)
        self.assertIsNone(job_manager.get_active_job())
        meta = json.loads((self.output_dir / job.session_folder / f"job_{job_id}.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["status"], JobStatus.ANALYZED)

    def test_analyze_shorts_writes_analysis_json_without_rendering(self):
        out_dir = self.output_dir / "sess"
        source = out_dir / "source_abc_720p.mp4"
        out_dir.mkdir()
        source.write_bytes(b"x")
        analysis = {"source_path": str(source), "transcript": TRANSCRIPT, "highlights": HIGHLIGHTS}

        with patch("shorts_generator.pipeline._analyze_local", return_value=analysis):
            summary = analyze_shorts("https://youtu.be/abc", 2, "720", "en", str(out_dir))

        saved = json.loads((out_dir / ANALYSIS_FILENAME).read_text(encoding="utf-8"))
        self.assertEqual(saved["transcript"], TRANSCRIPT)
        self.assertEqual(saved["highlights"], HIGHLIGHTS)
        self.assertEqual(saved["num_clips"], 2)
        self.assertEqual(Path(saved["source_path"]), source.resolve())
        self.assertNotIn("transcript", summary)
        self.assertEqual(summary["highlights"], HIGHLIGHTS)
        self.assertTrue(source.exists())
        self.assertFalse((out_dir / (ANALYSIS_FILENAME + ".tmp")).exists())


if __name__ == "__main__":
    unittest.main()
