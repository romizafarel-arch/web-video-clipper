"""Web Application Server for AI YouTube Shorts Generator.

Provides a modern web interface for generating, viewing, and managing YouTube Shorts.
"""
import io
import json
import math
import os
import re
import shutil
import struct
import sys
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from dotenv import dotenv_values, set_key
from flask import Flask, Response, jsonify, render_template, request, send_file, send_from_directory
from werkzeug.utils import secure_filename

# Force stdout/stderr UTF-8
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import shorts_generator.config as cfg
from shorts_generator import cleanup_source_video, clipper_store, generate_shorts, muapi, report_error_to_reef_flow
from shorts_generator.brief_checker import audit_clip_for_publish
from shorts_generator.motion_director import (
    VALID_THEMES as MOTION_HYBRID_THEMES,
    detect_footage_tone_fast,
    find_hook_mask_window,
    generate_hybrid_motion_spec,
    normalize_clip_words,
    parse_vtt_to_words,
    prepare_hook_matting,
    validate_and_clamp_spec,
)
from shorts_generator.campaign_engine import (
    calculate_profitability_score,
    compute_brief_readiness,
    parse_campaign_brief,
    sanitize_http_url,
)
from shorts_generator.campaign_sync import (
    cancel_login_browser,
    enrich_campaign_brief,
    get_sync_status,
    open_login_browser,
    sync_campaigns_from_platform,
)
from shorts_generator.social_publisher import (
    complete_tiktok_oauth,
    complete_youtube_oauth,
    create_qr_transfer,
    get_oauth_status,
    publish_video_to_tiktok_inbox,
    publish_video_to_youtube_shorts,
    refresh_tiktok_token,
    refresh_youtube_token,
    render_mobile_transfer_html,
    share_token_store,
    start_tiktok_oauth,
    start_youtube_oauth,
    sync_social_account_profile,
)
from shorts_generator.tunnel_manager import tunnel_manager
from shorts_generator.sfx_manager import (
    ALLOWED_BGM_EXTENSIONS,
    BGM_DIR,
    list_bgm_files,
    mix_bgm_to_video,
)
from shorts_generator.transcript_edit import (
    MIN_KEPT_SECONDS,
    collect_words,
    parse_cut_ranges,
    total_cut,
)
from shorts_generator.job_manager import (
    JobConflictError,
    JobCancelledException,
    JobContext,
    JobStatus,
    JobTimeoutException,
    job_manager,
    mask_sensitive_keys,
)
from shorts_generator.local.motion_subtitles import MOTION_PRESETS
from shorts_generator.pipeline import ANALYSIS_FILENAME, analyze_shorts, load_analysis, render_analyzed_shorts

# Accepted subtitle_style values; anything else falls back to "karaoke".
VALID_SUBTITLE_STYLES = (
    "karaoke", "kinetic", "classic", "none",
    "hormozi", "tiktok_punch", "devon_bold", "vox_box", "ali_abdaal",
    "aesthetic", "mrbeast", "karaoke_bounce", "cyber_neon", "retro_synth",
    "luxury_gold", "gaming_rage", "clean_bottom_bar", "comic_pow",
    "nas_daily", "netflix_sub", "matrix_hacker", "dan_koe", "fire_flame", "pastel_vlog",
    "brat_lime", "dymo_tape", "luxury_serif", "sticker_pop", "amber_terminal", "capcut_glow",
    "hormozi_emerald", "hormozi_fire", "vox_cinema", "ali_cyan", "aesthetic_warm", "mrbeast_yellow",
) + tuple(MOTION_PRESETS)

app = Flask(__name__, template_folder="templates", static_folder="static")

_PUBLIC_TUNNEL_EXACT_PATHS = {"/api/social/tiktok/callback"}
_PUBLIC_TUNNEL_PREFIXES = ("/share/",)


@app.before_request
def guard_external_tunnel_requests():
    """Allow only OAuth callback and tokenized share routes from non-loopback or tunnel traffic."""
    via_cloudflare = bool(request.headers.get("CF-Connecting-IP") or request.headers.get("CF-Ray"))
    remote = request.remote_addr or "127.0.0.1"
    is_loopback = remote in ("127.0.0.1", "::1", "localhost")
    if via_cloudflare or not is_loopback:
        path = request.path or "/"
        if path in _PUBLIC_TUNNEL_EXACT_PATHS or any(path.startswith(p) for p in _PUBLIC_TUNNEL_PREFIXES):
            return None
        return jsonify({"error": "Akses publik diblokir. Endpoint ini hanya tersedia dari localhost."}), 403
    return None


@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    return response

BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"
OUTPUT_DIR = BASE_DIR / cfg.LOCAL_OUTPUT_DIR
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
FONTS_DIR = BASE_DIR / "assets" / "fonts"
FONTS_DIR.mkdir(parents=True, exist_ok=True)
BGM_DIR.mkdir(parents=True, exist_ok=True)
ALLOWED_FONT_EXTENSIONS = {".ttf", ".otf"}

# Recover any jobs that were interrupted when the server stopped/restarted
try:
    _recovered = job_manager.recover_interrupted_jobs(OUTPUT_DIR)
    if _recovered > 0:
        print(f"[boot] Pulihkan {_recovered} status pekerjaan yang terputus saat aplikasi dihentikan.", flush=True)
except Exception:
    pass

try:
    clipper_store.init_db()
except Exception as _db_err:
    print(f"[boot/warning] Gagal inisialisasi clipper_hub.db: {_db_err}", flush=True)

# In-memory jobs store and execution lock
jobs: Dict[str, Dict[str, Any]] = {}
generation_lock = threading.Lock()


def _resolve_job_timeout(num_clips: int) -> float:
    """Scale job timeout for larger clip batches (7-10 clips) while respecting explicit short timeouts."""
    base_timeout = float(getattr(cfg, "JOB_TIMEOUT_SECONDS", 1800.0))
    if num_clips <= 6 or base_timeout < 60.0:
        return base_timeout
    return max(base_timeout, min(3600.0, num_clips * 300.0))


def get_active_job() -> Optional[Dict[str, Any]]:
    """Return the currently active job if any (queued, running, or canceling)."""
    active_ctx = job_manager.get_active_job()
    if active_ctx:
        d = active_ctx.to_dict()
        d["job_id"] = active_ctx.job_id
        jobs[active_ctx.job_id] = d
        return d
    for j_id, j in jobs.items():
        if j.get("status") in JobStatus.ACTIVE_STATUSES:
            if "job_id" not in j:
                j["job_id"] = j_id
            return j
    return None


ALLOWED_MEDIA_EXTENSIONS = {".mp4", ".vtt", ".srt", ".webm", ".jpg", ".jpeg", ".png", ".mov", ".mkv"}

# Per-clip and per-session lock management for safe concurrent editorial re-rendering
_clip_locks: Dict[str, threading.Lock] = {}
_clip_locks_guard = threading.Lock()

_session_locks: Dict[str, threading.Lock] = {}
_session_locks_guard = threading.Lock()


def get_clip_lock(session_folder: str, clip_index: int) -> threading.Lock:
    """Return or create a thread lock dedicated to a specific session clip."""
    lock_key = f"{session_folder}:{clip_index}"
    with _clip_locks_guard:
        if lock_key not in _clip_locks:
            _clip_locks[lock_key] = threading.Lock()
        return _clip_locks[lock_key]


def get_session_lock(session_folder: str) -> threading.Lock:
    """Return or create a thread lock dedicated to metadata commits for an entire session."""
    with _session_locks_guard:
        if session_folder not in _session_locks:
            _session_locks[session_folder] = threading.Lock()
        return _session_locks[session_folder]


class SessionGate:
    """Coordinates editorial operations and session deletion without race windows."""

    def __init__(self):
        self._lock = threading.RLock()
        self._active_editors: Dict[str, List[int]] = {}
        self._deleting_sessions: Set[str] = set()

    def register_editor_start(self, folder_name: str, clip_index: int) -> Tuple[bool, Optional[str]]:
        """Register that clip editing is starting. Returns False if session is currently being deleted."""
        with self._lock:
            if folder_name in self._deleting_sessions:
                return False, "Sesi sedang dalam proses penghapusan atau telah dihapus."
            if folder_name not in self._active_editors:
                self._active_editors[folder_name] = []
            self._active_editors[folder_name].append(clip_index)
            return True, None

    def unregister_editor_done(self, folder_name: str, clip_index: int) -> None:
        """Unregister clip editing upon completion or failure."""
        with self._lock:
            if folder_name in self._active_editors:
                try:
                    self._active_editors[folder_name].remove(clip_index)
                except ValueError:
                    pass
                if not self._active_editors[folder_name]:
                    del self._active_editors[folder_name]

    def acquire_deletion_gate(self, folder_name: str) -> Tuple[bool, Optional[str]]:
        """Atomically enter deletion state. Rejects if active editors are currently rendering."""
        with self._lock:
            if folder_name in self._deleting_sessions:
                return False, "Sesi sedang dalam proses penghapusan."
            if folder_name in self._active_editors and len(self._active_editors[folder_name]) > 0:
                clips = sorted(list(set(self._active_editors[folder_name])))
                clips_str = ", ".join(f"#{c}" for c in clips)
                return False, f"Sesi tidak dapat dihapus karena klip ({clips_str}) sedang dalam proses render."
            self._deleting_sessions.add(folder_name)
            return True, None

    def release_deletion_gate(self, folder_name: str) -> None:
        with self._lock:
            self._deleting_sessions.discard(folder_name)

    def purge_session(self, folder_name: str) -> None:
        with self._lock:
            self._active_editors.pop(folder_name, None)
            self._deleting_sessions.discard(folder_name)


session_gate = SessionGate()


def _delete_session_dir(folder_name: str, target_dir: Path) -> Tuple[bool, Optional[str], int]:
    """Delete a session folder unless a job or editor is using it. Returns (ok, error, http_status)."""
    active_job = job_manager.get_active_job()
    if active_job and getattr(active_job, "session_folder", None) == folder_name:
        return False, "Sesi tidak dapat dihapus karena proses generasi sedang berjalan pada sesi ini.", 409

    # Atomically blocks new editors from starting while we delete
    gate_ok, gate_err = session_gate.acquire_deletion_gate(folder_name)
    if not gate_ok:
        return False, gate_err, 409

    session_lock = get_session_lock(folder_name)
    if not session_lock.acquire(blocking=False):
        session_gate.release_deletion_gate(folder_name)
        return False, "Sesi tidak dapat dihapus karena sedang dalam proses edit atau render editorial.", 409

    try:
        if target_dir.is_dir():
            shutil.rmtree(target_dir)
        else:
            target_dir.unlink()
        session_gate.purge_session(folder_name)
        return True, None, 200
    except Exception as e:
        return False, f"Gagal menghapus sesi: {e}", 500
    finally:
        session_lock.release()
        session_gate.release_deletion_gate(folder_name)


def _sweep_stale_analysis_sessions() -> int:
    """Delete analyzed sessions with no rendered clips once they outlive ANALYSIS_TTL_SECONDS."""
    now = time.time()
    removed = 0
    for sdir in OUTPUT_DIR.iterdir():
        if not sdir.is_dir() or sdir.name.startswith((".", "_")):
            continue
        analysis_file = sdir / ANALYSIS_FILENAME
        try:
            if not analysis_file.is_file() or now - analysis_file.stat().st_mtime < cfg.ANALYSIS_TTL_SECONDS:
                continue
            if any(sdir.glob("short_*.mp4")):
                continue
        except OSError:
            continue
        ok, _, _ = _delete_session_dir(sdir.name, sdir)
        removed += int(ok)
    return removed


try:
    _swept = _sweep_stale_analysis_sessions()
    if _swept > 0:
        print(f"[boot] Hapus {_swept} sesi analisis kedaluwarsa yang tidak pernah dirender.", flush=True)
except Exception:
    pass


def _persist_job_metadata(job_ctx: JobContext, extra: Optional[Dict[str, Any]] = None) -> None:
    """Atomically commit current job metadata to session folder under session lock."""
    session_folder = getattr(job_ctx, "session_folder", None)
    if not session_folder:
        return
    job_dir = OUTPUT_DIR / session_folder
    job_dir.mkdir(parents=True, exist_ok=True)
    with get_session_lock(session_folder):
        meta_path = job_dir / f"job_{job_ctx.job_id}.json"
        existing_data: Dict[str, Any] = {}
        if meta_path.exists():
            try:
                with open(meta_path, "r", encoding="utf-8") as f:
                    existing_data = json.load(f)
            except Exception:
                pass

        params = getattr(job_ctx, "params", {}) or {}
        safe_config = mask_sensitive_keys(params.get("config") if isinstance(params, dict) else {})
        meta_data = {
            **existing_data,
            "job_id": job_ctx.job_id,
            "session_folder": session_folder,
            "status": job_ctx.status,
            "stage": job_ctx.stage,
            "created_at": datetime.fromtimestamp(job_ctx.created_at).isoformat() if job_ctx.created_at else None,
            "started_at": datetime.fromtimestamp(job_ctx.started_at).isoformat() if job_ctx.started_at else None,
            "ended_at": datetime.fromtimestamp(job_ctx.ended_at).isoformat() if job_ctx.ended_at else None,
            "duration_seconds": round((job_ctx.ended_at or time.time()) - (job_ctx.started_at or job_ctx.created_at), 2),
            "url": getattr(job_ctx, "url", "") or params.get("url", ""),
            "config": safe_config or existing_data.get("config"),
            "error": job_ctx.error,
            "cancel_reason": job_ctx.cancel_reason,
            "aspect_ratio": params.get("aspect_ratio", "9:16"),
            "campaign_id": params.get("campaign_id") or existing_data.get("campaign_id"),
            "result": job_ctx.result if job_ctx.result is not None else existing_data.get("result"),
        }
        if extra:
            meta_data.update(extra)

        tmp_meta = job_dir / f".tmp_job_{job_ctx.job_id}.json"
        with open(tmp_meta, "w", encoding="utf-8") as f:
            json.dump(meta_data, f, indent=2, ensure_ascii=False)
        tmp_meta.replace(meta_path)


def probe_media_duration(source_path: str) -> Optional[float]:
    """Probe ground-truth media duration using OpenCV VideoCapture."""
    try:
        import cv2  # type: ignore
        cap = cv2.VideoCapture(str(source_path))
        if cap.isOpened():
            fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
            frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0
            cap.release()
            if fps > 0 and frame_count > 0:
                dur = float(frame_count / fps)
                if math.isfinite(dur) and dur > 0:
                    return dur
    except Exception:
        pass
    return None


def verify_rendered_video(
    video_path: Path,
    expected_duration: Optional[float] = None,
    min_duration: float = 0.5,
) -> None:
    """Verify that a rendered staging video file is a valid, non-empty, decodable MP4 media file."""
    if not video_path.exists():
        raise RuntimeError("File hasil render tidak ditemukan.")
    size = video_path.stat().st_size
    if size < 1024:
        raise RuntimeError(f"Ukuran file hasil render terlalu kecil ({size} bytes).")

    try:
        import cv2  # type: ignore
    except ImportError as e:
        raise RuntimeError(f"Decoder OpenCV tidak tersedia untuk verifikasi media: {e}")

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError("Hasil render tidak dapat dibuka sebagai video oleh decoder OpenCV.")

    try:
        w = cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0
        h = cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0
        fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
        frame_count = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0

        if w <= 0 or h <= 0:
            raise RuntimeError(f"Dimensi video tidak valid ({w}x{h}).")
        if fps <= 0 or frame_count <= 0:
            raise RuntimeError(f"FPS ({fps}) atau frame count ({frame_count}) tidak valid.")

        dur = frame_count / fps
        if dur < min_duration:
            raise RuntimeError(f"Durasi video ({dur:.2f}s) lebih pendek dari batas minimum {min_duration}s.")

        if expected_duration is not None and expected_duration > 0:
            # Frame-period and pipeline-measured tolerance: allows small rounding/muxing skews (<= 3 frames or 0.25s), strictly capped at 0.5s
            frame_period = 1.0 / fps if fps > 0 else 0.04
            allowed_tolerance = min(0.5, max(0.25, frame_period * 3.0))
            if abs(dur - expected_duration) > allowed_tolerance:
                raise RuntimeError(
                    f"Durasi fisik video hasil render ({dur:.2f}s) tidak sesuai dengan durasi rentang yang diminta ({expected_duration:.2f}s, toleransi ±{allowed_tolerance:.2f}s)."
                )

        # 1. Decode first frame
        ret, frame = cap.read()
        if not ret or frame is None:
            raise RuntimeError("Frame pertama video tidak dapat didecode.")

        # 2. Decode frame near the end to ensure the entire stream is intact
        if frame_count > 2:
            target_end_frame = max(0, int(frame_count) - 2)
            cap.set(cv2.CAP_PROP_POS_FRAMES, target_end_frame)
            ret_end, frame_end = cap.read()
            if not ret_end or frame_end is None:
                raise RuntimeError("Frame akhir video tidak dapat didecode (kemungkinan file terpotong/truncated).")
    finally:
        cap.release()


def latest_job_file(session_dir: Path) -> Optional[Path]:
    """Newest job_*.json in a session folder; a session can hold several jobs."""
    files = [p for p in session_dir.glob("job_*.json") if p.is_file()]
    if not files:
        return None
    return max(files, key=lambda p: (p.stat().st_mtime, p.name))


def resolve_session_source(session_folder: str) -> Tuple[Optional[str], Optional[dict], Optional[str]]:
    """Resolve the source video path and metadata for a given session folder.

    Returns (source_path, job_data, error_msg).
    Strictly isolates source resolution: never picks arbitrary files from root OUTPUT_DIR.
    """
    session_folder = str(session_folder or "").strip()
    if not session_folder or ".." in session_folder or "/" in session_folder or "\\" in session_folder:
        return None, None, "Folder sesi tidak valid."

    target_dir = (OUTPUT_DIR / session_folder).resolve()
    try:
        target_dir.relative_to(OUTPUT_DIR.resolve())
    except ValueError:
        return None, None, "Folder sesi tidak ditemukan atau akses ditolak."
    if not target_dir.exists() or target_dir == OUTPUT_DIR.resolve():
        return None, None, "Folder sesi tidak ditemukan atau akses ditolak."

    job_data = None
    source_path = None
    job_file = latest_job_file(target_dir)
    if job_file:
        try:
            with open(job_file, "r", encoding="utf-8") as f:
                job_data = json.load(f)
        except Exception:
            pass

    if job_data:
        # 1. Check result.source_video_url (supports local files outside session folder)
        res_data = job_data.get("result") if isinstance(job_data.get("result"), dict) else {}
        src_url = res_data.get("source_video_url") or job_data.get("source_video_url")
        if src_url and isinstance(src_url, str):
            p = Path(src_url)
            if p.exists() and p.is_file():
                source_path = str(p.resolve())
        # 2. Check url field if it was a local file path
        if not source_path:
            url_field = job_data.get("url")
            if url_field and isinstance(url_field, str):
                p = Path(url_field)
                if p.exists() and p.is_file():
                    source_path = str(p.resolve())

    # 3. Check inside target_dir only (never look in root OUTPUT_DIR)
    if not source_path:
        candidates = list(target_dir.glob("source_*.*"))
        for c in candidates:
            if c.is_file() and c.suffix.lower() in ALLOWED_MEDIA_EXTENSIONS:
                source_path = str(c.resolve())
                break

    if not source_path or not os.path.exists(source_path):
        return None, job_data, "File video sumber untuk sesi ini tidak ditemukan atau telah dipindahkan."

    return source_path, job_data, None


