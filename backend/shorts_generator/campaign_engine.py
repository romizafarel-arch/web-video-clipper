"""Campaign Hub scoring and Smart Paste AI parser for Indonesian clipper platforms."""
import base64
import json
import math
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from . import config as cfg
from .local.llm import create_llm_callable

VALID_PLATFORMS = {
    "motion_klip",
    "ternakklip",
    "ayoklip",
    "konten_com",
    "clippo",
    "catrova",
    "discord",
    "lainnya",
}

_PLATFORM_ALIASES = {
    "motion klip": "motion_klip",
    "motionklip": "motion_klip",
    "motion_klip": "motion_klip",
    "ternak klip": "ternakklip",
    "ternakklip": "ternakklip",
    "ayo klip": "ayoklip",
    "ayoklip": "ayoklip",
    "konten.com": "konten_com",
    "kontencom": "konten_com",
    "konten_com": "konten_com",
    "konten": "konten_com",
    "clippo": "clippo",
    "catrova": "catrova",
    "discord": "discord",
    "lainnya": "lainnya",
    "other": "lainnya",
}


def normalize_platform(value: Any, fallback: str = "lainnya") -> str:
    if not value:
        return fallback
    cleaned = str(value).strip().lower()
    if cleaned in VALID_PLATFORMS:
        return cleaned
    if cleaned in _PLATFORM_ALIASES:
        return _PLATFORM_ALIASES[cleaned]
    for key, mapped in _PLATFORM_ALIASES.items():
        if key in cleaned:
            return mapped
    return fallback


def _fmt_idr(amount: int) -> str:
    return f"{max(0, int(amount)):,}".replace(",", ".")


def parse_idr_int(val: Any, default: int = 0) -> int:
    if val is None or isinstance(val, bool):
        return default
    if isinstance(val, (int, float)):
        return max(0, int(round(val)))
    s = str(val).strip().lower()
    if not s:
        return default
    s = re.sub(r"^rp\.?\s*", "", s)
    multiplier = 1.0
    if re.search(r"\b(juta|jt)\b", s) or s.endswith(("juta", "jt")):
        multiplier = 1_000_000.0
        s = re.sub(r"(juta|jt).*$", "", s).strip()
    elif re.search(r"\b(ribu|rb|k)\b", s) or s.endswith(("ribu", "rb", "k")):
        multiplier = 1_000.0
        s = re.sub(r"(ribu|rb|k).*$", "", s).strip()

    s = re.sub(r"[^\d.,-]", "", s)
    if not s or s == "-":
        return default
    if s.startswith("-"):
        return 0

    if multiplier == 1.0:
        if re.fullmatch(r"\d{1,3}(\.\d{3})+", s):
            s = s.replace(".", "")
        elif re.fullmatch(r"\d{1,3}(,\d{3})+", s):
            s = s.replace(",", "")
        else:
            s = s.replace(",", ".")
    else:
        s = s.replace(",", ".")

    try:
        return max(0, int(round(float(s) * multiplier)))
    except ValueError:
        return default


def _safe_nonneg_int(val: Any, default: int = 0) -> int:
    if val is None or isinstance(val, bool):
        return default
    if isinstance(val, (int, float)):
        return max(0, int(round(val)))
    m = re.search(r"-?\d+(?:\.\d+)?", str(val).replace(",", "."))
    if not m:
        return default
    try:
        return max(0, int(round(float(m.group(0)))))
    except ValueError:
        return default


def _safe_pct(val: Any, default: float = 100.0) -> float:
    if val is None or isinstance(val, bool):
        return default
    if isinstance(val, (int, float)):
        return round(min(100.0, max(0.0, float(val))), 2)
    s = str(val).strip().replace("%", "").replace(",", ".")
    if not s:
        return default
    try:
        return round(min(100.0, max(0.0, float(s))), 2)
    except ValueError:
        return default


def _parse_iso_datetime(raw: Any, default_tz: Any = timezone.utc) -> Optional[datetime]:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
            s = f"{s}T23:59:59+07:00"
        dt = datetime.fromisoformat(s)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=default_tz)
    return dt


