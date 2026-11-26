import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from shorts_generator.job_manager import JobCancelledException, JobContext, JobStatus
from shorts_generator.local.downloader import download_youtube_local

VIDEO_ID = "abcDEF12345"


def _fake_yt_dlp(opts_seen):
    """yt-dlp stand-in that writes scratch files and reports progress like the real downloader."""

    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts
            opts_seen.append(opts)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def extract_info(self, url, download=True):
            out_dir = Path(self.opts["outtmpl"]).parent
            (out_dir / f"source_{VIDEO_ID}_720p.f616.mp4.part").write_bytes(b"x")
            (out_dir / f"source_{VIDEO_ID}_720p.f616.mp4.part-Frag3").write_bytes(b"x")
            for _ in range(3):
                for hook in self.opts.get("progress_hooks", []):
                    hook({"status": "downloading"})
            return {"id": VIDEO_ID}

        def prepare_filename(self, info):
            return str(Path(self.opts["outtmpl"]).parent / f"source_{VIDEO_ID}_720p.mp4")

    return SimpleNamespace(YoutubeDL=FakeYDL)


class TestDownloadCancel(unittest.TestCase):
    def setUp(self):
        self.out_dir = tempfile.mkdtemp(prefix="test_dl_cancel_")
        self.url = f"https://www.youtube.com/watch?v={VIDEO_ID}"

    def tearDown(self):
        shutil.rmtree(self.out_dir, ignore_errors=True)

    def _wait_for_files(self, expected):
        # Scratch removal runs in a background thread.
        for _ in range(50):
            if sorted(p.name for p in Path(self.out_dir).iterdir()) == sorted(expected):
                return
            time.sleep(0.1)
        self.assertEqual(sorted(p.name for p in Path(self.out_dir).iterdir()), sorted(expected))

    def _job(self):
        job = JobContext("dl_cancel", self.url, {})
        job.transition_to(JobStatus.RUNNING, stage="downloading", progress=10)
        job.started_at = time.time()
        return job

    def test_cancel_during_download_aborts_and_removes_partial_files(self):
        job = self._job()
        job.request_cancel("test")
        seen = []
        with patch("shorts_generator.local.downloader._import_ytdlp", return_value=_fake_yt_dlp(seen)):
            with self.assertRaises(JobCancelledException):
                download_youtube_local(self.url, fmt="720", out_dir=self.out_dir, job_ctx=job)

        self.assertEqual(len(seen[0]["progress_hooks"]), 1)
        self._wait_for_files([])

    def test_download_without_cancel_completes_and_keeps_finished_files(self):
        job = self._job()
        done = Path(self.out_dir) / f"source_{VIDEO_ID}_720p.mp4"
        done.write_bytes(b"video")
        seen = []
        with patch("shorts_generator.local.downloader._import_ytdlp", return_value=_fake_yt_dlp(seen)), \
             patch("shorts_generator.local.downloader._existing_download", return_value=None):
            path = download_youtube_local(self.url, fmt="720", out_dir=self.out_dir, job_ctx=job)

        self.assertEqual(Path(path), done)

    def test_cancel_cleanup_spares_finished_source(self):
        job = self._job()
        job.request_cancel("test")
        done = Path(self.out_dir) / f"source_{VIDEO_ID}_1080p.mp4"
        done.write_bytes(b"video")
        with patch("shorts_generator.local.downloader._import_ytdlp", return_value=_fake_yt_dlp([])), \
             patch("shorts_generator.local.downloader._existing_download", return_value=None):
            with self.assertRaises(JobCancelledException):
                download_youtube_local(self.url, fmt="720", out_dir=self.out_dir, job_ctx=job)

        self._wait_for_files([done.name])


if __name__ == "__main__":
    unittest.main()
