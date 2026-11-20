"""Real-audience signals for highlight ranking + an explainable score breakdown.

Most clipping tools rank moments with an LLM alone and show an opaque
"virality score". This module adds two evidence sources that come for free
from yt-dlp metadata and shows exactly where every point of the final score
came from:

  * YouTube "Most replayed" heatmap  — where viewers actually rewatch.
  * Timestamped comments ("3:42 omg")  — where viewers point at moments.

Everything here is best-effort: any network / extractor failure results in
``None`` signals and the pipeline silently falls back to LLM + audio only.
"""
import math
import re
import statistics
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from .job_manager import log_job_message

# hh:mm:ss or mm:ss, not glued to other digits/colons.
_TIMESTAMP_RE = re.compile(r"(?<![\d:])(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)(?![\d:])")

REPLAY_PROFILE_BINS = 20
MAX_REPLAY_BOOST = 15
MAX_COMMENT_BOOST = 10
COMMENT_WINDOW_PAD_SECONDS = 2.0
DEFAULT_MAX_COMMENTS = 300


def _clamp(value: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, value))


def _fmt_ts(seconds: float) -> str:
    total = int(max(0.0, seconds))
    return f"{total // 60}:{total % 60:02d}"


def is_remote_url(source: str) -> bool:
    return urlparse(source or "").scheme in ("http", "https")


# --------------------------------------------------------------------------- #
# Parsing
# --------------------------------------------------------------------------- #

def normalize_heatmap(raw: Any, duration: float = 0.0) -> List[Dict[str, float]]:
    """Normalize yt-dlp's ``heatmap`` into sorted ``{start, end, value}`` dicts."""
    if not isinstance(raw, list):
        return []
    max_end = duration if (math.isfinite(duration) and duration > 0) else float("inf")
    out: List[Dict[str, float]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        try:
            start = float(item.get("start_time"))
            end = float(item.get("end_time"))
            value = float(item.get("value"))
        except (TypeError, ValueError):
            continue
        if not all(math.isfinite(x) for x in (start, end, value)):
            continue
        if end <= start or start >= max_end:
            continue
        out.append({"start": max(0.0, start), "end": min(end, max_end), "value": _clamp(value)})
    out.sort(key=lambda x: x["start"])
    return out


def extract_comment_timestamps(comments: Any, duration: float = 0.0) -> List[Dict[str, Any]]:
    """Find timestamps mentioned in comments. Returns ``{time, text, likes}`` items."""
    if not isinstance(comments, list):
        return []
    max_t = duration if (math.isfinite(duration) and duration > 0) else float("inf")
    out: List[Dict[str, Any]] = []
    for c in comments:
        if not isinstance(c, dict):
            continue
        text = str(c.get("text") or "")
        if not text:
            continue
        try:
            likes = max(0, int(c.get("like_count") or 0))
        except (TypeError, ValueError):
            likes = 0
        seen: set = set()
        for m in _TIMESTAMP_RE.finditer(text):
            hours = int(m.group(1) or 0)
            t = float(hours * 3600 + int(m.group(2)) * 60 + int(m.group(3)))
            if t >= max_t or t in seen:
                continue
            seen.add(t)
            out.append({"time": t, "text": " ".join(text.split())[:160], "likes": likes})
    out.sort(key=lambda x: x["time"])
    return out


# --------------------------------------------------------------------------- #
# Fetching
# --------------------------------------------------------------------------- #

def fetch_viewer_signals(
    url: str,
    cookies_path: Optional[str] = None,
    max_comments: int = DEFAULT_MAX_COMMENTS,
    job_ctx: Optional[Any] = None,
) -> Optional[Dict[str, Any]]:
    """Fetch heatmap + timestamped comments for a remote video. Never raises."""
    if not is_remote_url(url):
        return None
    try:
        import yt_dlp  # type: ignore
    except ImportError:
        return None

    import os

    base_opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noprogress": True,
        "socket_timeout": 20,
        "retries": 3,
    }
    if cookies_path and os.path.isfile(cookies_path):
        base_opts["cookiefile"] = str(cookies_path)

    info: Optional[Dict[str, Any]] = None
    attempts = (
        {
            "getcomments": True,
            "extractor_args": {
                "youtube": {
                    "max_comments": [f"{max_comments},{max_comments},0,0"],
                    "comment_sort": ["top"],
                }
            },
        },
        {},  # comments failed → still try for heatmap alone
    )
    for extra in attempts:
        try:
            with yt_dlp.YoutubeDL({**base_opts, **extra}) as ydl:
                info = ydl.extract_info(url, download=False)
            break
        except Exception as e:  # noqa: BLE001 — best-effort enrichment
            log_job_message(f"[signals] yt-dlp metadata attempt failed: {e}", job_ctx=job_ctx)
            info = None

    if not isinstance(info, dict):
        return None

    duration = float(info.get("duration") or 0.0)
    heatmap = normalize_heatmap(info.get("heatmap"), duration)
    comment_times = extract_comment_timestamps(info.get("comments"), duration)
    if not heatmap and not comment_times:
        log_job_message("[signals] no heatmap or timestamped comments available for this video", job_ctx=job_ctx)
        return None

    log_job_message(
        f"[signals] heatmap bins={len(heatmap)}, timestamped comment mentions={len(comment_times)}",
        job_ctx=job_ctx,
    )
    return {
        "source": "youtube",
        "duration": duration,
        "heatmap": heatmap,
        "comment_times": comment_times,
    }


