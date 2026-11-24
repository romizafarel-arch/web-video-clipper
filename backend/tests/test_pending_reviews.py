import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

import shorts_generator.config as cfg
import web_app
from shorts_generator.job_manager import job_manager
from shorts_generator.pipeline import ANALYSIS_FILENAME

TRANSCRIPT = {
    "duration": 30.0,
    "segments": [
        {"start": 0, "end": 5, "text": "intro words"},
        {"start": 6, "end": 12, "text": "the good part"},
        {"start": 13, "end": 20, "text": "outro words"},
    ],
}
HIGHLIGHTS = [
    {"score": 90, "start_time": 6, "end_time": 12, "title": "Good"},
    {"score": 50, "start_time": 13, "end_time": 20, "title": "Meh"},
]


class TestPendingReviews(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp(prefix="test_pending_")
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

    def _make_session(self, name, age_seconds=0, with_source=True, with_clip=False, job_status="analyzed"):
        folder = self.output_dir / name
        folder.mkdir()
        source = folder / "source_abc_720p.mp4"
        if with_source:
            source.write_bytes(b"x")
        analysis = {
            "version": 1,
            "url": "https://youtu.be/abc",
            "source_path": str(source),
            "num_clips": 2,
            "transcript": TRANSCRIPT,
            "highlights": HIGHLIGHTS,
        }
        analysis_file = folder / ANALYSIS_FILENAME
        analysis_file.write_text(json.dumps(analysis), encoding="utf-8")
        past = time.time() - age_seconds
        os.utime(analysis_file, (past, past))
        (folder / f"job_{name[-4:]}.json").write_text(
            json.dumps({"job_id": name[-4:], "status": job_status, "url": "https://youtu.be/abc"}),
            encoding="utf-8",
        )
        if with_clip:
            (folder / "short_01.mp4").write_bytes(b"clip")
        return folder

    def test_history_lists_analyzed_session_as_pending_review(self):
        self._make_session("20260101_000000_aaaa")
        data = self.client.get("/api/history").get_json()
        self.assertEqual(data["sessions"], [])
        self.assertEqual(len(data["pending_reviews"]), 1)
        entry = data["pending_reviews"][0]
        self.assertEqual(entry["folder_name"], "20260101_000000_aaaa")
        self.assertEqual(entry["highlight_count"], 2)
        self.assertEqual(entry["url"], "https://youtu.be/abc")

    def test_history_hides_pending_when_source_gone_or_rendering(self):
        self._make_session("20260101_000000_bbbb", with_source=False)
        self._make_session("20260101_000000_cccc", job_status="running")
        data = self.client.get("/api/history").get_json()
        self.assertEqual(data["pending_reviews"], [])

    def test_rendered_session_is_a_session_not_pending(self):
        self._make_session("20260101_000000_dddd", with_clip=True)
        data = self.client.get("/api/history").get_json()
        self.assertEqual(data["pending_reviews"], [])
        self.assertEqual(len(data["sessions"]), 1)

    def test_analysis_endpoint_returns_indexed_candidates_with_excerpt(self):
        self._make_session("20260101_000000_eeee")
        data = self.client.get("/api/sessions/20260101_000000_eeee/analysis").get_json()
        self.assertTrue(data["source_available"])
        self.assertEqual([h["index"] for h in data["highlights"]], [0, 1])
        self.assertEqual(data["highlights"][0]["excerpt"], "the good part")
        self.assertEqual(data["highlights"][0]["title"], "Good")
        self.assertNotIn("transcript", data)

    def test_analysis_endpoint_errors(self):
        self.assertEqual(self.client.get("/api/sessions/nope/analysis").status_code, 404)
        self.assertEqual(self.client.get("/api/sessions/..%5Cx/analysis").status_code, 400)

    def test_sweeper_removes_only_stale_unrendered_sessions(self):
        ttl = cfg.ANALYSIS_TTL_SECONDS
        stale = self._make_session("20260101_000000_ffff", age_seconds=ttl + 60)
        fresh = self._make_session("20260101_000000_gggg", age_seconds=60)
        rendered = self._make_session("20260101_000000_hhhh", age_seconds=ttl + 60, with_clip=True)

        removed = web_app._sweep_stale_analysis_sessions()

        self.assertEqual(removed, 1)
        self.assertFalse(stale.exists())
        self.assertTrue(fresh.exists())
        self.assertTrue(rendered.exists())

    def test_sweeper_skips_session_with_active_job(self):
        stale = self._make_session("20260101_000000_iiii", age_seconds=cfg.ANALYSIS_TTL_SECONDS + 60)
        with patch("web_app.job_manager.get_active_job") as active:
            active.return_value.session_folder = stale.name
            removed = web_app._sweep_stale_analysis_sessions()
        self.assertEqual(removed, 0)
        self.assertTrue(stale.exists())

    def test_history_triggers_sweep(self):
        stale = self._make_session("20260101_000000_jjjj", age_seconds=cfg.ANALYSIS_TTL_SECONDS + 60)
        data = self.client.get("/api/history").get_json()
        self.assertFalse(stale.exists())
        self.assertEqual(data["pending_reviews"], [])


if __name__ == "__main__":
    unittest.main()
