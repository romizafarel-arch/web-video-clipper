"""Auto Sound Design & SFX Layering Engine for Viral Shorts.

Injects subtle, high-impact sound effects (whoosh, pop, ding) synchronized
with subtitle emphasis words and scene transitions via FFmpeg amix.
"""
import json
import math
import os
import re
import subprocess
import time
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from .job_manager import log_job_message

SFX_DIR = Path(__file__).resolve().parent.parent / "assets" / "sfx"
BGM_DIR = Path(__file__).resolve().parent.parent / "assets" / "bgm"
ALLOWED_BGM_EXTENSIONS = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"}


def ensure_default_sfx() -> Dict[str, str]:
    """Ensure standard procedural SFX exist in backend/assets/sfx/."""
    SFX_DIR.mkdir(parents=True, exist_ok=True)
    sr = 44100
    results = {}

    sfx_files = {
        "pop.wav": _generate_pop,
        "whoosh.wav": _generate_whoosh,
        "ding.wav": _generate_ding,
    }

    for fname, generator_fn in sfx_files.items():
        fpath = SFX_DIR / fname
        if not fpath.exists() or fpath.stat().st_size < 100:
            audio_arr = generator_fn(sr)
            _save_wav(str(fpath), audio_arr, sr)
        results[fname.replace(".wav", "")] = str(fpath.resolve())

    return results


def _save_wav(path: str, arr: np.ndarray, sample_rate: int = 44100) -> None:
    arr_clipped = np.clip(arr, -1.0, 1.0)
    int_data = (arr_clipped * 32767).astype(np.int16)
    with wave.open(path, "w") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(int_data.tobytes())


def _generate_pop(sr: int) -> np.ndarray:
    """Punchy subtle UI pop / bubble click (70ms)."""
    dur = 0.07
    t = np.linspace(0, dur, int(sr * dur), False)
    freq = 850.0 * np.exp(-t * 35.0) + 120.0
    phase = 2.0 * np.pi * np.cumsum(freq) / sr
    env = np.exp(-t * 40.0)
    return (np.sin(phase) * env * 0.7).astype(np.float32)


def _generate_whoosh(sr: int) -> np.ndarray:
    """Smooth transitional noise whoosh (200ms)."""
    dur = 0.20
    t = np.linspace(0, dur, int(sr * dur), False)
    noise = np.random.uniform(-1.0, 1.0, len(t)).astype(np.float32)
    # Bell-shaped envelope peaking at t = 0.09s
    env = np.exp(-((t - 0.09) ** 2) / (2.0 * (0.045 ** 2)))
    # Frequency sweep 350Hz -> 1400Hz -> 400Hz
    sweep_phase = 2.0 * np.pi * (350.0 + 800.0 * np.sin(np.pi * t / dur)) * t
    sweep = np.sin(sweep_phase)
    signal = (0.65 * noise + 0.35 * sweep) * env * 0.45
    return signal.astype(np.float32)


def _generate_ding(sr: int) -> np.ndarray:
    """Crisp harmonic bell chime for stats/numbers (350ms)."""
    dur = 0.35
    t = np.linspace(0, dur, int(sr * dur), False)
    env = np.exp(-t * 11.0)
    f1, f2 = 1760.0, 3520.0
    signal = (0.75 * np.sin(2.0 * np.pi * f1 * t) + 0.25 * np.sin(2.0 * np.pi * f2 * t)) * env * 0.5
    return signal.astype(np.float32)


EMPHASIS_KEYWORDS = {
    "rahasia", "bahaya", "gila", "wow", "penting", "kunci", "fakta",
    "money", "secret", "never", "always", "stop", "biggest", "crazy",
    "hack", "trik", "tips", "rugi", "untung", "sukses", "gagal",
}


