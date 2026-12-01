"""Pre-upload audit engine: deterministic media/brief checks and LLM hook review."""
import json
import math
import re
import struct
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

from .campaign_engine import _call_gemini_multimodal, _extract_json_object
from .local.llm import create_llm_callable

DEAD_AIR_FAIL_SEC = 1.2
DEAD_AIR_WARN_SEC = 0.6

_VISUAL_BRIEF_RE = re.compile(
    r"\b(watermark|logo|stiker|sticker|banner|overlay|teks\s*layar|wajib\s*cantumkan|wajib\s*tampil|credit|kredit)\b",
    re.IGNORECASE,
)

_VISUAL_AUDIT_PROMPT = """Kamu adalah QA editor clipper TikTok/Reels.
Periksa 1 frame video terlampir terhadap syarat visual/watermark pada brief campaign berikut.

BRIEF VISUAL:
- Nama campaign: {campaign_title}
- Aturan/larangan: {forbidden_rules}
- Ringkasan brief: {raw_brief}

Kembalikan HANYA 1 objek JSON valid tanpa markdown fence:
{{
  "status": "pass | warn | fail",
  "detail": "1 kalimat ringkas temuan visual pada frame (maks 140 karakter)"
}}

Aturan:
- "pass": elemen wajib (misal watermark/logo/teks kredit) jelas terlihat atau tidak ada pelanggaran visual.
- "warn": elemen visual tidak jelas/terpotong atau butuh cek manual.
- "fail": jelas melanggar larangan visual atau watermark/logo wajib tidak terlihat sama sekali.
"""

_AUDIT_PROMPT = """Kamu adalah editor clipper TikTok/Reels Indonesia yang kritis dan jujur.
Audit klip pendek ini sebelum diupload. Fokus pada angka nyata, retensi 3 detik pertama, dan kepatuhan brief.

DATA KLIP:
- Judul klip: {title}
- Durasi video: {duration_sec:.1f} detik
- Teks 3 detik pertama (hook): {first_3s_text}
- Transkrip lengkap (potongan): {transcript_excerpt}
- Caption saat ini: {caption}
- Hashtag saat ini: {hashtags}

BRIEF CAMPAIGN (jika ada):
- Nama campaign: {campaign_title}
- Aturan terlarang: {forbidden_rules}
- Catatan sound/BGM: {sound_note}
- Ringkasan brief: {raw_brief}

Kembalikan HANYA 1 objek JSON valid (tanpa markdown fence) dengan skema tepat ini:
{{
  "hook_score": 0,
  "hook_verdict": "kuat",
  "hook_feedback": "kritik singkat 1-2 kalimat tanpa basa-basi",
  "brief_compliance": "patuh",
  "brief_notes": ["temuan singkat terkait brief atau aturan terlarang"],
  "caption_suggestions": [
    "opsi caption 1 natural gaya TikTok Indonesia tanpa buzzword",
    "opsi caption 2",
    "opsi caption 3"
  ]
}}

ATURAN PENILAIAN:
- hook_score: integer 0-100. Jika 3 detik pertama kosong/basa-basi ("halo guys", "jadi gini"), skor wajib <= 45 ("lemah").
- hook_verdict: salah satu dari "kuat" (>=70), "cukup" (45-69), "lemah" (<45).
- brief_compliance: salah satu dari "patuh", "perlu_cek", "melanggar". Jika tidak ada brief campaign, isi "patuh" dan brief_notes boleh kosong.
- caption_suggestions: 3 opsi pendek (<140 karakter), lugas, memancing komentar, bahasa Indonesia natural, tanpa em dash.
"""


