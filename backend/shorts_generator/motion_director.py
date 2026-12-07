"""AI Motion Director for Hybrid Talking-Head + Full-Screen Motion Graphic specs (v2).

Generates, validates, and clamps data-driven `HybridMotionSpec` JSON timelines
compatible with `frontend/src/remotion/HybridMotionComposition.tsx`.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from shorts_generator.highlights import _parse_json_loose, call_muapi_llm

VALID_THEMES = (
    "slate_crimson",
    "olive_finance",
    "midnight_tech",
    "warm_editorial",
    "monochrome_bold",
)

VALID_ARCHETYPES = (
    "metaphor_stage",
    "surface_vs_depth",
    "metric_counter",
    "process_cycle",
    "pill_stack",
)

VALID_TONES = ("accent", "danger", "positive", "warning", "neutral")

THEME_KEYWORDS: Dict[str, Tuple[str, ...]] = {
    "olive_finance": (
        "uang", "duit", "gaji", "bisnis", "investasi", "saham", "profit",
        "omzet", "cuan", "dompet", "harga", "kaya", "miskin", "ekonomi",
        "saldo", "rupiah", "modal", "uangnya", "finance", "money", "income",
    ),
    "slate_crimson": (
        "luka", "trauma", "infeksi", "sakit", "parah", "sembuh", "mental",
        "depresi", "stres", "cemas", "bahaya", "perban", "darah", "medis",
        "penyakit", "gagal", "rusak", "toxic", "burnout", "psikologi",
    ),
    "midnight_tech": (
        "ai", "coding", "kode", "aplikasi", "software", "algoritma", "data",
        "server", "api", "sistem", "teknologi", "startup", "saas", "automasi",
        "website", "model", "prompt", "python", "react", "database",
    ),
    "warm_editorial": (
        "hidup", "waktu", "keluarga", "teman", "relasi", "cerita", "sejarah",
        "filsafat", "kebiasaan", "belajar", "tumbuh", "cinta", "mimpi",
        "pengalaman", "orang tua", "perspektif", "makna", "sabar",
    ),
    "monochrome_bold": (
        "fakta", "bohong", "mitos", "opini", "salah", "realita", "aturan",
        "rahasia", "stop", "jangan", "harus", "kunci", "beda", "kontras",
    ),
}

LLMFn = Callable[[str], str]


def detect_footage_tone_fast(video_path: Path) -> Dict[str, Any]:
    """Sample 3 frames via OpenCV to classify lighting/color mood without subprocess overhead."""
    try:
        import cv2
        import numpy as np
    except Exception:
        return {"tone": "neutral_studio", "mean_luma": 90.0, "warmth": 0.0}

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return {"tone": "neutral_studio", "mean_luma": 90.0, "warmth": 0.0}

    total = max(1, int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 1))
    lumas: List[float] = []
    warmths: List[float] = []
    try:
        for ratio in (0.15, 0.5, 0.85):
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(total * ratio))
            ok, bgr = cap.read()
            if not ok or bgr is None:
                continue
            small = cv2.resize(bgr, (96, 170), interpolation=cv2.INTER_AREA)
            b, g, r = cv2.split(small.astype(np.float32))
            lumas.append(float(np.mean(0.114 * b + 0.587 * g + 0.299 * r)))
            warmths.append(float(np.mean(r - b)))
    finally:
        cap.release()

    mean_luma = float(np.mean(lumas)) if lumas else 90.0
    warmth = float(np.mean(warmths)) if warmths else 0.0

    if mean_luma < 58:
        tone = "dark_studio"
    elif warmth <= -6.0:
        tone = "cool_slate"
    elif warmth >= 12.0:
        tone = "warm_indoor"
    else:
        tone = "neutral_studio"

    return {
        "tone": tone,
        "mean_luma": round(mean_luma, 1),
        "warmth": round(warmth, 1),
    }


def recommend_theme(transcript_text: str, footage_tone: str = "neutral_studio") -> str:
    """Pick the best context-driven theme from transcript semantics + footage lighting."""
    low = transcript_text.lower()
    scores: Dict[str, int] = {t: 0 for t in VALID_THEMES}

    for theme_id, keywords in THEME_KEYWORDS.items():
        for kw in keywords:
            if re.search(rf"\b{re.escape(kw)}\b", low):
                scores[theme_id] += 2
            elif len(kw) >= 4 and kw in low:
                scores[theme_id] += 1

    best_theme = max(VALID_THEMES, key=lambda t: scores[t])
    if scores[best_theme] > 0:
        return best_theme

    # No strong semantic hit: harmonize with footage lighting tone
    if footage_tone == "warm_indoor":
        return "warm_editorial"
    if footage_tone == "cool_slate":
        return "slate_crimson"
    if footage_tone == "dark_studio":
        return "monochrome_bold"
    return "slate_crimson"


def parse_vtt_to_words(vtt_path: Path) -> List[Dict[str, Any]]:
    """Fallback word-level timestamp extractor from clip WebVTT if Whisper word data is missing."""
    if not vtt_path.is_file():
        return []
    text = vtt_path.read_text(encoding="utf-8", errors="ignore")
    cue_re = re.compile(
        r"(\d{2}):(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[.,](\d{3})[^\n]*\n(.*?)(?=\n\n|\Z)",
        re.S,
    )
    words: List[Dict[str, Any]] = []
    for m in cue_re.finditer(text):
        h1, m1, s1, ms1, h2, m2, s2, ms2, body = m.groups()
        start_ms = ((int(h1) * 3600 + int(m1) * 60 + int(s1)) * 1000) + int(ms1)
        end_ms = ((int(h2) * 3600 + int(m2) * 60 + int(s2)) * 1000) + int(ms2)
        if end_ms <= start_ms:
            continue
        clean = re.sub(r"<[^>]+>", "", body).replace("\n", " ").strip()
        tokens = [tok for tok in clean.split() if tok]
        if not tokens:
            continue
        weights = [max(2, len(tok)) for tok in tokens]
        total_w = sum(weights)
        span = end_ms - start_ms
        cursor = float(start_ms)
        for idx, tok in enumerate(tokens):
            dur = (end_ms - cursor) if idx == len(tokens) - 1 else (weights[idx] / total_w) * span
            w_start = int(round(cursor))
            w_end = int(round(min(end_ms, cursor + max(60.0, dur))))
            words.append({"word": tok, "startMs": w_start, "endMs": max(w_start + 50, w_end)})
            cursor = float(w_end)
    return words


def normalize_clip_words(raw_words: List[Dict[str, Any]], clip_start_sec: float = 0.0) -> List[Dict[str, Any]]:
    """Normalize word dicts (seconds or ms) into clip-relative [{word, startMs, endMs}]."""
    out: List[Dict[str, Any]] = []
    for item in raw_words:
        if not isinstance(item, dict):
            continue
        tok = str(item.get("word") or item.get("text") or "").strip()
        if not tok:
            continue
        if "startMs" in item and "endMs" in item:
            s_ms = int(round(float(item["startMs"])))
            e_ms = int(round(float(item["endMs"])))
        else:
            s_sec = float(item.get("start", 0.0)) - clip_start_sec
            e_sec = float(item.get("end", s_sec + 0.2)) - clip_start_sec
            s_ms = int(round(max(0.0, s_sec) * 1000))
            e_ms = int(round(max(0.05, e_sec) * 1000))
        if e_ms <= s_ms:
            e_ms = s_ms + 80
        out.append({"word": tok, "startMs": max(0, s_ms), "endMs": e_ms})
    out.sort(key=lambda w: w["startMs"])
    return out


def _clean_short(text: object, max_chars: int = 36) -> str:
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(s) <= max_chars:
        return s
    cut = s[: max_chars - 1]
    if " " in cut:
        word_cut = cut.rsplit(" ", 1)[0].rstrip(" ,.;:!?-")
        if len(word_cut) >= max(4, max_chars // 2):
            return word_cut + "…"
    return cut.rstrip(" ,.;:!?-") + "…"


def _clamp_int(val: object, lo: int, hi: int, default: int) -> int:
    try:
        n = int(round(float(val)))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def _clamp_tone(val: object, default: str = "accent") -> str:
    s = str(val or "").strip().lower()
    return s if s in VALID_TONES else default


def _build_director_prompt(
    words: List[Dict[str, Any]],
    duration_ms: int,
    footage_tone: str,
    suggested_theme: str,
    theme_override: Optional[str],
) -> str:
    compact_words = " ".join(f"{w['word']}[{w['startMs']}]" for w in words[:260])
    locked_theme = theme_override if theme_override in VALID_THEMES else suggested_theme

    return f"""Kamu adalah AI Motion Director untuk video vertikal 9:16 (gaya editorial hybrid: Talking Head + Full-Screen Motion Graphic Explainer).