def _collect_and_verify_completed_shorts(
    job_ctx: JobContext,
    session_folder: Optional[str],
    job_dir: Optional[Path],
    pipeline_result: Optional[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Retrieve only truly completed and verified video clips with complete metadata (B-04)."""
    valid_shorts: List[Dict[str, Any]] = []
    seen_filenames: Set[str] = set()

    # 1. Candidate completed shorts strictly from job_ctx.completed_shorts or pipeline_result["shorts"]
    candidates: List[Dict[str, Any]] = []
    if hasattr(job_ctx, "completed_shorts") and job_ctx.completed_shorts:
        for cs in job_ctx.completed_shorts:
            if cs not in candidates:
                candidates.append(cs)
    if pipeline_result and isinstance(pipeline_result, dict):
        for ps in (pipeline_result.get("shorts", []) or []):
            if ps not in candidates:
                candidates.append(ps)

    # Highlights map for fallback metadata verification
    pipe_ctx = getattr(job_ctx, "pipeline_context", {}) or {}
    highlights_list = pipe_ctx.get("highlights", [])
    highlights_map: Dict[int, Dict[str, Any]] = {}
    for i, h in enumerate(highlights_list, 1):
        highlights_map[i] = h

    # Check candidates
    for c in candidates:
        clip_path = c.get("clip_url")
        if not clip_path:
            continue
        p = Path(clip_path)
        if not p.is_file():
            continue
        # Skip temporary, cut, silent or hidden files
        if ".cut." in p.name or ".silent." in p.name or p.name.startswith((".", "_")):
            continue

        item = dict(c)
        fname = p.name
        if fname in seen_filenames:
            continue

        m = re.match(r"^short_(\d+)\.mp4$", fname)
        c_idx = item.get("clip_index") or (int(m.group(1)) if m else 1)
        item["clip_index"] = c_idx

        # Trustworthy start_time and end_time
        h_match = highlights_map.get(c_idx, {})
        start_time = float(item.get("start_time") if item.get("start_time") is not None else h_match.get("start_time", 0.0))
        end_time = float(item.get("end_time") if item.get("end_time") is not None else h_match.get("end_time", 0.0))
        expected_dur = max(0.0, end_time - start_time) if end_time > start_time else None

        try:
            # Physical verification with Bagian A duration tolerance
            verify_rendered_video(p, expected_duration=expected_dur)
        except Exception:
            # Corrupted, truncated, or duration mismatch -> reject!
            continue

        seen_filenames.add(fname)
        item["filename"] = fname
        item["start_time"] = start_time
        item["end_time"] = end_time

        if session_folder:
            item["folder_name"] = session_folder
            item["web_url"] = f"/output/{session_folder}/{fname}"
            vtt_p = p.with_suffix(".vtt")
            if vtt_p.exists():
                item["vtt_url"] = f"/output/{session_folder}/{vtt_p.name}"
            elif "vtt_url" not in item:
                item["vtt_url"] = None

        if "title" not in item or not item["title"]:
            item["title"] = h_match.get("title") or f"Short #{c_idx}"
        if "hook_sentence" not in item:
            item["hook_sentence"] = h_match.get("hook_sentence") or ""

        valid_shorts.append(item)

    return sorted(valid_shorts, key=lambda s: int(s.get("clip_index", 0)))


def run_generation_job(job_id: str, params: Dict[str, Any]):
    """Background worker to run shorts generation with config isolation and strict completion validation."""
    with generation_lock:
        job_ctx = job_manager.get_job(job_id)
        if not job_ctx:
            job_ctx = JobContext(job_id=job_id, url=params.get("url", ""), params=params)
            job_manager._jobs[job_id] = job_ctx

        job_ctx.worker_thread = threading.current_thread()

        session_folder = params.get("session_folder") or job_ctx.session_folder
        if not session_folder:
            timestamp_str = datetime.now().strftime("%Y%m%d_%H%M%S")
            session_folder = f"{timestamp_str}_{job_id}"
        job_ctx.session_folder = session_folder
        job_dir = OUTPUT_DIR / session_folder

        result = None
        valid_shorts = []
        failed_shorts = []

        try:
            job_dir.mkdir(parents=True, exist_ok=True)

            # Check if job was cancelled while queued
            if job_ctx.status == JobStatus.CANCELED:
                jobs[job_id] = job_ctx.to_dict()
                try:
                    _persist_job_metadata(job_ctx)
                except Exception:
                    pass
                return

            job_ctx.transition_to(JobStatus.RUNNING, stage="downloading", progress=10)
            job_ctx.started_at = time.time()
            jobs[job_id] = job_ctx.to_dict()
            _persist_job_metadata(job_ctx)

            campaign_brief = (
                clipper_store.get_campaign(params["campaign_id"])
                if params.get("campaign_id")
                else None
            )

            if params.get("analyze_only"):
                analysis = analyze_shorts(
                    youtube_url=params["url"],
                    num_clips=params.get("num_clips", 3),
                    download_format=params.get("format", "1080"),
                    language=params.get("language") or None,
                    out_dir=str(job_dir),
                    config=params.get("config"),
                    job_ctx=job_ctx,
                    framing_mode=params.get("framing_mode", "podcast"),
                    cookies_path=params.get("cookies_path"),
                    campaign_brief=campaign_brief,
                )
                if params.get("campaign_id"):
                    analysis_path = job_dir / ANALYSIS_FILENAME
                    if analysis_path.exists():
                        try:
                            with open(analysis_path, "r", encoding="utf-8") as af:
                                analysis_doc = json.load(af)
                            if isinstance(analysis_doc, dict) and analysis_doc.get("campaign_id") != params["campaign_id"]:
                                analysis_doc["campaign_id"] = params["campaign_id"]
                                tmp_analysis = job_dir / f".tmp_{ANALYSIS_FILENAME}"
                                with open(tmp_analysis, "w", encoding="utf-8") as af:
                                    json.dump(analysis_doc, af, ensure_ascii=False)
                                tmp_analysis.replace(analysis_path)
                        except Exception:
                            pass
                job_ctx.transition_to(JobStatus.ANALYZED, stage="analyzed", progress=100, result=analysis)
                return

            if params.get("highlight_indexes") is not None:
                result = render_analyzed_shorts(
                    out_dir=str(job_dir),
                    highlight_indexes=params["highlight_indexes"],
                    aspect_ratio=params.get("aspect_ratio", "9:16"),
                    config=params.get("config"),
                    job_ctx=job_ctx,
                    framing_mode=params.get("framing_mode", "podcast"),
                    subtitle_style=params.get("subtitle_style", "karaoke"),
                    gaming_preset=params.get("gaming_preset", "auto"),
                    gaming_custom_box=params.get("gaming_custom_box"),
                    auto_delete_source_video=params.get("auto_delete_source_video"),
                    font_family=params.get("font_family"),
                    gaming_layout=params.get("gaming_layout"),
                    enable_sfx=bool(params.get("enable_sfx", True)),
                    remove_silence=bool(params.get("remove_silence", False)),
                )
            else:
                result = generate_shorts(
                    youtube_url=params["url"],
                    num_clips=params.get("num_clips", 3),
                    aspect_ratio=params.get("aspect_ratio", "9:16"),
                    download_format=params.get("format", "1080"),
                    language=params.get("language") or None,
                    mode=params.get("mode", "local"),
                    out_dir=str(job_dir),
                    config=params.get("config"),
                    job_ctx=job_ctx,
                    framing_mode=params.get("framing_mode", "podcast"),
                    subtitle_style=params.get("subtitle_style", "karaoke"),
                    gaming_preset=params.get("gaming_preset", "discord_top_cam_bottom_right"),
                    gaming_custom_box=params.get("gaming_custom_box"),
                    gaming_layout=params.get("gaming_layout"),
                    auto_delete_source_video=params.get("auto_delete_source_video"),
                    font_family=params.get("font_family"),
                    cookies_path=params.get("cookies_path"),
                    enable_sfx=bool(params.get("enable_sfx", True)),
                    remove_silence=bool(params.get("remove_silence", False)),
                    campaign_brief=campaign_brief,
                )

            # Normalize clip paths to web-accessible URLs
            target_aspect_ratio = params.get("aspect_ratio", "9:16")
            target_font_family = params.get("font_family")
            shorts = result.get("shorts", []) if isinstance(result, dict) else []
            for short in shorts:
                short.setdefault("aspect_ratio", target_aspect_ratio)
                if target_font_family:
                    short.setdefault("font_family", target_font_family)
                clip_path = short.get("clip_url")
                if clip_path and not str(clip_path).startswith("http"):
                    filename = Path(clip_path).name
                    short["web_url"] = f"/output/{session_folder}/{filename}"
                    short["filename"] = filename
                    short["folder_name"] = session_folder
                    vtt_name = Path(clip_path).stem + ".vtt"
                    if (job_dir / vtt_name).exists():
                        short["vtt_url"] = f"/output/{session_folder}/{vtt_name}"
                    valid_shorts.append(short)
                elif clip_path and str(clip_path).startswith("http"):
                    short["web_url"] = clip_path
                    valid_shorts.append(short)
                else:
                    failed_shorts.append(short)

            stats = {
                "total": len(shorts),
                "success": len(valid_shorts),
                "failed": len(failed_shorts),
            }
            if isinstance(result, dict):
                result["stats"] = stats
                result["aspect_ratio"] = target_aspect_ratio

            # Determine job outcome status truthfully (B-04)
            if not shorts or len(shorts) == 0:
                err_text = "Tidak ada klip video yang berhasil dibuat oleh AI."
                job_ctx.transition_to(JobStatus.FAILED, stage="failed", progress=100, error=err_text, result=result)
                report_error_to_reef_flow(
                    title=f"[Worker Gagal] AI tidak menghasilkan klip (Job {job_id})",
                    description=f"Job ID: {job_id}\nURL: {params.get('url')}\nError: {err_text}",
                    priority="HIGH",
                )
            elif len(valid_shorts) == 0:
                errors = [s.get("error") for s in failed_shorts if s.get("error")]
                error_msg = "; ".join(errors[:2]) if errors else "Semua proses pemotongan klip video gagal."
                err_text = f"Render gagal total: {error_msg}"
                job_ctx.transition_to(JobStatus.FAILED, stage="failed", progress=100, error=err_text, result=result)
                report_error_to_reef_flow(
                    title=f"[Worker Gagal] Render gagal total (Job {job_id})",
                    description=f"Job ID: {job_id}\nURL: {params.get('url')}\nDetail: {err_text}",
                    priority="URGENT",
                )
            elif len(failed_shorts) > 0:
                job_ctx.transition_to(JobStatus.PARTIAL, stage="partial", progress=100, error="Sebagian klip gagal dirender.", result=result)
            else:
                job_ctx.transition_to(JobStatus.COMPLETED, stage="completed", progress=100, result=result)

        except JobCancelledException as e:
            cancel_msg = str(e)
            job_ctx.emit_log(f"[INFO] Eksekusi dihentikan: {cancel_msg}")
            valid_shorts = _collect_and_verify_completed_shorts(
                job_ctx=job_ctx,
                session_folder=session_folder,
                job_dir=job_dir,
                pipeline_result=result,
            )
            if len(valid_shorts) > 0:
                total_expected = max(len(valid_shorts), params.get("num_clips", 0) or 0)
                res = {
                    "shorts": valid_shorts,
                    "stats": {
                        "total": total_expected,
                        "success": len(valid_shorts),
                        "failed": max(0, total_expected - len(valid_shorts)),
                    },
                }
                ctx_pipe = getattr(job_ctx, "pipeline_context", {}) or {}
                for k, v in ctx_pipe.items():
                    if k not in res:
                        res[k] = v
                job_ctx.transition_to(
                    JobStatus.PARTIAL,
                    stage="partial",
                    progress=100,
                    error=f"Sebagian klip selesai sebelum pembatalan: {cancel_msg}",
                    result=res,
                )
            else:
                res = {
                    "shorts": [],
                    "stats": {
                        "total": params.get("num_clips", 0) or 0,
                        "success": 0,
                        "failed": 0,
                    },
                }
                job_ctx.transition_to(
                    JobStatus.CANCELED,
                    stage="canceled",
                    progress=100,
                    error=cancel_msg,
                    result=res,
                )

        except JobTimeoutException as e:
            timeout_msg = str(e)
            job_ctx.emit_log(f"[ERROR] Batas waktu terlampaui: {timeout_msg}")
            valid_shorts = _collect_and_verify_completed_shorts(
                job_ctx=job_ctx,
                session_folder=session_folder,
                job_dir=job_dir,
                pipeline_result=result,
            )
            if len(valid_shorts) > 0:
                total_expected = max(len(valid_shorts), params.get("num_clips", 0) or 0)
                res = {
                    "shorts": valid_shorts,
                    "stats": {
                        "total": total_expected,
                        "success": len(valid_shorts),
                        "failed": max(0, total_expected - len(valid_shorts)),
                    },
                }
                ctx_pipe = getattr(job_ctx, "pipeline_context", {}) or {}
                for k, v in ctx_pipe.items():
                    if k not in res:
                        res[k] = v
                job_ctx.transition_to(
                    JobStatus.PARTIAL,
                    stage="partial",
                    progress=100,
                    error=f"Sebagian klip selesai sebelum batas waktu: {timeout_msg}",
                    result=res,
                )
            else:
                res = {
                    "shorts": [],
                    "stats": {
                        "total": params.get("num_clips", 0) or 0,
                        "success": 0,
                        "failed": 0,
                    },
                }
                job_ctx.transition_to(
                    JobStatus.TIMEOUT,
                    stage="timeout",
                    progress=100,
                    error=timeout_msg,
                    result=res,
                )

        except Exception as e:
            job_ctx.transition_to(
                JobStatus.FAILED,
                stage="failed",
                progress=100,
                error=str(e),
                result=result,
            )
            job_ctx.emit_log(f"[ERROR] Generation failed: {e}")
            import traceback
            report_error_to_reef_flow(
                title=f"[Worker Error] Job {job_id}: {str(e)[:80]}",
                description=f"Job ID: {job_id}\nURL: {params.get('url')}\nError: {e}\n\nStack Trace:\n{traceback.format_exc()}",
                priority="URGENT",
            )

        finally:
            # Purge temporary cookies file to prevent credential leaks
            cookies_p = params.get("cookies_path")
            if cookies_p:
                try:
                    cp = Path(cookies_p)
                    if cp.exists():
                        cp.unlink()
                except Exception:
                    pass

            if session_folder:
                try:
                    _persist_job_metadata(job_ctx)
                except Exception as e:
                    job_ctx.emit_log(f"[warning] Failed to save job metadata: {e}")

            jobs[job_id] = job_ctx.to_dict()


_monorepo_frontend = BASE_DIR.parent / "frontend" / "dist"
FRONTEND_DIST = _monorepo_frontend if _monorepo_frontend.exists() else (BASE_DIR / "frontend" / "dist")


@app.route("/")
@app.route("/landing", strict_slashes=False)
def index():
    """Render main web app dashboard (React SPA if built, fallback to classic).

    /landing serves the same SPA; the frontend Root picks the promo page by path.
    """
    if (FRONTEND_DIST / "index.html").exists():
        return send_from_directory(str(FRONTEND_DIST), "index.html")
    return render_template("index.html")


@app.route("/videos/<path:filename>")
def serve_frontend_videos(filename: str):
    """Serve built preview videos used by the studio and landing page."""
    return send_from_directory(str(FRONTEND_DIST / "videos"), filename)


@app.route("/favicon.svg", defaults={"filename": "favicon.svg"})
@app.route("/apple-touch-icon.png", defaults={"filename": "apple-touch-icon.png"})
def serve_frontend_icon(filename: str):
    """Serve built icons referenced by the landing page head."""
    return send_from_directory(str(FRONTEND_DIST), filename)


@app.route("/classic")
def classic_index():
    """Render classic legacy vanilla dashboard."""
    return render_template("index.html")


@app.route("/assets/<path:filename>")
def serve_frontend_assets(filename: str):
    """Serve built frontend assets (JS/CSS/images)."""
    if (FRONTEND_DIST / "assets").exists():
        return send_from_directory(str(FRONTEND_DIST / "assets"), filename)
    root_assets = Path(__file__).resolve().parent / "assets"
    if (root_assets / filename).exists():
        return send_from_directory(str(root_assets), filename)
    return jsonify({"error": "Asset not found"}), 404


def extract_font_name_from_ttf(file_path: Path) -> Tuple[str, str]:
    """Extract (family_name, full_name) from TTF/OTF 'name' table using pure standard library struct."""
    family = ""
    full = ""
    try:
        with open(file_path, "rb") as f:
            data = f.read(1024 * 1024)
        if len(data) >= 12:
            num_tables = struct.unpack(">H", data[4:6])[0]
            name_offset = 0
            for i in range(num_tables):
                tag = data[12 + i * 16 : 16 + i * 16]
                if tag == b"name":
                    name_offset = struct.unpack(">I", data[12 + i * 16 + 8 : 12 + i * 16 + 12])[0]
                    break
            if name_offset and name_offset < len(data):
                count, string_offset = struct.unpack(">HH", data[name_offset + 2 : name_offset + 6])
                storage = name_offset + string_offset
                for i in range(count):
                    rec = data[name_offset + 6 + i * 12 : name_offset + 6 + (i + 1) * 12]
                    plat, enc, lang, name_id, length, off = struct.unpack(">HHHHHH", rec)
                    if name_id in (1, 4):
                        raw = data[storage + off : storage + off + length]
                        try:
                            if plat == 3 or (plat == 0 and enc != 0):
                                val = raw.decode("utf-16-be").strip()
                            else:
                                val = raw.decode("latin1").strip()
                            if name_id == 1 and not family:
                                family = val
                            elif name_id == 4 and not full:
                                full = val
                        except Exception:
                            pass
    except Exception:
        pass
    if not family:
        stem = file_path.stem.replace("-", " ").replace("_", " ")
        family = stem
    if not full:
        full = family
    return family, full


@app.route("/api/fonts", methods=["GET"])
def api_list_fonts():
    """List available local bundled and uploaded fonts."""
    fonts = []
    if FONTS_DIR.exists():
        for font_file in sorted(FONTS_DIR.iterdir()):
            if font_file.is_file() and font_file.suffix.lower() in ALLOWED_FONT_EXTENSIONS:
                fam, full = extract_font_name_from_ttf(font_file)
                is_custom = font_file.stem.startswith("custom_")
                fonts.append({
                    "name": full or fam,
                    "family": fam,
                    "filename": font_file.name,
                    "url": f"/api/fonts/{font_file.name}",
                    "is_custom": is_custom,
                })
    return jsonify({"fonts": fonts})


@app.route("/api/fonts/<path:filename>", methods=["GET"])
def api_serve_font(filename: str):
    """Serve font file from FONTS_DIR with appropriate MIME type."""
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_FONT_EXTENSIONS:
        return jsonify({"error": "Format font tidak diizinkan."}), 403
    mimetype = "font/ttf" if ext == ".ttf" else "font/otf"
    return send_from_directory(str(FONTS_DIR), filename, mimetype=mimetype)


@app.route("/api/fonts/upload", methods=["POST"])
def api_upload_font():
    """Upload custom TTF or OTF font file directly to backend assets/fonts."""
    if "font_file" not in request.files:
        return jsonify({"error": "File font wajib diunggah (field: 'font_file')."}), 400

    uploaded = request.files["font_file"]
    if not uploaded.filename:
        return jsonify({"error": "Nama file font kosong."}), 400

    original_filename = secure_filename(uploaded.filename)
    ext = Path(original_filename).suffix.lower()
    if ext not in ALLOWED_FONT_EXTENSIONS:
        return jsonify({"error": f"Ekstensi '{ext}' tidak didukung. Harap unggah file .ttf atau .otf."}), 400

    clean_stem = re.sub(r"[^a-zA-Z0-9_-]", "_", Path(original_filename).stem)[:40] or "custom_font"
    unique_filename = f"custom_{clean_stem}_{uuid.uuid4().hex[:6]}{ext}"
    dest_path = FONTS_DIR / unique_filename

    try:
        uploaded.save(str(dest_path))
        if dest_path.stat().st_size > 25 * 1024 * 1024:
            dest_path.unlink()
            return jsonify({"error": "Ukuran file font melebihi batas 25MB."}), 400

        fam, full = extract_font_name_from_ttf(dest_path)
        return jsonify({
            "success": True,
            "font_name": full or fam,
            "family": fam,
            "filename": unique_filename,
            "url": f"/api/fonts/{unique_filename}",
            "message": f"Font '{full or fam}' berhasil diunggah dan dibundle ke backend.",
        })
    except Exception as e:
        if dest_path.exists():
            try:
                dest_path.unlink()
            except Exception:
                pass
        return jsonify({"error": f"Gagal menyimpan file font: {e}"}), 500




@app.route("/output/<path:filename>")
def serve_output(filename: str):
    """Serve output video files with support for Range requests and extension allowlist."""
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_MEDIA_EXTENSIONS:
        return jsonify({"error": "Akses berkas tidak diizinkan"}), 403
    return send_from_directory(str(OUTPUT_DIR), filename, conditional=True)


@app.route("/api/session-source/<path:folder_name>")
def serve_session_source(folder_name: str):
    """Serve the verified source video for a specific session with Range support."""
    folder_name = folder_name.strip()
    if not folder_name:
        return jsonify({"error": "Nama folder sesi tidak boleh kosong."}), 400

    source_path, job_data, error_msg = resolve_session_source(folder_name)
    if error_msg:
        return jsonify({"error": error_msg}), 404

    ext = Path(source_path).suffix.lower()
    if ext not in ALLOWED_MEDIA_EXTENSIONS:
        return jsonify({"error": "Format berkas sumber tidak diizinkan."}), 403

    from flask import send_file
    return send_file(source_path, conditional=True)


def validate_and_sanitize_gaming_box(custom_box: Any) -> Optional[Dict[str, Any]]:
    """Validate and sanitize gaming bounding box coordinates (normalized 0.0-1.0 or pixel).
    
    Accepts keys:
    - 'facecam' or 'bottom': streamer webcam bounding box
    - 'gameplay' or 'mid': gameplay action zone bounding box
    - 'top': optional squad/discord cam strip
    
    Returns clean dictionary with standard keys or None if invalid.
    """
    if not isinstance(custom_box, dict) or not custom_box:
        return None

    def sanitize_sub(sub: Any) -> Optional[Dict[str, float]]:
        if not isinstance(sub, dict):
            return None
        try:
            x = float(sub.get("x", 0))
            y = float(sub.get("y", 0))
            w = float(sub.get("w", 0))
            h = float(sub.get("h", 0))
        except (ValueError, TypeError):
            return None

        if not (math.isfinite(x) and math.isfinite(y) and math.isfinite(w) and math.isfinite(h)):
            return None
        if w <= 0 or h <= 0 or x < 0 or y < 0:
            return None

        # Check if normalized 0.0..1.0
        if 0.0 <= x <= 1.0 and 0.0 <= y <= 1.0 and 0.0 < w <= 1.0 and 0.0 < h <= 1.0:
            x_c = max(0.0, min(0.98, x))
            y_c = max(0.0, min(0.98, y))
            w_c = max(0.02, min(1.0 - x_c, w))
            h_c = max(0.02, min(1.0 - y_c, h))
            return {"x": round(x_c, 4), "y": round(y_c, 4), "w": round(w_c, 4), "h": round(h_c, 4)}
        else:
            # Pixel values
            x_c = max(0.0, x)
            y_c = max(0.0, y)
            w_c = max(2.0, w)
            h_c = max(2.0, h)
            return {"x": round(x_c, 1), "y": round(y_c, 1), "w": round(w_c, 1), "h": round(h_c, 1)}

    clean_box: Dict[str, Any] = {}

    # Facecam / bottom
    bot_raw = custom_box.get("facecam") or custom_box.get("bottom")
    if bot_raw:
        sanitized_bot = sanitize_sub(bot_raw)
        if sanitized_bot:
            clean_box["bottom"] = sanitized_bot
            clean_box["facecam"] = sanitized_bot

    # Gameplay / mid
    mid_raw = custom_box.get("gameplay") or custom_box.get("mid")
    if mid_raw:
        sanitized_mid = sanitize_sub(mid_raw)
        if sanitized_mid:
            clean_box["mid"] = sanitized_mid
            clean_box["gameplay"] = sanitized_mid

    # Top strip (Discord / squad cam)
    top_raw = custom_box.get("top")
    if top_raw:
        sanitized_top = sanitize_sub(top_raw)
        if sanitized_top:
            clean_box["top"] = sanitized_top

    if not clean_box:
        return None

    return clean_box


@app.route("/api/detect-facecam", methods=["GET"])
def detect_facecam_api():
    """Analyze source video corners to automatically suggest facecam bounding box."""
    session_folder = request.args.get("session_folder", "").strip()
    if not session_folder:
        return jsonify({"error": "Parameter session_folder harus diisi."}), 400

    source_path, job_data, error_msg = resolve_session_source(session_folder)
    if error_msg or not source_path or not os.path.exists(source_path):
        return jsonify({"error": error_msg or "Video sumber tidak ditemukan untuk sesi ini."}), 404

    clip_start = 0.0
    clip_end = None
    clip_idx_str = request.args.get("clip_index")
    if clip_idx_str and clip_idx_str.isdigit():
        target_idx = int(clip_idx_str)
        if job_data:
            res_val = job_data.get("result")
            result_dict = res_val if isinstance(res_val, dict) else {}
            shorts_list = result_dict.get("shorts", [])
            for s in shorts_list:
                if isinstance(s, dict) and s.get("clip_index") == target_idx:
                    clip_start = float(s.get("start_time", 0.0))
                    clip_end = float(s.get("end_time", clip_start + 30.0))
                    break

    try:
        from shorts_generator.local.clipper import detect_facecam_candidate
        result = detect_facecam_candidate(
            video_path=source_path,
            clip_start=clip_start,
            clip_end=clip_end,
            num_samples=5,
        )
        return jsonify(result)
    except Exception as e:
        return jsonify({
            "detected": False,
            "confidence": "low",
            "confidence_score": 0.0,
            "corner": "bottom_right",
            "box": {"x": 0.74, "y": 0.63, "w": 0.26, "h": 0.37},
            "message": f"Deteksi otomatis gagal ({e}). Silakan gunakan preset atau atur kotak secara manual.",
        })


@app.route("/api/config", methods=["GET"])
def get_config():
    """Return sanitized current configuration."""
    def mask_key(k: str) -> str:
        if not k:
            return ""
        if len(k) <= 8:
            return "••••••••"
        return f"{k[:4]}••••••••{k[-4:]}"

    return jsonify({
        "mode_default": "local",
        "llm_provider": cfg.LLM_PROVIDER,
        "transcriber_provider": cfg.TRANSCRIBER_PROVIDER,
        "gemini_model": cfg.GEMINI_MODEL,
        "gemini_transcriber_model": getattr(cfg, "GEMINI_TRANSCRIBER_MODEL", "gemini-3.5-transcribe"),
        "openai_model": cfg.OPENAI_MODEL,
        "openai_base_url": cfg.OPENAI_BASE_URL or "",
        "whisper_model": cfg.LOCAL_WHISPER_MODEL,
        "job_timeout_seconds": getattr(cfg, "JOB_TIMEOUT_SECONDS", 1800.0),
        "auto_delete_source_video": getattr(cfg, "AUTO_DELETE_SOURCE_VIDEO", True),
        "has_gemini_key": bool(cfg.GEMINI_API_KEY and cfg.GEMINI_API_KEY != "your_gemini_key_here"),
        "has_openai_key": bool(cfg.OPENAI_API_KEY and cfg.OPENAI_API_KEY != "your_openai_key_here" and cfg.OPENAI_API_KEY != "your_apmix_or_openai_key_here"),
        "has_muapi_key": bool(cfg.MUAPI_API_KEY and cfg.MUAPI_API_KEY != "your_muapi_key_here"),
        "gemini_key_masked": mask_key(cfg.GEMINI_API_KEY),
        "openai_key_masked": mask_key(cfg.OPENAI_API_KEY),
        "muapi_key_masked": mask_key(cfg.MUAPI_API_KEY),
        "has_tiktok_credentials": bool(
            getattr(cfg, "TIKTOK_CLIENT_KEY", "")
            and getattr(cfg, "TIKTOK_CLIENT_KEY", "") != "your_tiktok_client_key_here"
            and getattr(cfg, "TIKTOK_CLIENT_SECRET", "")
            and getattr(cfg, "TIKTOK_CLIENT_SECRET", "") != "your_tiktok_client_secret_here"
        ),
        "tiktok_client_key_masked": mask_key(getattr(cfg, "TIKTOK_CLIENT_KEY", "")),
        "tiktok_client_secret_masked": mask_key(getattr(cfg, "TIKTOK_CLIENT_SECRET", "")),
        "tiktok_redirect_uri": getattr(cfg, "TIKTOK_REDIRECT_URI", ""),
        "tiktok_scopes": getattr(cfg, "TIKTOK_SCOPES", "user.info.basic,video.upload"),
        "has_youtube_credentials": bool(
            getattr(cfg, "YOUTUBE_CLIENT_ID", "")
            and getattr(cfg, "YOUTUBE_CLIENT_ID", "") != "your_youtube_client_id_here"
            and getattr(cfg, "YOUTUBE_CLIENT_SECRET", "")
            and getattr(cfg, "YOUTUBE_CLIENT_SECRET", "") != "your_youtube_client_secret_here"
        ),
        "youtube_client_id_masked": mask_key(getattr(cfg, "YOUTUBE_CLIENT_ID", "")),
        "youtube_client_secret_masked": mask_key(getattr(cfg, "YOUTUBE_CLIENT_SECRET", "")),
        "youtube_redirect_uri": getattr(cfg, "YOUTUBE_REDIRECT_URI", ""),
        "youtube_scopes": getattr(
            cfg,
            "YOUTUBE_SCOPES",
            "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
        ),
    })


# --- Dynamic Model Loading & Testing ---

_models_cache: Dict[str, Any] = {}


def get_gemini_models(force_refresh: bool = False) -> Dict[str, Any]:
    global _models_cache
    if not force_refresh and "gemini" in _models_cache:
        return _models_cache["gemini"]

    key = cfg.GEMINI_API_KEY
    if not key or key == "your_gemini_key_here":
        return {
            "success": False,
            "error": "GEMINI_API_KEY belum disetel. Silakan isi API key di menu Pengaturan.",
            "models": [
                {"id": "gemini-3.5-flash", "name": "gemini-3.5-flash (Default Cepat)", "recommended": True},
                {"id": "gemini-2.5-flash", "name": "gemini-2.5-flash (Stabil)", "recommended": True},
                {"id": "gemini-2.5-pro", "name": "gemini-2.5-pro (Kreativitas Tinggi)", "recommended": False},
                {"id": "gemini-flash-latest", "name": "gemini-flash-latest", "recommended": False},
            ],
            "transcribe_models": [
                {"id": "gemini-3.5-transcribe", "name": "gemini-3.5-transcribe (Audio to Text)", "recommended": True},
                {"id": "gemini-2.5-flash", "name": "gemini-2.5-flash", "recommended": False},
            ],
            "raw_count": 0,
        }

    try:
        from google import genai
        client = genai.Client(api_key=key)
        raw_list = client.models.list()

        all_models = []
        highlight_models = []
        transcribe_models = []

        seen_highlights = set()
        seen_transcribers = set()

        for m in raw_list:
            raw_name = getattr(m, "name", "") or ""
            model_id = raw_name.replace("models/", "")
            display_name = getattr(m, "display_name", "") or model_id
            all_models.append(model_id)

            lower = model_id.lower()
            # Highlights
            if any(k in lower for k in ["flash", "pro", "gemini-3", "gemini-2"]) and not any(k in lower for k in ["tts", "embedding", "image", "vision", "robotics"]):
                if model_id not in seen_highlights:
                    seen_highlights.add(model_id)
                    highlight_models.append({
                        "id": model_id,
                        "name": f"{model_id} ({display_name})" if display_name and display_name != model_id else model_id,
                        "recommended": model_id in ["gemini-3.5-flash", "gemini-2.5-flash", "gemini-flash-latest"],
                    })

            # Transcribers
            if "transcribe" in lower or any(k in lower for k in ["flash", "pro"]):
                if model_id not in seen_transcribers:
                    seen_transcribers.add(model_id)
                    transcribe_models.append({
                        "id": model_id,
                        "name": f"{model_id} ({display_name})" if display_name and display_name != model_id else model_id,
                        "recommended": "transcribe" in lower,
                    })

        preset_transcribers = ["gemini-3.5-transcribe", "gemini-2.5-flash", "gemini-1.5-flash"]
        for pt in preset_transcribers:
            if pt not in seen_transcribers:
                transcribe_models.insert(0, {
                    "id": pt,
                    "name": f"{pt} (Audio Speech-to-Text)" if "transcribe" in pt else pt,
                    "recommended": "transcribe" in pt,
                })
                seen_transcribers.add(pt)

        highlight_models.sort(key=lambda x: (not x.get("recommended", False), x["id"]))
        transcribe_models.sort(key=lambda x: (not x.get("recommended", False), x["id"]))

        result = {
            "success": True,
            "provider": "gemini",
            "models": highlight_models,
            "transcribe_models": transcribe_models,
            "raw_count": len(all_models),
        }
        _models_cache["gemini"] = result
        return result
    except Exception as e:
        return {
            "success": False,
            "error": str(e),
            "models": [
                {"id": "gemini-3.5-flash", "name": "gemini-3.5-flash (Default)", "recommended": True},
                {"id": "gemini-2.5-flash", "name": "gemini-2.5-flash", "recommended": True},
                {"id": "gemini-2.5-pro", "name": "gemini-2.5-pro", "recommended": False},
            ],
            "transcribe_models": [
                {"id": "gemini-3.5-transcribe", "name": "gemini-3.5-transcribe", "recommended": True},
                {"id": "gemini-2.5-flash", "name": "gemini-2.5-flash", "recommended": False},
            ],
            "raw_count": 0,
        }


def get_openai_models(force_refresh: bool = False) -> Dict[str, Any]:
    global _models_cache
    if not force_refresh and "openai" in _models_cache:
        return _models_cache["openai"]

    key = cfg.OPENAI_API_KEY
    if not key or key in ["your_openai_key_here", "your_apmix_or_openai_key_here"]:
        return {
            "success": False,
            "error": "OPENAI_API_KEY belum disetel. Silakan isi API key di menu Pengaturan.",
            "models": [
                {"id": "gpt-4o-mini", "name": "gpt-4o-mini (Default)", "recommended": True},
                {"id": "gpt-4o", "name": "gpt-4o", "recommended": True},
            ],
            "raw_count": 0,
        }

    try:
        from openai import OpenAI
        kwargs = {"api_key": key}
        if cfg.OPENAI_BASE_URL:
            kwargs["base_url"] = cfg.OPENAI_BASE_URL
        client = OpenAI(**kwargs)
        resp = client.models.list()

        models = []
        for m in getattr(resp, "data", []):
            model_id = getattr(m, "id", "") or str(m)
            models.append({
                "id": model_id,
                "name": model_id,
                "recommended": any(k in model_id.lower() for k in ["gpt-4", "flash", "chat", "claude", "deepseek"]),
            })

        models.sort(key=lambda x: (not x.get("recommended", False), x["id"]))
        result = {
            "success": True,
            "provider": "openai",
            "models": models,
            "raw_count": len(models),
        }
        _models_cache["openai"] = result
        return result
    except Exception as e:
        return {
            "success": False,
            "error": str(e),
            "models": [
                {"id": "gpt-4o-mini", "name": "gpt-4o-mini", "recommended": True},
                {"id": "gpt-4o", "name": "gpt-4o", "recommended": True},
            ],
            "raw_count": 0,
        }


def get_whisper_models() -> Dict[str, Any]:
    whisper_models = [
        {"id": "base", "name": "base (~74M) • Seimbang & Cepat (Rekomendasi Default)", "recommended": True},
        {"id": "tiny", "name": "tiny (~39M) • Paling Cepat & Sangat Ringan", "recommended": False},
        {"id": "small", "name": "small (~244M) • Akurasi Tinggi", "recommended": False},
        {"id": "medium", "name": "medium (~769M) • Multilingual Expert", "recommended": False},
        {"id": "large-v3-turbo", "name": "large-v3-turbo (~809M) • Cepat & Presisi Maksimal", "recommended": True},
        {"id": "large-v3", "name": "large-v3 (~1550M) • Kualitas Tertinggi", "recommended": False},
    ]
    return {
        "success": True,
        "provider": "whisper",
        "models": whisper_models,
        "raw_count": len(whisper_models),
    }


@app.route("/api/models", methods=["GET"])
def api_get_models():
    """Retrieve available models from API for Gemini, OpenAI, or Whisper."""
    provider = request.args.get("provider", "").strip().lower()
    refresh = request.args.get("refresh", "false").strip().lower() == "true"

    if provider == "gemini":
        return jsonify(get_gemini_models(force_refresh=refresh))
    elif provider == "openai":
        return jsonify(get_openai_models(force_refresh=refresh))
    elif provider == "whisper":
        return jsonify(get_whisper_models())
    else:
        # Return all
        return jsonify({
            "gemini": get_gemini_models(force_refresh=refresh),
            "openai": get_openai_models(force_refresh=refresh),
            "whisper": get_whisper_models(),
            "active": {
                "llm_provider": cfg.LLM_PROVIDER,
                "gemini_model": cfg.GEMINI_MODEL,
                "openai_model": cfg.OPENAI_MODEL,
                "transcriber_provider": cfg.TRANSCRIBER_PROVIDER,
                "gemini_transcriber_model": getattr(cfg, "GEMINI_TRANSCRIBER_MODEL", "gemini-3.5-transcribe"),
                "whisper_model": cfg.LOCAL_WHISPER_MODEL,
            },
        })


@app.route("/api/models/test", methods=["POST"])
def api_test_model():
    """Test ping a model to verify connection, credentials, and response latency."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"success": False, "error": "Payload harus berupa objek JSON yang valid"}), 400

    raw_provider = data.get("provider", "gemini")
    if not isinstance(raw_provider, str):
        return jsonify({"success": False, "error": "Provider harus berupa teks"}), 400
    provider = raw_provider.strip().lower()

    raw_model = data.get("model")
    if not isinstance(raw_model, str) or not raw_model.strip():
        return jsonify({"success": False, "error": "Nama model wajib diisi"}), 400
    model_name = raw_model.strip()

    t0 = time.time()
    try:
        if provider == "gemini":
            from google import genai
            key = cfg.require_gemini_key()
            client = genai.Client(api_key=key)
            norm_model = model_name[7:] if model_name.startswith("models/") else model_name
            resp = client.models.generate_content(
                model=norm_model,
                contents="Ping. Reply with: OK",
                config={"max_output_tokens": 10, "temperature": 0.1},
            )
            elapsed_ms = int((time.time() - t0) * 1000)
            text = (resp.text or "").strip()
            return jsonify({
                "success": True,
                "provider": "gemini",
                "model": norm_model,
                "latency_ms": elapsed_ms,
                "reply": text,
                "message": f"Model {norm_model} online! Latensi: {elapsed_ms}ms",
            })

        elif provider == "openai":
            from openai import OpenAI
            key = cfg.require_openai_key()
            kwargs = {"api_key": key}
            if cfg.OPENAI_BASE_URL:
                kwargs["base_url"] = cfg.OPENAI_BASE_URL
            client = OpenAI(**kwargs)
            resp = client.chat.completions.create(
                model=model_name,
                max_tokens=10,
                messages=[{"role": "user", "content": "Ping. Reply with: OK"}],
            )
            elapsed_ms = int((time.time() - t0) * 1000)
            text = (resp.choices[0].message.content or "").strip()
            return jsonify({
                "success": True,
                "provider": "openai",
                "model": model_name,
                "latency_ms": elapsed_ms,
                "reply": text,
                "message": f"Model {model_name} online! Latensi: {elapsed_ms}ms",
            })

        elif provider == "whisper":
            valid_whisper_models = {
                "tiny", "tiny.en", "base", "base.en", "small", "small.en",
                "medium", "medium.en", "large", "large-v1", "large-v2", "large-v3",
                "large-v3-turbo", "turbo",
            }
            norm_name = model_name.strip().lower()
            is_valid_name = norm_name in valid_whisper_models or os.path.isdir(model_name)
            if not is_valid_name:
                return jsonify({
                    "success": False,
                    "provider": "whisper",
                    "model": model_name,
                    "latency_ms": 0,
                    "error": f"Model '{model_name}' bukan nama model Faster-Whisper yang valid (contoh: base, small, large-v3-turbo).",
                }), 200

            try:
                import faster_whisper  # type: ignore
            except ImportError:
                return jsonify({
                    "success": False,
                    "provider": "whisper",
                    "model": model_name,
                    "latency_ms": 0,
                    "error": "Paket faster-whisper belum terpasang di sistem. Jalankan: pip install -r requirements-local.txt",
                }), 200

            return jsonify({
                "success": True,
                "provider": "whisper",
                "model": model_name,
                "latency_ms": 0,
                "message": f"Model Faster-Whisper '{model_name}' valid & pustaka terpasang!",
            })
        else:
            return jsonify({"success": False, "error": f"Provider '{provider}' tidak dikenal"}), 400
    except Exception as e:
        elapsed_ms = int((time.time() - t0) * 1000)
        return jsonify({
            "success": False,
            "provider": provider,
            "model": model_name,
            "latency_ms": elapsed_ms,
            "error": str(e),
        }), 200


@app.route("/api/config", methods=["POST"])
def update_config():
    """Update settings and persist to .env."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload konfigurasi harus berupa objek JSON yang valid."}), 400

    allowed_keys = [
        "GEMINI_API_KEY",
        "GEMINI_MODEL",
        "GEMINI_TRANSCRIBER_MODEL",
        "OPENAI_API_KEY",
        "OPENAI_BASE_URL",
        "OPENAI_MODEL",
        "LLM_PROVIDER",
        "TRANSCRIBER_PROVIDER",
        "LOCAL_WHISPER_MODEL",
        "MUAPI_API_KEY",
        "JOB_TIMEOUT_SECONDS",
        "AUTO_DELETE_SOURCE_VIDEO",
        "TIKTOK_CLIENT_KEY",
        "TIKTOK_CLIENT_SECRET",
        "TIKTOK_REDIRECT_URI",
        "TIKTOK_SCOPES",
        "YOUTUBE_CLIENT_ID",
        "YOUTUBE_CLIENT_SECRET",
        "YOUTUBE_REDIRECT_URI",
        "YOUTUBE_SCOPES",
    ]

    # Pre-validate all configuration updates before writing .env or mutating in-memory config
    for k, v in data.items():
        if k in allowed_keys:
            if k == "AUTO_DELETE_SOURCE_VIDEO":
                if not isinstance(v, (bool, str, int)):
                    return jsonify({"error": f"Nilai untuk pengaturan '{k}' harus berupa boolean atau teks."}), 400
            elif k == "JOB_TIMEOUT_SECONDS":
                if v is not None and not isinstance(v, (int, float, str)):
                    return jsonify({"error": f"Nilai untuk pengaturan '{k}' harus berupa angka."}), 400
            elif v is not None and not isinstance(v, str):
                return jsonify({"error": f"Nilai untuk pengaturan '{k}' harus berupa teks."}), 400
            if k == "LLM_PROVIDER" and v is not None:
                norm_llm = str(v).strip().lower()
                if norm_llm not in ("gemini", "openai"):
                    return jsonify({"error": f"LLM provider '{norm_llm}' tidak valid. Pilihan: gemini, openai."}), 400
            if k == "TRANSCRIBER_PROVIDER" and v is not None:
                norm_tp = str(v).strip().lower()
                if norm_tp not in ("gemini", "whisper"):
                    return jsonify({"error": f"Transcriber provider '{norm_tp}' tidak valid. Pilihan: gemini, whisper."}), 400

    for k in allowed_keys:
        if k in data and data[k] is not None:
            if k == "AUTO_DELETE_SOURCE_VIDEO":
                raw_v = data[k]
                if isinstance(raw_v, bool):
                    val = "true" if raw_v else "false"
                else:
                    val = "true" if str(raw_v).strip().lower() in ("true", "1", "yes") else "false"
                set_key(str(ENV_PATH), k, val)
                os.environ[k] = val
                cfg.AUTO_DELETE_SOURCE_VIDEO = (val == "true")
                continue

            val = str(data[k]).strip()
            # If masked value sent back unchanged, skip
            if "••••" in val:
                continue
            set_key(str(ENV_PATH), k, val)
            os.environ[k] = val

            # Dynamically update cfg variables in memory
            if hasattr(cfg, k):
                if k == "JOB_TIMEOUT_SECONDS":
                    try:
                        setattr(cfg, k, float(val))
                    except ValueError:
                        pass
                else:
                    setattr(cfg, k, val)

    # Re-normalize special config attributes
    cfg.LLM_PROVIDER = os.getenv("LLM_PROVIDER", getattr(cfg, "LLM_PROVIDER", "gemini")).strip().lower()
    cfg.TRANSCRIBER_PROVIDER = os.getenv("TRANSCRIBER_PROVIDER", getattr(cfg, "TRANSCRIBER_PROVIDER", "gemini")).strip().lower()
    cfg.GEMINI_MODEL = os.getenv("GEMINI_MODEL", getattr(cfg, "GEMINI_MODEL", "gemini-3.5-flash")).strip()
    cfg.GEMINI_TRANSCRIBER_MODEL = os.getenv("GEMINI_TRANSCRIBER_MODEL", getattr(cfg, "GEMINI_TRANSCRIBER_MODEL", "gemini-3.5-transcribe")).strip()
    cfg.OPENAI_MODEL = os.getenv("OPENAI_MODEL", getattr(cfg, "OPENAI_MODEL", "gpt-4o-mini")).strip()
    cfg.LOCAL_WHISPER_MODEL = os.getenv("LOCAL_WHISPER_MODEL", getattr(cfg, "LOCAL_WHISPER_MODEL", "base")).strip()
    cfg.OPENAI_BASE_URL = os.getenv("OPENAI_BASE_URL", "").strip() or None
    try:
        cfg.JOB_TIMEOUT_SECONDS = float(os.getenv("JOB_TIMEOUT_SECONDS", getattr(cfg, "JOB_TIMEOUT_SECONDS", 7200.0)))
    except (ValueError, TypeError):
        cfg.JOB_TIMEOUT_SECONDS = 7200.0
    cfg.AUTO_DELETE_SOURCE_VIDEO = os.getenv("AUTO_DELETE_SOURCE_VIDEO", "true").strip().lower() in ("true", "1", "yes")

    # Clear cache so fresh models can load
    _models_cache.clear()

    return jsonify({"success": True, "message": "Pengaturan & pilihan model berhasil disimpan!"})


def _parse_render_options(data: Dict[str, Any]):
    """Validate render/style options shared by /api/generate and the session render route.

    Returns (options, None) on success or (None, error_response) on failure.
    """
    raw_ar = data.get("aspect_ratio", "9:16")
    if not isinstance(raw_ar, str):
        return None, (jsonify({"error": "Rasio aspek harus berupa teks."}), 400)
    aspect_ratio = raw_ar.strip()
    if aspect_ratio not in ("9:16", "1:1", "16:9"):
        return None, (jsonify({"error": f"Rasio aspek '{aspect_ratio}' tidak didukung. Pilihan: 9:16, 1:1, 16:9."}), 400)

    raw_framing = data.get("framing_mode", "podcast")
    if not isinstance(raw_framing, str):
        return None, (jsonify({"error": "Mode framing harus berupa teks."}), 400)
    framing_mode = raw_framing.strip().lower()
    if framing_mode not in ("podcast", "single", "center", "gaming", "dual"):
        framing_mode = "podcast"

    raw_preset = data.get("gaming_preset", "auto")
    valid_presets = (
        "auto", "auto_detect", "clean_2layer", "clean_2layer_cam_top", "clean_2layer_cam_bottom",
        "clean_2layer_bottom_right", "clean_2layer_bottom_left",
        "clean_2layer_top_right", "clean_2layer_top_left", "discord_top_cam_bottom_right",
        "discord_left_cam_top_right", "custom"
    )
    if not isinstance(raw_preset, str) or raw_preset.strip().lower() not in valid_presets:
        gaming_preset = "auto"
    else:
        gaming_preset = raw_preset.strip().lower()

    raw_layout = data.get("gaming_layout")
    gaming_layout = str(raw_layout).strip().lower() if raw_layout in ("cam_top", "cam_bottom") else None

    gaming_custom_box = validate_and_sanitize_gaming_box(data.get("gaming_custom_box"))

    raw_sub = data.get("subtitle_style", "karaoke")
    if not isinstance(raw_sub, str):
        return None, (jsonify({"error": "Gaya subtitle harus berupa teks."}), 400)
    subtitle_style = raw_sub.strip().lower()
    if subtitle_style not in VALID_SUBTITLE_STYLES:
        subtitle_style = "karaoke"

    raw_font = data.get("font_family")
    font_family = str(raw_font).strip() if (raw_font and isinstance(raw_font, str)) else None

    return {
        "aspect_ratio": aspect_ratio,
        "framing_mode": framing_mode,
        "gaming_preset": gaming_preset,
        "gaming_layout": gaming_layout,
        "gaming_custom_box": gaming_custom_box,
        "subtitle_style": subtitle_style,
        "font_family": font_family,
    }, None


def _start_generation(analyze_only: bool):
    """Validate a generation request and start its background job.

    With ``analyze_only`` the job stops after highlight ranking so the user can review clips first.
    """
    cookies_file = None
    if request.is_json:
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400
    else:
        # Support multipart/form-data
        if "data" in request.form:
            try:
                data = json.loads(request.form.get("data", "{}"))
            except Exception:
                return jsonify({"error": "Payload form-data 'data' bukan JSON yang valid."}), 400
        else:
            data = request.form.to_dict()
            if "num_clips" in data:
                try:
                    data["num_clips"] = int(data["num_clips"])
                except (ValueError, TypeError):
                    pass
        if "cookies_file" in request.files:
            cookies_file = request.files["cookies_file"]

    raw_url = data.get("url")
    if not isinstance(raw_url, str) or not raw_url.strip():
        return jsonify({"error": "URL Video YouTube wajib diisi berupa teks."}), 400
    url = raw_url.strip()

    try:
        parsed = urlparse(url)
    except ValueError:
        return jsonify({"error": "Format URL tidak valid. Masukkan URL YouTube (https://...) atau file lokal yang valid."}), 400

    is_http = parsed.scheme in ("http", "https")
    is_file = parsed.scheme == "file"
    is_local_file = os.path.isfile(url)
    if not (is_http or is_file or is_local_file):
        return jsonify({"error": "Format URL tidak valid. Masukkan URL YouTube (https://...) atau file lokal yang valid."}), 400

    if "num_clips" in data:
        raw_num_clips = data["num_clips"]
        if isinstance(raw_num_clips, bool) or not isinstance(raw_num_clips, int):
            return jsonify({"error": f"Target jumlah klip '{raw_num_clips}' tidak valid. Harus berupa angka bulat."}), 400
        if raw_num_clips < 1 or raw_num_clips > 10:
            return jsonify({"error": "Target jumlah klip harus berupa angka bulat antara 1 dan 10."}), 400
        num_clips = raw_num_clips
    else:
        num_clips = 3

    render_opts, render_err = _parse_render_options(data)
    if render_err:
        return render_err
    aspect_ratio = render_opts["aspect_ratio"]
    framing_mode = render_opts["framing_mode"]
    gaming_preset = render_opts["gaming_preset"]
    gaming_layout = render_opts["gaming_layout"]
    gaming_custom_box = render_opts["gaming_custom_box"]
    subtitle_style = render_opts["subtitle_style"]
    font_family = render_opts["font_family"]

    raw_fmt = data.get("format", "1080")
    if not isinstance(raw_fmt, str):
        return jsonify({"error": "Resolusi harus berupa teks."}), 400
    fmt = raw_fmt.strip()
    if fmt not in ("360", "480", "720", "1080", "1440", "2160"):
        return jsonify({"error": f"Resolusi '{fmt}' tidak valid. Pilihan: 360, 480, 720, 1080, 1440, 2160."}), 400

    raw_mode = data.get("mode", "local")
    if not isinstance(raw_mode, str):
        return jsonify({"error": "Mode harus berupa teks."}), 400
    mode = raw_mode.strip().lower()
    if mode not in ("local", "api"):
        return jsonify({"error": f"Mode '{mode}' tidak valid. Pilihan: local, api."}), 400

    if analyze_only and mode != "local":
        return jsonify({"error": "Review sebelum render hanya mendukung Local Engine."}), 400

    if mode == "api" and framing_mode == "gaming":
        return jsonify({"error": "Mode Cloud API (MuAPI) belum mendukung layout Gaming Facecam. Silakan gunakan Local Engine untuk fitur ini."}), 400

    raw_llm = data.get("llm_provider")
    if raw_llm is not None and not isinstance(raw_llm, str):
        return jsonify({"error": "LLM provider harus berupa teks."}), 400
    llm_provider = str(raw_llm or cfg.LLM_PROVIDER or "gemini").strip().lower()
    if llm_provider not in ("gemini", "openai"):
        return jsonify({"error": f"LLM provider '{llm_provider}' tidak didukung. Pilihan: gemini, openai."}), 400

    raw_trans = data.get("transcriber_provider")
    if raw_trans is not None and not isinstance(raw_trans, str):
        return jsonify({"error": "Transcriber provider harus berupa teks."}), 400
    transcriber_provider = str(raw_trans or cfg.TRANSCRIBER_PROVIDER or "gemini").strip().lower()
    if transcriber_provider not in ("gemini", "whisper"):
        return jsonify({"error": f"Transcriber provider '{transcriber_provider}' tidak didukung. Pilihan: gemini, whisper."}), 400

    language = data.get("language")
    if language is not None:
        if not isinstance(language, str):
            return jsonify({"error": "Bahasa harus berupa teks (string)."}), 400
        language = language.strip() or None

    for m_key in ("gemini_model", "gemini_transcriber_model", "openai_model", "whisper_model"):
        if m_key in data and data[m_key] is not None and not isinstance(data[m_key], str):
            return jsonify({"error": f"Nilai '{m_key}' harus berupa teks."}), 400

    raw_auto_del = data.get("auto_delete_source_video")
    if raw_auto_del is None:
        auto_delete_source_video = getattr(cfg, "AUTO_DELETE_SOURCE_VIDEO", True)
    elif isinstance(raw_auto_del, bool):
        auto_delete_source_video = raw_auto_del
    elif isinstance(raw_auto_del, str):
        auto_delete_source_video = raw_auto_del.strip().lower() in ("true", "1", "yes")
    else:
        auto_delete_source_video = bool(raw_auto_del)

    raw_campaign_id = data.get("campaign_id")
    if raw_campaign_id is not None and not isinstance(raw_campaign_id, str):
        return jsonify({"error": "Nilai 'campaign_id' harus berupa teks."}), 400
    campaign_id = raw_campaign_id.strip() if isinstance(raw_campaign_id, str) and raw_campaign_id.strip() else None

    # Ensure single active generation job protected from concurrent race conditions
    with job_manager._admission_lock:
        active_job = get_active_job()
        if active_job:
            return jsonify({
                "error": f"Sedang ada proses generasi yang aktif (Job ID: {active_job['job_id']}). Harap tunggu hingga selesai atau batalkan pekerjaan tersebut."
            }), 409

        config_snapshot = {
            "llm_provider": llm_provider,
            "transcriber_provider": transcriber_provider,
            "gemini_model": (data.get("gemini_model") or cfg.GEMINI_MODEL or "gemini-3.5-flash").strip(),
            "gemini_transcriber_model": (data.get("gemini_transcriber_model") or getattr(cfg, "GEMINI_TRANSCRIBER_MODEL", "gemini-3.5-transcribe")).strip(),
            "openai_model": (data.get("openai_model") or cfg.OPENAI_MODEL or "gpt-4o-mini").strip(),
            "whisper_model": (data.get("whisper_model") or cfg.LOCAL_WHISPER_MODEL or "base").strip(),
            "openai_base_url": cfg.OPENAI_BASE_URL,
            "gemini_api_key": cfg.GEMINI_API_KEY,
            "openai_api_key": cfg.OPENAI_API_KEY,
            "muapi_api_key": cfg.MUAPI_API_KEY,
            "auto_delete_source_video": auto_delete_source_video,
        }

        job_id = str(uuid.uuid4())[:8]
        timestamp_str = datetime.now().strftime("%Y%m%d_%H%M%S")
        session_folder = f"{timestamp_str}_{job_id}"
        job_dir = OUTPUT_DIR / session_folder
        job_dir.mkdir(parents=True, exist_ok=True)

        cookies_temp_path = None
        if cookies_file and getattr(cookies_file, "filename", None):
            c_path = job_dir / f"cookies_{job_id}.txt"
            cookies_file.save(str(c_path))
            cookies_temp_path = str(c_path)
        elif data.get("cookies_content"):
            c_path = job_dir / f"cookies_{job_id}.txt"
            with open(c_path, "w", encoding="utf-8") as cf:
                cf.write(str(data["cookies_content"]))
            cookies_temp_path = str(c_path)

        job_params = {
            "session_folder": session_folder,
            "num_clips": num_clips,
            "aspect_ratio": aspect_ratio,
            "framing_mode": framing_mode,
            "subtitle_style": subtitle_style,
            "font_family": font_family,
            "gaming_preset": gaming_preset,
            "gaming_layout": gaming_layout,
            "gaming_custom_box": gaming_custom_box,
            "format": fmt,
            "language": language,
            "mode": mode,
            "config": config_snapshot,
            "auto_delete_source_video": auto_delete_source_video,
            "cookies_path": cookies_temp_path,
            "enable_sfx": bool(data.get("enable_sfx", True)),
            "remove_silence": bool(data.get("remove_silence", False)),
            "analyze_only": analyze_only,
            "campaign_id": campaign_id,
        }
        try:
            job_ctx = job_manager.admit_job(
                job_id=job_id,
                url=url,
                params=job_params,
                timeout_seconds=_resolve_job_timeout(job_params["num_clips"]),
            )
        except JobConflictError as exc:
            return jsonify({"error": str(exc)}), 409
        job_ctx.session_folder = session_folder
        jobs[job_id] = job_ctx.to_dict()
        try:
            _persist_job_metadata(job_ctx)
        except Exception:
            pass

    thread = threading.Thread(
        target=run_generation_job,
        args=(job_id, {"url": url, **job_params}),
        daemon=True,
    )
    job_ctx.worker_thread = thread
    thread.start()

    return jsonify({"job_id": job_id, "status": "started"})


@app.route("/api/generate", methods=["POST"])
def api_generate():
    """Trigger shorts generation in the background."""
    return _start_generation(analyze_only=False)


@app.route("/api/analyze", methods=["POST"])
def api_analyze():
    """Download, transcribe and rank highlights without rendering, so the user can review them."""
    return _start_generation(analyze_only=True)


@app.route("/api/sessions/<folder_name>/render", methods=["POST"])
def api_render_session(folder_name: str):
    """Render the highlights the user picked from an analyzed session, reusing its source and transcript."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    folder_name = folder_name.strip()
    if not folder_name or ".." in folder_name or "/" in folder_name or "\\" in folder_name:
        return jsonify({"error": "Folder sesi tidak valid."}), 400
    session_dir = (OUTPUT_DIR / folder_name).resolve()
    try:
        session_dir.relative_to(OUTPUT_DIR.resolve())
    except ValueError:
        return jsonify({"error": "Folder sesi tidak ditemukan atau akses ditolak."}), 404
    if not session_dir.is_dir() or session_dir == OUTPUT_DIR.resolve():
        return jsonify({"error": "Folder sesi tidak ditemukan atau akses ditolak."}), 404

    try:
        analysis = load_analysis(str(session_dir))
    except (OSError, ValueError):
        return jsonify({"error": "Sesi ini belum dianalisis."}), 404
    if not os.path.isfile(analysis.get("source_path") or ""):
        return jsonify({"error": "Video sumber sesi ini sudah dihapus. Analisis ulang video untuk merender."}), 410

    indexes = data.get("highlight_indexes")
    total = len(analysis.get("highlights", []))
    if (
        not isinstance(indexes, list)
        or not 1 <= len(indexes) <= 10
        or any(isinstance(i, bool) or not isinstance(i, int) or not 0 <= i < total for i in indexes)
        or len(set(indexes)) != len(indexes)
    ):
        return jsonify({"error": f"highlight_indexes harus berisi 1-10 indeks unik antara 0 dan {total - 1}."}), 400

    render_opts, render_err = _parse_render_options(data)
    if render_err:
        return render_err

    auto_delete = data.get("auto_delete_source_video")
    if auto_delete is None:
        auto_delete = bool(getattr(cfg, "AUTO_DELETE_SOURCE_VIDEO", True))
    elif not isinstance(auto_delete, bool):
        return jsonify({"error": "auto_delete_source_video harus berupa boolean."}), 400

    url = analysis.get("url") or ""
    job_params = {
        "session_folder": folder_name,
        "num_clips": len(indexes),
        "highlight_indexes": indexes,
        **render_opts,
        "format": analysis.get("download_format", "1080"),
        "language": analysis.get("language"),
        "mode": "local",
        "config": {"auto_delete_source_video": auto_delete},
        "auto_delete_source_video": auto_delete,
        "cookies_path": None,
        "enable_sfx": bool(data.get("enable_sfx", True)),
        "remove_silence": bool(data.get("remove_silence", False)),
    }

    with job_manager._admission_lock:
        active_job = get_active_job()
        if active_job:
            return jsonify({
                "error": f"Sedang ada proses generasi yang aktif (Job ID: {active_job['job_id']}). Harap tunggu hingga selesai atau batalkan pekerjaan tersebut."
            }), 409

        job_id = str(uuid.uuid4())[:8]
        try:
            job_ctx = job_manager.admit_job(
                job_id=job_id,
                url=url,
                params=job_params,
                timeout_seconds=_resolve_job_timeout(job_params["num_clips"]),
            )
        except JobConflictError as exc:
            return jsonify({"error": str(exc)}), 409
        job_ctx.session_folder = folder_name
        jobs[job_id] = job_ctx.to_dict()
        try:
            _persist_job_metadata(job_ctx)
        except Exception:
            pass

    thread = threading.Thread(
        target=run_generation_job,
        args=(job_id, {"url": url, **job_params}),
        daemon=True,
    )
    job_ctx.worker_thread = thread
    thread.start()

    return jsonify({"job_id": job_id, "status": "started", "session_folder": folder_name})


@app.route("/api/jobs/<job_id>/cancel", methods=["POST"])
def api_cancel_job(job_id: str):
    """Cancel an active or queued generation job idempotently."""
    result = job_manager.request_cancel(job_id)
    if result.get("not_found"):
        return jsonify({"error": "Pekerjaan tidak ditemukan."}), 404

    job_ctx = job_manager.get_job(job_id)
    if job_ctx:
        jobs[job_id] = job_ctx.to_dict()
        try:
            _persist_job_metadata(job_ctx)
        except Exception:
            pass

    return jsonify({
        "success": True,
        "job_id": job_id,
        "status": result.get("status"),
        "message": result.get("message"),
        "already_terminal": result.get("already_terminal", False),
    }), 200


@app.route("/api/jobs/active", methods=["GET"])
def get_current_active_job():
    """Retrieve the currently active job if any (queued, running, or canceling)."""
    active = get_active_job()
    if active:
        data = dict(active)
        data["active"] = True
        return jsonify(data)
    return jsonify({"active": False, "status": "none"}), 200


@app.route("/api/jobs/<job_id>", methods=["GET"])
def get_job(job_id: str):
    """Retrieve job status, progress, logs, and results."""
    job_ctx = job_manager.get_job(job_id)
    if job_ctx:
        d = job_ctx.to_dict()
        jobs[job_id] = d
        return jsonify(d)

    job = jobs.get(job_id)
    if job:
        raw_logs = "".join(job.get("logs", []))
        return jsonify({
            "job_id": job["job_id"],
            "url": job.get("url"),
            "status": job.get("status", "running"),
            "stage": job.get("stage", "running"),
            "progress": job.get("progress", 0),
            "logs": raw_logs,
            "result": job.get("result"),
            "error": job.get("error"),
            "cancel_reason": job.get("cancel_reason"),
            "elapsed_seconds": int(time.time() - job.get("created_at", time.time())),
            "session_folder": job.get("session_folder"),
        })

    # Check if saved metadata exists on disk
    meta_candidates = list(OUTPUT_DIR.glob(f"**/job_{job_id}.json"))
    if meta_candidates:
        try:
            with open(meta_candidates[0], "r", encoding="utf-8") as f:
                data = json.load(f)
                disk_status = data.get("status") or "completed"
                disk_stage = data.get("stage") or disk_status
                raw_disk_logs = data.get("logs")
                if isinstance(raw_disk_logs, list):
                    formatted_logs = "\n".join(raw_disk_logs)
                elif isinstance(raw_disk_logs, str) and raw_disk_logs:
                    formatted_logs = raw_disk_logs
                else:
                    formatted_logs = "Memuat status dari sesi sebelumnya."

                return jsonify({
                    "job_id": job_id,
                    "status": disk_status,
                    "stage": disk_stage,
                    "progress": 100 if disk_status in (JobStatus.COMPLETED, JobStatus.PARTIAL, JobStatus.FAILED, JobStatus.ANALYZED) else 0,
                    "logs": formatted_logs,
                    "result": data.get("result"),
                    "error": data.get("error"),
                    "cancel_reason": data.get("cancel_reason"),
                    "created_at": data.get("created_at"),
                    "ended_at": data.get("ended_at"),
                    "duration_seconds": data.get("duration_seconds", 0),
                    "session_folder": data.get("session_folder"),
                })
        except Exception:
            pass
    return jsonify({"error": "Job not found"}), 404


@app.route("/api/history", methods=["GET"])
def get_history():
    """List all available generated shorts grouped by generation sessions."""
    try:
        _sweep_stale_analysis_sessions()
    except Exception:
        pass

    sessions: List[Dict[str, Any]] = []
    pending_reviews: List[Dict[str, Any]] = []
    flat_items: List[Dict[str, Any]] = []
    seen_files = set()

    # 1. Scan for session subdirectories in OUTPUT_DIR
    subdirs = [p for p in OUTPUT_DIR.iterdir() if p.is_dir() and not p.name.startswith((".", "_"))]
    for sdir in sorted(subdirs, key=os.path.getmtime, reverse=True):
        folder_name = sdir.name
        latest_job = latest_job_file(sdir)
        session_meta: Dict[str, Any] = {}
        if latest_job:
            try:
                with open(latest_job, "r", encoding="utf-8") as f:
                    session_meta = json.load(f)
            except Exception:
                pass

        session_shorts: List[Dict[str, Any]] = []
        res_data = session_meta.get("result")
        result = res_data if isinstance(res_data, dict) else {}
        session_ar = (
            session_meta.get("aspect_ratio")
            or (session_meta.get("params", {}).get("aspect_ratio") if isinstance(session_meta.get("params"), dict) else None)
            or (result.get("aspect_ratio") if isinstance(result, dict) else None)
            or "9:16"
        )
        known_shorts = result.get("shorts", [])

        # Add shorts listed in job JSON
        for idx, s in enumerate(known_shorts, 1):
            fn = s.get("filename")
            if not fn and s.get("clip_url"):
                fn = Path(s["clip_url"]).name
            if fn:
                fp = sdir / fn
                if fp.exists():
                    seen_files.add(str(fp.resolve()))
                    vtt_name = fp.stem + ".vtt"
                    has_vtt_file = (sdir / vtt_name).exists()
                    # Honor committed metadata: if metadata explicitly set vtt_url to None, do not resurrect old VTT!
                    if "vtt_url" in s:
                        has_vtt = bool(s.get("vtt_url") and has_vtt_file)
                    else:
                        has_vtt = has_vtt_file

                    c_idx = s.get("clip_index")
                    if c_idx is None or not isinstance(c_idx, int) or isinstance(c_idx, bool):
                        m = re.search(r"short_(\d+)", fn)
                        c_idx = int(m.group(1)) if m else idx

                    rev_id = s.get("rev_id")
                    rev_query = f"?v={rev_id}" if rev_id else ""
                    item = {
                        "title": s.get("title") or fn,
                        "hook_sentence": s.get("hook_sentence") or "",
                        "score": s.get("score") or 0,
                        "score_breakdown": s.get("score_breakdown"),
                        "web_url": f"/output/{folder_name}/{fn}{rev_query}",
                        "vtt_url": f"/output/{folder_name}/{vtt_name}{rev_query}" if has_vtt else None,
                        "filename": fn,
                        "clip_index": c_idx,
                        "folder_name": folder_name,
                        "rev_id": rev_id,
                        "aspect_ratio": s.get("aspect_ratio") or session_ar,
                        "size_bytes": fp.stat().st_size,
                        "created_at": datetime.fromtimestamp(fp.stat().st_mtime).strftime("%d %b %Y, %H:%M"),
                        "start_time": s.get("start_time"),
                        "end_time": s.get("end_time"),
                        "framing_mode": s.get("framing_mode"),
                        "subtitle_style": s.get("subtitle_style"),
                        "font_family": s.get("font_family"),
                        "gaming_preset": s.get("gaming_preset"),
                        "gaming_layout": s.get("gaming_layout"),
                        "enable_sfx": s.get("enable_sfx"),
                        "remove_silence": s.get("remove_silence"),
                    }
                    session_shorts.append(item)
                    flat_items.append(item)

        # Check for any extra/orphan mp4 in this session folder
        for mp4 in sorted(sdir.glob("*.mp4"), key=os.path.getmtime):
            if ".cut." in mp4.name or mp4.name.startswith("source_") or mp4.name.startswith(".tmp_") or mp4.name.startswith(".bak_"):
                continue
            if str(mp4.resolve()) not in seen_files:
                seen_files.add(str(mp4.resolve()))
                fn = mp4.name
                vtt_name = mp4.stem + ".vtt"
                has_vtt = (sdir / vtt_name).exists()
                m = re.search(r"short_(\d+)", fn)
                c_idx = int(m.group(1)) if m else (len(session_shorts) + 1)
                item = {
                    "title": fn.replace(".mp4", "").replace("_", " ").title(),
                    "hook_sentence": "Klip video",
                    "score": 85,
                    "web_url": f"/output/{folder_name}/{fn}",
                    "vtt_url": f"/output/{folder_name}/{vtt_name}" if has_vtt else None,
                    "filename": fn,
                    "clip_index": c_idx,
                    "folder_name": folder_name,
                    "aspect_ratio": session_ar,
                    "size_bytes": mp4.stat().st_size,
                    "created_at": datetime.fromtimestamp(mp4.stat().st_mtime).strftime("%d %b %Y, %H:%M"),
                    "start_time": None,
                    "end_time": None,
                }
                session_shorts.append(item)
                flat_items.append(item)

        if session_shorts:
            session_url = session_meta.get("url", "")
            first_title = session_shorts[0].get("title", "")
            created_dt = session_meta.get("created_at")
            if created_dt:
                try:
                    display_time = datetime.fromisoformat(created_dt).strftime("%d %b %Y, %H:%M")
                except Exception:
                    display_time = datetime.fromtimestamp(sdir.stat().st_mtime).strftime("%d %b %Y, %H:%M")
            else:
                display_time = datetime.fromtimestamp(sdir.stat().st_mtime).strftime("%d %b %Y, %H:%M")

            sessions.append({
                "id": folder_name,
                "folder_name": folder_name,
                "job_id": session_meta.get("job_id"),
                "url": session_url,
                "title": first_title or f"Sesi {folder_name}",
                "created_at": display_time,
                "aspect_ratio": session_ar,
                "total_shorts": len(session_shorts),
                "total_size_bytes": sum(s["size_bytes"] for s in session_shorts),
                "shorts": session_shorts,
                "is_legacy": False,
            })
        elif (sdir / ANALYSIS_FILENAME).is_file() and session_meta.get("status") not in JobStatus.ACTIVE_STATUSES:
            # Analyzed but never rendered: the user can still pick clips from it.
            try:
                analysis = load_analysis(str(sdir))
                analyzed_at = (sdir / ANALYSIS_FILENAME).stat().st_mtime
                if os.path.isfile(analysis.get("source_path") or ""):
                    pending_reviews.append({
                        "folder_name": folder_name,
                        "job_id": session_meta.get("job_id"),
                        "url": analysis.get("url", ""),
                        "created_at": datetime.fromtimestamp(analyzed_at).strftime("%d %b %Y, %H:%M"),
                        "expires_at": datetime.fromtimestamp(analyzed_at + cfg.ANALYSIS_TTL_SECONDS).strftime("%d %b %Y, %H:%M"),
                        "highlight_count": len(analysis.get("highlights", [])),
                    })
            except (OSError, ValueError):
                pass

    # 2. Check legacy items in root OUTPUT_DIR
    legacy_jobs = list(OUTPUT_DIR.glob("job_*.json"))
    legacy_shorts: List[Dict[str, Any]] = []
    for p in sorted(legacy_jobs, key=os.path.getmtime, reverse=True):
        try:
            with open(p, "r", encoding="utf-8") as f:
                data = json.load(f)
                res_data = data.get("result")
                result = res_data if isinstance(res_data, dict) else {}
                for idx, short in enumerate(result.get("shorts", []), 1):
                    fn = short.get("filename")
                    if fn:
                        fp = OUTPUT_DIR / fn
                        if fp.exists() and str(fp.resolve()) not in seen_files:
                            seen_files.add(str(fp.resolve()))
                            vtt_name = fp.stem + ".vtt"
                            has_vtt = (OUTPUT_DIR / vtt_name).exists()
                            c_idx = short.get("clip_index")
                            if c_idx is None or not isinstance(c_idx, int) or isinstance(c_idx, bool):
                                m = re.search(r"short_(\d+)", fn)
                                c_idx = int(m.group(1)) if m else idx
                            item = {
                                "title": short.get("title") or fn,
                                "hook_sentence": short.get("hook_sentence") or "",
                                "score": short.get("score") or 0,
                                "score_breakdown": short.get("score_breakdown"),
                                "web_url": f"/output/{fn}",
                                "vtt_url": f"/output/{vtt_name}" if has_vtt else None,
                                "filename": fn,
                                "clip_index": c_idx,
                                "folder_name": "",
                                "size_bytes": fp.stat().st_size,
                                "created_at": datetime.fromtimestamp(fp.stat().st_mtime).strftime("%d %b %Y, %H:%M"),
                                "start_time": short.get("start_time"),
                                "end_time": short.get("end_time"),
                            }
                            legacy_shorts.append(item)
                            flat_items.append(item)
        except Exception:
            continue

    # Extra root mp4s
    for mp4 in sorted(OUTPUT_DIR.glob("*.mp4"), key=os.path.getmtime, reverse=True):
        if ".cut." in mp4.name or mp4.name.startswith("source_") or mp4.name.startswith(".tmp_"):
            continue
        if str(mp4.resolve()) not in seen_files:
            seen_files.add(str(mp4.resolve()))
            fn = mp4.name
            vtt_name = mp4.stem + ".vtt"
            m = re.search(r"short_(\d+)", fn)
            c_idx = int(m.group(1)) if m else (len(legacy_shorts) + 1)
            item = {
                "title": fn.replace(".mp4", "").replace("_", " ").title(),
                "hook_sentence": "Klip video",
                "score": None,
                "web_url": f"/output/{fn}",
                "vtt_url": f"/output/{vtt_name}" if has_vtt else None,
                "filename": fn,
                "clip_index": c_idx,
                "folder_name": "",
                "size_bytes": mp4.stat().st_size,
                "created_at": datetime.fromtimestamp(mp4.stat().st_mtime).strftime("%d %b %Y, %H:%M"),
                "start_time": None,
                "end_time": None,
            }
            legacy_shorts.append(item)
            flat_items.append(item)

    if legacy_shorts:
        sessions.append({
            "id": "legacy_root",
            "folder_name": "",
            "job_id": None,
            "url": "",
            "title": "Sesi Sebelumnya (Legacy)",
            "created_at": legacy_shorts[0]["created_at"],
            "total_shorts": len(legacy_shorts),
            "total_size_bytes": sum(s["size_bytes"] for s in legacy_shorts),
            "shorts": legacy_shorts,
            "is_legacy": True,
        })

    return jsonify({
        "sessions": sessions,
        "pending_reviews": pending_reviews,
        "history": flat_items,
        "total_videos": len(flat_items),
    })


def _transcript_excerpt(segments: List[Dict[str, Any]], start: float, end: float, limit: int = 240) -> str:
    """Join the transcript text overlapping [start, end], cut to ``limit`` characters."""
    text = " ".join(
        str(s.get("text", "")).strip()
        for s in segments
        if isinstance(s, dict) and s.get("end", 0) > start and s.get("start", 0) < end
    ).strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


@app.route("/api/sessions/<folder_name>/analysis", methods=["GET"])
def get_session_analysis(folder_name: str):
    """Return the ranked highlight candidates of an analyzed session for the review screen."""
    folder_name = folder_name.strip()
    if not folder_name or ".." in folder_name or "/" in folder_name or "\\" in folder_name:
        return jsonify({"error": "Folder sesi tidak valid."}), 400
    session_dir = (OUTPUT_DIR / folder_name).resolve()
    try:
        session_dir.relative_to(OUTPUT_DIR.resolve())
    except ValueError:
        return jsonify({"error": "Folder sesi tidak ditemukan atau akses ditolak."}), 404
    try:
        analysis = load_analysis(str(session_dir))
    except (OSError, ValueError):
        return jsonify({"error": "Sesi ini belum dianalisis."}), 404

    segments = (analysis.get("transcript") or {}).get("segments", [])
    highlights = [
        {
            **h,
            "index": i,
            "excerpt": _transcript_excerpt(segments, float(h.get("start_time", 0)), float(h.get("end_time", 0))),
        }
        for i, h in enumerate(analysis.get("highlights", []))
    ]
    return jsonify({
        "folder_name": folder_name,
        "url": analysis.get("url", ""),
        "num_clips": analysis.get("num_clips"),
        "duration": (analysis.get("transcript") or {}).get("duration"),
        "source_available": os.path.isfile(analysis.get("source_path") or ""),
        "campaign_id": analysis.get("campaign_id"),
        "highlights": highlights,
    })


@app.route("/api/open-folder", methods=["POST"])
def open_folder():
    """Open a session folder in the system file manager."""
    try:
        data = request.get_json(force=False, silent=False)
    except Exception:
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    raw_body = request.get_data(cache=True).strip()
    if data is None and not raw_body:
        data = {}
    elif not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    raw_folder = data.get("folder", "")
    if not isinstance(raw_folder, str):
        return jsonify({"error": "Nama folder harus berupa teks."}), 400
    folder_name = raw_folder.strip()

    target_dir = OUTPUT_DIR
    if folder_name:
        target_dir = (OUTPUT_DIR / folder_name).resolve()
        if not str(target_dir).startswith(str(OUTPUT_DIR.resolve())):
            return jsonify({"error": "Akses ditolak"}), 403

    if not target_dir.exists():
        return jsonify({"error": "Folder tidak ditemukan"}), 404

    try:
        if sys.platform == "win32":
            os.startfile(str(target_dir))
        elif sys.platform == "darwin":
            import subprocess
            subprocess.Popen(["open", str(target_dir)])
        else:
            import subprocess
            subprocess.Popen(["xdg-open", str(target_dir)])
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"error": f"Gagal membuka folder: {e}"}), 500


