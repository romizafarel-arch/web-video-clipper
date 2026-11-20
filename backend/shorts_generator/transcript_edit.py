"""Text-based editing: delete words in the transcript, the video follows.

The editor sends *source-time* ranges to remove (``cut_ranges``). This module:

  * detects filler words ("eee", "anu", "um"...) so they can be removed in one click,
  * validates / merges the ranges,
  * re-times transcript segments (and untrusted spans) onto the shortened
    timeline so subtitles stay in sync with the cut video.
"""
import math
import re
from typing import Any, Dict, List, Optional, Sequence, Tuple

Range = Tuple[float, float]

MAX_CUT_RANGES = 500
MIN_RANGE_SECONDS = 0.04
MERGE_GAP_SECONDS = 0.15
MIN_KEPT_SECONDS = 0.4
JOIN_FADE_SECONDS = 0.01

# Conservative on purpose: only sounds that are never content words.
# "anu" is the Indonesian "uhh, that thing". Users can still un-select any hit.
_FILLER_RE = re.compile(r"^(?:e{2,}h?|eh+|ehm+|em+|h?m{2,}|hm+|um+|uh+|er+|erm+|anu)$")
_STRIP_RE = re.compile(r"[^\w]+", re.UNICODE)


def is_filler(word: str) -> bool:
    cleaned = _STRIP_RE.sub("", str(word or "").lower())
    return bool(cleaned) and bool(_FILLER_RE.match(cleaned))


def collect_words(segments: Sequence[Dict[str, Any]], start: float, end: float) -> List[Dict[str, Any]]:
    """Flatten word-level timestamps inside [start, end] (absolute source time)."""
    out: List[Dict[str, Any]] = []
    for seg in segments or []:
        if not isinstance(seg, dict):
            continue
        for w in seg.get("words") or []:
            if not isinstance(w, dict):
                continue
            try:
                ws, we = float(w.get("start")), float(w.get("end"))
            except (TypeError, ValueError):
                continue
            text = str(w.get("word") or w.get("text") or "").strip()
            if not text or not (math.isfinite(ws) and math.isfinite(we)) or we <= ws:
                continue
            if we <= start or ws >= end:
                continue
            out.append({"word": text, "start": round(ws, 3), "end": round(we, 3), "filler": is_filler(text)})
    out.sort(key=lambda w: w["start"])
    for i, w in enumerate(out):
        w["i"] = i
    return out


def parse_cut_ranges(raw: Any, start: float, end: float) -> List[Range]:
    """Validate request payload → sorted, merged, clamped ranges. Raises ValueError on bad input."""
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("cut_ranges harus berupa daftar.")
    if len(raw) > MAX_CUT_RANGES:
        raise ValueError(f"cut_ranges terlalu banyak (maksimal {MAX_CUT_RANGES}).")
    ranges: List[Range] = []
    for item in raw:
        if not isinstance(item, dict) or isinstance(item.get("start"), bool) or isinstance(item.get("end"), bool):
            raise ValueError("Setiap cut_range harus berupa objek {start, end}.")
        try:
            s, e = float(item["start"]), float(item["end"])
        except (KeyError, TypeError, ValueError):
            raise ValueError("cut_range start/end harus berupa angka.")
        if not (math.isfinite(s) and math.isfinite(e)):
            raise ValueError("cut_range start/end harus berupa bilangan finite.")
        s, e = max(s, start), min(e, end)
        if e - s >= MIN_RANGE_SECONDS:
            ranges.append((s, e))
    return merge_ranges(ranges)


def merge_ranges(ranges: Sequence[Range], gap: float = MERGE_GAP_SECONDS) -> List[Range]:
    merged: List[Range] = []
    for s, e in sorted(ranges):
        if merged and s <= merged[-1][1] + gap:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return merged


def total_cut(ranges: Sequence[Range]) -> float:
    return sum(e - s for s, e in ranges)