DATA KLIP:
- Durasi total: {duration_ms} ms ({duration_ms / 1000:.1f} detik)
- Tone footage asli: {footage_tone}
- Rekomendasi tema konteks: {locked_theme}
- Transkrip word-level (format `kata[startMs]`):
{compact_words}

PILIHAN TEMA (pilih 1 paling cocok dengan topik & mood, kecuali theme override):
- "slate_crimson": trauma, luka, psikologi, medis, warning, kesalahan fatal
- "olive_finance": uang, bisnis, gaji, investasi, ekonomi, growth
- "midnight_tech": AI, coding, SaaS, data, algoritma, sistem
- "warm_editorial": cerita hidup, filsafat, relasi, sejarah, edukasi hangat
- "monochrome_bold": opini tajam, fakta mengejutkan, debat, kontras

ATURAN SUTRADARA WAJIB:
1. Scene pertama (0..~3500-4800 ms) WAJIB kind="talking_head" dengan behindHeadTitle (1 kata pendek 3-9 huruf di "title", 1 kata eyebrow).
2. Scene terakhir (~3000-4800 ms terakhir hingga {duration_ms}) WAJIB kind="talking_head" dengan caption highlight solid_pill di kata penutup.
3. Di bagian tengah (saat pembicara jelaskan analogi, proses, angka, daftar, atau sebab-akibat), masukkan 1 atau 2 scene kind="explainer" (total durasi explainer 35%-60% dari video).
4. Semua timestamp (startMs, endMs, appearMs, actionAtMs, switchAtMs, highlightAtMs) WAJIB menempel ke angka [ms] kata asli di transkrip. Tidak boleh overlap!
5. Teks header & label wajib super singkat (2-4 kata, huruf kapital rapi, tidak kepanjangan di layar HP).