# --------------------------------------------------------------------------- #
# Prompt hint (timestamps + counts only — comment text is untrusted input)
# --------------------------------------------------------------------------- #

def build_viewer_hint(
    signals: Optional[Dict[str, Any]],
    offset: float = 0.0,
    window: Optional[float] = None,
    top_n: int = 5,
) -> str:
    """Describe audience hot spots using the same relative ``[Ns]`` time base as the transcript."""
    if not signals:
        return ""
    end_bound = (offset + window) if window else float("inf")
    lines: List[str] = []

    heatmap = [b for b in signals.get("heatmap", []) if b["end"] > offset and b["start"] < end_bound]
    if heatmap:
        values = [b["value"] for b in heatmap]
        floor = max(0.55, statistics.median(values))
        hot = sorted((b for b in heatmap if b["value"] >= floor), key=lambda b: b["value"], reverse=True)[:top_n]
        for b in sorted(hot, key=lambda b: b["start"]):
            lines.append(
                f"- Most replayed: [{max(0.0, b['start'] - offset):.0f}s - {max(0.0, b['end'] - offset):.0f}s] "
                f"intensity {b['value']:.2f}"
            )

    mentions = [c for c in signals.get("comment_times", []) if offset <= c["time"] < end_bound]
    if mentions:
        top = sorted(mentions, key=lambda c: c["likes"], reverse=True)[:top_n]
        for c in sorted(top, key=lambda c: c["time"]):
            lines.append(f"- Viewers reference [{c['time'] - offset:.0f}s] in comments ({c['likes']} likes)")

    if not lines:
        return ""
    return (
        "\n\nAudience evidence (real viewer behaviour, numbers only). Prefer highlights that cover "
        "these moments, but still obey every rule above:\n" + "\n".join(lines)
    )


# --------------------------------------------------------------------------- #
# Scoring
# --------------------------------------------------------------------------- #

def _replay_stats(heatmap: List[Dict[str, float]], start: float, end: float) -> Optional[Dict[str, Any]]:
    """Time-weighted mean + peak of the heatmap inside [start, end], plus a binned profile."""
    if not heatmap or end <= start:
        return None
    weighted = 0.0
    covered = 0.0
    peak = 0.0
    for b in heatmap:
        overlap = min(end, b["end"]) - max(start, b["start"])
        if overlap <= 0:
            continue
        weighted += b["value"] * overlap
        covered += overlap
        peak = max(peak, b["value"])
    if covered <= 0:
        return None

    step = (end - start) / REPLAY_PROFILE_BINS
    profile: List[float] = []
    for i in range(REPLAY_PROFILE_BINS):
        lo, hi = start + i * step, start + (i + 1) * step
        w = c = 0.0
        for b in heatmap:
            ov = min(hi, b["end"]) - max(lo, b["start"])
            if ov > 0:
                w += b["value"] * ov
                c += ov
        profile.append(round(w / c, 2) if c > 0 else 0.0)
    return {"avg": weighted / covered, "peak": peak, "profile": profile}