def map_time(t: float, ranges: Sequence[Range]) -> float:
    """Map a source time onto the timeline with ``ranges`` removed."""
    removed = 0.0
    for s, e in ranges:
        if t >= e:
            removed += e - s
        elif t > s:
            removed += t - s
            break
        else:
            break
    return t - removed


def keep_intervals(duration: float, ranges: Sequence[Range]) -> List[Range]:
    """Complement of ``ranges`` inside [0, duration] (clip-relative seconds)."""
    keep: List[Range] = []
    cur = 0.0
    for s, e in ranges:
        if s - cur > 0.01:
            keep.append((cur, s))
        cur = max(cur, e)
    if duration - cur > 0.01:
        keep.append((cur, duration))
    return keep


def retime_segments(segments: Sequence[Dict[str, Any]], ranges: Sequence[Range]) -> List[Dict[str, Any]]:
    """Drop removed words and shift the rest onto the shortened timeline."""
    if not ranges:
        return [dict(s) for s in segments or [] if isinstance(s, dict)]

    def inside(ws: float, we: float) -> bool:
        mid = (ws + we) / 2.0
        return any(s <= mid <= e for s, e in ranges)

    out: List[Dict[str, Any]] = []
    for seg in segments or []:
        if not isinstance(seg, dict):
            continue
        try:
            seg_s, seg_e = float(seg.get("start", 0.0)), float(seg.get("end", 0.0))
        except (TypeError, ValueError):
            continue
        words = seg.get("words")
        if isinstance(words, list) and words:
            kept: List[Dict[str, Any]] = []
            for w in words:
                try:
                    ws, we = float(w["start"]), float(w["end"])
                except (KeyError, TypeError, ValueError):
                    continue
                if inside(ws, we):
                    continue
                nw = dict(w)
                nw["start"], nw["end"] = map_time(ws, ranges), map_time(we, ranges)
                if nw["end"] > nw["start"]:
                    kept.append(nw)
            if not kept:
                continue
            nseg = dict(seg)
            nseg["words"] = kept
            nseg["start"], nseg["end"] = kept[0]["start"], kept[-1]["end"]
            nseg["text"] = " ".join(str(w.get("word") or w.get("text") or "").strip() for w in kept).strip()
            out.append(nseg)
        else:
            if inside(seg_s, seg_e):
                continue
            nseg = dict(seg)
            nseg["start"], nseg["end"] = map_time(seg_s, ranges), map_time(seg_e, ranges)
            if nseg["end"] > nseg["start"]:
                out.append(nseg)
    return out


def retime_spans(spans: Optional[Sequence[Dict[str, Any]]], ranges: Sequence[Range]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for sp in spans or []:
        try:
            s, e = map_time(float(sp.get("start", 0.0)), ranges), map_time(float(sp.get("end", 0.0)), ranges)
        except (AttributeError, TypeError, ValueError):
            continue
        if e > s:
            out.append({**sp, "start": s, "end": e})
    return out


def apply_cuts_to_clip(
    cut_path: str,
    clip_start: float,
    clip_end: float,
    ranges: Sequence[Range],
) -> float:
    """Remove ``ranges`` (absolute source seconds) from an already-cut clip file, in place.

    Returns the new clip duration. Raises RuntimeError when nothing sensible would remain.
    """
    import os

    from .silence_cutter import render_keep_intervals

    rel = [(s - clip_start, e - clip_start) for s, e in ranges]
    clip_dur = clip_end - clip_start
    keep = keep_intervals(clip_dur, rel)
    kept = sum(e - s for s, e in keep)
    if not keep or kept < MIN_KEPT_SECONDS:
        raise RuntimeError("Hasil potongan transkrip terlalu pendek (minimal 0.4 detik tersisa).")

    tmp_path = cut_path + ".tcut.mp4"
    try:
        ok = render_keep_intervals(cut_path, tmp_path, keep, fade_seconds=JOIN_FADE_SECONDS)
        if not ok:
            raise RuntimeError("FFmpeg menghasilkan file kosong saat memotong transkrip.")
        os.replace(tmp_path, cut_path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
    return kept