ARCHETYPE EXPLAINER YANG TERSEDIA (pilih yang paling pas dengan makna ucapan):
1) "surface_vs_depth": bandingkan permukaan/ekspektasi vs realita/dampak di dalam + meter angka.
   payload: {{"archetype":"surface_vs_depth","headerPrefix":"...","headerHighlight":"...","tags":[{{"text":"...","appearMs":0,"tone":"danger|accent"}}],"surfaceLabel":"...","surfaceTitle":"...","depthLabel":"...","metricFrom":15,"metricTo":100,"metricSuffix":"%","milestonesMs":[t1,t2,t3],"calloutLabel":"...","calloutStages":[{{"appearMs":0,"prefix":"...","highlight":"...","suffix":"...","tone":"accent|danger"}}]}}
2) "metric_counter": angka utama naik/turun real-time + kartu status bawah.
   payload: {{"archetype":"metric_counter","eyebrow":"...","titlePrefix":"...","titleHighlight":"...","valueFrom":350,"valueTo":0,"prefix":"Rp ","suffix":"k","direction":"down|up","statusLabel":"...","statusBefore":"...","statusAfter":"...","switchAtMs":0,"bottomCaption":"..."}}
3) "process_cycle": alur 2-3 langkah berurutan + tag pill + callout bawah.
   payload: {{"archetype":"process_cycle","headerPrefix":"...","headerHighlight":"...","tags":[{{"text":"...","appearMs":0,"tone":"accent"}}],"steps":[{{"label":"...","badge":"01","appearMs":0}},{{"label":"...","badge":"02","appearMs":0}}],"calloutLabel":"...","calloutStages":[{{"appearMs":0,"prefix":"...","highlight":"...","tone":"accent"}}]}}
4) "pill_stack": daftar 2-3 poin kunci muncul sinkron ucapan.
   payload: {{"archetype":"pill_stack","eyebrow":"...","titlePrefix":"...","titleHighlight":"...","items":[{{"label":"...","detail":"...","appearMs":0,"tone":"accent|danger|neutral"}}]}}
5) "metaphor_stage": khusus analogi visual luka/perban atau dompet terkuras.
   payload: {{"archetype":"metaphor_stage","visual":"wound_bandage|wallet_drain","phaseBefore":{{"eyebrow":"...","title":"...","titleHighlight":"...","titleHighlightTone":"danger","bottomPrefix":"...","bottomHighlight":"...","bottomSuffix":"..."}},"phaseAfter":{{"switchAtMs":0,"eyebrow":"...","title":"...","titleHighlight":"...","titleHighlightTone":"accent","bottomPrefix":"...","bottomHighlight":"..."}},"rejectAtMs":0,"actionAtMs":0,"statusCard":{{"label":"...","beforeText":"...","beforeMetricFrom":30,"beforeMetricTo":0,"beforeMetricPrefix":"...","beforeMetricSuffix":"%","beforeTone":"warning","afterText":"...","afterMetricText":"...","afterTone":"danger"}}}}