def score_replay(h: Dict[str, Any], heatmap: List[Dict[str, float]]) -> Dict[str, Any]:
    stats = _replay_stats(heatmap, float(h["start_time"]), float(h["end_time"]))
    if not stats:
        return {"boost": 0}
    median = statistics.median(b["value"] for b in heatmap)
    strength = 0.6 * _clamp((stats["avg"] - median) / 0.35) + 0.4 * _clamp((stats["peak"] - median) / 0.5)
    return {
        "boost": int(round(MAX_REPLAY_BOOST * strength)),
        "avg": round(stats["avg"], 2),
        "peak": round(stats["peak"], 2),
        "profile": stats["profile"],
    }


def score_comments(h: Dict[str, Any], comment_times: List[Dict[str, Any]]) -> Dict[str, Any]:
    lo = float(h["start_time"]) - COMMENT_WINDOW_PAD_SECONDS
    hi = float(h["end_time"]) + COMMENT_WINDOW_PAD_SECONDS
    hits = [c for c in comment_times if lo <= c["time"] <= hi]
    if not hits:
        return {"boost": 0, "mentions": 0}
    weight = sum(1.0 + math.log10(1 + c["likes"]) for c in hits)
    best = max(hits, key=lambda c: c["likes"])
    return {
        "boost": int(round(MAX_COMMENT_BOOST * _clamp(weight / 6.0))),
        "mentions": len(hits),
        "top_comment": best["text"],
        "top_comment_likes": best["likes"],
    }


def apply_viewer_signals(
    highlights: List[Dict[str, Any]],
    signals: Optional[Dict[str, Any]],
    job_ctx: Optional[Any] = None,
) -> List[Dict[str, Any]]:
    """Attach replay/comment evidence + boosts to each highlight (copy, not in-place)."""
    if not highlights or not signals:
        return highlights
    heatmap = signals.get("heatmap") or []
    comment_times = signals.get("comment_times") or []
    out: List[Dict[str, Any]] = []
    for h in highlights:
        nh = dict(h)
        replay = score_replay(nh, heatmap) if heatmap else {"boost": 0}
        comments = score_comments(nh, comment_times) if comment_times else {"boost": 0, "mentions": 0}
        nh["replay_boost"] = replay["boost"]
        nh["comment_boost"] = comments["boost"]
        if "avg" in replay:
            nh["replay_avg"] = replay["avg"]
            nh["replay_peak"] = replay["peak"]
            nh["replay_profile"] = replay["profile"]
        nh["comment_mentions"] = comments.get("mentions", 0)
        if comments.get("top_comment"):
            nh["top_comment"] = comments["top_comment"]
            nh["top_comment_likes"] = comments["top_comment_likes"]
        if replay["boost"] or comments["boost"]:
            log_job_message(
                f"[signals] '{nh.get('title')}' replay +{replay['boost']} comments +{comments['boost']}",
                job_ctx=job_ctx,
            )
        out.append(nh)
    return out


def finalize_scores(highlights: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Compute the final score from its parts and attach ``score_breakdown``; sort best-first."""
    out: List[Dict[str, Any]] = []
    for h in highlights:
        nh = dict(h)
        base = int(nh.get("base_score", nh.get("score", 0)) or 0)
        audio = int(nh.get("audio_boost", 0) or 0)
        replay = int(nh.get("replay_boost", 0) or 0)
        comments = int(nh.get("comment_boost", 0) or 0)
        raw_total = base + audio + replay + comments
        final = max(0, min(100, raw_total))

        breakdown: Dict[str, Any] = {
            "base": base,
            "audio": audio,
            "replay": replay,
            "comments": comments,
            "final": final,
            "capped": raw_total > 100,
            "hook": str(nh.get("hook_sentence") or ""),
            "reason": str(nh.get("virality_reason") or ""),
            "evidence": {
                "audio_peak_db": nh.get("audio_peak_db"),
                "audio_spikes": nh.get("peak_spikes"),
                "replay_avg": nh.get("replay_avg"),
                "replay_peak": nh.get("replay_peak"),
                "comment_mentions": nh.get("comment_mentions", 0),
                "top_comment": nh.get("top_comment"),
                "top_comment_likes": nh.get("top_comment_likes"),
            },
            "replay_profile": nh.get("replay_profile") or [],
        }
        nh["score"] = final
        nh["score_breakdown"] = breakdown
        out.append(nh)
    out.sort(key=lambda x: int(x.get("score", 0)), reverse=True)
    return out
