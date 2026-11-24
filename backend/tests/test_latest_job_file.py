import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

import web_app
from web_app import latest_job_file, resolve_session_source


def _write_job(folder: Path, job_id: str, mtime: float, **fields) -> Path:
    path = folder / f"job_{job_id}.json"
    path.write_text(json.dumps({"job_id": job_id, **fields}), encoding="utf-8")
    os.utime(path, (mtime, mtime))
    return path


class TestLatestJobFile(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.session = self.root / "20260101_000000_abcd1234"
        self.session.mkdir()

    def tearDown(self):
        self._tmp.cleanup()

    def test_no_job_files_returns_none(self):
        self.assertIsNone(latest_job_file(self.session))

    def test_newest_mtime_wins_regardless_of_name_order(self):
        # "zzz" sorts last alphabetically but is the newer file.
        _write_job(self.session, "aaa", 1_000)
        newer = _write_job(self.session, "zzz", 2_000)
        self.assertEqual(latest_job_file(self.session), newer)

    def test_analysis_json_is_not_a_job_file(self):
        job = _write_job(self.session, "one", 1_000)
        extra = self.session / "analysis.json"
        extra.write_text("{}", encoding="utf-8")
        os.utime(extra, (9_000, 9_000))
        self.assertEqual(latest_job_file(self.session), job)

    def test_resolve_session_source_reads_latest_job(self):
        stale_src = self.root / "stale.mp4"
        fresh_src = self.root / "fresh.mp4"
        stale_src.write_bytes(b"x")
        fresh_src.write_bytes(b"x")
        _write_job(self.session, "aaa", 1_000, result={"source_video_url": str(stale_src)})
        _write_job(self.session, "zzz", 2_000, result={"source_video_url": str(fresh_src)})

        with patch.object(web_app, "OUTPUT_DIR", self.root):
            source, job_data, err = resolve_session_source(self.session.name)

        self.assertIsNone(err)
        self.assertEqual(Path(source), fresh_src.resolve())
        self.assertEqual(job_data["job_id"], "zzz")


if __name__ == "__main__":
    unittest.main()