def detect_sfx_events(
    cues: List[Dict[str, Any]],
    min_gap: float = 2.8,
) -> List[Dict[str, Any]]:
    """Determine high-impact SFX moments from subtitle cues."""
    events: List[Dict[str, Any]] = []
    last_time = -10.0

    sfx_paths = ensure_default_sfx()

    for idx, cue in enumerate(cues):
        start_ts = float(cue.get("start", 0.0))
        text = str(cue.get("text", "")).strip()
        words = cue.get("words", [])

        if start_ts - last_time < min_gap:
            continue

        sfx_type = None

        # 1. Number, percentage, or currency -> Ding
        if re.search(r"\b\d+([.,]\d+)?\b|%|\$|rp|ribu|juta|miliar", text, re.IGNORECASE):
            sfx_type = "ding"

        # 2. Strong emphasis word or ALL CAPS exclamation -> Pop
        elif any(w.lower() in EMPHASIS_KEYWORDS for w in re.findall(r"\w+", text)) or "!" in text:
            sfx_type = "pop"

        # 3. First cue or major transition after gap -> Whoosh
        elif idx == 0 or (start_ts - last_time >= min_gap * 1.5):
            sfx_type = "whoosh"

        if sfx_type and sfx_type in sfx_paths:
            events.append({
                "timestamp": round(start_ts, 2),
                "type": sfx_type,
                "file": sfx_paths[sfx_type],
                "text": text[:25],
            })
            last_time = start_ts

    return events


def apply_sfx_to_video(
    in_video_path: str,
    out_video_path: str,
    sfx_events: List[Dict[str, Any]],
    sfx_volume: float = 0.35,
    job_ctx: Optional[Any] = None,
) -> str:
    """Mix SFX into video audio using FFmpeg adelay + amix without re-encoding video stream."""
    if not sfx_events or not os.path.exists(in_video_path):
        return in_video_path

    # Cap maximum SFX events per clip to avoid audio clutter (max 8)
    events = sfx_events[:8]

    log_job_message(
        f"[sfx] Layering {len(events)} sound effects onto audio timeline ({', '.join(e['type'] for e in events)})",
        job_ctx=job_ctx,
    )

    inputs = ["-i", in_video_path]
    for ev in events:
        inputs.extend(["-i", ev["file"]])

    # Build filter_complex with adelay and volume
    filter_parts = []
    mix_inputs = ["[0:a]"]

    for i, ev in enumerate(events, start=1):
        delay_ms = max(0, int(round(ev["timestamp"] * 1000)))
        pad_tag = f"sfx{i}"
        filter_parts.append(
            f"[{i}:a]volume={sfx_volume:.2f},adelay={delay_ms}|{delay_ms}[{pad_tag}]"
        )
        mix_inputs.append(f"[{pad_tag}]")

    num_inputs = len(mix_inputs)
    amix_str = f"{''.join(mix_inputs)}amix=inputs={num_inputs}:duration=first:dropout_transition=0[aout]"
    filter_parts.append(amix_str)

    filter_complex = ";".join(filter_parts)

    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        *inputs,
        "-filter_complex", filter_complex,
        "-map", "0:v",
        "-map", "[aout]",
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart",
        out_video_path,
    ]

    try:
        subprocess.run(cmd, capture_output=True, check=True)
        if os.path.exists(out_video_path) and os.path.getsize(out_video_path) > 1024:
            log_job_message("[sfx] Sound design successfully applied.", job_ctx=job_ctx)
            return out_video_path
        else:
            log_job_message("[sfx] Warning: SFX render returned 0 bytes, fallback to original audio.", job_ctx=job_ctx)
            return in_video_path
    except Exception as e:
        log_job_message(f"[sfx] Warning: Could not mix SFX ({e}), fallback to original audio.", job_ctx=job_ctx)
        return in_video_path


def list_bgm_files(bgm_dir: Optional[Path | str] = None) -> List[Dict[str, Any]]:
    target_dir = Path(bgm_dir) if bgm_dir is not None else BGM_DIR
    if not target_dir.exists():
        return []
    items: List[Dict[str, Any]] = []
    for entry in sorted(target_dir.iterdir(), key=lambda p: p.name.lower()):
        if entry.is_file() and entry.suffix.lower() in ALLOWED_BGM_EXTENSIONS:
            items.append({
                "filename": entry.name,
                "name": entry.stem.replace("_", " ").replace("-", " ").strip() or entry.name,
                "size_bytes": entry.stat().st_size,
                "url": f"/api/bgm/{entry.name}",
            })
    return items