def _parse_deadline_hours_left(deadline_at: Any, now: datetime) -> Optional[float]:
    ref_tz = now.tzinfo or timezone.utc
    dt = _parse_iso_datetime(deadline_at, default_tz=ref_tz)
    if dt is None:
        return None
    now_aware = now if now.tzinfo is not None else now.replace(tzinfo=ref_tz)
    return (dt - now_aware).total_seconds() / 3600.0


def compute_budget_burn_metrics(
    campaign: Dict[str, Any],
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Compute budget burn rate (%/hr), estimated hours to empty, and views needed to hit cap."""
    data = campaign if isinstance(campaign, dict) else {}
    ref_now = now or datetime.now(timezone.utc)
    ref_tz = ref_now.tzinfo or timezone.utc

    cpm = parse_idr_int(data.get("cpm_idr"), default=0)
    cap = parse_idr_int(data.get("per_clip_cap_idr"), default=0)
    views_to_cap: Optional[int] = int(math.ceil((cap / cpm) * 1000.0)) if (cpm > 0 and cap > 0) else None

    raw_pct = data.get("remaining_budget_pct")
    raw_known = data.get("budget_pct_known")
    budget_known = (
        (raw_pct is not None and str(raw_pct).strip() != "")
        if raw_known is None
        else bool(raw_known)
    )
    pct = _safe_pct(raw_pct, default=100.0) if budget_known else None

    raw_prev_pct = data.get("prev_budget_pct")
    prev_dt = _parse_iso_datetime(data.get("prev_budget_at"), default_tz=ref_tz)
    curr_dt = _parse_iso_datetime(data.get("updated_at"), default_tz=ref_tz) or ref_now

    burn_rate_pct_per_hour: Optional[float] = None
    estimated_hours_to_empty: Optional[float] = None

    if budget_known and pct is not None and raw_prev_pct is not None and str(raw_prev_pct).strip() != "" and prev_dt is not None:
        prev_pct = _safe_pct(raw_prev_pct, default=pct)
        elapsed_hours = (curr_dt - prev_dt).total_seconds() / 3600.0
        if elapsed_hours >= 0.25:
            delta = prev_pct - pct
            if delta > 0:
                burn_rate_pct_per_hour = round(delta / elapsed_hours, 2)
                if burn_rate_pct_per_hour > 0:
                    estimated_hours_to_empty = round(max(0.0, pct) / burn_rate_pct_per_hour, 1)
            else:
                burn_rate_pct_per_hour = 0.0

    return {
        "burn_rate_pct_per_hour": burn_rate_pct_per_hour,
        "estimated_hours_to_empty": estimated_hours_to_empty,
        "views_to_cap": views_to_cap,
    }


def normalize_hashtags(raw: Any) -> List[str]:
    items: List[str] = []
    if isinstance(raw, list):
        for entry in raw:
            items.extend(str(entry).replace(",", " ").split())
    elif isinstance(raw, str):
        items.extend(raw.replace(",", " ").split())

    result: List[str] = []
    seen = set()
    for token in items:
        cleaned = re.sub(r"[^\w#]", "", token.strip())
        cleaned = cleaned.lstrip("#")
        if not cleaned:
            continue
        tag = f"#{cleaned}"
        lower = tag.lower()
        if lower not in seen:
            seen.add(lower)
            result.append(tag)
    return result


_DISCORD_HOSTS = ("discord.gg", "discord.com", "discordapp.com")
_VOD_HOSTS = ("youtube.com", "youtu.be", "drive.google.com", "twitch.tv", "kick.com")


def is_discord_url(url: Any) -> bool:
    try:
        host = urlparse(str(url or "").strip()).netloc.split(":")[0].lower()
    except ValueError:
        return False
    return any(host == d or host.endswith(f".{d}") for d in _DISCORD_HOSTS)


def extract_discord_url(text: str) -> str:
    if not text:
        return ""
    for m in re.finditer(r"https?://[^\s<>\"')\]]+", text):
        candidate = m.group(0).rstrip(".,;)")
        if is_discord_url(candidate):
            return sanitize_http_url(candidate)
    return ""


def compute_brief_readiness(campaign: Dict[str, Any]) -> str:
    source_url = str((campaign or {}).get("source_url") or "").strip()
    return "ready" if source_url else "needs_brief"


def sanitize_http_url(raw_url: Any, fallback_text: str = "", exclude_discord: bool = False) -> str:
    candidate = str(raw_url or "").strip()
    if candidate:
        try:
            parsed = urlparse(candidate)
            if parsed.scheme in ("http", "https") and parsed.netloc:
                if not (exclude_discord and is_discord_url(candidate)):
                    return candidate
        except ValueError:
            pass
    if fallback_text:
        for m in re.finditer(r"https?://[^\s<>\"')\]]+", fallback_text):
            url = m.group(0).rstrip(".,;)")
            if exclude_discord and is_discord_url(url):
                continue
            try:
                parsed = urlparse(url)
                if parsed.scheme in ("http", "https") and parsed.netloc:
                    return url
            except ValueError:
                pass
    return ""


def calculate_profitability_score(
    campaign: Dict[str, Any],
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Deterministic 0-100 profitability scorer for Indonesian clipper campaigns."""
    data = campaign if isinstance(campaign, dict) else {}
    ref_now = now or datetime.now(timezone.utc)

    cpm = parse_idr_int(data.get("cpm_idr"), default=0)
    raw_pct = data.get("remaining_budget_pct")
    raw_known = data.get("budget_pct_known")
    if raw_known is None:
        budget_known = raw_pct is not None and str(raw_pct).strip() != ""
    else:
        budget_known = bool(raw_known)
    pct = _safe_pct(raw_pct, default=100.0) if budget_known else 100.0
    cap = parse_idr_int(data.get("per_clip_cap_idr"), default=0)
    competitors = _safe_nonneg_int(data.get("competitor_count"), default=0)
    hours_left = _parse_deadline_hours_left(data.get("deadline_at"), ref_now)

    reasons: List[str] = []

    if cpm <= 0:
        cpm_pts = 0.0
        reasons.append("CPM Rp0 atau belum dicantumkan (+0 poin).")
    elif cpm <= 1000:
        cpm_pts = (cpm / 1000.0) * 10.0
        reasons.append(f"CPM rendah Rp{_fmt_idr(cpm)}/1k views (+{round(cpm_pts)} poin).")
    elif cpm <= 2500:
        cpm_pts = 10.0 + ((cpm - 1000.0) / 1500.0) * 12.0
        reasons.append(f"CPM menengah Rp{_fmt_idr(cpm)}/1k views (+{round(cpm_pts)} poin).")
    elif cpm < 5000:
        cpm_pts = 22.0 + ((cpm - 2500.0) / 2500.0) * 13.0
        reasons.append(f"CPM bagus Rp{_fmt_idr(cpm)}/1k views (+{round(cpm_pts)} poin).")
    else:
        cpm_pts = 35.0
        reasons.append(f"CPM tinggi Rp{_fmt_idr(cpm)}/1k views (+35 poin).")

    if not budget_known:
        budget_pts = 12.0
        reasons.append("Sisa budget tidak tercantum (+12 poin netral).")
    elif pct >= 70.0:
        budget_pts = 30.0
        reasons.append(f"Sisa budget segar {pct:g}% (+30 poin).")
    elif pct >= 40.0:
        budget_pts = 20.0
        reasons.append(f"Sisa budget moderat {pct:g}% (+20 poin).")
    elif pct > 15.0:
        budget_pts = 8.0
        reasons.append(f"Sisa budget mulai tipis {pct:g}% (+8 poin).")
    else:
        budget_pts = 0.0

    if competitors <= 0:
        comp_pts = 12.0
        reasons.append("Jumlah clipper pesaing belum diketahui (+12 poin netral).")
    elif competitors <= 30:
        comp_pts = 20.0
        reasons.append(f"Saingan masih sepi: {competitors} clipper (+20 poin).")
    elif competitors <= 100:
        comp_pts = 13.0
        reasons.append(f"Saingan moderat: {competitors} clipper (+13 poin).")
    elif competitors <= 300:
        comp_pts = 7.0
        reasons.append(f"Saingan ramai: {competitors} clipper (+7 poin).")
    else:
        comp_pts = 3.0
        reasons.append(f"Saingan sangat padat: {competitors} clipper (+3 poin).")

    if cap == 0:
        cap_pts = 9.0
        reasons.append("Tanpa batas cap bayaran per klip (+9 poin).")
    elif cap >= 300_000:
        cap_pts = 9.0
        reasons.append(f"Cap per klip aman Rp{_fmt_idr(cap)} (+9 poin).")
    elif cap >= 100_000:
        cap_pts = 5.0
        reasons.append(f"Cap per klip menengah Rp{_fmt_idr(cap)} (+5 poin).")
    else:
        cap_pts = -4.0
        reasons.append(f"Cap per klip terlalu kecil Rp{_fmt_idr(cap)} (-4 poin).")

    if hours_left is None or hours_left >= 48.0:
        window_pts = 6.0
        if hours_left is not None:
            reasons.append(f"Durasi pengerjaan longgar: {int(hours_left)} jam tersisa (+6 poin).")
    elif hours_left >= 24.0:
        window_pts = 4.0
        reasons.append(f"Waktu pengerjaan cukup: {int(hours_left)} jam tersisa (+4 poin).")
    elif hours_left >= 6.0:
        window_pts = 2.0
        reasons.append(f"Waktu mulai mepet: {int(hours_left)} jam tersisa (+2 poin).")
    else:
        window_pts = 0.0

    burn_metrics = compute_budget_burn_metrics(data, now=ref_now)
    est_empty = burn_metrics["estimated_hours_to_empty"]
    burn_rate = burn_metrics["burn_rate_pct_per_hour"]

    score = int(round(cpm_pts + budget_pts + comp_pts + cap_pts + window_pts))
    score = max(0, min(100, score))

    kill_triggered = False
    if est_empty is not None and burn_rate is not None and burn_rate > 0:
        if est_empty < 6.0 and pct > 0.0:
            score = min(score, 30)
            kill_triggered = True
            reasons.insert(
                0,
                f"Burn rate kencang ({burn_rate:g}%/jam): budget diprediksi habis dalam ~{est_empty:.1f} jam.",
            )
        elif est_empty < 18.0 and pct > 0.0:
            score = max(0, score - 8)
            reasons.append(
                f"Burn rate cepat ({burn_rate:g}%/jam): estimasi budget habis ~{est_empty:.1f} jam (-8 poin)."
            )

    if cpm <= 0:
        score = min(score, 35)

    if budget_known and pct <= 15.0:
        score = min(score, 25)
        kill_triggered = True
        reasons.insert(0, f"Sisa budget kritis ({pct:g}% <= 15%), rawan ludes sebelum klip FYP.")

    if hours_left is not None and hours_left < 6.0:
        score = min(score, 20)
        kill_triggered = True
        if hours_left <= 0:
            reasons.insert(0, "Deadline campaign sudah berakhir.")
        else:
            reasons.insert(0, f"Deadline terlalu mepet ({hours_left:.1f} jam < 6 jam).")

    if kill_triggered or score < 45:
        tier = "red"
    elif score >= 70:
        tier = "green"
    else:
        tier = "yellow"

    return {
        "profit_score": score,
        "profit_tier": tier,
        "score_reasons": reasons,
        "burn_rate_pct_per_hour": burn_metrics["burn_rate_pct_per_hour"],
        "estimated_hours_to_empty": burn_metrics["estimated_hours_to_empty"],
        "views_to_cap": burn_metrics["views_to_cap"],
    }


def _extract_json_object(raw_response: str) -> Dict[str, Any]:
    text = (raw_response or "").strip()
    if not text:
        raise ValueError("Respons AI kosong saat membaca brief campaign.")

    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.DOTALL | re.IGNORECASE)
    if fenced:
        text = fenced.group(1).strip()
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            text = text[start : end + 1]

    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Format JSON dari AI tidak valid: {exc}") from exc

    if not isinstance(parsed, dict):
        raise ValueError("Hasil ekstraksi AI bukan objek JSON.")
    return parsed


