"""On-demand Cloudflare Quick Tunnel wrapper around backend/cloudflared.exe."""
import atexit
import os
import re
import shutil
import subprocess
import threading
import time
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Deque, Dict, Optional

import shorts_generator.config as cfg

DEFAULT_CLOUDFLARED_PATH = Path(__file__).resolve().parent.parent / "cloudflared.exe"
_TRYCLOUDFLARE_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com", re.IGNORECASE)


def find_cloudflared_binary(override_path: Optional[Path | str] = None) -> Optional[Path]:
    if override_path:
        candidate = Path(override_path)
        return candidate if candidate.is_file() else None
    if DEFAULT_CLOUDFLARED_PATH.is_file():
        return DEFAULT_CLOUDFLARED_PATH
    found = shutil.which("cloudflared")
    return Path(found) if found else None


class TunnelManager:
    """Manages a single on-demand cloudflared quick tunnel bound to the local Flask port."""

    def __init__(self, binary_path: Optional[Path | str] = None):
        self._lock = threading.RLock()
        self._binary_override = binary_path
        self._proc: Optional[subprocess.Popen[str]] = None
        self._public_url: Optional[str] = None
        self._port: Optional[int] = None
        self._started_at: Optional[str] = None
        self._last_error: Optional[str] = None
        self._recent_logs: Deque[str] = deque(maxlen=30)

    def _is_alive_locked(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def _clear_state_locked(self) -> None:
        self._proc = None
        self._public_url = None
        self._port = None
        self._started_at = None

    def status(self) -> Dict[str, Any]:
        with self._lock:
            if self._proc is not None and self._proc.poll() is not None:
                exit_code = self._proc.returncode
                self._last_error = f"Proses cloudflared berhenti (exit code {exit_code})."
                self._clear_state_locked()
            exe = find_cloudflared_binary(self._binary_override)
            return {
                "running": self._is_alive_locked() and bool(self._public_url),
                "public_url": self._public_url,
                "port": self._port,
                "pid": self._proc.pid if self._is_alive_locked() and self._proc else None,
                "started_at": self._started_at,
                "binary_available": exe is not None,
                "binary_path": str(exe) if exe else str(DEFAULT_CLOUDFLARED_PATH),
                "last_error": self._last_error,
            }

    def start(self, port: Optional[int] = None, timeout_sec: float = 20.0) -> Dict[str, Any]:
        target_port = int(port or getattr(cfg, "PORT", 5001))
        with self._lock:
            if self._is_alive_locked() and self._port == target_port and self._public_url:
                return self.status()
            if self._is_alive_locked():
                self.stop()

            exe = find_cloudflared_binary(self._binary_override)
            if exe is None:
                self._last_error = (
                    f"Binary cloudflared tidak ditemukan di {DEFAULT_CLOUDFLARED_PATH} maupun PATH."
                )
                raise FileNotFoundError(self._last_error)

            self._recent_logs.clear()
            self._last_error = None
            cmd = [
                str(exe),
                "tunnel",
                "--url",
                f"http://127.0.0.1:{target_port}",
                "--no-autoupdate",
            ]
            popen_kwargs: Dict[str, Any] = {
                "stdout": subprocess.PIPE,
                "stderr": subprocess.STDOUT,
                "text": True,
                "encoding": "utf-8",
                "errors": "replace",
                "bufsize": 1,
            }
            if os.name == "nt":
                popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)

            proc = subprocess.Popen(cmd, **popen_kwargs)
            self._proc = proc
            self._port = target_port
            self._public_url = None
            self._started_at = datetime.now(timezone.utc).isoformat()

        ready_event = threading.Event()

        def _reader() -> None:
            stream = proc.stdout
            if stream is None:
                ready_event.set()
                return
            try:
                for raw_line in stream:
                    line = raw_line.strip()
                    if not line:
                        continue
                    with self._lock:
                        self._recent_logs.append(line)
                        if self._proc is proc and not self._public_url:
                            match = _TRYCLOUDFLARE_RE.search(line)
                            if match:
                                self._public_url = match.group(0).rstrip("/")
                                ready_event.set()
            finally:
                ready_event.set()

        reader_thread = threading.Thread(target=_reader, name="cloudflared-reader", daemon=True)
        reader_thread.start()

        deadline = time.monotonic() + max(1.0, float(timeout_sec))
        while time.monotonic() < deadline:
            if ready_event.wait(timeout=0.15):
                with self._lock:
                    if self._public_url and self._proc is proc and proc.poll() is None:
                        return self.status()
                    if proc.poll() is not None:
                        break
            if proc.poll() is not None:
                break

        with self._lock:
            tail = " | ".join(list(self._recent_logs)[-4:])
            err_msg = "Tunnel cloudflared gagal mendapatkan URL publik sebelum timeout."
            if tail:
                err_msg = f"{err_msg} Log: {tail}"
            self._last_error = err_msg
        self.stop()
        raise RuntimeError(err_msg)

    def stop(self) -> Dict[str, Any]:
        with self._lock:
            proc = self._proc
            self._clear_state_locked()
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=3.0)
            except Exception:
                try:
                    proc.kill()
                    proc.wait(timeout=2.0)
                except Exception:
                    pass
        return self.status()


tunnel_manager = TunnelManager()
atexit.register(tunnel_manager.stop)