OUTPUT: Kembalikan HANYA JSON valid (tanpa teks lain):
{{
  "theme": "{locked_theme}",
  "scenes": [
    {{
      "kind": "talking_head",
      "id": "scene-1-hook",
      "startMs": 0,
      "endMs": 4100,
      "cameraZoom": {{"from": 1.0, "to": 1.06, "originX": 52, "originY": 35}},
      "behindHeadTitle": {{"eyebrow": "TOPIK", "title": "KUNCI", "startMs": 200, "endMs": 3900}},
      "captions": [
        {{"id": "cap-1", "startMs": 0, "endMs": 2000, "leadText": "...", "highlightText": "...", "highlightAtMs": 800, "highlightStyle": "accent", "pillTone": "accent"}},
        {{"id": "cap-2", "startMs": 2000, "endMs": 3900, "leadText": "...", "highlightText": "...", "highlightAtMs": 2600, "highlightStyle": "pill", "pillTone": "danger", "popSfx": true}}
      ]
    }},
    {{
      "kind": "explainer",
      "id": "scene-2-explainer",
      "startMs": 4100,
      "endMs": 14500,
      "payload": {{ ... }}
    }},
    {{
      "kind": "talking_head",
      "id": "scene-3-closing",
      "startMs": 14500,
      "endMs": {duration_ms},
      "cameraZoom": {{"from": 1.05, "to": 1.01, "originX": 52, "originY": 35}},
      "captions": [
        {{"id": "cap-end", "startMs": 14700, "endMs": {duration_ms - 100}, "leadText": "...", "highlightText": "...", "highlightAtMs": 15600, "highlightStyle": "solid_pill", "pillTone": "accent", "popSfx": true}}
      ]
    }}
  ]
}}"""


def _sanitize_explainer_payload(raw_payload: Any, start_ms: int, end_ms: int) -> Dict[str, Any]:
    """Validate and clamp an explainer payload to guarantee safe Remotion rendering."""
    p = raw_payload if isinstance(raw_payload, dict) else {}
    archetype = str(p.get("archetype") or "").strip()
    mid_ms = start_ms + (end_ms - start_ms) // 2

    if archetype == "metaphor_stage":
        visual = str(p.get("visual") or "wound_bandage")
        if visual not in ("wound_bandage", "wallet_drain", "shield_crack"):
            visual = "wound_bandage"
        pb = p.get("phaseBefore") if isinstance(p.get("phaseBefore"), dict) else {}
        pa = p.get("phaseAfter") if isinstance(p.get("phaseAfter"), dict) else {}
        sc = p.get("statusCard") if isinstance(p.get("statusCard"), dict) else {}
        switch_ms = _clamp_int(pa.get("switchAtMs"), start_ms + 600, max(start_ms + 700, end_ms - 800), mid_ms)
        action_ms = _clamp_int(p.get("actionAtMs"), switch_ms, max(switch_ms + 100, end_ms - 400), min(end_ms - 400, switch_ms + 500))
        reject_ms = _clamp_int(p.get("rejectAtMs"), start_ms + 400, switch_ms, start_ms + (switch_ms - start_ms) // 2)
        return {
            "archetype": "metaphor_stage",
            "visual": visual,
            "phaseBefore": {
                "eyebrow": _clean_short(pb.get("eyebrow") or "BUKAN SOLUSI", 28),
                "title": _clean_short(pb.get("title") or "", 22),
                "titleHighlight": _clean_short(pb.get("titleHighlight") or "SEBELUMNYA", 24),
                "titleHighlightTone": _clamp_tone(pb.get("titleHighlightTone"), "danger"),
                "bottomPrefix": _clean_short(pb.get("bottomPrefix") or "TANPA", 22),
                "bottomHighlight": _clean_short(pb.get("bottomHighlight") or "DIBERSIHIN", 22),
                "bottomSuffix": _clean_short(pb.get("bottomSuffix") or "", 18),
            },
            "phaseAfter": {
                "switchAtMs": switch_ms,
                "eyebrow": _clean_short(pa.get("eyebrow") or "MALAH LANGSUNG", 28),
                "title": _clean_short(pa.get("title") or "DITUTUP", 22),
                "titleHighlight": _clean_short(pa.get("titleHighlight") or "PAKSA", 24),
                "titleHighlightTone": _clamp_tone(pa.get("titleHighlightTone"), "accent"),
                "bottomPrefix": _clean_short(pa.get("bottomPrefix") or "LANGSUNG", 22),
                "bottomHighlight": _clean_short(pa.get("bottomHighlight") or "DITAMBEL", 22),
                "bottomSuffix": _clean_short(pa.get("bottomSuffix") or "", 18),
            },
            "rejectAtMs": reject_ms,
            "actionAtMs": action_ms,
            "statusCard": {
                "label": _clean_short(sc.get("label") or "STATUS", 22),
                "beforeText": _clean_short(sc.get("beforeText") or "TERBUKA", 26),
                "beforeMetricFrom": _clamp_int(sc.get("beforeMetricFrom"), 0, 1000, 30),
                "beforeMetricTo": _clamp_int(sc.get("beforeMetricTo"), 0, 1000, 0),
                "beforeMetricPrefix": _clean_short(sc.get("beforeMetricPrefix") or "", 12),
                "beforeMetricSuffix": _clean_short(sc.get("beforeMetricSuffix") or "%", 6),
                "beforeTone": _clamp_tone(sc.get("beforeTone"), "warning"),
                "afterText": _clean_short(sc.get("afterText") or "DITUTUP PAKSA", 26),
                "afterMetricText": _clean_short(sc.get("afterMetricText") or "BAHAYA!", 16),
                "afterTone": _clamp_tone(sc.get("afterTone"), "danger"),
            },
        }

    if archetype == "surface_vs_depth":
        raw_tags = p.get("tags") if isinstance(p.get("tags"), list) else []
        tags = [
            {
                "text": _clean_short(t.get("text") or "POIN", 22),
                "appearMs": _clamp_int(t.get("appearMs"), start_ms, end_ms - 200, start_ms + 800 + idx * 900),
                "tone": _clamp_tone(t.get("tone"), "danger" if idx == 0 else "accent"),
            }
            for idx, t in enumerate(raw_tags[:3])
            if isinstance(t, dict)
        ]
        raw_stages = p.get("calloutStages") if isinstance(p.get("calloutStages"), list) else []
        stages = [
            {
                "appearMs": _clamp_int(s.get("appearMs"), start_ms, end_ms - 100, start_ms + idx * 1200),
                "prefix": _clean_short(s.get("prefix") or "", 22),
                "highlight": _clean_short(s.get("highlight") or "DAMPAK NYATA", 26),
                "suffix": _clean_short(s.get("suffix") or "", 20),
                "tone": _clamp_tone(s.get("tone"), "danger" if idx > 0 else "accent"),
            }
            for idx, s in enumerate(raw_stages[:3])
            if isinstance(s, dict)
        ]
        if not stages:
            stages = [{"appearMs": start_ms, "highlight": "DAMPAK DI DALAM", "tone": "danger"}]
        span = max(300, end_ms - start_ms)
        raw_ms = p.get("milestonesMs")
        if isinstance(raw_ms, list) and len(raw_ms) == 3:
            m1 = _clamp_int(raw_ms[0], start_ms + 200, end_ms - 400, start_ms + int(span * 0.4))
            m2 = _clamp_int(raw_ms[1], m1 + 100, end_ms - 200, start_ms + int(span * 0.7))
            m3 = _clamp_int(raw_ms[2], m2 + 100, end_ms, start_ms + int(span * 0.9))
            milestones = [m1, m2, m3]
        else:
            milestones = [start_ms + int(span * 0.4), start_ms + int(span * 0.72), start_ms + int(span * 0.92)]
        return {
            "archetype": "surface_vs_depth",
            "headerPrefix": _clean_short(p.get("headerPrefix") or "AKIBATNYA", 20),
            "headerHighlight": _clean_short(p.get("headerHighlight") or "DI DALAM", 20),
            "tags": tags,
            "surfaceLabel": _clean_short(p.get("surfaceLabel") or "DI LUAR", 22),
            "surfaceTitle": _clean_short(p.get("surfaceTitle") or "KELIATAN AMAN", 26),
            "depthLabel": _clean_short(p.get("depthLabel") or "RISIKO", 24),
            "metricFrom": _clamp_int(p.get("metricFrom"), 0, 9999, 18),
            "metricTo": _clamp_int(p.get("metricTo"), 1, 9999, 100),
            "metricSuffix": _clean_short(p.get("metricSuffix") or "%", 6),
            "milestonesMs": milestones,
            "calloutLabel": _clean_short(p.get("calloutLabel") or "KONDISI SEBENARNYA", 28),
            "calloutStages": stages,
        }

    if archetype == "metric_counter":
        direction = "down" if str(p.get("direction") or "").lower() == "down" else "up"
        return {
            "archetype": "metric_counter",
            "eyebrow": _clean_short(p.get("eyebrow") or "REALITA ANGKA", 26),
            "titlePrefix": _clean_short(p.get("titlePrefix") or "DAMPAK", 20),
            "titleHighlight": _clean_short(p.get("titleHighlight") or "NYATA", 22),
            "valueFrom": _clamp_int(p.get("valueFrom"), 0, 999999, 100 if direction == "down" else 0),
            "valueTo": _clamp_int(p.get("valueTo"), 0, 999999, 0 if direction == "down" else 100),
            "prefix": _clean_short(p.get("prefix") or "", 8),
            "suffix": _clean_short(p.get("suffix") or "%", 8),
            "direction": direction,
            "statusLabel": _clean_short(p.get("statusLabel") or "STATUS", 22),
            "statusBefore": _clean_short(p.get("statusBefore") or "AWALNYA", 24),
            "statusAfter": _clean_short(p.get("statusAfter") or "AKHIRNYA", 24),
            "switchAtMs": _clamp_int(p.get("switchAtMs"), start_ms + 400, max(start_ms + 500, end_ms - 300), mid_ms),
            "bottomCaption": _clean_short(p.get("bottomCaption") or "PERHATIKAN POLANYA", 34),
        }

    if archetype == "process_cycle":
        raw_tags = p.get("tags") if isinstance(p.get("tags"), list) else []
        tags = [
            {
                "text": _clean_short(t.get("text") or "TAHAP", 22),
                "appearMs": _clamp_int(t.get("appearMs"), start_ms, end_ms - 200, start_ms + 500 + idx * 700),
                "tone": _clamp_tone(t.get("tone"), "accent"),
            }
            for idx, t in enumerate(raw_tags[:3])
            if isinstance(t, dict)
        ]
        raw_steps = p.get("steps") if isinstance(p.get("steps"), list) else []
        steps = [
            {
                "label": _clean_short(s.get("label") or f"LANGKAH {idx + 1}", 28),
                "badge": _clean_short(s.get("badge") or f"0{idx + 1}", 4),
                "appearMs": _clamp_int(s.get("appearMs"), start_ms, end_ms - 200, start_ms + idx * 900),
            }
            for idx, s in enumerate(raw_steps[:3])
            if isinstance(s, dict)
        ]
        if not steps:
            steps = [
                {"label": "PROSES AWAL", "badge": "01", "appearMs": start_ms + 200},
                {"label": "HASIL AKHIR", "badge": "02", "appearMs": mid_ms},
            ]
        raw_stages = p.get("calloutStages") if isinstance(p.get("calloutStages"), list) else []
        stages = [
            {
                "appearMs": _clamp_int(s.get("appearMs"), start_ms, end_ms - 100, start_ms + idx * 1200),
                "prefix": _clean_short(s.get("prefix") or "", 20),
                "highlight": _clean_short(s.get("highlight") or "SIKLUS BERULANG", 26),
                "tone": _clamp_tone(s.get("tone"), "accent"),
            }
            for idx, s in enumerate(raw_stages[:3])
            if isinstance(s, dict)
        ]
        if not stages:
            stages = [{"appearMs": start_ms, "highlight": "POLA BERULANG", "tone": "accent"}]
        return {
            "archetype": "process_cycle",
            "headerPrefix": _clean_short(p.get("headerPrefix") or "ALUR", 20),
            "headerHighlight": _clean_short(p.get("headerHighlight") or "PROSESNYA", 22),
            "tags": tags,
            "steps": steps,
            "calloutLabel": _clean_short(p.get("calloutLabel") or "INTI POLA", 24),
            "calloutStages": stages,
        }

    # Default / pill_stack
    raw_items = p.get("items") if isinstance(p.get("items"), list) else []
    items = [
        {
            "label": _clean_short(it.get("label") or f"POIN {idx + 1}", 28),
            "detail": _clean_short(it.get("detail") or "", 44) or None,
            "appearMs": _clamp_int(it.get("appearMs"), start_ms, end_ms - 200, start_ms + idx * 800),
            "tone": _clamp_tone(it.get("tone"), "accent"),
        }
        for idx, it in enumerate(raw_items[:4])
        if isinstance(it, dict)
    ]
    if not items:
        items = [{"label": "POIN UTAMA", "appearMs": start_ms + 300, "tone": "accent"}]
    return {
        "archetype": "pill_stack",
        "eyebrow": _clean_short(p.get("eyebrow") or "POIN PENTING", 24),
        "titlePrefix": _clean_short(p.get("titlePrefix") or "YANG PERLU", 20),
        "titleHighlight": _clean_short(p.get("titleHighlight") or "DIPAHAAMI", 22),
        "items": items,
    }


def _sanitize_talking_captions(raw_caps: Any, start_ms: int, end_ms: int) -> List[Dict[str, Any]]:
    if not isinstance(raw_caps, list):
        return []
    out: List[Dict[str, Any]] = []
    for idx, c in enumerate(raw_caps[:8]):
        if not isinstance(c, dict):
            continue
        cs = _clamp_int(c.get("startMs"), start_ms, end_ms - 120, start_ms)
        ce = _clamp_int(c.get("endMs"), cs + 120, end_ms, min(end_ms, cs + 1600))
        style = str(c.get("highlightStyle") or "accent")
        if style not in ("accent", "pill", "solid_pill"):
            style = "accent"
        lead = _clean_short(c.get("leadText") or "", 30)
        hl = _clean_short(c.get("highlightText") or "", 26)
        if not lead and not hl:
            continue
        entry: Dict[str, Any] = {
            "id": str(c.get("id") or f"cap-{idx + 1}"),
            "startMs": cs,
            "endMs": ce,
            "leadText": lead,
            "highlightText": hl or None,
            "highlightStyle": style,
            "pillTone": _clamp_tone(c.get("pillTone"), "accent"),
            "popSfx": bool(c.get("popSfx")),
        }
        if c.get("highlightAtMs") is not None:
            entry["highlightAtMs"] = _clamp_int(c.get("highlightAtMs"), cs, ce - 50, cs)
        out.append(entry)
    out.sort(key=lambda x: x["startMs"])
    # Prevent caption overlap inside a talking-head scene
    for i in range(len(out) - 1):
        if out[i]["endMs"] > out[i + 1]["startMs"]:
            out[i]["endMs"] = max(out[i]["startMs"] + 80, out[i + 1]["startMs"])
    return out


def validate_and_clamp_spec(
    raw_plan: Dict[str, Any],
    *,
    video_src: str,
    duration_sec: float,
    fps: int = 30,
    aspect_ratio: str = "9:16",
    theme_override: Optional[str] = None,
    fallback_theme: str = "slate_crimson",
    sfx_whoosh_src: Optional[str] = None,
    sfx_pop_src: Optional[str] = None,
) -> Dict[str, Any]:
    """Coerce raw LLM/user JSON into a strictly valid HybridMotionSpec v2."""
    duration_ms = max(2000, int(round(duration_sec * 1000)))
    duration_frames = max(60, int(round(duration_sec * fps)))

    chosen_theme = str(raw_plan.get("theme") or fallback_theme)
    if theme_override in VALID_THEMES:
        chosen_theme = theme_override
    elif chosen_theme not in VALID_THEMES:
        chosen_theme = fallback_theme

    raw_scenes = raw_plan.get("scenes") if isinstance(raw_plan.get("scenes"), list) else []
    cleaned_scenes: List[Dict[str, Any]] = []

    for idx, sc in enumerate(raw_scenes[:8]):
        if not isinstance(sc, dict):
            continue
        kind = str(sc.get("kind") or "talking_head")
        if kind not in ("talking_head", "explainer"):
            continue
        s_ms = _clamp_int(sc.get("startMs"), 0, duration_ms - 300, 0)
        e_ms = _clamp_int(sc.get("endMs"), s_ms + 300, duration_ms, duration_ms)
        scene_id = str(sc.get("id") or f"scene-{idx + 1}")

        if kind == "talking_head":
            entry: Dict[str, Any] = {
                "kind": "talking_head",
                "id": scene_id,
                "startMs": s_ms,
                "endMs": e_ms,
                "captions": _sanitize_talking_captions(sc.get("captions"), s_ms, e_ms),
            }
            cz = sc.get("cameraZoom")
            if isinstance(cz, dict):
                entry["cameraZoom"] = {
                    "from": max(0.95, min(1.2, float(cz.get("from", 1.0)))),
                    "to": max(0.95, min(1.2, float(cz.get("to", 1.05)))),
                    "originX": _clamp_int(cz.get("originX"), 20, 80, 52),
                    "originY": _clamp_int(cz.get("originY"), 15, 75, 34),
                }
            bh = sc.get("behindHeadTitle")
            if isinstance(bh, dict) and str(bh.get("title") or "").strip():
                title_word = _clean_short(bh.get("title"), 12).upper()
                entry["behindHeadTitle"] = {
                    "eyebrow": _clean_short(bh.get("eyebrow") or "", 16).upper() or None,
                    "title": title_word,
                    "startMs": _clamp_int(bh.get("startMs"), s_ms, e_ms - 200, s_ms + 200),
                    "endMs": _clamp_int(bh.get("endMs"), s_ms + 400, e_ms, max(s_ms + 400, e_ms - 150)),
                    "topPx": _clamp_int(bh.get("topPx"), 40, 220, 82),
                    "fontSize": _clamp_int(bh.get("fontSize"), 150, 320, 260 if len(title_word) <= 5 else 210),
                }
            cleaned_scenes.append(entry)
        else:
            cleaned_scenes.append(
                {
                    "kind": "explainer",
                    "id": scene_id,
                    "startMs": s_ms,
                    "endMs": e_ms,
                    "payload": _sanitize_explainer_payload(sc.get("payload"), s_ms, e_ms),
                }
            )

    cleaned_scenes.sort(key=lambda s: s["startMs"])
    # Stitch contiguous non-overlapping scene boundaries across 0..duration_ms
    stitched: List[Dict[str, Any]] = []
    for sc in cleaned_scenes:
        if stitched:
            prev = stitched[-1]
            if sc["startMs"] < prev["endMs"]:
                sc["startMs"] = prev["endMs"]
            if sc["endMs"] - sc["startMs"] < 350:
                continue
        stitched.append(sc)

    if stitched:
        stitched[0]["startMs"] = 0
        stitched[-1]["endMs"] = duration_ms

    spec: Dict[str, Any] = {
        "version": 2,
        "videoSrc": video_src,
        "aspectRatio": aspect_ratio if aspect_ratio in ("9:16", "1:1", "16:9") else "9:16",
        "fps": fps,
        "durationInFrames": duration_frames,
        "theme": chosen_theme,
        "scenes": stitched,
    }
    if sfx_whoosh_src:
        spec["sfxWhooshSrc"] = sfx_whoosh_src
    if sfx_pop_src:
        spec["sfxPopSrc"] = sfx_pop_src
    if raw_plan.get("hideTalkingCaptions") is True:
        spec["hideTalkingCaptions"] = True
    return spec


def _pick_hook_keyword(words: List[Dict[str, Any]]) -> str:
    stopwords = {
        "yang", "dan", "ini", "itu", "dari", "untuk", "dengan", "kalau",
        "karena", "tapi", "jadi", "kita", "kamu", "aku", "lu", "gue", "bisa",
        "ada", "juga", "atau", "sudah", "udah", "gak", "enggak", "tidak",
        "bayangin", "terus", "malah", "aja", "pakai", "dalam", "luar",
    }
    candidates = []
    for w in words[:18]:
        clean = re.sub(r"[^A-Za-z0-9]", "", w["word"]).upper()
        if 3 <= len(clean) <= 9 and clean.lower() not in stopwords:
            candidates.append(clean)
    return candidates[0] if candidates else "FOKUS"


def build_heuristic_hybrid_spec(
    words: List[Dict[str, Any]],
    *,
    video_src: str,
    duration_sec: float,
    theme: str,
    fps: int = 30,
    aspect_ratio: str = "9:16",
    sfx_whoosh_src: Optional[str] = None,
    sfx_pop_src: Optional[str] = None,
) -> Dict[str, Any]:
    """Deterministic fallback HybridMotionSpec v2 built purely from word timestamps."""
    duration_ms = max(4000, int(round(duration_sec * 1000)))
    hook_end = min(int(duration_ms * 0.28), 4200)
    close_start = max(hook_end + 1800, int(duration_ms * 0.76))

    def words_in(a: int, b: int) -> List[Dict[str, Any]]:
        return [w for w in words if a <= w["startMs"] < b]

    hook_words = words_in(0, hook_end)
    mid_words = words_in(hook_end, close_start)
    close_words = words_in(close_start, duration_ms)

    def make_captions(chunk: List[Dict[str, Any]], s_ms: int, e_ms: int, closing: bool = False) -> List[Dict[str, Any]]:
        if not chunk:
            return []
        caps: List[Dict[str, Any]] = []
        group_size = 4
        for idx in range(0, len(chunk), group_size):
            grp = chunk[idx : idx + group_size]
            gs = max(s_ms, grp[0]["startMs"])
            ge = min(e_ms, grp[-1]["endMs"] + 250)
            is_last = idx + group_size >= len(chunk)
            if len(grp) == 1:
                lead, hl = "", grp[0]["word"]
            else:
                lead = " ".join(x["word"] for x in grp[:-1])
                hl = grp[-1]["word"]
            caps.append(
                {
                    "id": f"cap-{'end-' if closing else ''}{idx}",
                    "startMs": gs,
                    "endMs": max(gs + 300, ge),
                    "leadText": lead.upper(),
                    "highlightText": hl.upper(),
                    "highlightAtMs": grp[-1]["startMs"],
                    "highlightStyle": "solid_pill" if (closing and is_last) else ("pill" if is_last else "accent"),
                    "pillTone": "accent",
                    "popSfx": is_last,
                }
            )
        return caps

    # Chunk middle words into 3 crisp bullet items for pill_stack
    mid_items: List[Dict[str, Any]] = []
    if mid_words:
        step = max(1, len(mid_words) // 3)
        for i in range(3):
            sl = mid_words[i * step : (i + 1) * step if i < 2 else len(mid_words)]
            if not sl:
                continue
            phrase = " ".join(w["word"] for w in sl[:5]).upper()
            mid_items.append(
                {
                    "label": _clean_short(phrase, 28),
                    "appearMs": sl[0]["startMs"],
                    "tone": "danger" if i == 1 else "accent",
                }
            )
    if not mid_items:
        mid_items = [{"label": "INTI PEMBAHASAN", "appearMs": hook_end + 300, "tone": "accent"}]

    raw_plan = {
        "theme": theme,
        "scenes": [
            {
                "kind": "talking_head",
                "id": "scene-1-hook",
                "startMs": 0,
                "endMs": hook_end,
                "cameraZoom": {"from": 1.0, "to": 1.06, "originX": 52, "originY": 34},
                "behindHeadTitle": {
                    "eyebrow": "POIN UTAMA",
                    "title": _pick_hook_keyword(hook_words or words),
                    "startMs": 180,
                    "endMs": max(800, hook_end - 180),
                },
                "captions": make_captions(hook_words, 0, hook_end, closing=False),
            },
            {
                "kind": "explainer",
                "id": "scene-2-breakdown",
                "startMs": hook_end,
                "endMs": close_start,
                "payload": {
                    "archetype": "pill_stack",
                    "eyebrow": "RINGKASAN CEPAT",
                    "titlePrefix": "INTI",
                    "titleHighlight": "PEMBAHASAN",
                    "items": mid_items,
                },
            },
            {
                "kind": "talking_head",
                "id": "scene-3-closing",
                "startMs": close_start,
                "endMs": duration_ms,
                "cameraZoom": {"from": 1.05, "to": 1.01, "originX": 52, "originY": 34},
                "captions": make_captions(close_words, close_start, duration_ms, closing=True),
            },
        ],
    }
    return validate_and_clamp_spec(
        raw_plan,
        video_src=video_src,
        duration_sec=duration_sec,
        fps=fps,
        aspect_ratio=aspect_ratio,
        theme_override=theme,
        fallback_theme=theme,
        sfx_whoosh_src=sfx_whoosh_src,
        sfx_pop_src=sfx_pop_src,
    )


def generate_hybrid_motion_spec(
    words: List[Dict[str, Any]],
    *,
    video_src: str,
    duration_sec: float,
    footage_tone: str = "neutral_studio",
    theme_override: Optional[str] = None,
    aspect_ratio: str = "9:16",
    fps: int = 30,
    sfx_whoosh_src: Optional[str] = None,
    sfx_pop_src: Optional[str] = None,
    llm_fn: Optional[LLMFn] = call_muapi_llm,
) -> Tuple[Dict[str, Any], str]:
    """Generate a validated HybridMotionSpec v2 via AI Director with safe heuristic fallback.

    Returns (spec_dict, plan_source) where plan_source is 'ai_director' or 'heuristic_fallback'.
    """
    transcript_text = " ".join(w["word"] for w in words)
    suggested_theme = recommend_theme(transcript_text, footage_tone)
    duration_ms = max(2000, int(round(duration_sec * 1000)))

    if llm_fn is not None and words:
        prompt = _build_director_prompt(
            words=words,
            duration_ms=duration_ms,
            footage_tone=footage_tone,
            suggested_theme=suggested_theme,
            theme_override=theme_override,
        )
        try:
            raw_text = llm_fn(prompt)
            parsed = _parse_json_loose(raw_text)
            if isinstance(parsed, dict) and isinstance(parsed.get("scenes"), list) and parsed["scenes"]:
                spec = validate_and_clamp_spec(
                    parsed,
                    video_src=video_src,
                    duration_sec=duration_sec,
                    fps=fps,
                    aspect_ratio=aspect_ratio,
                    theme_override=theme_override,
                    fallback_theme=suggested_theme,
                    sfx_whoosh_src=sfx_whoosh_src,
                    sfx_pop_src=sfx_pop_src,
                )
                if spec["scenes"]:
                    return spec, "ai_director"
        except Exception as exc:
            print(f"[motion_director] AI planning fallback to heuristic: {exc}", flush=True)

    fallback = build_heuristic_hybrid_spec(
        words,
        video_src=video_src,
        duration_sec=duration_sec,
        theme=theme_override if theme_override in VALID_THEMES else suggested_theme,
        fps=fps,
        aspect_ratio=aspect_ratio,
        sfx_whoosh_src=sfx_whoosh_src,
        sfx_pop_src=sfx_pop_src,
    )
    return fallback, "heuristic_fallback"


def find_hook_mask_window(spec: Dict[str, Any]) -> Optional[Tuple[float, float]]:
    """Return (start_sec, end_sec) for selective hook matting if any talking_head has behindHeadTitle."""
    for scene in spec.get("scenes") or []:
        if scene.get("kind") == "talking_head" and scene.get("behindHeadTitle"):
            start_s = max(0.0, float(scene.get("startMs", 0)) / 1000.0)
            end_s = max(start_s + 0.5, float(scene.get("endMs", 4000)) / 1000.0)
            return round(start_s, 2), round(end_s + 0.15, 2)
    return None


def prepare_hook_matting(
    video_path: Path,
    out_dir: Path,
    start_sec: float,
    end_sec: float,
    *,
    on_proc_start: Optional[Callable[[subprocess.Popen[str]], None]] = None,
    timeout_sec: int = 180,
) -> Path:
    """Run selective hook-only MediaPipe matting via prepare_motion_layers.py."""
    script_path = Path(__file__).resolve().parents[1] / "scripts" / "prepare_motion_layers.py"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_webm = out_dir / f"{video_path.stem}_hook_fg.webm"
    cmd = [
        sys.executable,
        str(script_path),
        "--video",
        str(video_path),
        "--out-dir",
        str(out_dir),
        "--start-sec",
        f"{start_sec:.2f}",
        "--end-sec",
        f"{end_sec:.2f}",
        "--skip-audio",
    ]
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if on_proc_start is not None:
        on_proc_start(proc)
    try:
        stdout, stderr = proc.communicate(timeout=timeout_sec)
    except subprocess.TimeoutExpired as exc:
        proc.kill()
        proc.communicate()
        out_webm.unlink(missing_ok=True)
        raise RuntimeError(f"Hook matting timeout setelah {timeout_sec}s.") from exc
    if proc.returncode != 0:
        out_webm.unlink(missing_ok=True)
        detail = (stderr or stdout or "").strip().splitlines()
        msg = " | ".join(detail[-3:]) if detail else f"exit code {proc.returncode}"
        raise RuntimeError(f"Hook matting gagal: {msg}")
    if not out_webm.is_file() or out_webm.stat().st_size == 0:
        out_webm.unlink(missing_ok=True)
        raise RuntimeError(f"Expected hook matte not produced: {out_webm}")
    return out_webm
