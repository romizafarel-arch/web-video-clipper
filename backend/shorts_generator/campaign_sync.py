"""Read-only Playwright campaign sync with Persistent Chrome Profile and LLM fallback.

Design guarantees:
- Manual trigger only (no background polling, no auto-posting).
- Persistent Chromium profile stored under backend/.playwright_profile/ (gitignored).
- Never bypasses CAPTCHA, Cloudflare Turnstile, or login walls; stops cleanly and asks user
  to sign in manually via the visible "Login Browser" window.
- Falls back to campaign_engine.parse_campaign_brief() when platform DOM selectors change.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

from . import clipper_store
from .campaign_engine import (
    calculate_profitability_score,
    normalize_hashtags,
    normalize_platform,
    parse_campaign_brief,
    parse_idr_int,
    sanitize_http_url,
)

BACKEND_DIR = Path(__file__).resolve().parent.parent
PLAYWRIGHT_PROFILE_DIR = BACKEND_DIR / ".playwright_profile"
INSTALL_HINT = (
    r"backend\.venv\Scripts\pip.exe install -r backend\requirements-sync.txt && "
    r"backend\.venv\Scripts\playwright.exe install chromium"
)

SUPPORTED_SYNC_PLATFORMS: Dict[str, Dict[str, Any]] = {
    "motion_klip": {
        "id": "motion_klip",
        "label": "Motion Klip",
        "env_var": "CAMPAIGN_SYNC_MOTION_KLIP_URL",
        "default_url": "https://www.motionklip.online/explore",
        "card_selectors": [
            "[data-campaign-id]",
            "[data-testid*='campaign']",
            "article",
            "[class*='campaign-card']",
            "[class*='CampaignCard']",
            "a[href*='/campaign']",
            "a[href*='/campaigns']",
        ],
    },
    "ternakklip": {
        "id": "ternakklip",
        "label": "TernakKlip",
        "env_var": "CAMPAIGN_SYNC_TERNAKKLIP_URL",
        "default_url": "https://app.ternakklip.com",
        "card_selectors": [
            "[data-campaign-id]",
            "[data-testid*='campaign']",
            "[class*='campaign-card']",
            "[class*='CampaignCard']",
            "article",
            "a[href*='/campaign']",
            "a[href*='/explore']",
        ],
    },
}

_CHALLENGE_MARKERS = (
    "just a moment",
    "attention required",
    "checking your browser",
    "verify you are human",
    "verifikasi bahwa anda manusia",
    "cf-turnstile",
    "challenges.cloudflare.com",
    "cloudflare ray id",
    "please stand by, while we are checking",
    "g-recaptcha",
    "h-captcha",
    "hcaptcha",
)

_LOGIN_URL_SEGMENTS = (
    "/login",
    "/signin",
    "/sign-in",
    "/masuk",
    "/auth",
    "/oauth",
    "/register",
)

_LOGIN_TEXT_MARKERS = (
    "sign in to",
    "log in to",
    "masuk ke akun",
    "login dengan",
    "continue with google",
    "sign in with google",
    "continue with discord",
    "masuk dengan google",
    "lupa kata sandi",
    "forgot password",
)

_CAMPAIGN_SIGNAL_RE = re.compile(
    r"\b(?:cpm|budget|reward|payout|klip|clipper|per\s*1k|/\s*1k|views)\b",
    re.IGNORECASE,
)

_browser_lock = threading.Lock()
_login_state_lock = threading.Lock()
_login_browser_state: Dict[str, Any] = {
    "open": False,
    "platform": None,
    "url": None,
    "started_at": None,
    "last_error": None,
}


def is_playwright_installed() -> bool:
    return importlib.util.find_spec("playwright") is not None


def _resolve_platform_meta(platform: str) -> Dict[str, Any]:
    norm = normalize_platform(platform, fallback="")
    if norm not in SUPPORTED_SYNC_PLATFORMS:
        supported = ", ".join(SUPPORTED_SYNC_PLATFORMS.keys())
        raise ValueError(f"Platform sync tidak didukung: '{platform}'. Pilihan tersedia: {supported}.")
    meta = dict(SUPPORTED_SYNC_PLATFORMS[norm])
    env_url = os.getenv(meta["env_var"], "").strip()
    meta["resolved_url"] = env_url or meta["default_url"]
    return meta


def validate_sync_url(url: Optional[str], fallback_url: str) -> str:
    candidate = (url or "").strip() or fallback_url.strip()
    parsed = urlparse(candidate)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("URL target sync harus diawali http:// atau https:// dengan domain valid.")
    return candidate


def _profile_has_session(profile_dir: Path) -> bool:
    if not profile_dir.is_dir():
        return False
    try:
        return any(profile_dir.iterdir())
    except OSError:
        return False


def get_sync_status(profile_dir: Optional[Path] = None) -> Dict[str, Any]:
    target_profile = Path(profile_dir) if profile_dir is not None else PLAYWRIGHT_PROFILE_DIR
    with _login_state_lock:
        login_open = bool(_login_browser_state["open"])
        login_platform = _login_browser_state["platform"]
        last_error = _login_browser_state["last_error"]

    platforms = []
    for pid, meta in SUPPORTED_SYNC_PLATFORMS.items():
        env_url = os.getenv(meta["env_var"], "").strip()
        platforms.append(
            {
                "id": pid,
                "label": meta["label"],
                "default_url": env_url or meta["default_url"],
            }
        )

    return {
        "playwright_installed": is_playwright_installed(),
        "profile_exists": _profile_has_session(target_profile),
        "profile_dir": str(target_profile),
        "login_browser_open": login_open,
        "login_platform": login_platform,
        "last_login_error": last_error,
        "platforms": platforms,
        "install_hint": INSTALL_HINT,
    }


def detect_access_block(url: str, title: str, body_text: str) -> Optional[Dict[str, str]]:
    """Detect Cloudflare/CAPTCHA challenges or login walls without attempting any bypass."""
    lower_url = (url or "").lower()
    lower_title = (title or "").lower()
    lower_body = (body_text or "").lower()
    combined = f"{lower_title}\n{lower_body[:4000]}\n{lower_url}"

    for marker in _CHALLENGE_MARKERS:
        if marker in combined:
            return {
                "status": "blocked_challenge",
                "reason": (
                    "Halaman terhalang verifikasi Cloudflare atau CAPTCHA. "
                    "Buka 'Login Browser' untuk menyelesaikan verifikasi secara manual, "
                    "lalu jalankan 'Sync Now' lagi."
                ),
            }

    parsed_path = urlparse(lower_url).path
    url_is_login = any(seg in parsed_path for seg in _LOGIN_URL_SEGMENTS)
    has_campaign_signals = bool(_CAMPAIGN_SIGNAL_RE.search(lower_body[:6000]))
    text_has_login = any(marker in combined for marker in _LOGIN_TEXT_MARKERS)

    if url_is_login or (text_has_login and not has_campaign_signals and len(lower_body.strip()) < 2500):
        return {
            "status": "login_required",
            "reason": (
                "Sesi login belum aktif atau sudah kedaluwarsa di profil browser lokal. "
                "Klik 'Login Browser', masuk ke akun secara manual, lalu tutup browser dan klik 'Sync Now'."
            ),
        }

    return None


_EXTERNAL_INVITE_HOSTS = (
    "discord.gg",
    "discord.com",
    "t.me",
    "telegram.me",
    "chat.whatsapp.com",
    "wa.me",
    "instagram.com",
)

_VOD_HOST_HINTS = (
    "youtube.com",
    "youtu.be",
    "drive.google.com",
    "twitch.tv",
    "kick.com",
    "tiktok.com",
)


def _hosts_related(host_a: str, host_b: str) -> bool:
    a = host_a.split(":")[0].lower().lstrip("www.")
    b = host_b.split(":")[0].lower().lstrip("www.")
    if not a or not b:
        return False
    return a == b or a.endswith(f".{b}") or b.endswith(f".{a}")


def _is_vod_url(url: str) -> bool:
    host = urlparse((url or "").strip()).netloc.split(":")[0].lower()
    return any(h in host for h in _VOD_HOST_HINTS)


def _build_external_id(platform: str, data_id: str, href: str, title: str, base_url: str = "") -> str:
    clean_data_id = re.sub(r"[^a-zA-Z0-9_-]", "", (data_id or "").strip())
    if clean_data_id:
        return clean_data_id[:80]

    if href:
        parsed = urlparse(href)
        href_host = parsed.netloc.lower()
        base_host = urlparse(base_url).netloc.lower() if base_url else ""
        is_external_invite = any(inv in href_host for inv in _EXTERNAL_INVITE_HOSTS)
        same_site = not base_host or not href_host or _hosts_related(href_host, base_host)
        if not is_external_invite and same_site:
            path_parts = [p for p in parsed.path.split("/") if p]
            if path_parts:
                slug = re.sub(r"[^a-zA-Z0-9_-]", "-", path_parts[-1]).strip("-")
                if slug and slug.lower() not in {"campaign", "campaigns", "explore", "dashboard"}:
                    return slug[:80]

    normalized_title = re.sub(r"\s+", " ", title.strip().lower())
    seed = f"{platform}:{normalized_title}"
    return f"auto-{hashlib.sha1(seed.encode('utf-8')).hexdigest()[:12]}"


def _extract_cpm_idr(text: str) -> int:
    patterns = (
        r"(?:rp\.?\s*[\d.,]+\s*(?:jt|juta|rb|ribu|k)?)\s*(?:/|per)\s*1?\.?0*k\s*(?:views?)?",
        r"cpm\s*[:\-]?\s*(rp\.?\s*[\d.,]+\s*(?:jt|juta|rb|ribu|k)?)",
        r"(rp\.?\s*[\d.,]+\s*(?:jt|juta|rb|ribu|k)?)\s*(?:/|per)\s*1000\s*views?",
    )
    for idx, pat in enumerate(patterns):
        m = re.search(pat, text, flags=re.IGNORECASE)
        if m:
            raw = m.group(1) if idx > 0 else m.group(0).split("/")[0].split("per")[0]
            val = parse_idr_int(raw, default=0)
            if val > 0:
                return val
    return 0


def _extract_budget_and_pct(
    text: str,
    progress_pct: Optional[float] = None,
) -> Tuple[int, float, bool]:
    total_budget = 0
    m_total = re.search(
        r"(?:total\s*)?(?:budget(?:\s*terpakai)?|hadiah|pool|dana)\s*[:\-]?\s*(rp\.?\s*[\d.,]+\s*(?:jt|juta|rb|ribu|k)?)",
        text,
        flags=re.IGNORECASE,
    )
    if m_total:
        total_budget = parse_idr_int(m_total.group(1), default=0)

    pct: Optional[float] = None
    m_pct = re.search(
        r"(?:sisa|remaining|tersisa)\s*(?:budget|dana|pool)?\s*[:\-]?\s*(\d{1,3}(?:[.,]\d+)?)\s*%",
        text,
        flags=re.IGNORECASE,
    )
    if not m_pct:
        m_pct = re.search(
            r"(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:sisa|tersisa|remaining|left)",
            text,
            flags=re.IGNORECASE,
        )
    if m_pct:
        try:
            pct = round(min(100.0, max(0.0, float(m_pct.group(1).replace(",", ".")))), 2)
        except ValueError:
            pct = None
    else:
        m_used_pct = re.search(
            r"(?:terpakai|used|terisi)\s*(?:budget|dana|pool)?\s*[:\-]?\s*(\d{1,3}(?:[.,]\d+)?)\s*%",
            text,
            flags=re.IGNORECASE,
        ) or re.search(
            r"(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:terpakai|used|terisi)",
            text,
            flags=re.IGNORECASE,
        )
        if m_used_pct:
            try:
                used = min(100.0, max(0.0, float(m_used_pct.group(1).replace(",", "."))))
                pct = round(100.0 - used, 2)
            except ValueError:
                pct = None

    if pct is None:
        m_rem_idr = re.search(
            r"(?:sisa|remaining)\s*(?:budget|dana|pool)?\s*[:\-]?\s*(rp\.?\s*[\d.,]+\s*(?:jt|juta|rb|ribu|k)?)",
            text,
            flags=re.IGNORECASE,
        )
        if m_rem_idr and total_budget > 0:
            rem_idr = parse_idr_int(m_rem_idr.group(1), default=total_budget)
            pct = round(min(100.0, max(0.0, (rem_idr / total_budget) * 100.0)), 2)

    if pct is None and progress_pct is not None:
        try:
            bar_val = min(100.0, max(0.0, float(progress_pct)))
            if re.search(r"\b(?:terpakai|used|terisi|habis)\b", text, flags=re.IGNORECASE):
                pct = round(100.0 - bar_val, 2)
            else:
                pct = round(bar_val, 2)
        except (TypeError, ValueError):
            pct = None

    if pct is None:
        return total_budget, 100.0, False
    return total_budget, pct, True


def _extract_cap_idr(text: str) -> int:
    m = re.search(
        r"(?:cap|maks(?:imal)?|max)\s*(?:per\s*(?:klip|video)|klip|payout)?\s*[:\-]?\s*(rp\.?\s*[\d.,]+\s*(?:jt|juta|rb|ribu|k)?)",
        text,
        flags=re.IGNORECASE,
    )
    return parse_idr_int(m.group(1), default=0) if m else 0


def _extract_competitors(text: str, dom_count: Optional[Any] = None) -> int:
    if dom_count is not None and not isinstance(dom_count, bool):
        try:
            parsed_dom = int(dom_count)
            if parsed_dom > 0:
                return parsed_dom
        except (TypeError, ValueError):
            pass

    m_before = re.search(
        r"(\d{1,5})\s*(?:clipper|klipper|kreator|creators?|peserta|joined|submissions?|video\s+masuk)",
        text,
        flags=re.IGNORECASE,
    )
    if m_before:
        return int(m_before.group(1))

    m_after = re.search(
        r"(?:clipper|klipper|kreator|creators?|peserta)\s*[:\-]?\s*(\d{1,5})\b",
        text,
        flags=re.IGNORECASE,
    )
    if m_after:
        return int(m_after.group(1))

    return 0


def _extract_duration_bounds(text: str) -> Tuple[int, int]:
    m_range = re.search(
        r"(\d{1,3})\s*(?:-|s/d|sd|sampai|to)\s*(\d{1,3})\s*(?:detik|dtk|sec|seconds?|s)\b",
        text,
        flags=re.IGNORECASE,
    )
    if m_range:
        lo, hi = int(m_range.group(1)), int(m_range.group(2))
        return (hi, lo) if hi < lo else (lo, hi)

    min_d = 0
    max_d = 0
    m_min = re.search(r"(?:min(?:imal)?)\s*[:\-]?\s*(\d{1,3})\s*(?:detik|dtk|sec|s)\b", text, flags=re.IGNORECASE)
    m_max = re.search(r"(?:max|maks(?:imal)?)\s*[:\-]?\s*(\d{1,3})\s*(?:detik|dtk|sec|s)\b", text, flags=re.IGNORECASE)
    if m_min:
        min_d = int(m_min.group(1))
    if m_max:
        max_d = int(m_max.group(1))
    if min_d > 0 and max_d > 0 and max_d < min_d:
        min_d, max_d = max_d, min_d
    return min_d, max_d


def _extract_title_from_card(card: Dict[str, Any]) -> str:
    explicit = str(card.get("title") or "").strip()
    if len(explicit) >= 4:
        return explicit[:140]
    lines = [ln.strip() for ln in str(card.get("text") or "").splitlines() if ln.strip()]
    for ln in lines:
        if len(ln) >= 4 and not ln.lower().startswith(("rp", "cpm", "sisa", "#")):
            return ln[:140]
    return lines[0][:140] if lines else ""


def extract_cards_deterministic(
    platform: str,
    raw_cards: List[Dict[str, Any]],
    base_url: str = "",
    max_items: int = 30,
) -> List[Dict[str, Any]]:
    """Parse structured DOM card snapshots for Motion Klip / TernakKlip without LLM tokens."""
    extracted: List[Dict[str, Any]] = []
    seen_ids = set()

    for card in raw_cards:
        if len(extracted) >= max_items:
            break
        if not isinstance(card, dict):
            continue
        text = str(card.get("text") or "").strip()
        if len(text) < 12:
            continue

        title = _extract_title_from_card(card)
        if not title:
            continue

        cpm_idr = _extract_cpm_idr(text)
        raw_progress = card.get("progress_pct")
        progress_pct: Optional[float] = None
        if raw_progress is not None and not isinstance(raw_progress, bool):
            try:
                progress_pct = float(raw_progress)
            except (TypeError, ValueError):
                progress_pct = None

        total_budget_idr, remaining_pct, budget_pct_known = _extract_budget_and_pct(
            text,
            progress_pct=progress_pct,
        )
        per_clip_cap_idr = _extract_cap_idr(text)
        competitor_count = _extract_competitors(text, dom_count=card.get("competitor_count"))
        min_dur, max_dur = _extract_duration_bounds(text)
        hashtags = normalize_hashtags(re.findall(r"#[a-zA-Z0-9_]+", text))

        raw_href = str(card.get("href") or "").strip()
        abs_href = urljoin(base_url, raw_href) if raw_href and base_url else raw_href
        raw_source = str(card.get("source_url") or "").strip()
        candidate_source = sanitize_http_url(raw_source, fallback_text=text)
        if not candidate_source and abs_href and _is_vod_url(abs_href):
            candidate_source = sanitize_http_url(abs_href)
        source_url = candidate_source

        has_signal = any(
            (
                cpm_idr > 0,
                total_budget_idr > 0,
                per_clip_cap_idr > 0,
                bool(hashtags),
                bool(raw_source),
            )
        )
        if not has_signal:
            continue

        ext_id = _build_external_id(
            platform=platform,
            data_id=str(card.get("data_id") or ""),
            href=abs_href,
            title=title,
            base_url=base_url,
        )
        if ext_id in seen_ids:
            continue
        seen_ids.add(ext_id)

        creator_name = str(card.get("creator_name") or "").strip()
        if creator_name == title:
            creator_name = ""

        item: Dict[str, Any] = {
            "platform": platform,
            "external_id": ext_id,
            "title": title,
            "creator_name": creator_name,
            "source_url": source_url,
            "cpm_idr": cpm_idr,
            "total_budget_idr": total_budget_idr,
            "remaining_budget_pct": remaining_pct,
            "budget_pct_known": budget_pct_known,
            "per_clip_cap_idr": per_clip_cap_idr,
            "competitor_count": competitor_count,
            "deadline_at": str(card.get("deadline_at") or "").strip() or None,
            "min_duration_sec": min_dur,
            "max_duration_sec": max_dur,
            "required_hashtags": hashtags,
            "forbidden_rules": "",
            "sound_note": "",
            "raw_brief": text[:2000],
            "status": "active",
        }
        item.update(calculate_profitability_score(item))
        extracted.append(item)

    return extracted


def _split_body_for_llm_fallback(body_text: str, max_chunks: int = 5) -> List[str]:
    cleaned = (body_text or "").strip()
    if len(cleaned) < 25:
        return []

    raw_blocks = [b.strip() for b in re.split(r"\n{2,}", cleaned) if len(b.strip()) >= 25]
    candidate_blocks = [b for b in raw_blocks if _CAMPAIGN_SIGNAL_RE.search(b)]
    if candidate_blocks:
        return [b[:2500] for b in candidate_blocks[:max_chunks]]

    if _CAMPAIGN_SIGNAL_RE.search(cleaned):
        return [cleaned[:4500]]
    return []


def extract_via_llm_fallback(
    platform: str,
    body_text: str,
    config: Optional[Dict[str, Any]] = None,
    max_chunks: int = 5,
    parser_fn: Callable[..., Dict[str, Any]] = parse_campaign_brief,
) -> List[Dict[str, Any]]:
    """Fallback extractor using parse_campaign_brief() when DOM selectors return nothing."""
    chunks = _split_body_for_llm_fallback(body_text, max_chunks=max_chunks)
    results: List[Dict[str, Any]] = []
    seen_ids = set()

    for chunk in chunks:
        try:
            parsed = parser_fn(raw_text=chunk, platform_hint=platform, config=config)
        except Exception:
            continue
        if not isinstance(parsed, dict):
            continue
        title = str(parsed.get("title") or "").strip()
        if not title or title == "Campaign Tanpa Judul":
            if int(parsed.get("cpm_idr") or 0) <= 0 and int(parsed.get("total_budget_idr") or 0) <= 0:
                continue

        ext_seed = f"{platform}:{title.lower()}:{str(parsed.get('creator_name') or '').strip().lower()}"
        ext_id = f"llm-{hashlib.sha1(ext_seed.encode('utf-8')).hexdigest()[:12]}"
        if ext_id in seen_ids:
            continue
        seen_ids.add(ext_id)

        parsed["platform"] = platform
        parsed["external_id"] = ext_id
        parsed.setdefault("status", "active")
        results.append(parsed)

    return results


def _scrape_cards_js(selectors: List[str], max_items: int) -> str:
    return r"""(args) => {
        const selectors = args.selectors || [];
        const maxItems = args.maxItems || 30;
        const nodes = [];
        const seenEl = new Set();

        for (const sel of selectors) {
            let found = [];
            try {
                found = Array.from(document.querySelectorAll(sel));
            } catch (_) {
                found = [];
            }
            for (const el of found) {
                if (seenEl.has(el)) continue;
                const text = (el.innerText || '').trim();
                if (text.length < 15 || text.length > 3500) continue;
                seenEl.add(el);
                nodes.push(el);
                if (nodes.length >= maxItems * 2) break;
            }
            if (nodes.length >= maxItems) break;
        }

        const cards = [];
        for (const el of nodes.slice(0, maxItems)) {
            const heading = el.querySelector('h1, h2, h3, h4, [class*="title"], [class*="Title"]');
            const link = el.tagName === 'A' ? el : el.querySelector('a[href]');
            const vodLink = el.querySelector(
                'a[href*="youtube.com"], a[href*="youtu.be"], a[href*="drive.google.com"], a[href*="twitch.tv"]'
            );
            const dataId =
                el.getAttribute('data-campaign-id') ||
                el.getAttribute('data-id') ||
                (link ? link.getAttribute('data-campaign-id') : '') ||
                '';

            let creatorName = '';
            const creatorEl = el.querySelector('[class*="creator"], [class*="Creator"], [data-testid*="creator"]');
            if (creatorEl) {
                creatorName = (creatorEl.innerText || '').trim();
            } else if (heading && heading.previousElementSibling) {
                const prevText = (heading.previousElementSibling.innerText || '').trim();
                if (prevText && prevText.length <= 60 && !prevText.includes('\n')) {
                    creatorName = prevText;
                }
            }

            let progressPct = null;
            const ariaBar = el.querySelector('[role="progressbar"][aria-valuenow]');
            if (ariaBar) {
                const v = parseFloat(ariaBar.getAttribute('aria-valuenow') || '');
                if (!Number.isNaN(v)) progressPct = v;
            }
            if (progressPct === null) {
                const widthEls = Array.from(el.querySelectorAll('[style*="width"]'));
                for (const wEl of widthEls) {
                    const styleAttr = wEl.getAttribute('style') || '';
                    const m = styleAttr.match(/width\s*:\s*([\d.]+)\s*%/i);
                    if (m) {
                        const v = parseFloat(m[1]);
                        if (!Number.isNaN(v) && v >= 0 && v <= 100) {
                            progressPct = v;
                            break;
                        }
                    }
                }
            }

            let competitorCount = null;
            const usersIcon = el.querySelector('.lucide-users, [class*="lucide-users"]');
            if (usersIcon && usersIcon.parentElement) {
                const uText = (usersIcon.parentElement.innerText || '').trim();
                const mUsers = uText.match(/(\d{1,5})/);
                if (mUsers) {
                    competitorCount = parseInt(mUsers[1], 10);
                }
            }

            cards.push({
                data_id: dataId || '',
                title: heading ? (heading.innerText || '').trim() : '',
                creator_name: creatorName,
                href: link ? (link.getAttribute('href') || '') : '',
                source_url: vodLink ? (vodLink.getAttribute('href') || '') : '',
                progress_pct: progressPct,
                competitor_count: competitorCount,
                text: (el.innerText || '').trim(),
            });
        }

        return {
            final_url: window.location.href || '',
            title: document.title || '',
            body_text: (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 20000),
            cards,
        };
    }"""


def _fetch_page_snapshot(
    platform_meta: Dict[str, Any],
    target_url: str,
    profile_dir: Path,
    timeout_ms: int = 30_000,
    max_items: int = 100,
) -> Dict[str, Any]:
    from playwright.sync_api import sync_playwright  # type: ignore

    profile_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(profile_dir),
            headless=True,
            viewport={"width": 1366, "height": 900},
        )
        try:
            page = context.pages[0] if context.pages else context.new_page()
            page.goto(target_url, wait_until="domcontentloaded", timeout=timeout_ms)
            try:
                page.wait_for_load_state("networkidle", timeout=min(8_000, timeout_ms))
            except Exception:
                pass
            # Scroll once so lazy-loaded SPA campaign lists finish rendering.
            try:
                page.evaluate("window.scrollTo(0, document.body ? document.body.scrollHeight : 0)")
                page.wait_for_timeout(1_000)
            except Exception:
                pass
            snapshot = page.evaluate(
                _scrape_cards_js(platform_meta["card_selectors"], max_items),
                {"selectors": platform_meta["card_selectors"], "maxItems": max_items},
            )
            return snapshot if isinstance(snapshot, dict) else {}
        finally:
            context.close()


def _is_usable_post_login_url(candidate_url: str, base_url: str) -> bool:
    cand = urlparse((candidate_url or "").strip())
    base = urlparse((base_url or "").strip())
    if cand.scheme not in {"http", "https"} or not cand.netloc or not base.netloc:
        return False
    if not _hosts_related(cand.netloc, base.netloc):
        return False
    lower_path = cand.path.lower()
    if any(seg in lower_path for seg in _LOGIN_URL_SEGMENTS):
        return False
    base_path = base.path.strip("/")
    cand_path = cand.path.strip("/")
    if base_path and not cand_path:
        return False
    return True


def _last_urls_file(profile_dir: Path) -> Path:
    return profile_dir / "last_urls.json"


def _read_learned_sync_url(profile_dir: Path, platform: str, base_url: str = "") -> Optional[str]:
    path = _last_urls_file(profile_dir)
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        val = data.get(platform) if isinstance(data, dict) else None
        if isinstance(val, str):
            cand = val.strip()
            if base_url:
                if _is_usable_post_login_url(cand, base_url):
                    return cand
            else:
                parsed = urlparse(cand)
                if parsed.scheme in {"http", "https"} and parsed.netloc:
                    return cand
    except Exception:
        pass
    return None


def _save_learned_sync_url(profile_dir: Path, platform: str, url: str) -> None:
    path = _last_urls_file(profile_dir)
    data: Dict[str, str] = {}
    if path.is_file():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                data = {str(k): str(v) for k, v in loaded.items() if isinstance(v, str)}
        except Exception:
            data = {}
    data[platform] = url
    try:
        profile_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    except OSError:
        pass


def _run_login_browser_worker(
    platform: str,
    target_url: str,
    profile_dir: Path,
    max_wait_sec: int = 600,
) -> None:
    last_usable_url: Optional[str] = None
    try:
        from playwright.sync_api import sync_playwright  # type: ignore

        profile_dir.mkdir(parents=True, exist_ok=True)
        with sync_playwright() as p:
            context = p.chromium.launch_persistent_context(
                user_data_dir=str(profile_dir),
                headless=False,
                viewport={"width": 1280, "height": 840},
            )
            try:
                page = context.pages[0] if context.pages else context.new_page()
                page.goto(target_url, wait_until="domcontentloaded", timeout=30_000)
                deadline = time.monotonic() + max_wait_sec
                while time.monotonic() < deadline:
                    pages = context.pages
                    if not pages:
                        break
                    for active_page in pages:
                        try:
                            cur_url = active_page.url or ""
                        except Exception:
                            cur_url = ""
                        if _is_usable_post_login_url(cur_url, target_url):
                            last_usable_url = cur_url
                    time.sleep(0.5)
            finally:
                try:
                    context.close()
                except Exception:
                    pass
    except Exception as exc:
        with _login_state_lock:
            _login_browser_state["last_error"] = str(exc)
    else:
        if last_usable_url:
            _save_learned_sync_url(profile_dir, platform, last_usable_url)
    finally:
        with _login_state_lock:
            _login_browser_state["open"] = False
            _login_browser_state["platform"] = None
            _login_browser_state["url"] = None
        if _browser_lock.locked():
            try:
                _browser_lock.release()
            except RuntimeError:
                pass


def open_login_browser(
    platform: str,
    target_url: Optional[str] = None,
    profile_dir: Optional[Path] = None,
    launcher_fn: Optional[Callable[[str, str, Path], None]] = None,
) -> Dict[str, Any]:
    """Open a visible Chromium window bound to the persistent profile so user can sign in manually."""
    meta = _resolve_platform_meta(platform)
    resolved_url = validate_sync_url(target_url, meta["resolved_url"])
    target_profile = Path(profile_dir) if profile_dir is not None else PLAYWRIGHT_PROFILE_DIR

    if launcher_fn is None and not is_playwright_installed():
        return {
            "status": "playwright_missing",
            "platform": meta["id"],
            "platform_label": meta["label"],
            "target_url": resolved_url,
            "message": f"Playwright belum terpasang. Jalankan: {INSTALL_HINT}",
            "install_hint": INSTALL_HINT,
        }

    if not _browser_lock.acquire(blocking=False):
        return {
            "status": "busy",
            "platform": meta["id"],
            "platform_label": meta["label"],
            "target_url": resolved_url,
            "message": "Browser profil sedang digunakan oleh sesi login atau sync lain. Tutup jendela browser tersebut lebih dulu.",
        }

    with _login_state_lock:
        _login_browser_state.update(
            {
                "open": True,
                "platform": meta["id"],
                "url": resolved_url,
                "started_at": time.time(),
                "last_error": None,
            }
        )

    if launcher_fn is not None:
        try:
            launcher_fn(meta["id"], resolved_url, target_profile)
        finally:
            with _login_state_lock:
                _login_browser_state["open"] = False
                _login_browser_state["platform"] = None
                _login_browser_state["url"] = None
            _browser_lock.release()
    else:
        thread = threading.Thread(
            target=_run_login_browser_worker,
            args=(meta["id"], resolved_url, target_profile),
            daemon=True,
            name=f"playwright-login-{meta['id']}",
        )
        thread.start()

    return {
        "status": "browser_opened",
        "platform": meta["id"],
        "platform_label": meta["label"],
        "target_url": resolved_url,
        "profile_dir": str(target_profile),
        "message": (
            f"Jendela Chromium untuk {meta['label']} dibuka. Login di browser itu, "
            "lalu tutup jendelanya setelah masuk dashboard — semua campaign langsung di-sync otomatis."
        ),
    }


_SYNC_PRESERVE_STR_FIELDS = (
    "creator_name",
    "source_url",
    "deadline_at",
    "forbidden_rules",
    "sound_note",
    "raw_brief",
)
_SYNC_PRESERVE_INT_FIELDS = (
    "cpm_idr",
    "total_budget_idr",
    "per_clip_cap_idr",
    "competitor_count",
    "min_duration_sec",
    "max_duration_sec",
)


def _merge_synced_with_existing(item: Dict[str, Any], existing: Dict[str, Any]) -> Dict[str, Any]:
    """Merge a newly scraped card with an existing DB record without clobbering user edits."""
    merged = dict(item)
    merged["status"] = existing.get("status") or "active"

    for field in _SYNC_PRESERVE_STR_FIELDS:
        new_val = merged.get(field)
        old_val = existing.get(field)
        if (new_val is None or str(new_val).strip() == "") and old_val is not None and str(old_val).strip() != "":
            merged[field] = old_val

    for field in _SYNC_PRESERVE_INT_FIELDS:
        if not merged.get(field) and existing.get(field):
            merged[field] = existing[field]

    if not merged.get("required_hashtags") and existing.get("required_hashtags"):
        merged["required_hashtags"] = list(existing["required_hashtags"])

    if not merged.get("budget_pct_known", True) and existing.get("budget_pct_known", False):
        merged["remaining_budget_pct"] = existing["remaining_budget_pct"]
        merged["budget_pct_known"] = True

    merged.update(calculate_profitability_score(merged))
    return merged


def sync_campaigns_from_platform(
    platform: str,
    target_url: Optional[str] = None,
    config: Optional[Dict[str, Any]] = None,
    db_path: Optional[Path | str] = None,
    profile_dir: Optional[Path] = None,
    max_items: int = 100,
    fetch_snapshot_fn: Optional[Callable[..., Dict[str, Any]]] = None,
    llm_parser_fn: Callable[..., Dict[str, Any]] = parse_campaign_brief,
) -> Dict[str, Any]:
    """Read-only sync for a chosen Indonesian clipper platform with dedup upsert."""
    meta = _resolve_platform_meta(platform)
    target_profile = Path(profile_dir) if profile_dir is not None else PLAYWRIGHT_PROFILE_DIR
    learned_url = (
        None
        if (target_url or "").strip()
        else _read_learned_sync_url(target_profile, meta["id"], base_url=meta["resolved_url"])
    )
    resolved_url = validate_sync_url(target_url, learned_url or meta["resolved_url"])
    capped_items = max(1, min(100, int(max_items or 100)))

    if fetch_snapshot_fn is None and not is_playwright_installed():
        return {
            "status": "playwright_missing",
            "platform": meta["id"],
            "platform_label": meta["label"],
            "target_url": resolved_url,
            "final_url": resolved_url,
            "extraction_mode": "none",
            "synced_count": 0,
            "created_count": 0,
            "updated_count": 0,
            "campaigns": [],
            "message": f"Playwright belum terpasang di backend. Jalankan: {INSTALL_HINT}",
            "install_hint": INSTALL_HINT,
        }

    if not _browser_lock.acquire(blocking=False):
        return {
            "status": "busy",
            "platform": meta["id"],
            "platform_label": meta["label"],
            "target_url": resolved_url,
            "final_url": resolved_url,
            "extraction_mode": "none",
            "synced_count": 0,
            "created_count": 0,
            "updated_count": 0,
            "campaigns": [],
            "message": "Profil browser masih dipakai sesi Login Browser atau sync lain. Tutup jendela browser login dulu lalu ulangi.",
        }

    try:
        fetcher = fetch_snapshot_fn or _fetch_page_snapshot
        snapshot = fetcher(meta, resolved_url, target_profile, max_items=capped_items)
    except Exception as exc:
        return {
            "status": "error",
            "platform": meta["id"],
            "platform_label": meta["label"],
            "target_url": resolved_url,
            "final_url": resolved_url,
            "extraction_mode": "none",
            "synced_count": 0,
            "created_count": 0,
            "updated_count": 0,
            "campaigns": [],
            "message": f"Gagal membuka halaman {meta['label']}: {exc}",
        }
    finally:
        _browser_lock.release()

    final_url = str(snapshot.get("final_url") or resolved_url)
    page_title = str(snapshot.get("title") or "")
    body_text = str(snapshot.get("body_text") or "")
    raw_cards = snapshot.get("cards") if isinstance(snapshot.get("cards"), list) else []

    blocked = detect_access_block(final_url, page_title, body_text)
    if blocked:
        return {
            "status": blocked["status"],
            "platform": meta["id"],
            "platform_label": meta["label"],
            "target_url": resolved_url,
            "final_url": final_url,
            "extraction_mode": "none",
            "synced_count": 0,
            "created_count": 0,
            "updated_count": 0,
            "campaigns": [],
            "message": blocked["reason"],
        }

    extraction_mode = "selector"
    parsed_items = extract_cards_deterministic(
        platform=meta["id"],
        raw_cards=raw_cards,
        base_url=final_url,
        max_items=capped_items,
    )

    if not parsed_items and body_text.strip():
        extraction_mode = "llm_fallback"
        parsed_items = extract_via_llm_fallback(
            platform=meta["id"],
            body_text=body_text,
            config=config,
            parser_fn=llm_parser_fn,
        )

    if not parsed_items:
        return {
            "status": "empty",
            "platform": meta["id"],
            "platform_label": meta["label"],
            "target_url": resolved_url,
            "final_url": final_url,
            "extraction_mode": "none",
            "synced_count": 0,
            "created_count": 0,
            "updated_count": 0,
            "campaigns": [],
            "message": (
                f"Tidak ditemukan daftar campaign di {meta['label']} ({final_url}). "
                "Pastikan URL mengarah ke halaman daftar campaign atau gunakan Smart Paste."
            ),
        }

    existing_rows = clipper_store.list_campaigns(platform=meta["id"], db_path=db_path)
    existing_by_ext: Dict[str, Dict[str, Any]] = {
        str(row.get("external_id") or "").strip(): row
        for row in existing_rows
        if str(row.get("external_id") or "").strip()
    }

    saved_campaigns: List[Dict[str, Any]] = []
    created_count = 0
    updated_count = 0

    for item in parsed_items:
        ext_id = str(item.get("external_id") or "").strip()
        existing = existing_by_ext.get(ext_id) if ext_id else None
        if existing is not None:
            scored = _merge_synced_with_existing(item, existing)
        elif "profit_score" in item and "score_reasons" in item:
            scored = item
        else:
            scored = {**item, **calculate_profitability_score(item)}
        saved = clipper_store.upsert_campaign(scored, db_path=db_path)
        saved_campaigns.append(saved)
        if existing is not None:
            updated_count += 1
        else:
            created_count += 1
        if ext_id:
            existing_by_ext[ext_id] = saved

    mode_label = "selector DOM" if extraction_mode == "selector" else "fallback AI"
    return {
        "status": "ok",
        "platform": meta["id"],
        "platform_label": meta["label"],
        "target_url": resolved_url,
        "final_url": final_url,
        "extraction_mode": extraction_mode,
        "synced_count": len(saved_campaigns),
        "created_count": created_count,
        "updated_count": updated_count,
        "campaigns": saved_campaigns,
        "message": (
            f"Sync {meta['label']} selesai via {mode_label}: "
            f"{created_count} baru, {updated_count} diperbarui."
        ),
    }