@app.route("/api/history/session/<path:folder_name>", methods=["DELETE"])
def delete_session(folder_name: str):
    """Delete a session folder with concurrency and active-job protections."""
    folder_name = folder_name.strip()
    if not folder_name:
        return jsonify({"error": "Nama folder tidak boleh kosong"}), 400

    target_dir = (OUTPUT_DIR / folder_name).resolve()
    # Security: must be strictly inside OUTPUT_DIR, cannot be OUTPUT_DIR itself
    if not str(target_dir).startswith(str(OUTPUT_DIR.resolve())) or target_dir == OUTPUT_DIR.resolve():
        return jsonify({"error": "Akses ditolak"}), 403

    if not target_dir.exists():
        return jsonify({"error": "Folder tidak ditemukan"}), 404

    ok, err, status = _delete_session_dir(folder_name, target_dir)
    if not ok:
        return jsonify({"error": err}), status
    return jsonify({"success": True})


@app.route("/api/sessions/<path:folder_name>/zip", methods=["GET"])
def download_session_zip(folder_name: str):
    """Bundle and stream all rendered video clips and subtitles for a session as a ZIP archive."""
    import zipfile
    import tempfile
    from flask import send_file

    folder_name = folder_name.strip()
    if not folder_name or ".." in folder_name or "/" in folder_name or "\\" in folder_name:
        return jsonify({"error": "Nama folder sesi tidak valid."}), 400

    target_dir = (OUTPUT_DIR / folder_name).resolve()
    try:
        target_dir.relative_to(OUTPUT_DIR.resolve())
    except ValueError:
        return jsonify({"error": "Folder sesi tidak ditemukan atau akses ditolak."}), 404

    if not target_dir.exists() or not target_dir.is_dir() or target_dir == OUTPUT_DIR.resolve():
        return jsonify({"error": "Folder sesi tidak ditemukan."}), 404

    clip_files = []
    # 1. First collect from job metadata if present to ensure proper clip ordering
    zip_job_file = latest_job_file(target_dir)
    if zip_job_file:
        try:
            with open(zip_job_file, "r", encoding="utf-8") as f:
                meta = json.load(f)
            shorts = meta.get("result", {}).get("shorts", [])
            for s in shorts:
                fn = s.get("filename") or (Path(s["clip_url"]).name if s.get("clip_url") else None)
                if fn:
                    p = target_dir / fn
                    if p.exists() and p not in clip_files:
                        clip_files.append(p)
                    # Include corresponding VTT subtitle if present
                    vtt_p = target_dir / (p.stem + ".vtt")
                    if vtt_p.exists() and vtt_p not in clip_files:
                        clip_files.append(vtt_p)
        except Exception:
            pass

    # 2. Also scan any rendered mp4 clips in the directory not starting with source_
    for p in sorted(target_dir.glob("*.mp4")):
        if not p.name.startswith("source_") and not p.name.startswith(".") and p not in clip_files:
            clip_files.append(p)
            vtt_p = target_dir / (p.stem + ".vtt")
            if vtt_p.exists() and vtt_p not in clip_files:
                clip_files.append(vtt_p)

    if not clip_files:
        return jsonify({"error": "Tidak ada klip video yang ditemukan dalam sesi ini."}), 404

    # Build ZIP using ZIP_STORED (fastest I/O, no recompression of already compressed MP4 video)
    temp_zip = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
    temp_zip_path = Path(temp_zip.name)
    temp_zip.close()

    try:
        with zipfile.ZipFile(temp_zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for file_path in clip_files:
                zf.write(file_path, arcname=file_path.name)

        download_name = f"{folder_name}_clips.zip"
        resp = send_file(
            str(temp_zip_path),
            mimetype="application/zip",
            as_attachment=True,
            download_name=download_name,
        )

        def cleanup_temp_zip():
            try:
                if temp_zip_path.exists():
                    temp_zip_path.unlink()
            except Exception:
                pass

        resp.call_on_close(cleanup_temp_zip)
        return resp
    except Exception as e:
        if temp_zip_path.exists():
            try:
                temp_zip_path.unlink()
            except Exception:
                pass
        return jsonify({"error": f"Gagal membuat arsip ZIP: {str(e)}"}), 500


@app.route("/api/clip-transcript/<folder_name>/<int:clip_index>", methods=["GET"])
def api_clip_transcript(folder_name: str, clip_index: int):
    """Word-level transcript for one clip (source time), used by the transcript-cut editor."""
    source_path, job_data, error_msg = resolve_session_source(folder_name)
    if job_data is None:
        return jsonify({"error": error_msg or "Metadata sesi tidak ditemukan."}), 404

    result_dict = job_data.get("result") if isinstance(job_data.get("result"), dict) else {}
    shorts = result_dict.get("shorts") or []
    short = next(
        (
            s for idx, s in enumerate(shorts, 1)
            if isinstance(s, dict) and (s.get("clip_index") if isinstance(s.get("clip_index"), int) else idx) == clip_index
        ),
        None,
    )
    if short is None:
        return jsonify({"error": f"Klip #{clip_index} tidak ditemukan di sesi ini."}), 404

    def _qfloat(name: str, default: Optional[float]) -> Optional[float]:
        raw = request.args.get(name)
        if raw is None:
            return default
        try:
            val = float(raw)
        except ValueError:
            return default
        return val if math.isfinite(val) and val >= 0 else default

    start = _qfloat("start", short.get("start_time"))
    end = _qfloat("end", short.get("end_time"))
    if start is None or end is None or end <= start:
        return jsonify({"error": "Rentang waktu klip tidak valid."}), 400

    transcript = result_dict.get("transcript") if isinstance(result_dict.get("transcript"), dict) else {}
    words = collect_words(transcript.get("segments") or [], start, end)
    return jsonify({
        "start_time": start,
        "end_time": end,
        "words": words,
        "has_word_timestamps": bool(words),
        "cut_ranges": short.get("cut_ranges") or [],
        "source_available": error_msg is None,
    })


@app.route("/api/edit-clip", methods=["POST"])
def api_edit_clip():
    """Re-cut and re-frame a specific clip with custom in/out timestamps, caption, and framing."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    session_folder = str(data.get("session_folder") or "").strip()
    if not session_folder or ".." in session_folder or "/" in session_folder or "\\" in session_folder:
        return jsonify({"error": "session_folder wajib disertakan dan tidak boleh mengandung path traversal."}), 400

    target_dir = (OUTPUT_DIR / session_folder).resolve()
    try:
        target_dir.relative_to(OUTPUT_DIR.resolve())
    except ValueError:
        return jsonify({"error": "Folder sesi tidak ditemukan atau akses ditolak."}), 404
    if not target_dir.exists() or target_dir == OUTPUT_DIR.resolve():
        return jsonify({"error": "Folder sesi tidak ditemukan atau akses ditolak."}), 404

    # 1. Validate timestamps (finite, not bool, valid range)
    raw_start = data.get("start_time")
    raw_end = data.get("end_time")
    if raw_start is None or raw_end is None:
        return jsonify({"error": "start_time dan end_time wajib disertakan."}), 400
    if isinstance(raw_start, bool) or isinstance(raw_end, bool):
        return jsonify({"error": "start_time dan end_time tidak boleh berupa boolean."}), 400

    try:
        start_time = float(raw_start)
        end_time = float(raw_end)
    except (TypeError, ValueError):
        return jsonify({"error": "Detik in/out harus berupa angka."}), 400

    if not (math.isfinite(start_time) and math.isfinite(end_time)):
        return jsonify({"error": "Detik in/out harus berupa bilangan finite (bukan NaN atau Infinity)."}), 400

    if start_time < 0:
        return jsonify({"error": "start_time tidak boleh kurang dari 0."}), 400

    if end_time <= start_time:
        return jsonify({"error": "Timestamp in/out tidak valid (end_time harus lebih besar dari start_time)."}), 400

    if (end_time - start_time) < 0.5:
        return jsonify({"error": "Durasi rentang klip terlalu pendek (minimal 0.5 detik)."}), 400

    # 2. Validate clip_index strictly (Finding A-07)
    raw_idx = data.get("clip_index")
    if raw_idx is None or isinstance(raw_idx, bool):
        return jsonify({"error": "clip_index wajib disertakan dan tidak boleh berupa boolean."}), 400

    if isinstance(raw_idx, float):
        if not raw_idx.is_integer():
            return jsonify({"error": f"clip_index harus berupa bilangan bulat, bukan desimal ({raw_idx})."}), 400
        clip_index = int(raw_idx)
    elif isinstance(raw_idx, str):
        raw_idx_str = raw_idx.strip()
        if not raw_idx_str.isdigit():
            return jsonify({"error": f"clip_index harus berupa bilangan bulat positif ('{raw_idx}')."}), 400
        clip_index = int(raw_idx_str)
    elif isinstance(raw_idx, int):
        clip_index = raw_idx
    else:
        return jsonify({"error": "clip_index harus berupa bilangan bulat."}), 400

    if clip_index < 1:
        return jsonify({"error": "clip_index harus berupa bilangan bulat positif."}), 400

    expected_filename = f"short_{clip_index:02d}.mp4"
    existing_file = target_dir / expected_filename

    # Exact match for filename if provided (Finding A-07)
    req_filename = data.get("filename")
    if req_filename is not None:
        if not isinstance(req_filename, str) or req_filename.strip() != expected_filename:
            return jsonify({"error": f"Nama file klip tidak valid atau tidak cocok dengan clip_index: '{req_filename}' != '{expected_filename}'."}), 400

    # 3. Resolve session source and metadata
    source_path, job_data, error_msg = resolve_session_source(session_folder)
    if error_msg:
        return jsonify({"error": error_msg}), 404

    # 4. Registry and existing file validation (Finding A-07: no arbitrary new clips allowed)
    res_val = job_data.get("result") if job_data else None
    result_dict = res_val if isinstance(res_val, dict) else {}
    session_shorts = result_dict.get("shorts", [])
    valid_indices = set()
    for idx, s in enumerate(session_shorts, 1):
        s_idx = s.get("clip_index")
        if s_idx is not None and isinstance(s_idx, int) and not isinstance(s_idx, bool):
            valid_indices.add(s_idx)
        else:
            valid_indices.add(idx)

    is_registered = bool(session_shorts and (clip_index in valid_indices))
    is_existing_file = existing_file.is_file()

    if not is_registered and not is_existing_file:
        return jsonify({"error": f"Klip #{clip_index} ({expected_filename}) tidak terdaftar dalam sesi ini dan file tidak ada di disk."}), 400

    # 5. Determine ground-truth media duration using probe_media_duration (Finding A-04)
    source_duration = probe_media_duration(source_path)
    if source_duration is None or source_duration <= 0:
        return jsonify({"error": "Durasi media video sumber tidak dapat diverifikasi secara valid. Pemotongan dibatalkan."}), 400

    if start_time >= source_duration:
        return jsonify({"error": f"start_time ({start_time:.1f}s) melebihi durasi video sumber ({source_duration:.1f}s)."}), 400

    if end_time > source_duration + 0.5:
        return jsonify({"error": f"end_time ({end_time:.1f}s) melebihi durasi video sumber ({source_duration:.1f}s)."}), 400

    effective_end_time = min(end_time, source_duration)
    effective_duration = effective_end_time - start_time
    if effective_duration < 0.5:
        return jsonify({"error": "Durasi rentang klip efektif terlalu pendek (minimal 0.5 detik)."}), 400

    # Transcript-based cuts (deleted words / fillers) — source-time ranges inside the clip window.
    try:
        cut_ranges = parse_cut_ranges(data.get("cut_ranges"), start_time, effective_end_time)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    rendered_duration = effective_duration - total_cut(cut_ranges)
    if cut_ranges and rendered_duration < MIN_KEPT_SECONDS:
        return jsonify({"error": "Hasil potongan transkrip terlalu pendek (minimal 0.4 detik tersisa)."}), 400

    aspect_ratio = str(data.get("aspect_ratio") or "9:16").strip()
    if aspect_ratio not in ("9:16", "1:1", "16:9"):
        aspect_ratio = "9:16"

    raw_framing = data.get("framing_mode", "podcast")
    if not isinstance(raw_framing, str) or raw_framing.strip().lower() not in ("podcast", "single", "center", "gaming", "dual"):
        framing_mode = "podcast"
    else:
        framing_mode = raw_framing.strip().lower()

    raw_preset = data.get("gaming_preset", "auto")
    valid_presets = (
        "auto", "auto_detect", "clean_2layer", "clean_2layer_cam_top", "clean_2layer_cam_bottom",
        "clean_2layer_bottom_right", "clean_2layer_bottom_left",
        "clean_2layer_top_right", "clean_2layer_top_left", "discord_top_cam_bottom_right",
        "discord_left_cam_top_right", "custom"
    )
    if not isinstance(raw_preset, str) or raw_preset.strip().lower() not in valid_presets:
        gaming_preset = "auto"
    else:
        gaming_preset = raw_preset.strip().lower()

    raw_layout = data.get("gaming_layout")
    gaming_layout = str(raw_layout).strip().lower() if raw_layout in ("cam_top", "cam_bottom") else None

    gaming_custom_box = validate_and_sanitize_gaming_box(data.get("gaming_custom_box"))

    raw_sub = data.get("subtitle_style", "karaoke")
    if not isinstance(raw_sub, str) or raw_sub.strip().lower() not in VALID_SUBTITLE_STYLES:
        subtitle_style = "karaoke"
    else:
        subtitle_style = raw_sub.strip().lower()

    raw_font = data.get("font_family")
    font_family = str(raw_font).strip() if (raw_font and isinstance(raw_font, str)) else None

    burn_subtitles_flag = bool(data.get("burn_subtitles", True))
    if not burn_subtitles_flag:
        subtitle_style = "none"

    title = str(data.get("title") or "Klip Hasil Edit").strip()
    hook_sentence = str(data.get("hook_sentence") or "").strip()

    # Register with session gate to prevent concurrent session deletion
    allowed, err_msg = session_gate.register_editor_start(session_folder, clip_index)
    if not allowed:
        return jsonify({"error": err_msg or "Sesi sedang dalam proses penghapusan."}), 409

    # Per-clip locking for render execution
    clip_lock = get_clip_lock(session_folder, clip_index)
    acquired = clip_lock.acquire(timeout=30.0)
    if not acquired:
        session_gate.unregister_editor_done(session_folder, clip_index)
        return jsonify({"error": f"Klip #{clip_index} sedang diproses oleh permintaan lain. Silakan coba kembali."}), 409

    rev_id = f"{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    staged_out_filename = f".tmp_short_{clip_index:02d}_{rev_id}.mp4"
    staged_out_path = target_dir / staged_out_filename
    staged_vtt_path = target_dir / f".tmp_short_{clip_index:02d}_{rev_id}.vtt"
    final_filename = expected_filename
    final_out_path = target_dir / final_filename
    final_vtt_path = target_dir / f"short_{clip_index:02d}.vtt"

    backup_out_path = target_dir / f".bak_short_{clip_index:02d}_{rev_id}.mp4"
    backup_vtt_path = target_dir / f".bak_short_{clip_index:02d}_{rev_id}.vtt"

    preserve_backups = False

    try:
        # Load segments and untrusted_spans from session job JSON if available
        segments = []
        untrusted_spans = []
        if job_data:
            res_val = job_data.get("result")
            result_dict = res_val if isinstance(res_val, dict) else {}
            transcript_data = result_dict.get("transcript")
            if not isinstance(transcript_data, dict):
                transcript_data = {}
            segments = transcript_data.get("segments", [])
            untrusted_spans = transcript_data.get("untrusted_spans", [])

        # Override segments if custom subtitles/segments provided in request
        custom_segments = data.get("segments")
        if custom_segments is None:
            custom_segments = data.get("subtitles")
        if cut_ranges:
            # Cue timings from the editor refer to the previous render; with cuts the
            # subtitles must be rebuilt from word-level transcript timing instead.
            custom_segments = None
        if isinstance(custom_segments, list) and len(custom_segments) > 0:
            parsed_custom = []
            for seg in custom_segments:
                if isinstance(seg, dict) and "start" in seg and "end" in seg and "text" in seg:
                    try:
                        s_st = float(seg["start"])
                        s_et = float(seg["end"])
                        s_tx = str(seg["text"]).strip()
                        if s_et > s_st and s_tx:
                            # Auto-adjust if timestamps were sent relative to clip start
                            if s_et <= (effective_duration + 1.0) and start_time > 0 and s_st < start_time:
                                s_st += start_time
                                s_et += start_time
                            parsed_custom.append({
                                "start": s_st,
                                "end": s_et,
                                "text": s_tx,
                                "words": seg.get("words", []) if isinstance(seg.get("words"), list) else []
                            })
                    except (ValueError, TypeError):
                        continue
            if parsed_custom:
                segments = parsed_custom


        from shorts_generator.local.clipper import crop_clip_local
        crop_clip_local(
            source_path=source_path,
            start_time=start_time,
            end_time=effective_end_time,
            aspect_ratio=aspect_ratio,
            out_path=str(staged_out_path),
            segments=segments,
            burn_subtitles=burn_subtitles_flag,
            source_duration=source_duration,
            untrusted_spans=untrusted_spans,
            framing_mode=framing_mode,
            subtitle_style=subtitle_style,
            font_family=font_family,
            gaming_preset=gaming_preset,
            gaming_custom_box=gaming_custom_box,
            gaming_layout=gaming_layout,
            enable_sfx=bool(data.get("enable_sfx", True)),
            remove_silence=bool(data.get("remove_silence", False)),
            cut_ranges=cut_ranges or None,
        )

        # 5. Staging Verification (Finding A-05): Check decodable media and duration match
        verify_rendered_video(staged_out_path, expected_duration=rendered_duration, min_duration=0.4)

        has_new_vtt = staged_vtt_path.exists() and staged_vtt_path.stat().st_size > 0

        # Backup existing artifacts before promotion for transactional consistency (Finding A-03)
        has_old_out = final_out_path.exists()
        has_old_vtt = final_vtt_path.exists()
        if has_old_out:
            shutil.copy2(str(final_out_path), str(backup_out_path))
        if has_old_vtt:
            shutil.copy2(str(final_vtt_path), str(backup_vtt_path))

        # 2. Acquire session lock to read-modify-write metadata without lost updates (Finding A-02)
        session_lock = get_session_lock(session_folder)
        with session_lock:
            # Re-read the latest job JSON fresh inside the session lock
            job_file = latest_job_file(target_dir)
            tmp_meta = None

            updated_clip = {
                "title": title,
                "hook_sentence": hook_sentence,
                "start_time": start_time,
                "end_time": effective_end_time,
                "score": data.get("score"),
                "cut_ranges": [{"start": s, "end": e} for s, e in cut_ranges],
                "aspect_ratio": aspect_ratio,
                "framing_mode": framing_mode,
                "subtitle_style": subtitle_style,
                "font_family": font_family,
                "gaming_preset": gaming_preset,
                "gaming_layout": gaming_layout,
                "gaming_custom_box": gaming_custom_box,
                "clip_url": str(final_out_path),
                "web_url": f"/output/{session_folder}/{final_filename}?v={rev_id}",
                "vtt_url": f"/output/{session_folder}/short_{clip_index:02d}.vtt?v={rev_id}" if has_new_vtt else None,
                "filename": final_filename,
                "clip_index": clip_index,
                "folder_name": session_folder,
                "rev_id": rev_id,
                "burn_subtitles": burn_subtitles_flag and subtitle_style != "none",
                "motion_promoted": False,
            }

            if job_file:
                with open(job_file, "r", encoding="utf-8") as f:
                    jdata = json.load(f)
                res_val = jdata.get("result")
                result_dict = res_val if isinstance(res_val, dict) else {}
                shorts_list = result_dict.get("shorts", [])
                found = False
                for idx, s in enumerate(shorts_list):
                    s_idx = s.get("clip_index")
                    if s_idx is None:
                        s_idx = idx + 1
                    if s.get("filename") == final_filename or s_idx == clip_index:
                        shorts_list[idx] = {**s, **updated_clip}
                        found = True
                        break
                if not found:
                    shorts_list.append(updated_clip)
                jdata.setdefault("result", {})["shorts"] = shorts_list

                tmp_meta = job_file.with_name(f"{job_file.name}.tmp_{rev_id}")
                with open(tmp_meta, "w", encoding="utf-8") as f:
                    json.dump(jdata, f, indent=2)

            # Atomic promotion: replace video, replace/delete vtt, replace metadata
            promoted_video = False
            promoted_vtt = False
            unlinked_old_vtt = False

            try:
                os.replace(str(staged_out_path), str(final_out_path))
                promoted_video = True

                if has_new_vtt:
                    os.replace(str(staged_vtt_path), str(final_vtt_path))
                    promoted_vtt = True
                else:
                    # Finding A-06: if new revision has no subtitles, remove old stale VTT
                    # Note: Any failure to delete old VTT must abort transaction and rollback
                    if final_vtt_path.exists():
                        final_vtt_path.unlink()
                        unlinked_old_vtt = True

                if job_file and tmp_meta:
                    os.replace(str(tmp_meta), str(job_file))

            except Exception as commit_err:
                # Rollback on any failure during promotion (Finding A-03)
                restore_errors = []

                if promoted_video:
                    if has_old_out:
                        if backup_out_path.exists():
                            try:
                                os.replace(str(backup_out_path), str(final_out_path))
                            except Exception as r_err:
                                restore_errors.append(f"Gagal restore video lama: {r_err}")
                        else:
                            restore_errors.append("Backup video lama tidak ditemukan untuk restore.")
                    else:
                        # No old video existed initially: remove the promoted video!
                        try:
                            if final_out_path.exists():
                                final_out_path.unlink()
                        except Exception as r_err:
                            restore_errors.append(f"Gagal menghapus video baru yang belum terkomit: {r_err}")

                if promoted_vtt:
                    if has_old_vtt:
                        if backup_vtt_path.exists():
                            try:
                                os.replace(str(backup_vtt_path), str(final_vtt_path))
                            except Exception as r_err:
                                restore_errors.append(f"Gagal restore VTT lama: {r_err}")
                        else:
                            restore_errors.append("Backup VTT lama tidak ditemukan untuk restore.")
                    else:
                        # No old VTT existed initially: remove the promoted VTT!
                        try:
                            if final_vtt_path.exists():
                                final_vtt_path.unlink()
                        except Exception as r_err:
                            restore_errors.append(f"Gagal menghapus VTT baru yang belum terkomit: {r_err}")
                elif unlinked_old_vtt:
                    # Old VTT was unlinked, but metadata commit failed: restore old VTT!
                    if has_old_vtt:
                        if backup_vtt_path.exists():
                            try:
                                os.replace(str(backup_vtt_path), str(final_vtt_path))
                            except Exception as r_err:
                                restore_errors.append(f"Gagal restore VTT lama setelah unlinking: {r_err}")
                        else:
                            restore_errors.append("Backup VTT lama tidak ditemukan untuk restore setelah unlinking.")

                if tmp_meta and tmp_meta.exists():
                    try:
                        tmp_meta.unlink()
                    except Exception:
                        pass

                if restore_errors:
                    preserve_backups = True
                    raise RuntimeError(f"Gagal commit dan rollback mengalami error ({'; '.join(restore_errors)}). Backup dipertahankan untuk pemulihan: {commit_err}")

                # Rollback succeeded cleanly, any unused backups can be removed
                if backup_out_path.exists():
                    try:
                        backup_out_path.unlink()
                    except Exception:
                        pass
                if backup_vtt_path.exists():
                    try:
                        backup_vtt_path.unlink()
                    except Exception:
                        pass

                raise RuntimeError(f"Gagal mempublikasikan hasil render secara konsisten (rollback berhasil): {commit_err}")

        # Promotion completed successfully: clean up backup files
        if backup_out_path.exists():
            try:
                backup_out_path.unlink()
            except Exception:
                pass
        if backup_vtt_path.exists():
            try:
                backup_vtt_path.unlink()
            except Exception:
                pass
        nobgm_backup = target_dir / f".nobgm_short_{clip_index:02d}.mp4"
        if nobgm_backup.exists():
            try:
                nobgm_backup.unlink()
            except Exception:
                pass
        motion_dir = target_dir / "_motion"
        for stale_motion in (
            motion_dir / "base" / final_filename,
            motion_dir / f"{final_out_path.stem}_hook_fg.webm",
            motion_dir / f"{final_out_path.stem}_hook_fg.meta.json",
        ):
            if stale_motion.exists():
                try:
                    stale_motion.unlink()
                except Exception:
                    pass

        return jsonify({"success": True, "clip": updated_clip})

    except Exception as e:
        import traceback
        report_error_to_reef_flow(
            title=f"[Editor Error] Gagal merender klip #{clip_index}",
            description=f"Folder: {session_folder}\nClip Index: {clip_index}\nError: {e}\n\nStack Trace:\n{traceback.format_exc()}",
            priority="HIGH",
        )
        # Cleanup temporary files on failure
        if staged_out_path.exists():
            try:
                staged_out_path.unlink()
            except Exception:
                pass
        if staged_vtt_path.exists():
            try:
                staged_vtt_path.unlink()
            except Exception:
                pass
        if not preserve_backups:
            if backup_out_path.exists():
                try:
                    backup_out_path.unlink()
                except Exception:
                    pass
            if backup_vtt_path.exists():
                try:
                    backup_vtt_path.unlink()
                except Exception:
                    pass
        return jsonify({"error": f"Gagal merender klip: {e}"}), 500

    finally:
        try:
            clip_lock.release()
        finally:
            session_gate.unregister_editor_done(session_folder, clip_index)


@app.route("/api/report-error", methods=["POST"])
def api_report_error():
    """Client error reporting proxy to Reef Flow (avoids exposing API keys in frontend)."""
    data = request.get_json(silent=True) or {}
    title = str(data.get("title") or "Client Error").strip()
    description = str(data.get("description") or "").strip()
    priority = str(data.get("priority") or "HIGH").strip().upper()
    status = str(data.get("status") or "TODO").strip().upper()
    report_error_to_reef_flow(title=title, description=description, priority=priority, status=status)
    return jsonify({"status": "reported"}), 200


def _campaign_llm_config_snapshot() -> Dict[str, Any]:
    return {
        "llm_provider": cfg.LLM_PROVIDER,
        "gemini_model": cfg.GEMINI_MODEL,
        "openai_model": cfg.OPENAI_MODEL,
        "openai_base_url": cfg.OPENAI_BASE_URL,
        "gemini_api_key": cfg.GEMINI_API_KEY,
        "openai_api_key": cfg.OPENAI_API_KEY,
    }


_EMPTY_PUBLISH_STATS = {"total": 0, "draft": 0, "queued": 0, "published": 0, "failed": 0}
_EMPTY_SUBMISSION_STATS = {
    "submitted_count": 0,
    "total_views": 0,
    "estimated_payout_idr": 0,
    "paid_idr": 0,
    "pending_count": 0,
    "approved_count": 0,
    "paid_count": 0,
    "rejected_count": 0,
}


def _hydrate_campaign(
    item: Dict[str, Any],
    publish_stats_map: Optional[Dict[str, Dict[str, int]]] = None,
    submission_stats_map: Optional[Dict[str, Dict[str, int]]] = None,
) -> Dict[str, Any]:
    item.update(calculate_profitability_score(item))
    item["brief_readiness"] = compute_brief_readiness(item)
    cid = str(item.get("id") or "").strip()
    if cid:
        p_map = publish_stats_map if publish_stats_map is not None else clipper_store.get_campaign_publish_stats()
        s_map = submission_stats_map if submission_stats_map is not None else clipper_store.get_campaign_submission_stats()
        item["publish_stats"] = dict(p_map.get(cid, _EMPTY_PUBLISH_STATS))
        item["submission_stats"] = dict(s_map.get(cid, _EMPTY_SUBMISSION_STATS))
    return item


@app.route("/api/campaigns", methods=["GET"])
def api_list_campaigns():
    status = request.args.get("status")
    platform = request.args.get("platform")
    items = clipper_store.list_campaigns(status=status, platform=platform)
    stats_map = clipper_store.get_campaign_publish_stats()
    sub_stats_map = clipper_store.get_campaign_submission_stats()
    for item in items:
        _hydrate_campaign(item, publish_stats_map=stats_map, submission_stats_map=sub_stats_map)
    items.sort(key=lambda c: (c.get("profit_score", 0), c.get("updated_at") or ""), reverse=True)
    return jsonify({"campaigns": items, "total": len(items)})


@app.route("/api/campaigns/parse", methods=["POST"])
def api_parse_campaign():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    raw_text = str(data.get("raw_text") or "")
    image_base64 = data.get("image_base64")
    if image_base64 is not None and not isinstance(image_base64, str):
        return jsonify({"error": "Nilai 'image_base64' harus berupa teks base64."}), 400
    platform_hint = str(data.get("platform_hint") or "")
    config_snapshot = _campaign_llm_config_snapshot()

    try:
        parsed = parse_campaign_brief(
            raw_text=raw_text,
            image_b64=image_base64,
            platform_hint=platform_hint,
            config=config_snapshot,
        )
    except (ValueError, RuntimeError) as exc:
        return jsonify({"error": str(exc)}), 400

    if bool(data.get("save")):
        saved = clipper_store.upsert_campaign(parsed)
        return jsonify({"campaign": _hydrate_campaign(saved), "saved": True})
    return jsonify({"campaign": _hydrate_campaign(parsed), "saved": False})


@app.route("/api/campaigns", methods=["POST"])
def api_create_campaign():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    title = str(data.get("title") or "").strip()
    if not title:
        return jsonify({"error": "Judul campaign wajib diisi."}), 400

    scored_payload = {**data, **calculate_profitability_score(data)}
    saved = clipper_store.upsert_campaign(scored_payload)
    return jsonify({"campaign": _hydrate_campaign(saved)}), 201


@app.route("/api/campaigns/<campaign_id>", methods=["PUT"])
def api_update_campaign(campaign_id: str):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    existing = clipper_store.get_campaign(campaign_id)
    if not existing:
        return jsonify({"error": "Campaign tidak ditemukan."}), 404

    merged = {**existing, **data}
    if not str(merged.get("title") or "").strip():
        return jsonify({"error": "Judul campaign tidak boleh kosong."}), 400
    if "remaining_budget_pct" in data and "budget_pct_known" not in data:
        raw_rem = data.get("remaining_budget_pct")
        merged["budget_pct_known"] = raw_rem is not None and str(raw_rem).strip() != ""

    if "remaining_budget_pct" in data:
        old_known = bool(existing.get("budget_pct_known", True))
        old_pct = float(existing.get("remaining_budget_pct") or 100.0)
        new_known = bool(merged.get("budget_pct_known", True))
        try:
            new_pct = float(merged.get("remaining_budget_pct") or 0.0)
        except (TypeError, ValueError):
            new_pct = old_pct
        if old_known and new_known and abs(new_pct - old_pct) >= 0.01:
            merged["prev_budget_pct"] = old_pct
            merged["prev_budget_at"] = existing.get("updated_at") or existing.get("created_at")

    merged["updated_at"] = clipper_store._utc_now_iso()
    score_info = calculate_profitability_score(merged)
    patch_payload = {**data, **score_info}
    if "budget_pct_known" in merged:
        patch_payload["budget_pct_known"] = merged["budget_pct_known"]
    updated = clipper_store.update_campaign(campaign_id, patch_payload)
    if not updated:
        return jsonify({"error": "Campaign tidak ditemukan."}), 404
    return jsonify({"campaign": _hydrate_campaign(updated)})


@app.route("/api/campaigns/<campaign_id>/enrich-brief", methods=["POST"])
def api_enrich_campaign_brief(campaign_id: str):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    raw_text = str(data.get("raw_text") or "")
    image_base64 = data.get("image_base64")
    if image_base64 is not None and not isinstance(image_base64, str):
        return jsonify({"error": "Nilai 'image_base64' harus berupa teks base64."}), 400
    discord_url = data.get("discord_url")
    if discord_url is not None and not isinstance(discord_url, str):
        return jsonify({"error": "Nilai 'discord_url' harus berupa teks URL."}), 400

    try:
        result = enrich_campaign_brief(
            campaign_id=campaign_id,
            raw_text=raw_text,
            image_b64=image_base64,
            discord_url=discord_url,
            config=_campaign_llm_config_snapshot(),
        )
    except (ValueError, RuntimeError) as exc:
        msg = str(exc)
        status_code = 404 if "tidak ditemukan" in msg.lower() else 400
        return jsonify({"error": msg}), status_code
    if isinstance(result.get("campaign"), dict):
        _hydrate_campaign(result["campaign"])
    return jsonify(result)


@app.route("/api/campaigns/<campaign_id>", methods=["DELETE"])
def api_delete_campaign(campaign_id: str):
    deleted = clipper_store.delete_campaign(campaign_id)
    if not deleted:
        return jsonify({"error": "Campaign tidak ditemukan."}), 404
    return jsonify({"success": True, "deleted_id": campaign_id})


@app.route("/api/campaigns/<campaign_id>/submissions", methods=["GET"])
def api_list_campaign_submissions(campaign_id: str):
    campaign = clipper_store.get_campaign(campaign_id)
    if not campaign:
        return jsonify({"error": "Campaign tidak ditemukan."}), 404
    items = clipper_store.list_campaign_submissions(campaign_id=campaign_id)
    return jsonify({
        "submissions": items,
        "total": len(items),
        "campaign": _hydrate_campaign(campaign),
    })


@app.route("/api/campaigns/<campaign_id>/submissions", methods=["POST"])
def api_create_campaign_submission(campaign_id: str):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    raw_url = str(data.get("post_url") or "").strip()
    if raw_url and not sanitize_http_url(raw_url):
        return jsonify({"error": "URL postingan harus diawali http:// atau https://."}), 400

    raw_status = data.get("payout_status")
    if raw_status is not None and str(raw_status).strip().lower() not in clipper_store.VALID_PAYOUT_STATUSES:
        return jsonify({"error": "payout_status tidak valid (pilih: pending, approved, paid, rejected)."}), 400

    if not raw_url and not str(data.get("clip_title") or "").strip():
        return jsonify({"error": "Isi minimal link postingan atau judul klip."}), 400

    try:
        created = clipper_store.create_campaign_submission(campaign_id, data)
    except LookupError as exc:
        return jsonify({"error": str(exc)}), 404
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    campaign = clipper_store.get_campaign(campaign_id)
    return jsonify({
        "submission": created,
        "campaign": _hydrate_campaign(campaign) if campaign else None,
    }), 201


@app.route("/api/submissions/<submission_id>", methods=["PUT"])
def api_update_campaign_submission(submission_id: str):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    if "post_url" in data:
        raw_url = str(data.get("post_url") or "").strip()
        if raw_url and not sanitize_http_url(raw_url):
            return jsonify({"error": "URL postingan harus diawali http:// atau https://."}), 400

    if "payout_status" in data and data.get("payout_status") is not None:
        if str(data.get("payout_status")).strip().lower() not in clipper_store.VALID_PAYOUT_STATUSES:
            return jsonify({"error": "payout_status tidak valid (pilih: pending, approved, paid, rejected)."}), 400

    updated = clipper_store.update_campaign_submission(submission_id, data)
    if not updated:
        return jsonify({"error": "Submission tidak ditemukan."}), 404
    campaign = clipper_store.get_campaign(updated["campaign_id"])
    return jsonify({
        "submission": updated,
        "campaign": _hydrate_campaign(campaign) if campaign else None,
    })


@app.route("/api/submissions/<submission_id>", methods=["DELETE"])
def api_delete_campaign_submission(submission_id: str):
    existing = clipper_store.get_campaign_submission(submission_id)
    if not existing:
        return jsonify({"error": "Submission tidak ditemukan."}), 404
    clipper_store.delete_campaign_submission(submission_id)
    campaign = clipper_store.get_campaign(existing["campaign_id"])
    return jsonify({
        "success": True,
        "deleted_id": submission_id,
        "campaign": _hydrate_campaign(campaign) if campaign else None,
    })


@app.route("/api/campaigns/sync/status", methods=["GET"])
def api_campaign_sync_status():
    return jsonify(get_sync_status())


@app.route("/api/campaigns/sync/cancel-login", methods=["POST"])
def api_campaign_sync_cancel_login():
    return jsonify(cancel_login_browser())


@app.route("/api/campaigns/sync/login", methods=["POST"])
def api_campaign_sync_login():
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400
    platform = str(data.get("platform") or "").strip()
    target_url = data.get("url")
    if target_url is not None and not isinstance(target_url, str):
        return jsonify({"error": "Nilai 'url' harus berupa teks URL."}), 400
    try:
        result = open_login_browser(platform=platform, target_url=target_url)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    return jsonify(result)


@app.route("/api/campaigns/sync", methods=["POST"])
def api_campaign_sync_run():
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400
    platform = str(data.get("platform") or "").strip()
    target_url = data.get("url")
    if target_url is not None and not isinstance(target_url, str):
        return jsonify({"error": "Nilai 'url' harus berupa teks URL."}), 400
    try:
        max_items = int(data.get("max_items", 100))
    except (TypeError, ValueError):
        return jsonify({"error": "Nilai 'max_items' harus berupa angka bulat."}), 400

    try:
        result = sync_campaigns_from_platform(
            platform=platform,
            target_url=target_url,
            config=_campaign_llm_config_snapshot(),
            max_items=max_items,
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    if isinstance(result.get("campaigns"), list):
        p_map = clipper_store.get_campaign_publish_stats()
        s_map = clipper_store.get_campaign_submission_stats()
        for item in result["campaigns"]:
            if isinstance(item, dict):
                _hydrate_campaign(item, publish_stats_map=p_map, submission_stats_map=s_map)
    return jsonify(result)


def _validate_session_dir(session_folder: str) -> Tuple[Optional[Path], Optional[str]]:
    folder = str(session_folder or "").strip()
    if not folder or ".." in folder or "/" in folder or "\\" in folder:
        return None, "session_folder tidak valid."
    target_dir = (OUTPUT_DIR / folder).resolve()
    try:
        target_dir.relative_to(OUTPUT_DIR.resolve())
    except ValueError:
        return None, "Folder sesi tidak ditemukan atau akses ditolak."
    if not target_dir.is_dir() or target_dir == OUTPUT_DIR.resolve():
        return None, "Folder sesi tidak ditemukan."
    return target_dir, None


def _parse_positive_clip_index(raw_idx: Any) -> Tuple[Optional[int], Optional[str]]:
    if raw_idx is None or isinstance(raw_idx, bool):
        return None, "clip_index wajib berupa bilangan bulat positif."
    if isinstance(raw_idx, int):
        val = raw_idx
    elif isinstance(raw_idx, float) and raw_idx.is_integer():
        val = int(raw_idx)
    elif isinstance(raw_idx, str) and raw_idx.strip().isdigit():
        val = int(raw_idx.strip())
    else:
        return None, "clip_index wajib berupa bilangan bulat positif."
    if val < 1:
        return None, "clip_index harus >= 1."
    return val, None


def _read_session_clip_context(target_dir: Path, clip_index: int) -> Tuple[Optional[str], str]:
    campaign_id: Optional[str] = None
    clip_title = ""

    analysis_path = target_dir / ANALYSIS_FILENAME
    if analysis_path.is_file():
        try:
            doc = json.loads(analysis_path.read_text(encoding="utf-8"))
            if isinstance(doc, dict) and isinstance(doc.get("campaign_id"), str) and doc["campaign_id"].strip():
                campaign_id = doc["campaign_id"].strip()
        except Exception:
            pass

    for job_file in sorted(target_dir.glob("job_*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            jdoc = json.loads(job_file.read_text(encoding="utf-8"))
            if not isinstance(jdoc, dict):
                continue
            if not campaign_id and isinstance(jdoc.get("campaign_id"), str) and jdoc["campaign_id"].strip():
                campaign_id = jdoc["campaign_id"].strip()
            shorts = ((jdoc.get("result") or {}).get("shorts") or []) if isinstance(jdoc.get("result"), dict) else []
            for idx, item in enumerate(shorts, start=1):
                if not isinstance(item, dict):
                    continue
                item_idx = item.get("clip_index") if isinstance(item.get("clip_index"), int) else idx
                if item_idx == clip_index:
                    clip_title = str(item.get("title") or "").strip()
                    break
            if clip_title:
                break
        except Exception:
            continue

    return campaign_id, clip_title


@app.route("/api/clips/audit", methods=["POST"])
def api_audit_clip():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    session_folder = str(data.get("session_folder") or "").strip()
    target_dir, folder_err = _validate_session_dir(session_folder)
    if folder_err or target_dir is None:
        return jsonify({"error": folder_err or "Folder sesi tidak valid."}), 400

    clip_index, idx_err = _parse_positive_clip_index(data.get("clip_index"))
    if idx_err or clip_index is None:
        return jsonify({"error": idx_err or "clip_index tidak valid."}), 400

    mp4_path = target_dir / f"short_{clip_index:02d}.mp4"
    if not mp4_path.is_file():
        return jsonify({"error": f"File klip short_{clip_index:02d}.mp4 tidak ditemukan."}), 404

    vtt_path = target_dir / f"short_{clip_index:02d}.vtt"
    session_campaign_id, clip_title = _read_session_clip_context(target_dir, clip_index)

    req_campaign_id = data.get("campaign_id")
    if req_campaign_id is not None and not isinstance(req_campaign_id, str):
        return jsonify({"error": "campaign_id harus berupa teks."}), 400
    resolved_campaign_id = (req_campaign_id.strip() if isinstance(req_campaign_id, str) and req_campaign_id.strip() else None) or session_campaign_id
    campaign = clipper_store.get_campaign(resolved_campaign_id) if resolved_campaign_id else None

    caption = str(data.get("caption") or "")
    raw_tags = data.get("hashtags")
    hashtags = raw_tags if isinstance(raw_tags, list) else []
    run_ai = bool(data.get("run_ai", True))

    config_snapshot = {
        "llm_provider": cfg.LLM_PROVIDER,
        "gemini_model": cfg.GEMINI_MODEL,
        "openai_model": cfg.OPENAI_MODEL,
        "openai_base_url": cfg.OPENAI_BASE_URL,
        "gemini_api_key": cfg.GEMINI_API_KEY,
        "openai_api_key": cfg.OPENAI_API_KEY,
    }

    try:
        audit = audit_clip_for_publish(
            video_path=mp4_path,
            vtt_path=vtt_path if vtt_path.is_file() else None,
            campaign=campaign,
            caption=caption,
            hashtags=hashtags,
            clip_title=str(data.get("title") or clip_title),
            run_ai=run_ai,
            config=config_snapshot,
        )
    except Exception as exc:
        return jsonify({"error": f"Gagal mengaudit klip: {exc}"}), 500

    platform = str(data.get("platform") or "tiktok").strip().lower()
    if bool(data.get("save_draft", True)):
        clipper_store.upsert_publish_record({
            "session_folder": session_folder,
            "clip_index": clip_index,
            "campaign_id": resolved_campaign_id,
            "platform": platform,
            "caption": caption,
            "hashtags": hashtags,
            "audit_result": audit,
        })

    return jsonify({
        "audit": audit,
        "campaign": campaign,
        "campaign_id": resolved_campaign_id,
    })


@app.route("/api/bgm", methods=["GET"])
def api_list_bgm():
    BGM_DIR.mkdir(parents=True, exist_ok=True)
    tracks = list_bgm_files(BGM_DIR)
    return jsonify({"tracks": tracks, "total": len(tracks)})


@app.route("/api/bgm/<path:filename>", methods=["GET"])
def api_serve_bgm(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        return jsonify({"error": "Nama file BGM tidak valid."}), 400
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_BGM_EXTENSIONS:
        return jsonify({"error": "Format audio BGM tidak didukung."}), 403
    return send_from_directory(str(BGM_DIR), filename, conditional=True)


@app.route("/api/bgm/upload", methods=["POST"])
def api_upload_bgm():
    BGM_DIR.mkdir(parents=True, exist_ok=True)
    if "bgm_file" not in request.files:
        return jsonify({"error": "File BGM wajib diunggah (field: 'bgm_file')."}), 400

    uploaded = request.files["bgm_file"]
    if not uploaded.filename:
        return jsonify({"error": "Nama file BGM kosong."}), 400

    original_filename = secure_filename(uploaded.filename)
    ext = Path(original_filename).suffix.lower()
    if ext not in ALLOWED_BGM_EXTENSIONS:
        return jsonify({"error": f"Ekstensi '{ext}' tidak didukung. Gunakan MP3, WAV, M4A, AAC, OGG, atau FLAC."}), 400

    clean_stem = re.sub(r"[^a-zA-Z0-9_-]", "_", Path(original_filename).stem)[:48] or "bgm_track"
    unique_filename = f"{clean_stem}_{uuid.uuid4().hex[:6]}{ext}"
    dest_path = BGM_DIR / unique_filename

    try:
        uploaded.save(str(dest_path))
        size_bytes = dest_path.stat().st_size
        if size_bytes <= 0 or size_bytes > 30 * 1024 * 1024:
            dest_path.unlink(missing_ok=True)
            return jsonify({"error": "Ukuran file BGM harus antara 1 byte hingga 30MB."}), 400

        return jsonify({
            "success": True,
            "track": {
                "filename": unique_filename,
                "name": clean_stem.replace("_", " ").replace("-", " ").strip() or unique_filename,
                "size_bytes": size_bytes,
                "url": f"/api/bgm/{unique_filename}",
            },
        }), 201
    except Exception as exc:
        dest_path.unlink(missing_ok=True)
        return jsonify({"error": f"Gagal menyimpan file BGM: {exc}"}), 500


@app.route("/api/bgm/<path:filename>", methods=["DELETE"])
def api_delete_bgm(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        return jsonify({"error": "Nama file BGM tidak valid."}), 400
    target = (BGM_DIR / filename).resolve()
    try:
        target.relative_to(BGM_DIR.resolve())
    except ValueError:
        return jsonify({"error": "Akses file BGM ditolak."}), 403
    if not target.is_file():
        return jsonify({"error": "File BGM tidak ditemukan."}), 404
    target.unlink()
    return jsonify({"success": True, "deleted_filename": filename})


@app.route("/api/clips/mix-bgm", methods=["POST"])
def api_mix_clip_bgm():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    session_folder = str(data.get("session_folder") or "").strip()
    target_dir, folder_err = _validate_session_dir(session_folder)
    if folder_err or target_dir is None:
        return jsonify({"error": folder_err or "Folder sesi tidak valid."}), 400

    clip_index, idx_err = _parse_positive_clip_index(data.get("clip_index"))
    if idx_err or clip_index is None:
        return jsonify({"error": idx_err or "clip_index tidak valid."}), 400

    mp4_path = target_dir / f"short_{clip_index:02d}.mp4"
    if not mp4_path.is_file():
        return jsonify({"error": f"File klip short_{clip_index:02d}.mp4 tidak ditemukan."}), 404

    raw_bgm = data.get("bgm_filename")
    bgm_filename = str(raw_bgm).strip() if isinstance(raw_bgm, str) and raw_bgm.strip() else None

    raw_vol = data.get("bgm_volume", 0.15)
    if isinstance(raw_vol, bool):
        return jsonify({"error": "bgm_volume harus berupa angka 0.01 sampai 1.0."}), 400
    try:
        bgm_volume = min(1.0, max(0.01, float(raw_vol)))
    except (TypeError, ValueError):
        return jsonify({"error": "bgm_volume harus berupa angka 0.01 sampai 1.0."}), 400

    bgm_path: Optional[Path] = None
    if bgm_filename is not None:
        if "/" in bgm_filename or "\\" in bgm_filename or ".." in bgm_filename:
            return jsonify({"error": "Nama file BGM tidak valid."}), 400
        bgm_path = (BGM_DIR / bgm_filename).resolve()
        try:
            bgm_path.relative_to(BGM_DIR.resolve())
        except ValueError:
            return jsonify({"error": "Akses file BGM ditolak."}), 403
        if not bgm_path.is_file() or bgm_path.suffix.lower() not in ALLOWED_BGM_EXTENSIONS:
            return jsonify({"error": "File BGM tidak ditemukan atau format tidak didukung."}), 404

    allowed, err_msg = session_gate.register_editor_start(session_folder, clip_index)
    if not allowed:
        return jsonify({"error": err_msg or "Sesi sedang dalam proses penghapusan."}), 409

    clip_lock = get_clip_lock(session_folder, clip_index)
    if not clip_lock.acquire(timeout=30.0):
        session_gate.unregister_editor_done(session_folder, clip_index)
        return jsonify({"error": f"Klip #{clip_index} sedang diproses permintaan lain."}), 409

    nobgm_backup = target_dir / f".nobgm_short_{clip_index:02d}.mp4"
    staged_path = target_dir / f".tmp_bgm_short_{clip_index:02d}_{uuid.uuid4().hex[:6]}.mp4"

    try:
        if bgm_path is None:
            if nobgm_backup.is_file():
                shutil.copy2(str(nobgm_backup), str(staged_path))
                os.replace(str(staged_path), str(mp4_path))
                nobgm_backup.unlink(missing_ok=True)
        else:
            # Keep the original voice-only clip so re-mixing never layers BGM twice.
            if not nobgm_backup.is_file():
                shutil.copy2(str(mp4_path), str(nobgm_backup))
            mix_bgm_to_video(
                in_video_path=str(nobgm_backup),
                out_video_path=str(staged_path),
                bgm_path=str(bgm_path),
                bgm_volume=bgm_volume,
            )
            os.replace(str(staged_path), str(mp4_path))

        rev_id = f"{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
        web_url = f"/output/{session_folder}/short_{clip_index:02d}.mp4?v={rev_id}"
        platform = str(data.get("platform") or "tiktok").strip().lower()
        draft = clipper_store.upsert_publish_record({
            "session_folder": session_folder,
            "clip_index": clip_index,
            "platform": platform,
            "bgm_filename": bgm_filename,
            "bgm_volume": round(bgm_volume, 2),
        })

        return jsonify({
            "success": True,
            "web_url": web_url,
            "rev_id": rev_id,
            "size_bytes": mp4_path.stat().st_size,
            "bgm_filename": bgm_filename,
            "bgm_volume": round(bgm_volume, 2),
            "draft": draft,
        })
    except Exception as exc:
        staged_path.unlink(missing_ok=True)
        return jsonify({"error": f"Gagal memproses BGM klip: {exc}"}), 500
    finally:
        try:
            clip_lock.release()
        finally:
            session_gate.unregister_editor_done(session_folder, clip_index)


@app.route("/api/publish-drafts/<session_folder>/<int:clip_index>", methods=["GET"])
def api_get_publish_draft(session_folder: str, clip_index: int):
    target_dir, folder_err = _validate_session_dir(session_folder)
    if folder_err or target_dir is None:
        return jsonify({"error": folder_err or "Folder sesi tidak valid."}), 400
    if clip_index < 1:
        return jsonify({"error": "clip_index harus >= 1."}), 400

    platform = str(request.args.get("platform") or "tiktok").strip().lower()
    draft = clipper_store.get_publish_record(session_folder, clip_index, platform=platform)
    session_campaign_id, _ = _read_session_clip_context(target_dir, clip_index)
    resolved_campaign_id = (draft.get("campaign_id") if draft else None) or session_campaign_id
    campaign = clipper_store.get_campaign(resolved_campaign_id) if resolved_campaign_id else None

    if not draft:
        draft = {
            "id": None,
            "session_folder": session_folder,
            "clip_index": clip_index,
            "campaign_id": resolved_campaign_id,
            "account_id": None,
            "platform": platform if platform in clipper_store.VALID_PUBLISH_PLATFORMS else "tiktok",
            "caption": "",
            "hashtags": list(campaign["required_hashtags"]) if campaign else [],
            "bgm_filename": None,
            "bgm_volume": 0.15,
            "audit_result": {},
            "publish_status": "draft",
            "remote_publish_id": None,
            "published_at": None,
        }

    return jsonify({
        "draft": draft,
        "campaign": campaign,
    })


@app.route("/api/publish-drafts/<session_folder>/<int:clip_index>", methods=["PUT"])
def api_save_publish_draft(session_folder: str, clip_index: int):
    target_dir, folder_err = _validate_session_dir(session_folder)
    if folder_err or target_dir is None:
        return jsonify({"error": folder_err or "Folder sesi tidak valid."}), 400
    if clip_index < 1:
        return jsonify({"error": "clip_index harus >= 1."}), 400

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    payload = {
        **data,
        "session_folder": session_folder,
        "clip_index": clip_index,
    }
    try:
        saved = clipper_store.upsert_publish_record(payload)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    campaign = clipper_store.get_campaign(saved["campaign_id"]) if saved.get("campaign_id") else None
    return jsonify({"draft": saved, "campaign": campaign})


@app.route("/api/publish-records", methods=["GET"])
def api_list_publish_records():
    session_folder = str(request.args.get("session_folder") or "").strip() or None
    records = clipper_store.list_publish_records(session_folder=session_folder)
    return jsonify({"records": records, "total": len(records)})


def _render_oauth_callback_page(
    ok: bool,
    title: str,
    message: str,
    account: Optional[Dict[str, Any]] = None,
    event_type: str = "tiktok-oauth-result",
) -> Response:
    import html as _html

    safe_title = _html.escape(title)
    safe_msg = _html.escape(message)
    payload_json = json.dumps(
        {"type": event_type, "success": ok, "message": message, "account": account},
        ensure_ascii=False,
    ).replace("</", "<\\/")
    accent = "#34d399" if ok else "#fb7185"
    body = f"""<!doctype html>
<html lang="id"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{safe_title}</title>
<style>
  body {{ margin:0; min-height:100dvh; display:grid; place-items:center; background:#09090b; color:#f4f4f5;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; padding:24px; }}
  .box {{ max-width:420px; width:100%; background:#12121a; border:1px solid rgba(255,255,255,0.12);
    border-radius:16px; padding:20px; text-align:center; }}
  h1 {{ margin:0 0 8px; font-size:18px; color:{accent}; }}
  p {{ margin:0 0 16px; font-size:13px; color:#d4d4d8; line-height:1.5; }}
  button {{ min-height:44px; padding:0 18px; border-radius:10px; border:1px solid rgba(255,255,255,0.14);
    background:#27272a; color:#fff; font-weight:600; cursor:pointer; }}
</style></head>
<body><main class="box">
  <h1>{safe_title}</h1>
  <p>{safe_msg}</p>
  <button type="button" onclick="window.close()">Tutup Tab</button>
</main>
<script>
  (function() {{
    var data = {payload_json};
    try {{
      if (window.opener && !window.opener.closed) {{
        window.opener.postMessage(data, "*");
      }}
    }} catch (e) {{}}
    if (data.success) {{
      setTimeout(function() {{ try {{ window.close(); }} catch (e) {{}} }}, 1400);
    }}
  }})();
</script></body></html>"""
    return Response(body, status=200 if ok else 400, mimetype="text/html")


@app.route("/api/tunnel/status", methods=["GET"])
def api_tunnel_status():
    return jsonify(tunnel_manager.status())


@app.route("/api/tunnel/start", methods=["POST"])
def api_tunnel_start():
    data = request.get_json(silent=True) or {}
    port = data.get("port")
    try:
        status = tunnel_manager.start(port=int(port) if port else getattr(cfg, "PORT", 5001))
        return jsonify(status)
    except FileNotFoundError as exc:
        return jsonify({"error": str(exc)}), 404
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@app.route("/api/tunnel/stop", methods=["POST"])
def api_tunnel_stop():
    return jsonify(tunnel_manager.stop())


@app.route("/api/social/accounts", methods=["GET"])
def api_list_social_accounts():
    platform = request.args.get("platform")
    accounts = clipper_store.list_social_accounts(platform=platform, include_tokens=False)
    return jsonify({"accounts": accounts, "total": len(accounts)})


@app.route("/api/social/accounts/<account_id>", methods=["PUT"])
def api_update_social_account(account_id: str):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400
    patch: Dict[str, Any] = {}
    for key in ("label", "niche", "is_default"):
        if key in data:
            patch[key] = data[key]
    if not patch:
        return jsonify({"error": "Tidak ada field yang diperbarui."}), 400
    updated = clipper_store.update_social_account(account_id, patch, include_tokens=False)
    if not updated:
        return jsonify({"error": "Akun medsos tidak ditemukan."}), 404
    return jsonify({"account": updated})


@app.route("/api/social/accounts/<account_id>", methods=["DELETE"])
def api_delete_social_account(account_id: str):
    deleted = clipper_store.delete_social_account(account_id)
    if not deleted:
        return jsonify({"error": "Akun medsos tidak ditemukan."}), 404
    return jsonify({"deleted": True, "id": account_id})


@app.route("/api/social/accounts/<account_id>/refresh", methods=["POST"])
def api_refresh_social_account(account_id: str):
    existing = clipper_store.get_social_account(account_id, include_tokens=False)
    if not existing:
        return jsonify({"error": "Akun medsos tidak ditemukan."}), 404
    try:
        if existing.get("platform") == "youtube":
            refreshed = refresh_youtube_token(account_id)
        else:
            refreshed = refresh_tiktok_token(account_id)
        sanitized = clipper_store.get_social_account(refreshed["id"], include_tokens=False)
        return jsonify({"account": sanitized})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@app.route("/api/social/accounts/<account_id>/sync", methods=["POST"])
def api_sync_social_account(account_id: str):
    try:
        updated = sync_social_account_profile(account_id)
        return jsonify({"account": updated})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@app.route("/api/social/oauth/status/<state>", methods=["GET"])
def api_social_oauth_status(state: str):
    return jsonify(get_oauth_status(state))


@app.route("/api/social/youtube/auth-url", methods=["POST"])
def api_youtube_auth_url():
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400
    try:
        local_base = request.host_url.rstrip("/") if request.host_url else None
        result = start_youtube_oauth(
            redirect_uri=str(data.get("redirect_uri") or "").strip() or None,
            label=str(data.get("label") or ""),
            niche=str(data.get("niche") or ""),
            local_base_url=local_base,
        )
        return jsonify(result)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@app.route("/api/social/youtube/callback", methods=["GET"])
def api_youtube_oauth_callback():
    code = str(request.args.get("code") or "").strip()
    state = str(request.args.get("state") or "").strip()
    error = str(request.args.get("error") or "").strip() or None
    error_desc = str(request.args.get("error_description") or "").strip() or None
    try:
        account = complete_youtube_oauth(
            code=code,
            state=state,
            error=error,
            error_description=error_desc,
        )
        return _render_oauth_callback_page(
            ok=True,
            title="Channel YouTube Terhubung",
            message=f"Channel {account.get('label') or account.get('username')} berhasil disimpan. Kembali ke Reef Clipper Studio.",
            account=account,
            event_type="youtube-oauth-result",
        )
    except (ValueError, RuntimeError) as exc:
        return _render_oauth_callback_page(
            ok=False,
            title="Koneksi YouTube Gagal",
            message=str(exc),
            event_type="youtube-oauth-result",
        )


@app.route("/api/social/tiktok/auth-url", methods=["POST"])
def api_tiktok_auth_url():
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400
    try:
        result = start_tiktok_oauth(
            redirect_uri=str(data.get("redirect_uri") or "").strip() or None,
            label=str(data.get("label") or ""),
            niche=str(data.get("niche") or ""),
            auto_tunnel=bool(data.get("auto_tunnel", True)),
            port=getattr(cfg, "PORT", 5001),
        )
        return jsonify(result)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except FileNotFoundError as exc:
        return jsonify({"error": str(exc)}), 404
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@app.route("/api/social/tiktok/callback", methods=["GET"])
def api_tiktok_oauth_callback():
    code = str(request.args.get("code") or "").strip()
    state = str(request.args.get("state") or "").strip()
    error = str(request.args.get("error") or "").strip() or None
    error_desc = str(request.args.get("error_description") or "").strip() or None
    try:
        account = complete_tiktok_oauth(
            code=code,
            state=state,
            error=error,
            error_description=error_desc,
        )
        return _render_oauth_callback_page(
            ok=True,
            title="Akun TikTok Terhubung",
            message=f"Akun {account.get('label') or account.get('username')} berhasil disimpan. Kembali ke Reef Clipper Studio.",
            account=account,
        )
    except (ValueError, RuntimeError) as exc:
        return _render_oauth_callback_page(
            ok=False,
            title="Koneksi TikTok Gagal",
            message=str(exc),
        )


@app.route("/api/publish/tiktok-draft", methods=["POST"])
def api_publish_tiktok_draft():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    session_folder = str(data.get("session_folder") or "").strip()
    target_dir, folder_err = _validate_session_dir(session_folder)
    if folder_err or target_dir is None:
        return jsonify({"error": folder_err or "Folder sesi tidak valid."}), 400

    clip_index, idx_err = _parse_positive_clip_index(data.get("clip_index"))
    if idx_err or clip_index is None:
        return jsonify({"error": idx_err or "clip_index tidak valid."}), 400

    mp4_path = target_dir / f"short_{clip_index:02d}.mp4"
    if not mp4_path.is_file():
        return jsonify({"error": f"File klip short_{clip_index:02d}.mp4 tidak ditemukan."}), 404

    account_id = str(data.get("account_id") or "").strip() or None
    campaign_id = str(data.get("campaign_id") or "").strip() or None
    caption = str(data.get("caption") or "")
    raw_tags = data.get("hashtags")
    hashtags = raw_tags if isinstance(raw_tags, list) else []

    try:
        result = publish_video_to_tiktok_inbox(
            video_path=mp4_path,
            account_id=account_id,
        )
    except (ValueError, FileNotFoundError) as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        clipper_store.upsert_publish_record({
            "session_folder": session_folder,
            "clip_index": clip_index,
            "campaign_id": campaign_id,
            "account_id": account_id,
            "platform": "tiktok",
            "caption": caption,
            "hashtags": hashtags,
            "publish_status": "failed",
        })
        return jsonify({"error": str(exc)}), 502

    saved_draft = clipper_store.upsert_publish_record({
        "session_folder": session_folder,
        "clip_index": clip_index,
        "campaign_id": campaign_id,
        "account_id": result["account_id"],
        "platform": "tiktok",
        "caption": caption,
        "hashtags": hashtags,
        "publish_status": "published",
        "remote_publish_id": result["publish_id"],
        "published_at": datetime.now().astimezone().isoformat(),
    })
    return jsonify({"success": True, **result, "draft": saved_draft})


@app.route("/api/publish/youtube", methods=["POST"])
def api_publish_youtube_short():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    session_folder = str(data.get("session_folder") or "").strip()
    target_dir, folder_err = _validate_session_dir(session_folder)
    if folder_err or target_dir is None:
        return jsonify({"error": folder_err or "Folder sesi tidak valid."}), 400

    clip_index, idx_err = _parse_positive_clip_index(data.get("clip_index"))
    if idx_err or clip_index is None:
        return jsonify({"error": idx_err or "clip_index tidak valid."}), 400

    mp4_path = target_dir / f"short_{clip_index:02d}.mp4"
    if not mp4_path.is_file():
        return jsonify({"error": f"File klip short_{clip_index:02d}.mp4 tidak ditemukan."}), 404

    _, session_title = _read_session_clip_context(target_dir, clip_index)
    account_id = str(data.get("account_id") or "").strip() or None
    campaign_id = str(data.get("campaign_id") or "").strip() or None
    title = str(data.get("title") or session_title or f"Klip #{clip_index}").strip()
    caption = str(data.get("caption") or "")
    privacy_status = str(data.get("privacy_status") or "private").strip().lower()
    raw_tags = data.get("hashtags")
    hashtags = [str(t) for t in raw_tags] if isinstance(raw_tags, list) else []

    try:
        result = publish_video_to_youtube_shorts(
            video_path=mp4_path,
            title=title,
            description=caption,
            hashtags=hashtags,
            privacy_status=privacy_status,
            account_id=account_id,
        )
    except (ValueError, FileNotFoundError) as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        clipper_store.upsert_publish_record({
            "session_folder": session_folder,
            "clip_index": clip_index,
            "campaign_id": campaign_id,
            "account_id": account_id,
            "platform": "youtube",
            "caption": caption,
            "hashtags": hashtags,
            "publish_status": "failed",
        })
        return jsonify({"error": str(exc)}), 502

    saved_draft = clipper_store.upsert_publish_record({
        "session_folder": session_folder,
        "clip_index": clip_index,
        "campaign_id": campaign_id,
        "account_id": result["account_id"],
        "platform": "youtube",
        "caption": caption,
        "hashtags": hashtags,
        "publish_status": "published",
        "remote_publish_id": result["video_id"],
        "published_at": datetime.now().astimezone().isoformat(),
    })
    return jsonify({"success": True, **result, "draft": saved_draft})


@app.route("/api/publish/qr-transfer", methods=["POST"])
def api_publish_qr_transfer():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Payload harus berupa objek JSON yang valid."}), 400

    session_folder = str(data.get("session_folder") or "").strip()
    target_dir, folder_err = _validate_session_dir(session_folder)
    if folder_err or target_dir is None:
        return jsonify({"error": folder_err or "Folder sesi tidak valid."}), 400

    clip_index, idx_err = _parse_positive_clip_index(data.get("clip_index"))
    if idx_err or clip_index is None:
        return jsonify({"error": idx_err or "clip_index tidak valid."}), 400

    mp4_path = target_dir / f"short_{clip_index:02d}.mp4"
    if not mp4_path.is_file():
        return jsonify({"error": f"File klip short_{clip_index:02d}.mp4 tidak ditemukan."}), 404

    _, session_title = _read_session_clip_context(target_dir, clip_index)
    raw_tags = data.get("hashtags")
    hashtags = [str(t) for t in raw_tags] if isinstance(raw_tags, list) else []
    use_tunnel = bool(data.get("use_tunnel", False))
    bind_host = os.getenv("HOST", "127.0.0.1").strip() or "127.0.0.1"

    try:
        transfer = create_qr_transfer(
            session_folder=session_folder,
            clip_index=clip_index,
            video_path=mp4_path,
            caption=str(data.get("caption") or ""),
            hashtags=hashtags,
            title=str(data.get("title") or session_title or f"Klip #{clip_index}"),
            port=getattr(cfg, "PORT", 5001),
            use_tunnel=use_tunnel,
            bind_host=bind_host,
        )
        return jsonify(transfer)
    except FileNotFoundError as exc:
        return jsonify({"error": str(exc)}), 404
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@app.route("/share/<token>", methods=["GET"])
def public_share_page(token: str):
    entry = share_token_store.get(token)
    if not entry or not Path(entry["video_path"]).is_file():
        return Response(
            "<!doctype html><html lang='id'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
            "<body style='background:#09090b;color:#f4f4f5;font-family:sans-serif;padding:24px;text-align:center;'>"
            "<h2>Tautan transfer kadaluarsa</h2><p>Buat ulang QR Transfer dari Reef Clipper Studio di PC.</p></body></html>",
            status=404,
            mimetype="text/html",
        )
    return Response(render_mobile_transfer_html(entry), status=200, mimetype="text/html")


@app.route("/share/<token>/video", methods=["GET"])
def public_share_video(token: str):
    entry = share_token_store.get(token)
    if not entry:
        return jsonify({"error": "Tautan transfer tidak ditemukan atau sudah kadaluarsa."}), 404
    video_path = Path(entry["video_path"])
    if not video_path.is_file():
        return jsonify({"error": "File video sudah tidak tersedia."}), 404
    return send_file(video_path, mimetype="video/mp4", conditional=True)


@app.route("/share/<token>/download", methods=["GET"])
def public_share_download(token: str):
    entry = share_token_store.get(token)
    if not entry:
        return jsonify({"error": "Tautan transfer tidak ditemukan atau sudah kadaluarsa."}), 404
    video_path = Path(entry["video_path"])
    if not video_path.is_file():
        return jsonify({"error": "File video sudah tidak tersedia."}), 404
    return send_file(
        video_path,
        mimetype="video/mp4",
        as_attachment=True,
        download_name=entry["filename"],
    )


# Hybrid Motion Studio API (plan, hook matting, Remotion render, promote/revert)

_MOTION_RENDER_LOCK = threading.Lock()
_MOTION_RENDER_JOBS: Dict[str, Dict[str, Any]] = {}
_MOTION_RENDER_PROCS: Dict[str, Any] = {}
_MOTION_CANCEL_FLAGS: Dict[str, threading.Event] = {}
_MOTION_SFX_DIR = Path(__file__).resolve().parent / "assets" / "sfx"
_MOTION_RENDER_SCRIPT = Path(__file__).resolve().parents[1] / "frontend" / "scripts" / "render-motion.mjs"
_MOTION_RENDER_TIMEOUT_SEC = 600
_MOTION_JOB_TTL_SEC = 3600
_MOTION_MAX_STORED_JOBS = 30


def _kill_process_tree(proc: Any) -> None:
    if proc is None:
        return
    try:
        if proc.poll() is not None:
            return
    except Exception:
        return
    if os.name == "nt":
        import subprocess
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                timeout=10,
                check=False,
            )
            return
        except Exception:
            pass
    try:
        proc.terminate()
        proc.wait(timeout=3)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _prune_motion_jobs_locked() -> None:
    now = time.time()
    finished: List[Tuple[float, str]] = []
    for jid, job in list(_MOTION_RENDER_JOBS.items()):
        if job.get("status") in ("queued", "running"):
            continue
        created = float(job.get("_created_at") or 0.0)
        if created and (now - created) > _MOTION_JOB_TTL_SEC:
            _MOTION_RENDER_JOBS.pop(jid, None)
            _MOTION_CANCEL_FLAGS.pop(jid, None)
            _MOTION_RENDER_PROCS.pop(jid, None)
        else:
            finished.append((created, jid))
    if len(finished) > _MOTION_MAX_STORED_JOBS:
        finished.sort()
        for _, jid in finished[: len(finished) - _MOTION_MAX_STORED_JOBS]:
            _MOTION_RENDER_JOBS.pop(jid, None)
            _MOTION_CANCEL_FLAGS.pop(jid, None)
            _MOTION_RENDER_PROCS.pop(jid, None)


def _public_motion_job(job: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in job.items() if not k.startswith("_")}


def _motion_source_video(session_folder: str, video_path: Path) -> Tuple[Path, str, bool]:
    """Return (source_path, web_url, is_promoted) using clean base backup when promoted."""
    base_backup = video_path.parent / "_motion" / "base" / video_path.name
    if base_backup.is_file():
        rev = int(base_backup.stat().st_mtime)
        return base_backup, f"/output/{session_folder}/_motion/base/{video_path.name}?v={rev}", True
    rev = int(video_path.stat().st_mtime)
    return video_path, f"/output/{session_folder}/{video_path.name}?v={rev}", False


def _hook_mask_paths(motion_dir: Path, video_stem: str) -> Tuple[Path, Path]:
    return (
        motion_dir / f"{video_stem}_hook_fg.webm",
        motion_dir / f"{video_stem}_hook_fg.meta.json",
    )


def _get_valid_hook_mask(
    src_video_path: Path,
    motion_dir: Path,
    video_stem: str,
    expected_window: Optional[Tuple[float, float]] = None,
) -> Tuple[Optional[Path], Optional[float]]:
    mask_path, meta_path = _hook_mask_paths(motion_dir, video_stem)
    if not mask_path.is_file() or mask_path.stat().st_size == 0 or not meta_path.is_file():
        return None, None
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        st = src_video_path.stat()
        if int(meta.get("src_mtime_ns", -1)) != st.st_mtime_ns or int(meta.get("src_size", -1)) != st.st_size:
            return None, None
        start_sec = float(meta.get("start_sec"))
        end_sec = float(meta.get("end_sec"))
        if expected_window is not None:
            if abs(start_sec - expected_window[0]) > 0.05 or abs(end_sec - expected_window[1]) > 0.05:
                return None, None
        return mask_path, round(start_sec, 2)
    except Exception:
        return None, None


def _write_hook_mask_meta(
    src_video_path: Path,
    motion_dir: Path,
    video_stem: str,
    start_sec: float,
    end_sec: float,
) -> None:
    _, meta_path = _hook_mask_paths(motion_dir, video_stem)
    st = src_video_path.stat()
    payload = {
        "src_mtime_ns": st.st_mtime_ns,
        "src_size": st.st_size,
        "start_sec": round(float(start_sec), 2),
        "end_sec": round(float(end_sec), 2),
    }
    tmp = meta_path.with_name(f"{meta_path.name}.tmp_{uuid.uuid4().hex[:6]}")
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(str(tmp), str(meta_path))


def _normalize_spec_for_web(
    spec: Dict[str, Any],
    session_folder: str,
    src_video_path: Path,
    src_web_url: str,
    motion_dir: Path,
    video_stem: str,
) -> Tuple[Dict[str, Any], bool, Optional[float]]:
    out = dict(spec)
    out["videoSrc"] = src_web_url
    out["sfxWhooshSrc"] = "/api/clips/motion/sfx/whoosh.wav"
    out["sfxPopSrc"] = "/api/clips/motion/sfx/pop.wav"
    expected_window = find_hook_mask_window(out)
    cached_mask, mask_start = _get_valid_hook_mask(src_video_path, motion_dir, video_stem, expected_window)
    if cached_mask is not None and mask_start is not None:
        rev = int(cached_mask.stat().st_mtime)
        out["foregroundMaskVideoSrc"] = f"/output/{session_folder}/_motion/{cached_mask.name}?v={rev}"
        out["foregroundMaskStartSec"] = mask_start
        return out, True, mask_start
    out.pop("foregroundMaskVideoSrc", None)
    out.pop("foregroundMaskStartSec", None)
    return out, False, None


def _save_motion_spec_snapshot(motion_dir: Path, video_stem: str, spec: Dict[str, Any]) -> None:
    motion_dir.mkdir(parents=True, exist_ok=True)
    spec_file = motion_dir / f"{video_stem}_motion_spec.json"
    tmp = spec_file.with_name(f"{spec_file.name}.tmp_{uuid.uuid4().hex[:6]}")
    tmp.write_text(json.dumps(spec, indent=2), encoding="utf-8")
    os.replace(str(tmp), str(spec_file))


def _resolve_motion_clip(session_folder: str, clip_index: int) -> Tuple[Optional[Path], Optional[Dict[str, Any]], Optional[Dict[str, Any]], Optional[str]]:
    if not session_folder or ".." in session_folder or "/" in session_folder or "\\" in session_folder:
        return None, None, None, "session_folder tidak valid."
    session_dir = OUTPUT_DIR / session_folder
    if not session_dir.is_dir():
        return None, None, None, "Folder sesi tidak ditemukan."

    _, job_data, _ = resolve_session_source(session_folder)
    if not isinstance(job_data, dict):
        job_meta = session_dir / "job_data.json"
        if job_meta.is_file():
            try:
                job_data = json.loads(job_meta.read_text(encoding="utf-8"))
            except Exception:
                job_data = None
    if not isinstance(job_data, dict):
        return None, None, None, "Metadata sesi tidak ditemukan."

    result_dict = job_data.get("result") if isinstance(job_data.get("result"), dict) else {}
    shorts = result_dict.get("shorts") or []
    short = next(
        (
            s for idx, s in enumerate(shorts, 1)
            if isinstance(s, dict) and (s.get("clip_index") if isinstance(s.get("clip_index"), int) else idx) == clip_index
        ),
        None,
    )
    if short is None:
        return None, None, None, f"Klip #{clip_index} tidak ditemukan di sesi ini."

    filename = str(short.get("filename") or "").strip()
    if not filename or ".." in filename or "/" in filename or "\\" in filename:
        return None, None, None, "Nama file klip tidak valid."
    video_path = session_dir / filename
    if not video_path.is_file():
        return None, None, None, f"File video klip tidak ditemukan: {filename}"
    return video_path, short, job_data, None


def _probe_video_meta(video_path: Path) -> Tuple[float, int]:
    import subprocess
    try:
        res = subprocess.run(
            [
                "ffprobe", "-v", "error",
                "-show_entries", "format=duration:stream=r_frame_rate",
                "-of", "json", str(video_path),
            ],
            capture_output=True, text=True, check=True, timeout=15,
        )
        info = json.loads(res.stdout or "{}")
        dur = float((info.get("format") or {}).get("duration") or 15.0)
        fps = 30
        for st in info.get("streams") or []:
            rate = str(st.get("r_frame_rate") or "")
            if "/" in rate and rate != "0/0":
                num, den = rate.split("/", 1)
                if float(den) > 0:
                    fps = max(24, min(60, int(round(float(num) / float(den)))))
                    break
        return max(1.0, dur), fps
    except Exception:
        return 15.0, 30


@app.route("/api/clips/motion/sfx/<name>", methods=["GET"])
def api_motion_sfx(name: str):
    safe = secure_filename(name)
    if safe not in ("whoosh.wav", "pop.wav", "ding.wav"):
        return jsonify({"error": "SFX tidak ditemukan."}), 404
    sfx_path = _MOTION_SFX_DIR / safe
    if not sfx_path.is_file():
        return jsonify({"error": "File SFX belum tersedia."}), 404
    return send_file(sfx_path, mimetype="audio/wav", conditional=True)


@app.route("/api/clips/motion/state", methods=["GET"])
def api_motion_state():
    session_folder = str(request.args.get("session_folder") or "").strip()
    try:
        clip_index = int(request.args.get("clip_index") or 1)
    except (TypeError, ValueError):
        return jsonify({"error": "clip_index harus angka."}), 400

    video_path, short, _job_data, err = _resolve_motion_clip(session_folder, clip_index)
    if err or video_path is None or short is None:
        return jsonify({"error": err or "Klip tidak ditemukan."}), 404

    motion_dir = video_path.parent / "_motion"
    src_video, src_web_url, is_promoted = _motion_source_video(session_folder, video_path)

    saved_spec: Optional[Dict[str, Any]] = None
    has_hook_mask = False
    hook_mask_start_sec: Optional[float] = None
    spec_file = motion_dir / f"{video_path.stem}_motion_spec.json"
    if spec_file.is_file():
        try:
            raw_saved = json.loads(spec_file.read_text(encoding="utf-8"))
            if isinstance(raw_saved, dict) and isinstance(raw_saved.get("scenes"), list) and raw_saved["scenes"]:
                duration_sec, fps = _probe_video_meta(src_video)
                aspect_ratio = str(raw_saved.get("aspectRatio") or short.get("aspect_ratio") or "9:16")
                clamped = validate_and_clamp_spec(
                    raw_saved,
                    video_src=src_web_url,
                    duration_sec=duration_sec,
                    fps=int(raw_saved.get("fps") or fps),
                    aspect_ratio=aspect_ratio,
                    theme_override=str(raw_saved.get("theme") or "slate_crimson"),
                    fallback_theme="slate_crimson",
                    sfx_whoosh_src="/api/clips/motion/sfx/whoosh.wav",
                    sfx_pop_src="/api/clips/motion/sfx/pop.wav",
                )
                saved_spec, has_hook_mask, hook_mask_start_sec = _normalize_spec_for_web(
                    clamped, session_folder, src_video, src_web_url, motion_dir, video_path.stem
                )
        except Exception:
            saved_spec = None

    rendered_output: Optional[Dict[str, Any]] = None
    out_name = f"{video_path.stem}_motion.mp4"
    out_mp4 = video_path.parent / out_name
    if out_mp4.is_file() and out_mp4.stat().st_size > 0:
        out_st = out_mp4.stat()
        src_st = src_video.stat()
        spec_newer = spec_file.is_file() and out_st.st_mtime_ns < spec_file.stat().st_mtime_ns
        rendered_output = {
            "url": f"/output/{session_folder}/{out_name}?v={int(out_st.st_mtime)}",
            "filename": out_name,
            "size_bytes": out_st.st_size,
            "is_stale": (out_st.st_mtime_ns < src_st.st_mtime_ns) or spec_newer,
        }

    active_job: Optional[Dict[str, Any]] = None
    with _MOTION_RENDER_LOCK:
        for job in _MOTION_RENDER_JOBS.values():
            if (
                job.get("status") in ("queued", "running")
                and job.get("session_folder") == session_folder
                and job.get("clip_index") == clip_index
            ):
                active_job = _public_motion_job(job)
                break

    return jsonify({
        "spec": saved_spec,
        "has_hook_mask": has_hook_mask,
        "hook_mask_start_sec": hook_mask_start_sec,
        "rendered_output": rendered_output,
        "is_promoted": is_promoted or bool(short.get("motion_promoted")),
        "can_revert": is_promoted,
        "active_job": active_job,
    })


@app.route("/api/clips/motion/plan", methods=["POST"])
def api_motion_plan():
    data = request.get_json(silent=True) or {}
    session_folder = str(data.get("session_folder") or "").strip()
    try:
        clip_index = int(data.get("clip_index") or 1)
    except (TypeError, ValueError):
        return jsonify({"error": "clip_index harus angka."}), 400

    video_path, short, job_data, err = _resolve_motion_clip(session_folder, clip_index)
    if err or video_path is None or short is None or job_data is None:
        return jsonify({"error": err or "Klip tidak ditemukan."}), 404

    theme_override = str(data.get("theme_override") or "").strip() or None
    if theme_override and theme_override not in MOTION_HYBRID_THEMES:
        theme_override = None
    use_ai = bool(data.get("use_ai", True))

    src_video, src_web_url, _is_promoted = _motion_source_video(session_folder, video_path)
    duration_sec, fps = _probe_video_meta(src_video)
    tone_info = detect_footage_tone_fast(src_video)

    # Collect clip-relative word timestamps from Whisper transcript or fallback VTT
    result_dict = job_data.get("result") if isinstance(job_data.get("result"), dict) else {}
    transcript = result_dict.get("transcript") if isinstance(result_dict.get("transcript"), dict) else {}
    clip_start = float(short.get("start_time") or 0.0)
    clip_end = float(short.get("end_time") or (clip_start + duration_sec))
    raw_words = collect_words(transcript.get("segments") or [], clip_start, clip_end)
    words = normalize_clip_words(raw_words, clip_start_sec=clip_start)
    if not words:
        vtt_candidate = video_path.with_suffix(".vtt")
        words = parse_vtt_to_words(vtt_candidate)

    aspect_ratio = str(short.get("aspect_ratio") or "9:16")

    from shorts_generator.highlights import call_muapi_llm as _motion_llm
    spec, plan_source = generate_hybrid_motion_spec(
        words,
        video_src=src_web_url,
        duration_sec=duration_sec,
        footage_tone=str(tone_info.get("tone") or "neutral_studio"),
        theme_override=theme_override,
        aspect_ratio=aspect_ratio,
        fps=fps,
        sfx_whoosh_src="/api/clips/motion/sfx/whoosh.wav",
        sfx_pop_src="/api/clips/motion/sfx/pop.wav",
        llm_fn=_motion_llm if use_ai else None,
    )

    motion_dir = video_path.parent / "_motion"
    spec, has_hook_mask, hook_mask_start_sec = _normalize_spec_for_web(
        spec, session_folder, src_video, src_web_url, motion_dir, video_path.stem
    )
    _save_motion_spec_snapshot(motion_dir, video_path.stem, spec)

    return jsonify({
        "spec": spec,
        "plan_source": plan_source,
        "footage_tone": tone_info,
        "word_count": len(words),
        "has_hook_mask": has_hook_mask,
        "hook_mask_start_sec": hook_mask_start_sec,
    })


@app.route("/api/clips/motion/render", methods=["POST"])
def api_motion_render():
    import subprocess
    data = request.get_json(silent=True) or {}
    session_folder = str(data.get("session_folder") or "").strip()
    try:
        clip_index = int(data.get("clip_index") or 1)
    except (TypeError, ValueError):
        return jsonify({"error": "clip_index harus angka."}), 400

    raw_spec = data.get("spec")
    if not isinstance(raw_spec, dict) or not isinstance(raw_spec.get("scenes"), list):
        return jsonify({"error": "spec motion hybrid (version 2) wajib disertakan."}), 400

    video_path, short, _job_data, err = _resolve_motion_clip(session_folder, clip_index)
    if err or video_path is None or short is None:
        return jsonify({"error": err or "Klip tidak ditemukan."}), 404

    if not _MOTION_RENDER_SCRIPT.is_file():
        return jsonify({"error": "Remotion render runner tidak ditemukan di frontend/scripts/render-motion.mjs."}), 500

    quality = str(data.get("quality") or "fast").strip().lower()
    if quality not in ("fast", "final"):
        quality = "fast"
    scale = (2.0 / 3.0) if quality == "fast" else 1.0
    prepare_mask = bool(data.get("prepare_hook_mask", True))

    src_video, src_web_url, _is_promoted = _motion_source_video(session_folder, video_path)
    duration_sec, fps = _probe_video_meta(src_video)
    aspect_ratio = str(raw_spec.get("aspectRatio") or short.get("aspect_ratio") or "9:16")

    sanitized_spec = validate_and_clamp_spec(
        raw_spec,
        video_src=str(src_video.resolve()),
        duration_sec=duration_sec,
        fps=int(raw_spec.get("fps") or fps),
        aspect_ratio=aspect_ratio,
        theme_override=str(raw_spec.get("theme") or "slate_crimson"),
        fallback_theme="slate_crimson",
        sfx_whoosh_src=str((_MOTION_SFX_DIR / "whoosh.wav").resolve()) if (_MOTION_SFX_DIR / "whoosh.wav").is_file() else None,
        sfx_pop_src=str((_MOTION_SFX_DIR / "pop.wav").resolve()) if (_MOTION_SFX_DIR / "pop.wav").is_file() else None,
    )

    job_id = f"motion_{uuid.uuid4().hex[:10]}"
    cancel_event = threading.Event()
    with _MOTION_RENDER_LOCK:
        _prune_motion_jobs_locked()
        active_other = next(
            (j for j in _MOTION_RENDER_JOBS.values() if j.get("status") in ("queued", "running")),
            None,
        )
        if active_other is not None:
            return jsonify({
                "error": "Render motion lain masih berjalan. Tunggu selesai atau batalkan dulu.",
                "active_job_id": active_other.get("job_id"),
            }), 409

        _MOTION_CANCEL_FLAGS[job_id] = cancel_event
        _MOTION_RENDER_JOBS[job_id] = {
            "job_id": job_id,
            "session_folder": session_folder,
            "clip_index": clip_index,
            "status": "queued",
            "stage": "Menyiapkan render motion...",
            "progress": 2,
            "quality": quality,
            "output_url": None,
            "filename": None,
            "size_bytes": None,
            "hook_mask_url": None,
            "hook_mask_start_sec": None,
            "error": None,
            "_created_at": time.time(),
        }

    def _run_worker() -> None:
        motion_dir = video_path.parent / "_motion"
        motion_dir.mkdir(parents=True, exist_ok=True)
        out_name = f"{video_path.stem}_motion.mp4"
        out_mp4 = video_path.parent / out_name
        staged_mp4 = motion_dir / f"{video_path.stem}_motion.tmp_{job_id}.mp4"
        render_props_file = motion_dir / f"{video_path.stem}_render_props_{job_id}.json"

        # Persist web-normalized spec immediately so edits survive modal close / refresh
        web_snapshot, _, _ = _normalize_spec_for_web(
            sanitized_spec, session_folder, src_video, src_web_url, motion_dir, video_path.stem
        )
        _save_motion_spec_snapshot(motion_dir, video_path.stem, web_snapshot)

        timed_out = threading.Event()

        def _mark_cancelled() -> None:
            with _MOTION_RENDER_LOCK:
                if job_id in _MOTION_RENDER_JOBS:
                    _MOTION_RENDER_JOBS[job_id].update({
                        "status": "cancelled",
                        "stage": "Render Motion Hybrid dibatalkan.",
                        "error": None,
                    })

        try:
            if cancel_event.is_set():
                _mark_cancelled()
                return

            hook_window = find_hook_mask_window(sanitized_spec) if prepare_mask else None
            if hook_window is not None:
                cached_mask, cached_start = _get_valid_hook_mask(
                    src_video, motion_dir, video_path.stem, hook_window
                )
                if cached_mask is None or cached_start is None:
                    with _MOTION_RENDER_LOCK:
                        _MOTION_RENDER_JOBS[job_id]["status"] = "running"
                        _MOTION_RENDER_JOBS[job_id]["stage"] = f"Masking kepala hook ({hook_window[0]}s–{hook_window[1]}s)..."
                        _MOTION_RENDER_JOBS[job_id]["progress"] = 8

                    def _register_matting_proc(p: Any) -> None:
                        with _MOTION_RENDER_LOCK:
                            _MOTION_RENDER_PROCS[job_id] = p
                        if cancel_event.is_set():
                            _kill_process_tree(p)

                    cached_mask = prepare_hook_matting(
                        src_video,
                        motion_dir,
                        hook_window[0],
                        hook_window[1],
                        on_proc_start=_register_matting_proc,
                    )
                    if cancel_event.is_set():
                        _mark_cancelled()
                        return
                    _write_hook_mask_meta(src_video, motion_dir, video_path.stem, hook_window[0], hook_window[1])
                    cached_start = hook_window[0]

                sanitized_spec["foregroundMaskVideoSrc"] = str(cached_mask.resolve())
                sanitized_spec["foregroundMaskStartSec"] = cached_start
                mask_rev = int(cached_mask.stat().st_mtime)
                mask_web_url = f"/output/{session_folder}/_motion/{cached_mask.name}?v={mask_rev}"
                with _MOTION_RENDER_LOCK:
                    _MOTION_RENDER_JOBS[job_id]["hook_mask_url"] = mask_web_url
                    _MOTION_RENDER_JOBS[job_id]["hook_mask_start_sec"] = cached_start

            if cancel_event.is_set():
                _mark_cancelled()
                return

            render_props_file.write_text(json.dumps(sanitized_spec, indent=2), encoding="utf-8")

            with _MOTION_RENDER_LOCK:
                _MOTION_RENDER_JOBS[job_id]["status"] = "running"
                _MOTION_RENDER_JOBS[job_id]["stage"] = "Merender video Motion Hybrid via Remotion..."
                _MOTION_RENDER_JOBS[job_id]["progress"] = 18

            cmd = [
                "node",
                str(_MOTION_RENDER_SCRIPT),
                "--props", str(render_props_file),
                "--out", str(staged_mp4),
                "--quality", quality,
                "--scale", str(scale),
            ]
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            with _MOTION_RENDER_LOCK:
                _MOTION_RENDER_PROCS[job_id] = proc
            if cancel_event.is_set():
                _kill_process_tree(proc)

            def _on_timeout() -> None:
                timed_out.set()
                _kill_process_tree(proc)

            watchdog = threading.Timer(_MOTION_RENDER_TIMEOUT_SEC, _on_timeout)
            watchdog.daemon = True
            watchdog.start()

            tail_lines: List[str] = []
            try:
                assert proc.stdout is not None
                for raw_line in proc.stdout:
                    line = raw_line.strip()
                    if not line:
                        continue
                    tail_lines.append(line)
                    if len(tail_lines) > 25:
                        tail_lines.pop(0)
                    if line.startswith("BUNDLE_BUILD_START"):
                        with _MOTION_RENDER_LOCK:
                            _MOTION_RENDER_JOBS[job_id]["stage"] = "Membangun cache bundle Remotion..."
                    elif line.startswith("PROGRESS "):
                        parts = line.split()
                        if len(parts) >= 4:
                            try:
                                pct = int(parts[3])
                                mapped = 18 + int(round(pct * 0.80))
                                with _MOTION_RENDER_LOCK:
                                    _MOTION_RENDER_JOBS[job_id]["progress"] = min(98, mapped)
                                    _MOTION_RENDER_JOBS[job_id]["stage"] = f"Merender frame {parts[1]}/{parts[2]} ({pct}%)..."
                            except ValueError:
                                pass
                ret = proc.wait()
            finally:
                watchdog.cancel()

            if cancel_event.is_set():
                _mark_cancelled()
                return
            if timed_out.is_set():
                raise RuntimeError(f"Render Remotion timeout setelah {_MOTION_RENDER_TIMEOUT_SEC} detik.")
            if ret != 0 or not staged_mp4.is_file() or staged_mp4.stat().st_size == 0:
                err_lines = [ln for ln in tail_lines if not ln.startswith("at ") and not ln.startswith("PROGRESS ") and not ln.startswith("BUNDLE_")]
                summary = " | ".join((err_lines[-4:] or tail_lines[-4:]))
                raise RuntimeError(summary or f"Remotion exit code {ret}")

            os.replace(str(staged_mp4), str(out_mp4))
            size_bytes = out_mp4.stat().st_size
            web_url = f"/output/{session_folder}/{out_name}?v={int(time.time())}"
            with _MOTION_RENDER_LOCK:
                _MOTION_RENDER_JOBS[job_id].update({
                    "status": "completed",
                    "stage": "Render Motion Hybrid selesai.",
                    "progress": 100,
                    "output_url": web_url,
                    "filename": out_name,
                    "size_bytes": size_bytes,
                })
        except Exception as exc:
            if cancel_event.is_set():
                _mark_cancelled()
            else:
                with _MOTION_RENDER_LOCK:
                    _MOTION_RENDER_JOBS[job_id].update({
                        "status": "failed",
                        "stage": "Gagal merender Motion Hybrid.",
                        "error": str(exc),
                    })
        finally:
            with _MOTION_RENDER_LOCK:
                _MOTION_RENDER_PROCS.pop(job_id, None)
            staged_mp4.unlink(missing_ok=True)
            render_props_file.unlink(missing_ok=True)

    threading.Thread(target=_run_worker, daemon=True).start()
    return jsonify({"job_id": job_id, "status": "queued"}), 202


@app.route("/api/clips/motion/jobs/<job_id>", methods=["GET"])
def api_motion_render_status(job_id: str):
    with _MOTION_RENDER_LOCK:
        job = _MOTION_RENDER_JOBS.get(job_id)
        if not job:
            return jsonify({"error": "Job render motion tidak ditemukan."}), 404
        return jsonify(_public_motion_job(job))


@app.route("/api/clips/motion/jobs/<job_id>/cancel", methods=["POST"])
def api_motion_render_cancel(job_id: str):
    with _MOTION_RENDER_LOCK:
        job = _MOTION_RENDER_JOBS.get(job_id)
        if not job:
            return jsonify({"error": "Job render motion tidak ditemukan."}), 404
        if job.get("status") not in ("queued", "running"):
            return jsonify(_public_motion_job(job))
        ev = _MOTION_CANCEL_FLAGS.get(job_id)
        if ev is not None:
            ev.set()
        proc = _MOTION_RENDER_PROCS.get(job_id)
        job.update({
            "status": "cancelled",
            "stage": "Membatalkan render Motion Hybrid...",
            "error": None,
        })
        snapshot = _public_motion_job(job)
    _kill_process_tree(proc)
    return jsonify(snapshot)


@app.route("/api/clips/motion/promote", methods=["POST"])
def api_motion_promote():
    data = request.get_json(silent=True) or {}
    session_folder = str(data.get("session_folder") or "").strip()
    try:
        clip_index = int(data.get("clip_index") or 1)
    except (TypeError, ValueError):
        return jsonify({"error": "clip_index harus angka."}), 400
    revert = bool(data.get("revert", False))

    video_path, short, _job_data, err = _resolve_motion_clip(session_folder, clip_index)
    if err or video_path is None or short is None:
        return jsonify({"error": err or "Klip tidak ditemukan."}), 404

    with _MOTION_RENDER_LOCK:
        busy_clip = any(
            j.get("status") in ("queued", "running")
            and j.get("session_folder") == session_folder
            and j.get("clip_index") == clip_index
            for j in _MOTION_RENDER_JOBS.values()
        )
    if busy_clip:
        return jsonify({"error": "Render motion klip ini masih berjalan. Tunggu selesai dulu."}), 409

    if not session_gate.register_editor_start(session_folder, clip_index):
        return jsonify({"error": "Sesi sedang dihapus, tidak bisa memperbarui klip."}), 409

    clip_lock = get_clip_lock(session_folder, clip_index)
    if not clip_lock.acquire(blocking=False):
        session_gate.unregister_editor_done(session_folder, clip_index)
        return jsonify({"error": "Klip sedang diproses oleh proses edit lain."}), 409

    rev_id = f"{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    target_dir = video_path.parent
    motion_dir = target_dir / "_motion"
    base_dir = motion_dir / "base"
    base_backup = base_dir / video_path.name
    motion_mp4 = target_dir / f"{video_path.stem}_motion.mp4"
    staged_copy = target_dir / f".tmp_motion_promote_{clip_index:02d}_{rev_id}.mp4"
    rollback_backup = target_dir / f".bak_motion_promote_{clip_index:02d}_{rev_id}.mp4"
    tmp_meta: Optional[Path] = None

    try:
        if revert:
            if not base_backup.is_file():
                return jsonify({"error": "Backup klip asli tidak ditemukan untuk dikembalikan."}), 404
            verify_rendered_video(base_backup, min_duration=0.4)
            shutil.copy2(str(base_backup), str(staged_copy))
        else:
            if not motion_mp4.is_file() or motion_mp4.stat().st_size == 0:
                return jsonify({"error": "Hasil render Motion MP4 belum ada. Render dulu sebelum dipromosikan."}), 404
            verify_rendered_video(motion_mp4, min_duration=0.4)
            base_dir.mkdir(parents=True, exist_ok=True)
            if not base_backup.is_file():
                shutil.copy2(str(video_path), str(base_backup))
            shutil.copy2(str(motion_mp4), str(staged_copy))

        shutil.copy2(str(video_path), str(rollback_backup))
        new_web_url = f"/output/{session_folder}/{video_path.name}?v={rev_id}"
        new_promoted_flag = not revert

        with get_session_lock(session_folder):
            job_file = latest_job_file(target_dir)
            if job_file is None and (target_dir / "job_data.json").is_file():
                job_file = target_dir / "job_data.json"
            if job_file is not None:
                jdata = json.loads(job_file.read_text(encoding="utf-8"))
                result_dict = jdata.get("result") if isinstance(jdata.get("result"), dict) else {}
                shorts_list = result_dict.get("shorts") or []
                for idx, s in enumerate(shorts_list):
                    if not isinstance(s, dict):
                        continue
                    s_idx = s.get("clip_index") if isinstance(s.get("clip_index"), int) else (idx + 1)
                    if s.get("filename") == video_path.name or s_idx == clip_index:
                        shorts_list[idx] = {
                            **s,
                            "web_url": new_web_url,
                            "rev_id": rev_id,
                            "motion_promoted": new_promoted_flag,
                        }
                        break
                jdata.setdefault("result", {})["shorts"] = shorts_list
                tmp_meta = job_file.with_name(f"{job_file.name}.tmp_{rev_id}")
                tmp_meta.write_text(json.dumps(jdata, indent=2), encoding="utf-8")

            promoted_video = False
            try:
                os.replace(str(staged_copy), str(video_path))
                promoted_video = True
                if job_file is not None and tmp_meta is not None:
                    os.replace(str(tmp_meta), str(job_file))
            except Exception:
                if promoted_video and rollback_backup.is_file():
                    try:
                        os.replace(str(rollback_backup), str(video_path))
                    except Exception:
                        pass
                raise

        if revert:
            base_backup.unlink(missing_ok=True)
        nobgm_backup = target_dir / f".nobgm_short_{clip_index:02d}.mp4"
        nobgm_backup.unlink(missing_ok=True)
        _, motion_source_url, _ = _motion_source_video(session_folder, video_path)

        return jsonify({
            "success": True,
            "web_url": new_web_url,
            "rev_id": rev_id,
            "size_bytes": video_path.stat().st_size,
            "is_promoted": new_promoted_flag,
            "can_revert": base_backup.is_file(),
            "motion_source_url": motion_source_url,
        })
    except Exception as exc:
        return jsonify({"error": f"Gagal memperbarui klip utama: {exc}"}), 500
    finally:
        staged_copy.unlink(missing_ok=True)
        rollback_backup.unlink(missing_ok=True)
        if tmp_meta is not None:
            tmp_meta.unlink(missing_ok=True)
        try:
            clip_lock.release()
        finally:
            session_gate.unregister_editor_done(session_folder, clip_index)


@app.errorhandler(500)
def internal_server_error_handler(e):
    import traceback
    report_error_to_reef_flow(
        title=f"[Unhandled 500] {request.method} {request.path}",
        description=f"Path: {request.path}\nMethod: {request.method}\nError: {e}\n\nStack Trace:\n{traceback.format_exc()}",
        priority="URGENT",
    )
    return jsonify({"error": "Terjadi kesalahan internal server."}), 500


@app.errorhandler(Exception)
def unhandled_exception_handler(e):
    from werkzeug.exceptions import HTTPException
    if isinstance(e, HTTPException):
        if e.code and e.code < 500:
            return e
    import traceback
    report_error_to_reef_flow(
        title=f"[Unhandled Exception] {request.method} {request.path}: {str(e)[:60]}",
        description=f"Path: {request.path}\nMethod: {request.method}\nError: {e}\n\nStack Trace:\n{traceback.format_exc()}",
        priority="URGENT",
    )
    return jsonify({"error": f"Internal server error: {e}"}), 500


if __name__ == "__main__":
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", str(getattr(cfg, "PORT", 5001))))
    print(f"\n=======================================================")
    print(f"🚀 AI YouTube Shorts Generator Web UI is starting!")
    print(f"👉 Open in browser: http://{host}:{port}")
    print(f"=======================================================\n")
    app.run(host=host, port=port, debug=False, threaded=True)