def _probe_video_audio_info(video_path: str) -> Tuple[float, bool]:
    cmd = [
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration:stream=codec_type",
        "-of", "json",
        video_path,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe gagal membaca video: {(res.stderr or '').strip()}")
    payload = json.loads(res.stdout or "{}")
    raw_dur = (payload.get("format") or {}).get("duration")
    try:
        duration = float(raw_dur)
    except (TypeError, ValueError) as exc:
        raise RuntimeError("Durasi video tidak valid saat membaca metadata.") from exc
    if not math.isfinite(duration) or duration <= 0:
        raise RuntimeError("Durasi video harus lebih besar dari 0 detik.")
    streams = payload.get("streams") or []
    has_audio = any(isinstance(s, dict) and s.get("codec_type") == "audio" for s in streams)
    return duration, has_audio


def mix_bgm_to_video(
    in_video_path: str,
    out_video_path: str,
    bgm_path: str,
    bgm_volume: float = 0.15,
    fade_in_sec: float = 0.5,
    fade_out_sec: float = 1.5,
    job_ctx: Optional[Any] = None,
) -> str:
    """Loop and mix local BGM under video audio without re-encoding video stream."""
    in_path = Path(in_video_path).resolve()
    out_path = Path(out_video_path).resolve()
    music_path = Path(bgm_path).resolve()

    if not in_path.is_file():
        raise FileNotFoundError(f"File video tidak ditemukan: {in_path}")
    if not music_path.is_file():
        raise FileNotFoundError(f"File BGM tidak ditemukan: {music_path}")

    vol = min(1.0, max(0.01, float(bgm_volume)))
    duration, has_audio = _probe_video_audio_info(str(in_path))

    # Clamp fades so very short clips never get negative fade-out start times.
    eff_fade_in = min(max(0.0, float(fade_in_sec)), duration * 0.25)
    eff_fade_out = min(max(0.0, float(fade_out_sec)), duration * 0.35)
    fade_out_start = max(0.0, duration - eff_fade_out)

    bgm_filters = [
        f"atrim=0:{duration:.3f}",
        "asetpts=PTS-STARTPTS",
        f"volume={vol:.3f}",
    ]
    if eff_fade_in > 0.01:
        bgm_filters.append(f"afade=t=in:st=0:d={eff_fade_in:.3f}")
    if eff_fade_out > 0.01:
        bgm_filters.append(f"afade=t=out:st={fade_out_start:.3f}:d={eff_fade_out:.3f}")

    bgm_chain = f"[1:a]{','.join(bgm_filters)}[bgm]"
    if has_audio:
        # normalize=0 keeps original speech volume intact instead of halving it.
        filter_complex = (
            f"{bgm_chain};"
            "[0:a][bgm]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]"
        )
    else:
        filter_complex = f"[1:a]{','.join(bgm_filters)}[aout]"

    out_path.parent.mkdir(parents=True, exist_ok=True)
    in_place = in_path == out_path
    target_path = out_path.with_name(f".bgm_tmp_{out_path.stem}_{int(time.time() * 1000)}.mp4") if in_place else out_path

    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", str(in_path),
        "-stream_loop", "-1", "-i", str(music_path),
        "-filter_complex", filter_complex,
        "-map", "0:v:0",
        "-map", "[aout]",
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", "160k",
        "-movflags", "+faststart",
        "-shortest",
        str(target_path),
    ]

    log_job_message(
        f"[bgm] Mixing '{music_path.name}' (vol={vol:.2f}) onto '{in_path.name}' with -c:v copy",
        job_ctx=job_ctx,
    )

    try:
        res = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if res.returncode != 0 or not target_path.is_file() or target_path.stat().st_size < 1024:
            err_detail = (res.stderr or "").strip() or "Output video kosong."
            raise RuntimeError(f"FFmpeg gagal mencampur BGM: {err_detail}")
        if in_place:
            os.replace(str(target_path), str(out_path))
        return str(out_path)
    except Exception:
        if in_place and target_path.exists():
            try:
                target_path.unlink()
            except OSError:
                pass
        raise