def has_mp4_faststart(video_path: str | Path) -> bool:
    """Return True when top-level MP4 moov atom appears before mdat."""
    path = Path(video_path)
    if not path.is_file():
        return False
    moov_pos: Optional[int] = None
    mdat_pos: Optional[int] = None
    file_size = path.stat().st_size
    offset = 0
    try:
        with path.open("rb") as fh:
            while offset + 8 <= file_size:
                fh.seek(offset)
                header = fh.read(8)
                if len(header) < 8:
                    break
                box_size, box_type = struct.unpack(">I4s", header)
                if box_size == 1:
                    ext = fh.read(8)
                    if len(ext) < 8:
                        break
                    box_size = struct.unpack(">Q", ext)[0]
                elif box_size == 0:
                    box_size = file_size - offset
                if box_size < 8:
                    break
                if box_type == b"moov" and moov_pos is None:
                    moov_pos = offset
                elif box_type == b"mdat" and mdat_pos is None:
                    mdat_pos = offset
                if moov_pos is not None and mdat_pos is not None:
                    break
                offset += box_size
    except OSError:
        return False
    return moov_pos is not None and (mdat_pos is None or moov_pos < mdat_pos)


def probe_video_metadata(video_path: str | Path) -> Dict[str, Any]:
    path = Path(video_path)
    if not path.is_file():
        raise FileNotFoundError(f"File video tidak ditemukan: {path}")

    cmd = [
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration,size,format_name:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate",
        "-of", "json",
        str(path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe gagal membaca metadata video: {(res.stderr or '').strip()}")

    payload = json.loads(res.stdout or "{}")
    fmt = payload.get("format") or {}
    streams = payload.get("streams") or []

    video_stream = next((s for s in streams if isinstance(s, dict) and s.get("codec_type") == "video"), {})
    audio_stream = next((s for s in streams if isinstance(s, dict) and s.get("codec_type") == "audio"), {})

    try:
        duration_sec = round(float(fmt.get("duration") or 0.0), 2)
    except (TypeError, ValueError):
        duration_sec = 0.0

    try:
        size_bytes = int(fmt.get("size") or path.stat().st_size)
    except (TypeError, ValueError):
        size_bytes = path.stat().st_size

    return {
        "duration_sec": max(0.0, duration_sec),
        "width": int(video_stream.get("width") or 0),
        "height": int(video_stream.get("height") or 0),
        "video_codec": str(video_stream.get("codec_name") or "").lower(),
        "audio_codec": str(audio_stream.get("codec_name") or "").lower(),
        "has_audio": bool(audio_stream),
        "faststart": has_mp4_faststart(path),
        "size_bytes": size_bytes,
    }


def detect_intro_dead_air(
    video_path: str | Path,
    max_intro_sec: float = 3.0,
    noise_db: float = -35.0,
) -> float:
    """Measure leading silence duration (seconds) inside the opening window."""
    path = Path(video_path)
    if not path.is_file():
        return 0.0

    cmd = [
        "ffmpeg", "-hide_banner", "-nostats",
        "-t", f"{max(0.5, float(max_intro_sec)):.2f}",
        "-i", str(path),
        "-af", f"silencedetect=noise={noise_db:.0f}dB:d=0.15",
        "-f", "null", "-",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    stderr = res.stderr or ""
    if "does not contain any stream" in stderr.lower():
        return 0.0

    starts = [float(m.group(1)) for m in re.finditer(r"silence_start:\s*([0-9.]+)", stderr)]
    ends = [float(m.group(1)) for m in re.finditer(r"silence_end:\s*([0-9.]+)", stderr)]

    if not starts:
        return 0.0
    if starts[0] > 0.15:
        return 0.0
    if ends:
        return round(min(max_intro_sec, max(0.0, ends[0])), 2)
    return round(float(max_intro_sec), 2)


def _parse_vtt_ts(raw_ts: str) -> float:
    parts = raw_ts.strip().replace(",", ".").split(":")
    try:
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
        if len(parts) == 2:
            return int(parts[0]) * 60 + float(parts[1])
    except ValueError:
        return 0.0
    return 0.0


def parse_vtt_cues(vtt_path: Optional[str | Path]) -> List[Dict[str, Any]]:
    if not vtt_path:
        return []
    path = Path(vtt_path)
    if not path.is_file():
        return []

    text = path.read_text(encoding="utf-8", errors="replace")
    cues: List[Dict[str, Any]] = []
    blocks = re.split(r"\r?\n\r?\n+", text.strip())
    for block in blocks:
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if not lines or lines[0].upper().startswith("WEBVTT"):
            continue
        ts_idx = next((i for i, ln in enumerate(lines) if "-->" in ln), -1)
        if ts_idx == -1:
            continue
        left, _, right = lines[ts_idx].partition("-->")
        start = _parse_vtt_ts(left)
        end = _parse_vtt_ts(right.split()[0] if right.split() else right)
        cue_text = " ".join(re.sub(r"<[^>]+>", "", ln).strip() for ln in lines[ts_idx + 1 :]).strip()
        if cue_text:
            cues.append({"start": round(start, 2), "end": round(end, 2), "text": cue_text})
    return cues


def extract_first_3s_text(cues: Sequence[Dict[str, Any]]) -> str:
    parts = [str(c.get("text") or "").strip() for c in cues if float(c.get("start") or 0.0) < 3.0]
    return " ".join(p for p in parts if p).strip()


def _normalize_tag_set(caption: str, hashtags: Sequence[str]) -> set[str]:
    found = {m.group(0).lower() for m in re.finditer(r"#[0-9A-Za-z_]+", caption or "")}
    for tag in hashtags:
        clean = str(tag or "").strip()
        if not clean:
            continue
        if not clean.startswith("#"):
            clean = f"#{clean}"
        found.add(clean.lower())
    return found


def check_deterministic_rules(
    metadata: Dict[str, Any],
    intro_dead_air_sec: float,
    campaign: Optional[Dict[str, Any]] = None,
    caption: str = "",
    hashtags: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    checks: List[Dict[str, str]] = []
    duration = float(metadata.get("duration_sec") or 0.0)
    min_dur = int((campaign or {}).get("min_duration_sec") or 0)
    max_dur = int((campaign or {}).get("max_duration_sec") or 0)

    if min_dur > 0 or max_dur > 0:
        below_min = min_dur > 0 and duration < min_dur
        above_max = max_dur > 0 and duration > max_dur
        if below_min or above_max:
            bound = (
                f"{min_dur}-{max_dur}d" if (min_dur > 0 and max_dur > 0)
                else f"min {min_dur}d" if min_dur > 0
                else f"maks {max_dur}d"
            )
            checks.append({
                "id": "duration",
                "label": "Durasi sesuai brief",
                "status": "fail",
                "detail": f"Durasi klip {duration:.1f}d di luar syarat brief ({bound}).",
            })
        else:
            checks.append({
                "id": "duration",
                "label": "Durasi sesuai brief",
                "status": "pass",
                "detail": f"Durasi {duration:.1f}d masuk rentang brief.",
            })
    else:
        if duration < 7.0:
            checks.append({
                "id": "duration",
                "label": "Durasi klip",
                "status": "warn",
                "detail": f"Durasi {duration:.1f}d terlalu singkat (<7d) untuk retensi optimal.",
            })
        elif duration > 180.0:
            checks.append({
                "id": "duration",
                "label": "Durasi klip",
                "status": "warn",
                "detail": f"Durasi {duration:.1f}d melewati 3 menit; pertimbangkan potong lebih padat.",
            })
        else:
            checks.append({
                "id": "duration",
                "label": "Durasi klip",
                "status": "pass",
                "detail": f"Durasi {duration:.1f}d aman untuk TikTok dan Reels.",
            })

    if not metadata.get("has_audio", True):
        checks.append({
            "id": "intro_dead_air",
            "label": "Audio & jeda awal",
            "status": "fail",
            "detail": "Video tidak memiliki track audio. Tambahkan suara atau BGM sebelum upload.",
        })
    elif intro_dead_air_sec > DEAD_AIR_FAIL_SEC:
        checks.append({
            "id": "intro_dead_air",
            "label": "Jeda hening intro",
            "status": "fail",
            "detail": f"Dead air awal {intro_dead_air_sec:.2f}d (>1.2d) rawan di-skip penonton.",
        })
    elif intro_dead_air_sec > DEAD_AIR_WARN_SEC:
        checks.append({
            "id": "intro_dead_air",
            "label": "Jeda hening intro",
            "status": "warn",
            "detail": f"Ada jeda hening awal {intro_dead_air_sec:.2f}d; pertimbangkan trim lebih ketat.",
        })
    else:
        checks.append({
            "id": "intro_dead_air",
            "label": "Jeda hening intro",
            "status": "pass",
            "detail": f"Audio langsung masuk (dead air {intro_dead_air_sec:.2f}d).",
        })

    required_tags = [str(t).strip() for t in ((campaign or {}).get("required_hashtags") or []) if str(t).strip()]
    normalized_required = [t if t.startswith("#") else f"#{t}" for t in required_tags]
    present_tags = _normalize_tag_set(caption, hashtags or [])
    missing_hashtags = [t for t in normalized_required if t.lower() not in present_tags]

    if normalized_required:
        if missing_hashtags:
            checks.append({
                "id": "required_hashtags",
                "label": "Hashtag wajib campaign",
                "status": "fail",
                "detail": f"Kurang hashtag wajib: {', '.join(missing_hashtags)}.",
            })
        else:
            checks.append({
                "id": "required_hashtags",
                "label": "Hashtag wajib campaign",
                "status": "pass",
                "detail": f"Semua {len(normalized_required)} hashtag wajib sudah terpasang.",
            })
    else:
        checks.append({
            "id": "required_hashtags",
            "label": "Hashtag wajib campaign",
            "status": "pass",
            "detail": "Tidak ada hashtag wajib dari campaign aktif.",
        })

    vcodec = str(metadata.get("video_codec") or "").lower()
    acodec = str(metadata.get("audio_codec") or "").lower()
    faststart = bool(metadata.get("faststart"))
    codec_ok = vcodec in {"h264", "hevc"} and (not metadata.get("has_audio", True) or acodec == "aac")

    if codec_ok and faststart:
        checks.append({
            "id": "codec_faststart",
            "label": "Codec & faststart MP4",
            "status": "pass",
            "detail": f"{vcodec.upper()}/{acodec.upper() or 'NO-AUDIO'} dengan moov faststart siap stream.",
        })
    else:
        issues = []
        if not codec_ok:
            issues.append(f"codec {vcodec or '?'}/{acodec or '?'} (ideal H264/AAC)")
        if not faststart:
            issues.append("belum +faststart")
        checks.append({
            "id": "codec_faststart",
            "label": "Codec & faststart MP4",
            "status": "warn",
            "detail": f"Perlu perhatian: {', '.join(issues)}.",
        })

    width = int(metadata.get("width") or 0)
    height = int(metadata.get("height") or 0)
    if width > 0 and height > 0:
        if height > width:
            checks.append({
                "id": "aspect_ratio",
                "label": "Rasio vertikal 9:16",
                "status": "pass",
                "detail": f"Resolusi {width}x{height} (vertikal).",
            })
        else:
            checks.append({
                "id": "aspect_ratio",
                "label": "Rasio vertikal 9:16",
                "status": "warn",
                "detail": f"Resolusi {width}x{height} bukan vertikal; cek framing untuk TikTok/Reels.",
            })

    return {
        "checks": checks,
        "missing_hashtags": missing_hashtags,
    }


def _compute_deterministic_score(checks: Sequence[Dict[str, str]]) -> int:
    score = 100
    for item in checks:
        st = item.get("status")
        if st == "fail":
            score -= 28
        elif st == "warn":
            score -= 10
    return max(0, min(100, score))


def _needs_visual_brief_check(campaign: Optional[Dict[str, Any]]) -> bool:
    if not isinstance(campaign, dict):
        return False
    combined = f"{campaign.get('forbidden_rules') or ''} {campaign.get('raw_brief') or ''}".strip()
    return bool(combined and _VISUAL_BRIEF_RE.search(combined))


def _extract_mid_frame_png(video_path: str | Path, duration_sec: float) -> Optional[bytes]:
    src = Path(video_path)
    if not src.is_file():
        return None
    target_sec = max(0.0, min(max(0.0, float(duration_sec or 0.0) - 0.1), float(duration_sec or 0.0) * 0.5))
    tmp_path: Optional[Path] = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
            tmp_path = Path(tmp.name)
        res = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-loglevel",
                "error",
                "-ss",
                f"{target_sec:.2f}",
                "-i",
                str(src),
                "-frames:v",
                "1",
                str(tmp_path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if res.returncode != 0 or not tmp_path.is_file():
            return None
        data = tmp_path.read_bytes()
        return data if data else None
    except Exception:
        return None
    finally:
        if tmp_path is not None:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass


def _run_visual_brief_audit(
    video_path: str | Path,
    duration_sec: float,
    campaign: Dict[str, Any],
    config: Optional[Dict[str, Any]] = None,
    visual_llm_callable: Optional[Callable[[str, bytes, str], str]] = None,
) -> Dict[str, str]:
    fallback = {
        "id": "visual_brief",
        "label": "Cek visual & watermark",
        "status": "warn",
        "detail": "Brief menyebut syarat visual/watermark; cek manual di preview frame video.",
    }
    frame_bytes = _extract_mid_frame_png(video_path, duration_sec)
    if not frame_bytes:
        return fallback

    prompt = _VISUAL_AUDIT_PROMPT.format(
        campaign_title=campaign.get("title") or "(tanpa judul)",
        forbidden_rules=campaign.get("forbidden_rules") or "-",
        raw_brief=str(campaign.get("raw_brief") or "-")[:900],
    )
    try:
        if visual_llm_callable is not None:
            raw_reply = visual_llm_callable(prompt, frame_bytes, "image/png")
        else:
            raw_reply = _call_gemini_multimodal(prompt, frame_bytes, "image/png", config=config)
        parsed = _extract_json_object(raw_reply)
        status = str(parsed.get("status") or "warn").strip().lower()
        if status not in {"pass", "warn", "fail"}:
            status = "warn"
        detail = str(parsed.get("detail") or "").strip() or fallback["detail"]
        return {
            "id": "visual_brief",
            "label": "Cek visual & watermark",
            "status": status,
            "detail": detail[:180],
        }
    except Exception:
        return fallback


def audit_clip_for_publish(
    video_path: str | Path,
    vtt_path: Optional[str | Path] = None,
    campaign: Optional[Dict[str, Any]] = None,
    caption: str = "",
    hashtags: Optional[Sequence[str]] = None,
    clip_title: str = "",
    run_ai: bool = True,
    config: Optional[Dict[str, Any]] = None,
    llm_callable: Optional[Callable[[str], str]] = None,
    visual_llm_callable: Optional[Callable[[str, bytes, str], str]] = None,
) -> Dict[str, Any]:
    """Run deterministic media checks plus optional LLM hook/brief review."""
    metadata = probe_video_metadata(video_path)
    intro_dead_air = detect_intro_dead_air(video_path) if metadata.get("has_audio", True) else 0.0
    metadata["intro_dead_air_sec"] = intro_dead_air

    det = check_deterministic_rules(
        metadata=metadata,
        intro_dead_air_sec=intro_dead_air,
        campaign=campaign,
        caption=caption,
        hashtags=hashtags,
    )
    checks = det["checks"]
    missing_hashtags = det["missing_hashtags"]

    if run_ai and _needs_visual_brief_check(campaign):
        checks.append(
            _run_visual_brief_audit(
                video_path=video_path,
                duration_sec=float(metadata.get("duration_sec") or 0.0),
                campaign=campaign or {},
                config=config,
                visual_llm_callable=visual_llm_callable,
            )
        )

    cues = parse_vtt_cues(vtt_path)
    first_3s_text = extract_first_3s_text(cues)
    transcript_excerpt = " ".join(c["text"] for c in cues)[:1400].strip()

    hook_score: Optional[int] = None
    hook_verdict: Optional[str] = None
    hook_feedback = (
        "Transkrip 3 detik pertama belum tersedia; cek hook secara manual di video."
        if not first_3s_text
        else "Audit AI belum dijalankan."
    )
    brief_compliance = "patuh"
    brief_notes: List[str] = []
    caption_suggestions: List[str] = []
    ai_used = False
    ai_error: Optional[str] = None

    if run_ai:
        try:
            caller = llm_callable or create_llm_callable(config)
            prompt = _AUDIT_PROMPT.format(
                title=clip_title or "(tanpa judul)",
                duration_sec=float(metadata.get("duration_sec") or 0.0),
                first_3s_text=first_3s_text or "(kosong / tidak ada ucapan terdeteksi di 3 detik pertama)",
                transcript_excerpt=transcript_excerpt or "(tidak ada transkrip)",
                caption=(caption or "").strip() or "(belum diisi)",
                hashtags=", ".join(hashtags or []) or "(belum ada)",
                campaign_title=(campaign or {}).get("title") or "(tidak terikat campaign)",
                forbidden_rules=(campaign or {}).get("forbidden_rules") or "-",
                sound_note=(campaign or {}).get("sound_note") or "-",
                raw_brief=str((campaign or {}).get("raw_brief") or "-")[:900],
            )
            raw_reply = caller(prompt)
            parsed = _extract_json_object(raw_reply)

            raw_hscore = parsed.get("hook_score")
            if isinstance(raw_hscore, (int, float)) and not isinstance(raw_hscore, bool):
                hook_score = max(0, min(100, int(round(float(raw_hscore)))))
            elif isinstance(raw_hscore, str) and raw_hscore.strip().isdigit():
                hook_score = max(0, min(100, int(raw_hscore.strip())))

            verdict_raw = str(parsed.get("hook_verdict") or "").strip().lower()
            if verdict_raw in {"kuat", "cukup", "lemah"}:
                hook_verdict = verdict_raw
            elif hook_score is not None:
                hook_verdict = "kuat" if hook_score >= 70 else "cukup" if hook_score >= 45 else "lemah"

            fb = str(parsed.get("hook_feedback") or "").strip()
            if fb:
                hook_feedback = fb

            comp_raw = str(parsed.get("brief_compliance") or "patuh").strip().lower()
            if comp_raw in {"patuh", "perlu_cek", "melanggar"}:
                brief_compliance = comp_raw

            raw_notes = parsed.get("brief_notes")
            if isinstance(raw_notes, list):
                brief_notes = [str(n).strip() for n in raw_notes if str(n).strip()][:5]

            raw_caps = parsed.get("caption_suggestions")
            if isinstance(raw_caps, list):
                caption_suggestions = [
                    str(c).replace("\u2014", ",").strip()
                    for c in raw_caps
                    if str(c).strip()
                ][:3]

            ai_used = True
        except Exception as exc:
            ai_error = str(exc)

    det_score = _compute_deterministic_score(checks)
    if hook_score is not None:
        final_score = int(round(det_score * 0.55 + hook_score * 0.45))
    else:
        final_score = det_score
    if brief_compliance == "melanggar":
        final_score = min(final_score, 35)
    final_score = max(0, min(100, final_score))

    has_fail = any(c["status"] == "fail" for c in checks) or brief_compliance == "melanggar"
    has_warn = (
        any(c["status"] == "warn" for c in checks)
        or brief_compliance == "perlu_cek"
        or (hook_score is not None and hook_score < 60)
    )
    if has_fail:
        readiness = "blocked"
    elif has_warn:
        readiness = "needs_fix"
    else:
        readiness = "ready"

    return {
        "readiness": readiness,
        "score": final_score,
        "metadata": metadata,
        "checks": checks,
        "hook_audit": {
            "first_3s_text": first_3s_text,
            "score": hook_score,
            "verdict": hook_verdict,
            "feedback": hook_feedback,
        },
        "brief_audit": {
            "compliance": brief_compliance,
            "notes": brief_notes,
        },
        "caption_suggestions": caption_suggestions,
        "missing_hashtags": missing_hashtags,
        "ai_used": ai_used,
        "ai_error": ai_error,
    }