def _decode_image_b64(image_b64: str) -> Tuple[bytes, str]:
    raw = image_b64.strip()
    mime_type = "image/png"
    if raw.startswith("data:"):
        header, _, b64_part = raw.partition(",")
        if not b64_part:
            raise ValueError("Format data URL gambar tidak valid.")
        mime_match = re.match(r"data:([^;]+);base64", header, flags=re.IGNORECASE)
        if mime_match:
            mime_type = mime_match.group(1).lower()
        raw = b64_part.strip()
    try:
        img_bytes = base64.b64decode(raw, validate=False)
    except Exception as exc:
        raise ValueError("Gambar screenshot gagal didekode dari base64.") from exc
    if not img_bytes:
        raise ValueError("Data gambar screenshot kosong.")
    return img_bytes, mime_type


def _call_gemini_multimodal(
    prompt: str,
    image_bytes: bytes,
    mime_type: str,
    config: Optional[Dict[str, Any]] = None,
) -> str:
    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore
    except ImportError as exc:
        raise RuntimeError("Paket google-genai belum terpasang untuk membaca screenshot.") from exc

    cfg_dict = config or {}
    target_model = str(cfg_dict.get("gemini_model") or getattr(cfg, "GEMINI_MODEL", "gemini-3.5-flash")).strip()
    if target_model.startswith("models/"):
        target_model = target_model[7:]
    api_key = cfg_dict.get("gemini_api_key") or cfg.require_gemini_key()

    client = genai.Client(api_key=api_key)
    image_part = types.Part.from_bytes(data=image_bytes, mime_type=mime_type)
    response = client.models.generate_content(
        model=target_model,
        contents=[image_part, prompt],
        config={
            "temperature": 0.1,
            "response_mime_type": "application/json",
            "max_output_tokens": 4096,
        },
    )
    return response.text or ""


def _build_parse_prompt(raw_text: str, platform_hint: str) -> str:
    hint_note = f"Platform hint dari user: {platform_hint}" if platform_hint else "Deteksi nama platform secara otomatis."
    return f"""Ekstrak informasi brief campaign clipper Indonesia berikut menjadi JSON murni (tanpa penjelasan tambahan).
{hint_note}

Kembalikan objek JSON dengan key persis berikut:
{{
  "platform": "motion_klip | ternakklip | ayoklip | konten_com | clippo | catrova | discord | lainnya",
  "title": "judul campaign singkat dan jelas",
  "creator_name": "nama kreator/brand/podcast",
  "source_url": "URL lengkap video sumber YouTube/Drive/Twitch/Kick jika ada (JANGAN isi link Discord), atau string kosong",
  "discord_url": "URL invite atau channel Discord (discord.gg/... atau discord.com/channels/...) jika ada, atau string kosong",
  "campaign_url": "URL halaman web detail campaign (non-VOD, non-Discord) jika ada, atau string kosong",
  "cpm_idr": 0,
  "total_budget_idr": 0,
  "remaining_budget_pct": null,
  "per_clip_cap_idr": 0,
  "competitor_count": 0,
  "deadline_at": "ISO-8601 YYYY-MM-DDTHH:MM:SS+07:00 atau null jika tidak disebutkan",
  "min_duration_sec": 0,
  "max_duration_sec": 0,
  "required_hashtags": ["#hashtag1", "#hashtag2"],
  "forbidden_rules": "ringkasan larangan penting (misal dilarang reupload, dilarang judol, wajib watermark)",
  "sound_note": "instruksi sound/audio jika ada (misal wajib pakai lagu X di TikTok)"
}}

Aturan konversi angka:
- Semua nominal Rupiah wajib integer penuh dalam IDR (contoh: "Rp 4.500 / 1K views" -> cpm_idr: 4500, "500rb" -> 500000, "15 juta" -> 15000000).
- Jika yang diketahui sisa budget Rp X dari total Rp Y, hitung remaining_budget_pct = (X / Y) * 100. Jika tidak ada info sisa budget sama sekali, isi null.
- Jika cap maksimal per klip/video tidak dibatasi, isi per_clip_cap_idr: 0.
- Durasi wajib dalam detik integer (contoh "minimal 30 detik maksimal 90 detik" -> min_duration_sec: 30, max_duration_sec: 90).

TEKS BRIEF:
{raw_text.strip() if raw_text.strip() else "(Lihat gambar screenshot terlampir)"}
"""


def parse_campaign_brief(
    raw_text: str = "",
    image_b64: Optional[str] = None,
    platform_hint: str = "",
    config: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Parse pasted campaign text or screenshot into normalized campaign fields + profitability score."""
    clean_text = (raw_text or "").strip()
    has_image = bool(image_b64 and str(image_b64).strip())
    if not clean_text and not has_image:
        raise ValueError("Tempel teks brief atau screenshot campaign terlebih dahulu.")

    cfg_dict = config or {}
    provider = str(cfg_dict.get("llm_provider") or getattr(cfg, "LLM_PROVIDER", "gemini")).strip().lower()
    prompt = _build_parse_prompt(clean_text, platform_hint)

    if has_image:
        if provider != "gemini":
            raise ValueError(
                "Ekstraksi screenshot membutuhkan provider Gemini. Tempel teks brief atau ubah LLM Provider ke Gemini di Pengaturan."
            )
        img_bytes, mime_type = _decode_image_b64(str(image_b64))
        raw_reply = _call_gemini_multimodal(prompt, img_bytes, mime_type, config=cfg_dict)
    else:
        llm_fn = create_llm_callable(config=cfg_dict)
        raw_reply = llm_fn(prompt)

    extracted = _extract_json_object(raw_reply)

    hint_norm = normalize_platform(platform_hint, fallback="") if platform_hint else ""
    parsed_platform = normalize_platform(extracted.get("platform"), fallback="")
    if hint_norm and hint_norm != "lainnya":
        final_platform = hint_norm
    else:
        final_platform = parsed_platform or hint_norm or "lainnya"

    total_budget = parse_idr_int(extracted.get("total_budget_idr"), default=0)
    raw_rem_pct = extracted.get("remaining_budget_pct")
    budget_pct_known = False
    if raw_rem_pct is not None and str(raw_rem_pct).strip() != "" and str(raw_rem_pct).strip().lower() != "null":
        remaining_pct = _safe_pct(raw_rem_pct, default=100.0)
        budget_pct_known = True
    elif total_budget > 0 and extracted.get("remaining_budget_idr") is not None:
        rem_idr = parse_idr_int(extracted.get("remaining_budget_idr"), default=total_budget)
        remaining_pct = round(min(100.0, max(0.0, (rem_idr / total_budget) * 100.0)), 2)
        budget_pct_known = True
    else:
        remaining_pct = 100.0

    min_dur = _safe_nonneg_int(extracted.get("min_duration_sec"), default=0)
    max_dur = _safe_nonneg_int(extracted.get("max_duration_sec"), default=0)
    if min_dur > 0 and max_dur > 0 and max_dur < min_dur:
        min_dur, max_dur = max_dur, min_dur

    raw_deadline = extracted.get("deadline_at")
    deadline_at = str(raw_deadline).strip() if raw_deadline and str(raw_deadline).strip().lower() != "null" else None

    normalized: Dict[str, Any] = {
        "platform": final_platform,
        "title": str(extracted.get("title") or "").strip() or "Campaign Tanpa Judul",
        "creator_name": str(extracted.get("creator_name") or "").strip(),
        "source_url": sanitize_http_url(
            extracted.get("source_url"),
            fallback_text=clean_text,
            exclude_discord=True,
        ),
        "discord_url": sanitize_http_url(
            extracted.get("discord_url"),
            fallback_text="",
        )
        or extract_discord_url(clean_text),
        "campaign_url": sanitize_http_url(extracted.get("campaign_url")),
        "cpm_idr": parse_idr_int(extracted.get("cpm_idr"), default=0),
        "total_budget_idr": total_budget,
        "remaining_budget_pct": remaining_pct,
        "budget_pct_known": budget_pct_known,
        "per_clip_cap_idr": parse_idr_int(extracted.get("per_clip_cap_idr"), default=0),
        "competitor_count": _safe_nonneg_int(extracted.get("competitor_count"), default=0),
        "deadline_at": deadline_at,
        "min_duration_sec": min_dur,
        "max_duration_sec": max_dur,
        "required_hashtags": normalize_hashtags(extracted.get("required_hashtags")),
        "forbidden_rules": str(extracted.get("forbidden_rules") or "").strip(),
        "sound_note": str(extracted.get("sound_note") or "").strip(),
        "raw_brief": clean_text,
    }

    normalized.update(calculate_profitability_score(normalized))
    return normalized
