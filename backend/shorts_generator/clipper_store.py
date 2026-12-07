"""Local SQLite persistence for Campaign Hub, Social Accounts, and Publish Records."""
import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "clipper_hub.db"
_db_lock = threading.RLock()

VALID_CAMPAIGN_STATUSES = {"active", "working", "completed", "archived"}
VALID_PROFIT_TIERS = {"green", "yellow", "red"}
VALID_PUBLISH_STATUSES = {"draft", "queued", "published", "failed"}
VALID_PUBLISH_PLATFORMS = {"tiktok", "instagram", "youtube"}
VALID_PAYOUT_STATUSES = {"pending", "approved", "paid", "rejected"}

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL DEFAULT 'lainnya',
    external_id TEXT,
    title TEXT NOT NULL DEFAULT '',
    creator_name TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    campaign_url TEXT NOT NULL DEFAULT '',
    discord_url TEXT NOT NULL DEFAULT '',
    personal_notes TEXT NOT NULL DEFAULT '',
    cpm_idr INTEGER NOT NULL DEFAULT 0,
    total_budget_idr INTEGER NOT NULL DEFAULT 0,
    remaining_budget_pct REAL NOT NULL DEFAULT 100.0,
    budget_pct_known INTEGER NOT NULL DEFAULT 1,
    prev_budget_pct REAL,
    prev_budget_at TEXT,
    per_clip_cap_idr INTEGER NOT NULL DEFAULT 0,
    competitor_count INTEGER NOT NULL DEFAULT 0,
    deadline_at TEXT,
    min_duration_sec INTEGER NOT NULL DEFAULT 0,
    max_duration_sec INTEGER NOT NULL DEFAULT 0,
    required_hashtags TEXT NOT NULL DEFAULT '[]',
    forbidden_rules TEXT NOT NULL DEFAULT '',
    sound_note TEXT NOT NULL DEFAULT '',
    raw_brief TEXT NOT NULL DEFAULT '',
    profit_score INTEGER NOT NULL DEFAULT 0,
    profit_tier TEXT NOT NULL DEFAULT 'red',
    score_reasons TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_campaigns_platform_ext
    ON campaigns(platform, external_id)
    WHERE external_id IS NOT NULL AND external_id != '';

CREATE INDEX IF NOT EXISTS idx_campaigns_score
    ON campaigns(profit_score DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS social_accounts (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    niche TEXT NOT NULL DEFAULT '',
    external_user_id TEXT,
    username TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    followers_count INTEGER NOT NULL DEFAULT 0,
    video_count INTEGER NOT NULL DEFAULT 0,
    likes_count INTEGER NOT NULL DEFAULT 0,
    profile_synced_at TEXT,
    scopes TEXT NOT NULL DEFAULT '',
    access_token TEXT NOT NULL DEFAULT '',
    refresh_token TEXT NOT NULL DEFAULT '',
    token_expires_at TEXT,
    refresh_expires_at TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(platform, external_user_id)
);

CREATE TABLE IF NOT EXISTS publish_records (
    id TEXT PRIMARY KEY,
    session_folder TEXT NOT NULL,
    clip_index INTEGER NOT NULL,
    campaign_id TEXT,
    account_id TEXT,
    platform TEXT NOT NULL DEFAULT 'tiktok',
    caption TEXT NOT NULL DEFAULT '',
    hashtags TEXT NOT NULL DEFAULT '[]',
    bgm_filename TEXT,
    bgm_volume REAL NOT NULL DEFAULT 0.15,
    audit_result TEXT NOT NULL DEFAULT '{}',
    publish_status TEXT NOT NULL DEFAULT 'draft',
    remote_publish_id TEXT,
    published_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(session_folder, clip_index, platform)
);

CREATE TABLE IF NOT EXISTS campaign_submissions (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    publish_record_id TEXT,
    platform TEXT NOT NULL DEFAULT 'tiktok',
    post_url TEXT NOT NULL DEFAULT '',
    clip_title TEXT NOT NULL DEFAULT '',
    views_count INTEGER NOT NULL DEFAULT 0,
    payout_idr INTEGER NOT NULL DEFAULT 0,
    payout_status TEXT NOT NULL DEFAULT 'pending',
    notes TEXT NOT NULL DEFAULT '',
    submitted_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_submissions_campaign
    ON campaign_submissions(campaign_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    niche TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    account_id TEXT,
    error_message TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL,
    expires_at REAL NOT NULL
);
"""


def _resolve_db_path(db_path: Optional[Path | str] = None) -> Path:
    return Path(db_path) if db_path is not None else DEFAULT_DB_PATH


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connect(db_path: Optional[Path | str] = None) -> sqlite3.Connection:
    target = _resolve_db_path(db_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db(db_path: Optional[Path | str] = None) -> Path:
    target = _resolve_db_path(db_path)
    with _db_lock:
        conn = _connect(target)
        try:
            conn.executescript(_SCHEMA_SQL)
            cols = {row[1] for row in conn.execute("PRAGMA table_info(campaigns)").fetchall()}
            if "budget_pct_known" not in cols:
                conn.execute("ALTER TABLE campaigns ADD COLUMN budget_pct_known INTEGER NOT NULL DEFAULT 1")
            for col_name in ("campaign_url", "discord_url", "personal_notes"):
                if col_name not in cols:
                    conn.execute(f"ALTER TABLE campaigns ADD COLUMN {col_name} TEXT NOT NULL DEFAULT ''")
            if "prev_budget_pct" not in cols:
                conn.execute("ALTER TABLE campaigns ADD COLUMN prev_budget_pct REAL")
            if "prev_budget_at" not in cols:
                conn.execute("ALTER TABLE campaigns ADD COLUMN prev_budget_at TEXT")
            social_cols = {row[1] for row in conn.execute("PRAGMA table_info(social_accounts)").fetchall()}
            for col_name, col_def in (
                ("avatar_url", "TEXT NOT NULL DEFAULT ''"),
                ("followers_count", "INTEGER NOT NULL DEFAULT 0"),
                ("video_count", "INTEGER NOT NULL DEFAULT 0"),
                ("likes_count", "INTEGER NOT NULL DEFAULT 0"),
                ("profile_synced_at", "TEXT"),
                ("scopes", "TEXT NOT NULL DEFAULT ''"),
            ):
                if col_name not in social_cols:
                    conn.execute(f"ALTER TABLE social_accounts ADD COLUMN {col_name} {col_def}")
            conn.commit()
        finally:
            conn.close()
    return target


def _safe_int(val: Any, default: int = 0, minimum: Optional[int] = 0) -> int:
    if val is None or isinstance(val, bool):
        return default
    try:
        parsed = int(round(float(str(val).strip())))
    except (ValueError, TypeError):
        return default
    if minimum is not None and parsed < minimum:
        return minimum
    return parsed


def _safe_float(val: Any, default: float = 0.0, minimum: Optional[float] = None, maximum: Optional[float] = None) -> float:
    if val is None or isinstance(val, bool):
        return default
    try:
        parsed = float(str(val).strip())
    except (ValueError, TypeError):
        return default
    if minimum is not None and parsed < minimum:
        parsed = minimum
    if maximum is not None and parsed > maximum:
        parsed = maximum
    return round(parsed, 2)


def _normalize_str_list(val: Any) -> List[str]:
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()]
    if isinstance(val, str):
        stripped = val.strip()
        if not stripped:
            return []
        if stripped.startswith("["):
            try:
                loaded = json.loads(stripped)
                if isinstance(loaded, list):
                    return [str(x).strip() for x in loaded if str(x).strip()]
            except Exception:
                pass
        return [part.strip() for part in stripped.replace(",", " ").split() if part.strip()]
    return []


def _row_to_campaign(row: sqlite3.Row) -> Dict[str, Any]:
    item = dict(row)
    item["budget_pct_known"] = bool(item.get("budget_pct_known", 1))
    raw_prev_pct = item.get("prev_budget_pct")
    item["prev_budget_pct"] = (
        _safe_float(raw_prev_pct, default=0.0, minimum=0.0, maximum=100.0)
        if raw_prev_pct is not None and str(raw_prev_pct).strip() != ""
        else None
    )
    raw_prev_at = item.get("prev_budget_at")
    item["prev_budget_at"] = str(raw_prev_at).strip() if raw_prev_at else None
    item["campaign_url"] = str(item.get("campaign_url") or "")
    item["discord_url"] = str(item.get("discord_url") or "")
    item["personal_notes"] = str(item.get("personal_notes") or "")
    item["required_hashtags"] = _normalize_str_list(item.get("required_hashtags"))
    try:
        reasons = json.loads(item.get("score_reasons") or "[]")
        item["score_reasons"] = [str(r) for r in reasons] if isinstance(reasons, list) else []
    except Exception:
        item["score_reasons"] = []
    return item


def _prepare_campaign_fields(data: Dict[str, Any], existing: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    base = existing or {}
    raw_ext = data.get("external_id", base.get("external_id"))
    external_id = str(raw_ext).strip() if raw_ext is not None and str(raw_ext).strip() else None

    raw_platform = data.get("platform", base.get("platform", "lainnya"))
    platform = str(raw_platform or "lainnya").strip().lower().replace(".", "_").replace(" ", "_") or "lainnya"
    if platform == "ternak_klip":
        platform = "ternakklip"
    elif platform == "ayo_klip":
        platform = "ayoklip"

    raw_status = str(data.get("status", base.get("status", "active")) or "active").strip().lower()
    status = raw_status if raw_status in VALID_CAMPAIGN_STATUSES else "active"

    raw_tier = str(data.get("profit_tier", base.get("profit_tier", "red")) or "red").strip().lower()
    profit_tier = raw_tier if raw_tier in VALID_PROFIT_TIERS else "red"

    raw_deadline = data.get("deadline_at", base.get("deadline_at"))
    deadline_at = str(raw_deadline).strip() if raw_deadline is not None and str(raw_deadline).strip() else None

    hashtags = _normalize_str_list(data.get("required_hashtags", base.get("required_hashtags", [])))
    normalized_tags: List[str] = []
    seen_tags = set()
    for tag in hashtags:
        clean = tag if tag.startswith("#") else f"#{tag}"
        if len(clean) > 1 and clean.lower() not in seen_tags:
            seen_tags.add(clean.lower())
            normalized_tags.append(clean)

    raw_reasons = data.get("score_reasons", base.get("score_reasons", []))
    if isinstance(raw_reasons, list):
        reasons_list = [str(r).strip() for r in raw_reasons if str(r).strip()]
    else:
        reasons_list = []

    if "budget_pct_known" in data and data.get("budget_pct_known") is not None:
        budget_pct_known = 1 if bool(data.get("budget_pct_known")) else 0
    elif "remaining_budget_pct" in data:
        raw_rem = data.get("remaining_budget_pct")
        budget_pct_known = 0 if (raw_rem is None or str(raw_rem).strip() == "") else 1
    elif existing is not None:
        budget_pct_known = 1 if base.get("budget_pct_known", True) else 0
    else:
        budget_pct_known = 0

    remaining_budget_pct = _safe_float(
        data.get("remaining_budget_pct", base.get("remaining_budget_pct", 100.0)),
        default=100.0,
        minimum=0.0,
        maximum=100.0,
    )

    if "prev_budget_pct" in data:
        raw_prev_pct = data.get("prev_budget_pct")
        prev_budget_pct = (
            _safe_float(raw_prev_pct, default=0.0, minimum=0.0, maximum=100.0)
            if raw_prev_pct is not None and str(raw_prev_pct).strip() != ""
            else None
        )
        raw_prev_at = data.get("prev_budget_at", base.get("prev_budget_at"))
        prev_budget_at = str(raw_prev_at).strip() if raw_prev_at else None
    elif existing is not None:
        old_known = bool(existing.get("budget_pct_known", True))
        old_pct = _safe_float(existing.get("remaining_budget_pct", 100.0), default=100.0, minimum=0.0, maximum=100.0)
        if old_known and budget_pct_known == 1 and abs(remaining_budget_pct - old_pct) >= 0.01:
            prev_budget_pct = old_pct
            prev_budget_at = str(existing.get("updated_at") or existing.get("created_at") or "").strip() or None
        else:
            prev_budget_pct = existing.get("prev_budget_pct")
            prev_budget_at = existing.get("prev_budget_at")
    else:
        prev_budget_pct = None
        raw_prev_at = data.get("prev_budget_at")
        prev_budget_at = str(raw_prev_at).strip() if raw_prev_at else None

    return {
        "platform": platform,
        "external_id": external_id,
        "title": str(data.get("title", base.get("title", "")) or "").strip(),
        "creator_name": str(data.get("creator_name", base.get("creator_name", "")) or "").strip(),
        "source_url": str(data.get("source_url", base.get("source_url", "")) or "").strip(),
        "campaign_url": str(data.get("campaign_url", base.get("campaign_url", "")) or "").strip(),
        "discord_url": str(data.get("discord_url", base.get("discord_url", "")) or "").strip(),
        "personal_notes": str(data.get("personal_notes", base.get("personal_notes", "")) or "").strip(),
        "cpm_idr": _safe_int(data.get("cpm_idr", base.get("cpm_idr", 0)), default=0, minimum=0),
        "total_budget_idr": _safe_int(data.get("total_budget_idr", base.get("total_budget_idr", 0)), default=0, minimum=0),
        "remaining_budget_pct": remaining_budget_pct,
        "budget_pct_known": budget_pct_known,
        "prev_budget_pct": prev_budget_pct,
        "prev_budget_at": prev_budget_at,
        "per_clip_cap_idr": _safe_int(data.get("per_clip_cap_idr", base.get("per_clip_cap_idr", 0)), default=0, minimum=0),
        "competitor_count": _safe_int(data.get("competitor_count", base.get("competitor_count", 0)), default=0, minimum=0),
        "deadline_at": deadline_at,
        "min_duration_sec": _safe_int(data.get("min_duration_sec", base.get("min_duration_sec", 0)), default=0, minimum=0),
        "max_duration_sec": _safe_int(data.get("max_duration_sec", base.get("max_duration_sec", 0)), default=0, minimum=0),
        "required_hashtags": json.dumps(normalized_tags, ensure_ascii=False),
        "forbidden_rules": str(data.get("forbidden_rules", base.get("forbidden_rules", "")) or "").strip(),
        "sound_note": str(data.get("sound_note", base.get("sound_note", "")) or "").strip(),
        "raw_brief": str(data.get("raw_brief", base.get("raw_brief", "")) or "").strip(),
        "profit_score": _safe_int(data.get("profit_score", base.get("profit_score", 0)), default=0, minimum=0),
        "profit_tier": profit_tier,
        "score_reasons": json.dumps(reasons_list, ensure_ascii=False),
        "status": status,
    }


def list_campaigns(
    status: Optional[str] = None,
    platform: Optional[str] = None,
    db_path: Optional[Path | str] = None,
) -> List[Dict[str, Any]]:
    init_db(db_path)
    clauses: List[str] = []
    params: List[Any] = []
    if status and status.strip():
        clauses.append("status = ?")
        params.append(status.strip().lower())
    if platform and platform.strip():
        clauses.append("platform = ?")
        params.append(platform.strip().lower())

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    query = f"SELECT * FROM campaigns {where_sql} ORDER BY profit_score DESC, updated_at DESC"

    with _db_lock:
        conn = _connect(db_path)
        try:
            rows = conn.execute(query, params).fetchall()
            return [_row_to_campaign(r) for r in rows]
        finally:
            conn.close()


def get_campaign(campaign_id: str, db_path: Optional[Path | str] = None) -> Optional[Dict[str, Any]]:
    if not campaign_id:
        return None
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute("SELECT * FROM campaigns WHERE id = ?", (campaign_id,)).fetchone()
            return _row_to_campaign(row) if row else None
        finally:
            conn.close()


def upsert_campaign(data: Dict[str, Any], db_path: Optional[Path | str] = None) -> Dict[str, Any]:
    init_db(db_path)
    now_iso = _utc_now_iso()
    with _db_lock:
        conn = _connect(db_path)
        try:
            existing_row = None
            req_id = str(data.get("id") or "").strip()
            if req_id:
                existing_row = conn.execute("SELECT * FROM campaigns WHERE id = ?", (req_id,)).fetchone()

            req_platform = str(data.get("platform") or "lainnya").strip().lower() or "lainnya"
            req_ext = str(data.get("external_id") or "").strip()
            if existing_row is None and req_ext:
                existing_row = conn.execute(
                    "SELECT * FROM campaigns WHERE platform = ? AND external_id = ?",
                    (req_platform, req_ext),
                ).fetchone()

            existing = _row_to_campaign(existing_row) if existing_row else None
            fields = _prepare_campaign_fields(data, existing=existing)

            if existing:
                campaign_id = existing["id"]
                set_clause = ", ".join(f"{col} = ?" for col in fields.keys()) + ", updated_at = ?"
                values = list(fields.values()) + [now_iso, campaign_id]
                conn.execute(f"UPDATE campaigns SET {set_clause} WHERE id = ?", values)
            else:
                campaign_id = req_id or uuid.uuid4().hex[:12]
                cols = ["id", *fields.keys(), "created_at", "updated_at"]
                placeholders = ", ".join("?" for _ in cols)
                values = [campaign_id, *fields.values(), now_iso, now_iso]
                conn.execute(f"INSERT INTO campaigns ({', '.join(cols)}) VALUES ({placeholders})", values)

            conn.commit()
            saved = conn.execute("SELECT * FROM campaigns WHERE id = ?", (campaign_id,)).fetchone()
            return _row_to_campaign(saved)
        finally:
            conn.close()


def update_campaign(
    campaign_id: str,
    patch: Dict[str, Any],
    db_path: Optional[Path | str] = None,
) -> Optional[Dict[str, Any]]:
    if not campaign_id:
        return None
    init_db(db_path)
    now_iso = _utc_now_iso()
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute("SELECT * FROM campaigns WHERE id = ?", (campaign_id,)).fetchone()
            if not row:
                return None
            existing = _row_to_campaign(row)
            fields = _prepare_campaign_fields(patch, existing=existing)
            set_clause = ", ".join(f"{col} = ?" for col in fields.keys()) + ", updated_at = ?"
            values = list(fields.values()) + [now_iso, campaign_id]
            conn.execute(f"UPDATE campaigns SET {set_clause} WHERE id = ?", values)
            conn.commit()
            updated = conn.execute("SELECT * FROM campaigns WHERE id = ?", (campaign_id,)).fetchone()
            return _row_to_campaign(updated) if updated else None
        finally:
            conn.close()


def delete_campaign(campaign_id: str, db_path: Optional[Path | str] = None) -> bool:
    if not campaign_id:
        return False
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            cur = conn.execute("DELETE FROM campaigns WHERE id = ?", (campaign_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def estimate_submission_payout_idr(views_count: int, cpm_idr: int, per_clip_cap_idr: int = 0) -> int:
    views = max(0, int(views_count or 0))
    cpm = max(0, int(cpm_idr or 0))
    cap = max(0, int(per_clip_cap_idr or 0))
    if views <= 0 or cpm <= 0:
        return 0
    raw = int((views * cpm) // 1000)
    return min(raw, cap) if cap > 0 else raw


def _row_to_submission(row: sqlite3.Row) -> Dict[str, Any]:
    item = dict(row)
    item["views_count"] = _safe_int(item.get("views_count"), default=0, minimum=0)
    item["payout_idr"] = _safe_int(item.get("payout_idr"), default=0, minimum=0)
    item["post_url"] = str(item.get("post_url") or "")
    item["clip_title"] = str(item.get("clip_title") or "")
    item["notes"] = str(item.get("notes") or "")
    return item


def list_campaign_submissions(
    campaign_id: Optional[str] = None,
    db_path: Optional[Path | str] = None,
) -> List[Dict[str, Any]]:
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            if campaign_id and str(campaign_id).strip():
                rows = conn.execute(
                    "SELECT * FROM campaign_submissions WHERE campaign_id = ? ORDER BY updated_at DESC, submitted_at DESC",
                    (str(campaign_id).strip(),),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM campaign_submissions ORDER BY updated_at DESC, submitted_at DESC"
                ).fetchall()
            return [_row_to_submission(r) for r in rows]
        finally:
            conn.close()


def get_campaign_submission(
    submission_id: str,
    db_path: Optional[Path | str] = None,
) -> Optional[Dict[str, Any]]:
    if not submission_id:
        return None
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute("SELECT * FROM campaign_submissions WHERE id = ?", (submission_id,)).fetchone()
            return _row_to_submission(row) if row else None
        finally:
            conn.close()


def create_campaign_submission(
    campaign_id: str,
    data: Dict[str, Any],
    db_path: Optional[Path | str] = None,
) -> Dict[str, Any]:
    cid = str(campaign_id or "").strip()
    if not cid:
        raise ValueError("campaign_id wajib diisi.")
    init_db(db_path)
    now_iso = _utc_now_iso()

    with _db_lock:
        conn = _connect(db_path)
        try:
            camp_row = conn.execute(
                "SELECT id, cpm_idr, per_clip_cap_idr FROM campaigns WHERE id = ?",
                (cid,),
            ).fetchone()
            if not camp_row:
                raise LookupError("Campaign tidak ditemukan.")

            plat = str(data.get("platform") or "tiktok").strip().lower()
            if plat not in VALID_PUBLISH_PLATFORMS:
                plat = "tiktok"

            raw_status = str(data.get("payout_status") or "pending").strip().lower()
            payout_status = raw_status if raw_status in VALID_PAYOUT_STATUSES else "pending"

            views_count = _safe_int(data.get("views_count"), default=0, minimum=0)
            explicit_payout = data.get("payout_idr")
            if explicit_payout is not None and str(explicit_payout).strip() != "":
                payout_idr = _safe_int(explicit_payout, default=0, minimum=0)
            elif payout_status == "rejected":
                payout_idr = 0
            else:
                payout_idr = estimate_submission_payout_idr(
                    views_count,
                    int(camp_row["cpm_idr"] or 0),
                    int(camp_row["per_clip_cap_idr"] or 0),
                )

            pub_rec_id = str(data.get("publish_record_id") or "").strip() or None
            sub_id = str(data.get("id") or "").strip() or uuid.uuid4().hex[:12]
            submitted_at = str(data.get("submitted_at") or "").strip() or now_iso

            conn.execute(
                """INSERT INTO campaign_submissions (
                    id, campaign_id, publish_record_id, platform, post_url,
                    clip_title, views_count, payout_idr, payout_status, notes,
                    submitted_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    sub_id,
                    cid,
                    pub_rec_id,
                    plat,
                    str(data.get("post_url") or "").strip(),
                    str(data.get("clip_title") or "").strip(),
                    views_count,
                    payout_idr,
                    payout_status,
                    str(data.get("notes") or "").strip(),
                    submitted_at,
                    now_iso,
                ),
            )
            conn.commit()
            saved = conn.execute("SELECT * FROM campaign_submissions WHERE id = ?", (sub_id,)).fetchone()
            return _row_to_submission(saved)
        finally:
            conn.close()


def update_campaign_submission(
    submission_id: str,
    patch: Dict[str, Any],
    db_path: Optional[Path | str] = None,
) -> Optional[Dict[str, Any]]:
    sid = str(submission_id or "").strip()
    if not sid:
        return None
    init_db(db_path)
    now_iso = _utc_now_iso()

    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute("SELECT * FROM campaign_submissions WHERE id = ?", (sid,)).fetchone()
            if not row:
                return None
            existing = _row_to_submission(row)
            camp_row = conn.execute(
                "SELECT cpm_idr, per_clip_cap_idr FROM campaigns WHERE id = ?",
                (existing["campaign_id"],),
            ).fetchone()

            plat = str(patch.get("platform", existing["platform"]) or "tiktok").strip().lower()
            if plat not in VALID_PUBLISH_PLATFORMS:
                plat = existing["platform"]

            raw_status = str(patch.get("payout_status", existing["payout_status"]) or "pending").strip().lower()
            payout_status = raw_status if raw_status in VALID_PAYOUT_STATUSES else existing["payout_status"]

            views_count = _safe_int(patch.get("views_count", existing["views_count"]), default=0, minimum=0)
            if "payout_idr" in patch and patch.get("payout_idr") is not None and str(patch.get("payout_idr")).strip() != "":
                payout_idr = _safe_int(patch.get("payout_idr"), default=0, minimum=0)
            elif payout_status == "rejected":
                payout_idr = 0
            elif "views_count" in patch and camp_row is not None:
                payout_idr = estimate_submission_payout_idr(
                    views_count,
                    int(camp_row["cpm_idr"] or 0),
                    int(camp_row["per_clip_cap_idr"] or 0),
                )
            else:
                payout_idr = existing["payout_idr"]

            conn.execute(
                """UPDATE campaign_submissions
                   SET platform = ?, post_url = ?, clip_title = ?, views_count = ?,
                       payout_idr = ?, payout_status = ?, notes = ?, updated_at = ?
                   WHERE id = ?""",
                (
                    plat,
                    str(patch.get("post_url", existing["post_url"]) or "").strip(),
                    str(patch.get("clip_title", existing["clip_title"]) or "").strip(),
                    views_count,
                    payout_idr,
                    payout_status,
                    str(patch.get("notes", existing["notes"]) or "").strip(),
                    now_iso,
                    sid,
                ),
            )
            conn.commit()
            updated = conn.execute("SELECT * FROM campaign_submissions WHERE id = ?", (sid,)).fetchone()
            return _row_to_submission(updated) if updated else None
        finally:
            conn.close()


def delete_campaign_submission(submission_id: str, db_path: Optional[Path | str] = None) -> bool:
    sid = str(submission_id or "").strip()
    if not sid:
        return False
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            cur = conn.execute("DELETE FROM campaign_submissions WHERE id = ?", (sid,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def get_campaign_submission_stats(db_path: Optional[Path | str] = None) -> Dict[str, Dict[str, int]]:
    init_db(db_path)
    stats: Dict[str, Dict[str, int]] = {}
    with _db_lock:
        conn = _connect(db_path)
        try:
            rows = conn.execute(
                """SELECT campaign_id, payout_status,
                          COUNT(*) AS cnt,
                          COALESCE(SUM(views_count), 0) AS total_views,
                          COALESCE(SUM(payout_idr), 0) AS total_payout
                   FROM campaign_submissions
                   GROUP BY campaign_id, payout_status"""
            ).fetchall()
        finally:
            conn.close()

    for row in rows:
        cid = str(row["campaign_id"] or "").strip()
        if not cid:
            continue
        bucket = stats.setdefault(
            cid,
            {
                "submitted_count": 0,
                "total_views": 0,
                "estimated_payout_idr": 0,
                "paid_idr": 0,
                "pending_count": 0,
                "approved_count": 0,
                "paid_count": 0,
                "rejected_count": 0,
            },
        )
        status_key = str(row["payout_status"] or "pending").strip().lower()
        cnt = int(row["cnt"] or 0)
        views = int(row["total_views"] or 0)
        payout = int(row["total_payout"] or 0)
        bucket["submitted_count"] += cnt
        bucket["total_views"] += views
        if status_key != "rejected":
            bucket["estimated_payout_idr"] += payout
        if status_key == "paid":
            bucket["paid_idr"] += payout
        count_field = f"{status_key}_count"
        if count_field in bucket:
            bucket[count_field] += cnt
    return stats


def _normalize_hashtags(val: Any) -> List[str]:
    raw_tags = _normalize_str_list(val)
    result: List[str] = []
    seen = set()
    for tag in raw_tags:
        clean = tag if tag.startswith("#") else f"#{tag}"
        if len(clean) > 1 and clean.lower() not in seen:
            seen.add(clean.lower())
            result.append(clean)
    return result


def _row_to_publish_record(row: sqlite3.Row) -> Dict[str, Any]:
    item = dict(row)
    item["hashtags"] = _normalize_hashtags(item.get("hashtags"))
    try:
        parsed_audit = json.loads(item.get("audit_result") or "{}")
        item["audit_result"] = parsed_audit if isinstance(parsed_audit, dict) else {}
    except Exception:
        item["audit_result"] = {}
    return item


def get_publish_record(
    session_folder: str,
    clip_index: int,
    platform: str = "tiktok",
    db_path: Optional[Path | str] = None,
) -> Optional[Dict[str, Any]]:
    if not session_folder or clip_index < 1:
        return None
    init_db(db_path)
    plat = str(platform or "tiktok").strip().lower()
    if plat not in VALID_PUBLISH_PLATFORMS:
        plat = "tiktok"
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute(
                "SELECT * FROM publish_records WHERE session_folder = ? AND clip_index = ? AND platform = ?",
                (session_folder.strip(), int(clip_index), plat),
            ).fetchone()
            return _row_to_publish_record(row) if row else None
        finally:
            conn.close()


def list_publish_records(
    session_folder: Optional[str] = None,
    db_path: Optional[Path | str] = None,
) -> List[Dict[str, Any]]:
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            if session_folder and session_folder.strip():
                rows = conn.execute(
                    "SELECT * FROM publish_records WHERE session_folder = ? ORDER BY clip_index ASC, updated_at DESC",
                    (session_folder.strip(),),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM publish_records ORDER BY updated_at DESC"
                ).fetchall()
            return [_row_to_publish_record(r) for r in rows]
        finally:
            conn.close()


def get_campaign_publish_stats(db_path: Optional[Path | str] = None) -> Dict[str, Dict[str, int]]:
    """Aggregate publish_records counts per campaign_id in a single query."""
    init_db(db_path)
    stats: Dict[str, Dict[str, int]] = {}
    with _db_lock:
        conn = _connect(db_path)
        try:
            rows = conn.execute(
                """SELECT campaign_id, publish_status, COUNT(*) AS cnt
                   FROM publish_records
                   WHERE campaign_id IS NOT NULL AND campaign_id != ''
                   GROUP BY campaign_id, publish_status"""
            ).fetchall()
        finally:
            conn.close()

    for row in rows:
        cid = str(row["campaign_id"] or "").strip()
        if not cid:
            continue
        bucket = stats.setdefault(cid, {"total": 0, "draft": 0, "queued": 0, "published": 0, "failed": 0})
        status_key = str(row["publish_status"] or "draft").strip().lower()
        count = int(row["cnt"] or 0)
        bucket["total"] += count
        if status_key in bucket:
            bucket[status_key] += count
    return stats


def upsert_publish_record(
    data: Dict[str, Any],
    db_path: Optional[Path | str] = None,
) -> Dict[str, Any]:
    session_folder = str(data.get("session_folder") or "").strip()
    clip_index = _safe_int(data.get("clip_index"), default=0, minimum=0)
    if not session_folder or clip_index < 1:
        raise ValueError("session_folder dan clip_index >= 1 wajib diisi.")

    plat = str(data.get("platform") or "tiktok").strip().lower()
    if plat not in VALID_PUBLISH_PLATFORMS:
        plat = "tiktok"

    init_db(db_path)
    now_iso = _utc_now_iso()

    with _db_lock:
        conn = _connect(db_path)
        try:
            existing_row = conn.execute(
                "SELECT * FROM publish_records WHERE session_folder = ? AND clip_index = ? AND platform = ?",
                (session_folder, clip_index, plat),
            ).fetchone()
            existing = _row_to_publish_record(existing_row) if existing_row else {}

            raw_status = str(data.get("publish_status", existing.get("publish_status", "draft")) or "draft").strip().lower()
            publish_status = raw_status if raw_status in VALID_PUBLISH_STATUSES else "draft"

            raw_campaign = data.get("campaign_id", existing.get("campaign_id"))
            campaign_id = str(raw_campaign).strip() if raw_campaign is not None and str(raw_campaign).strip() else None

            raw_account = data.get("account_id", existing.get("account_id"))
            account_id = str(raw_account).strip() if raw_account is not None and str(raw_account).strip() else None

            raw_bgm = data.get("bgm_filename", existing.get("bgm_filename"))
            bgm_filename = str(raw_bgm).strip() if raw_bgm is not None and str(raw_bgm).strip() else None

            bgm_volume = _safe_float(
                data.get("bgm_volume", existing.get("bgm_volume", 0.15)),
                default=0.15,
                minimum=0.0,
                maximum=1.0,
            )

            hashtags = _normalize_hashtags(data.get("hashtags", existing.get("hashtags", [])))
            audit_raw = data.get("audit_result", existing.get("audit_result", {}))
            audit_dict = audit_raw if isinstance(audit_raw, dict) else {}

            raw_remote = data.get("remote_publish_id", existing.get("remote_publish_id"))
            remote_publish_id = str(raw_remote).strip() if raw_remote is not None and str(raw_remote).strip() else None

            raw_pub_at = data.get("published_at", existing.get("published_at"))
            published_at = str(raw_pub_at).strip() if raw_pub_at is not None and str(raw_pub_at).strip() else None

            fields = {
                "campaign_id": campaign_id,
                "account_id": account_id,
                "caption": str(data.get("caption", existing.get("caption", "")) or ""),
                "hashtags": json.dumps(hashtags, ensure_ascii=False),
                "bgm_filename": bgm_filename,
                "bgm_volume": bgm_volume,
                "audit_result": json.dumps(audit_dict, ensure_ascii=False),
                "publish_status": publish_status,
                "remote_publish_id": remote_publish_id,
                "published_at": published_at,
            }

            if existing:
                record_id = existing["id"]
                set_clause = ", ".join(f"{col} = ?" for col in fields.keys()) + ", updated_at = ?"
                conn.execute(
                    f"UPDATE publish_records SET {set_clause} WHERE id = ?",
                    [*fields.values(), now_iso, record_id],
                )
            else:
                record_id = str(data.get("id") or "").strip() or uuid.uuid4().hex[:12]
                cols = ["id", "session_folder", "clip_index", "platform", *fields.keys(), "created_at", "updated_at"]
                placeholders = ", ".join("?" for _ in cols)
                conn.execute(
                    f"INSERT INTO publish_records ({', '.join(cols)}) VALUES ({placeholders})",
                    [record_id, session_folder, clip_index, plat, *fields.values(), now_iso, now_iso],
                )

            conn.commit()
            saved = conn.execute("SELECT * FROM publish_records WHERE id = ?", (record_id,)).fetchone()
            return _row_to_publish_record(saved)
        finally:
            conn.close()


def _parse_iso_utc(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    text = str(raw).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _compute_token_status(access_token: str, token_expires_at: Optional[str]) -> str:
    if not access_token:
        return "missing"
    expires_dt = _parse_iso_utc(token_expires_at)
    if expires_dt is None:
        return "valid"
    remaining = (expires_dt - datetime.now(timezone.utc)).total_seconds()
    if remaining <= 0:
        return "expired"
    if remaining <= 900:
        return "expiring"
    return "valid"


def _row_to_social_account(row: sqlite3.Row, include_tokens: bool = False) -> Dict[str, Any]:
    item = dict(row)
    access_token = str(item.get("access_token") or "")
    refresh_token = str(item.get("refresh_token") or "")
    item["avatar_url"] = str(item.get("avatar_url") or "")
    item["followers_count"] = _safe_int(item.get("followers_count"), default=0, minimum=0)
    item["video_count"] = _safe_int(item.get("video_count"), default=0, minimum=0)
    item["likes_count"] = _safe_int(item.get("likes_count"), default=0, minimum=0)
    item["scopes"] = str(item.get("scopes") or "")
    item["is_default"] = bool(item.get("is_default"))
    item["has_access_token"] = bool(access_token)
    item["has_refresh_token"] = bool(refresh_token)
    item["token_status"] = _compute_token_status(access_token, item.get("token_expires_at"))
    if not include_tokens:
        item.pop("access_token", None)
        item.pop("refresh_token", None)
    return item


def list_social_accounts(
    platform: Optional[str] = None,
    include_tokens: bool = False,
    db_path: Optional[Path | str] = None,
) -> List[Dict[str, Any]]:
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            if platform and platform.strip():
                rows = conn.execute(
                    "SELECT * FROM social_accounts WHERE platform = ? ORDER BY is_default DESC, updated_at DESC",
                    (platform.strip().lower(),),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM social_accounts ORDER BY platform ASC, is_default DESC, updated_at DESC"
                ).fetchall()
            return [_row_to_social_account(r, include_tokens=include_tokens) for r in rows]
        finally:
            conn.close()


def get_social_account(
    account_id: str,
    include_tokens: bool = False,
    db_path: Optional[Path | str] = None,
) -> Optional[Dict[str, Any]]:
    if not account_id:
        return None
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute("SELECT * FROM social_accounts WHERE id = ?", (account_id,)).fetchone()
            return _row_to_social_account(row, include_tokens=include_tokens) if row else None
        finally:
            conn.close()


def get_default_social_account(
    platform: str = "tiktok",
    include_tokens: bool = True,
    db_path: Optional[Path | str] = None,
) -> Optional[Dict[str, Any]]:
    init_db(db_path)
    plat = str(platform or "tiktok").strip().lower()
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute(
                "SELECT * FROM social_accounts WHERE platform = ? ORDER BY is_default DESC, updated_at DESC LIMIT 1",
                (plat,),
            ).fetchone()
            return _row_to_social_account(row, include_tokens=include_tokens) if row else None
        finally:
            conn.close()


def upsert_social_account(
    data: Dict[str, Any],
    include_tokens: bool = False,
    db_path: Optional[Path | str] = None,
) -> Dict[str, Any]:
    plat = str(data.get("platform") or "tiktok").strip().lower()
    if plat not in VALID_PUBLISH_PLATFORMS:
        raise ValueError(f"Platform '{plat}' tidak valid. Pilihan: {', '.join(sorted(VALID_PUBLISH_PLATFORMS))}.")

    init_db(db_path)
    now_iso = _utc_now_iso()
    raw_ext = data.get("external_user_id")
    external_user_id = str(raw_ext).strip() if raw_ext is not None and str(raw_ext).strip() else None

    with _db_lock:
        conn = _connect(db_path)
        try:
            existing_row = None
            req_id = str(data.get("id") or "").strip()
            if req_id:
                existing_row = conn.execute("SELECT * FROM social_accounts WHERE id = ?", (req_id,)).fetchone()
            if existing_row is None and external_user_id:
                existing_row = conn.execute(
                    "SELECT * FROM social_accounts WHERE platform = ? AND external_user_id = ?",
                    (plat, external_user_id),
                ).fetchone()

            existing = dict(existing_row) if existing_row else {}
            existing_count = conn.execute(
                "SELECT COUNT(*) FROM social_accounts WHERE platform = ?",
                (plat,),
            ).fetchone()[0]

            if "is_default" in data:
                is_default = 1 if bool(data["is_default"]) else 0
            elif existing:
                is_default = int(bool(existing.get("is_default")))
            else:
                is_default = 1 if existing_count == 0 else 0

            username = str(data.get("username", existing.get("username", "")) or "").strip()
            label = str(data.get("label", existing.get("label", "")) or "").strip() or username or f"{plat.title()} Account"

            fields = {
                "platform": plat,
                "label": label,
                "niche": str(data.get("niche", existing.get("niche", "")) or "").strip(),
                "external_user_id": external_user_id if external_user_id is not None else existing.get("external_user_id"),
                "username": username,
                "avatar_url": str(data.get("avatar_url", existing.get("avatar_url", "")) or "").strip(),
                "followers_count": _safe_int(data.get("followers_count", existing.get("followers_count", 0)), default=0, minimum=0),
                "video_count": _safe_int(data.get("video_count", existing.get("video_count", 0)), default=0, minimum=0),
                "likes_count": _safe_int(data.get("likes_count", existing.get("likes_count", 0)), default=0, minimum=0),
                "profile_synced_at": data.get("profile_synced_at", existing.get("profile_synced_at")),
                "scopes": str(data.get("scopes", existing.get("scopes", "")) or "").strip(),
                "access_token": str(data.get("access_token", existing.get("access_token", "")) or ""),
                "refresh_token": str(data.get("refresh_token", existing.get("refresh_token", "")) or ""),
                "token_expires_at": data.get("token_expires_at", existing.get("token_expires_at")),
                "refresh_expires_at": data.get("refresh_expires_at", existing.get("refresh_expires_at")),
                "is_default": is_default,
            }

            if is_default:
                conn.execute("UPDATE social_accounts SET is_default = 0 WHERE platform = ?", (plat,))

            if existing:
                account_id = existing["id"]
                set_clause = ", ".join(f"{col} = ?" for col in fields.keys()) + ", updated_at = ?"
                conn.execute(
                    f"UPDATE social_accounts SET {set_clause} WHERE id = ?",
                    [*fields.values(), now_iso, account_id],
                )
            else:
                account_id = req_id or uuid.uuid4().hex[:12]
                cols = ["id", *fields.keys(), "created_at", "updated_at"]
                placeholders = ", ".join("?" for _ in cols)
                conn.execute(
                    f"INSERT INTO social_accounts ({', '.join(cols)}) VALUES ({placeholders})",
                    [account_id, *fields.values(), now_iso, now_iso],
                )

            conn.commit()
            saved = conn.execute("SELECT * FROM social_accounts WHERE id = ?", (account_id,)).fetchone()
            return _row_to_social_account(saved, include_tokens=include_tokens)
        finally:
            conn.close()


def update_social_account(
    account_id: str,
    patch: Dict[str, Any],
    include_tokens: bool = False,
    db_path: Optional[Path | str] = None,
) -> Optional[Dict[str, Any]]:
    if not account_id:
        return None
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute("SELECT * FROM social_accounts WHERE id = ?", (account_id,)).fetchone()
            if not row:
                return None
            existing = dict(row)
        finally:
            conn.close()
    merged = {**existing, **patch, "id": account_id, "platform": existing["platform"]}
    return upsert_social_account(merged, include_tokens=include_tokens, db_path=db_path)


def delete_social_account(account_id: str, db_path: Optional[Path | str] = None) -> bool:
    if not account_id:
        return False
    init_db(db_path)
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute("SELECT platform, is_default FROM social_accounts WHERE id = ?", (account_id,)).fetchone()
            if not row:
                return False
            plat = row["platform"]
            was_default = bool(row["is_default"])
            cur = conn.execute("DELETE FROM social_accounts WHERE id = ?", (account_id,))
            if was_default:
                next_row = conn.execute(
                    "SELECT id FROM social_accounts WHERE platform = ? ORDER BY updated_at DESC LIMIT 1",
                    (plat,),
                ).fetchone()
                if next_row:
                    conn.execute("UPDATE social_accounts SET is_default = 1 WHERE id = ?", (next_row["id"],))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def create_oauth_state(
    state: str,
    platform: str,
    redirect_uri: str,
    code_verifier: str,
    label: str = "",
    niche: str = "",
    ttl_seconds: int = 600,
    db_path: Optional[Path | str] = None,
) -> None:
    init_db(db_path)
    now = datetime.now(timezone.utc).timestamp()
    with _db_lock:
        conn = _connect(db_path)
        try:
            conn.execute("DELETE FROM oauth_states WHERE expires_at <= ?", (now,))
            conn.execute(
                """
                INSERT OR REPLACE INTO oauth_states (
                    state, platform, redirect_uri, code_verifier, label, niche,
                    status, account_id, error_message, created_at, expires_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, '', ?, ?)
                """,
                (
                    state,
                    str(platform or "tiktok").strip().lower(),
                    redirect_uri,
                    code_verifier,
                    label.strip(),
                    niche.strip(),
                    now,
                    now + max(60, int(ttl_seconds)),
                ),
            )
            conn.commit()
        finally:
            conn.close()


def consume_oauth_state(
    state: str,
    db_path: Optional[Path | str] = None,
) -> Optional[Dict[str, Any]]:
    if not state:
        return None
    init_db(db_path)
    now = datetime.now(timezone.utc).timestamp()
    with _db_lock:
        conn = _connect(db_path)
        try:
            row = conn.execute(
                "SELECT * FROM oauth_states WHERE state = ? AND status = 'pending' AND expires_at > ?",
                (state, now),
            ).fetchone()
            if not row:
                return None
            conn.execute(
                "UPDATE oauth_states SET status = 'processing', expires_at = ? WHERE state = ?",
                (max(float(row["expires_at"]), now + 180.0), state),
            )
            conn.commit()
            return dict(row)
        finally:
            conn.close()


def finish_oauth_state(
    state: str,
    ok: bool,
    account_id: Optional[str] = None,
    error_message: str = "",
    db_path: Optional[Path | str] = None,
) -> None:
    if not state:
        return
    init_db(db_path)
    now = datetime.now(timezone.utc).timestamp()
    status = "completed" if ok else "failed"
    with _db_lock:
        conn = _connect(db_path)
        try:
            conn.execute(
                """
                UPDATE oauth_states
                SET status = ?, account_id = ?, error_message = ?, expires_at = ?
                WHERE state = ?
                """,
                (status, account_id, str(error_message or "")[:500], now + 180.0, state),
            )
            conn.commit()
        finally:
            conn.close()


def get_oauth_state_status(
    state: str,
    account_db_path: Optional[Path | str] = None,
    state_db_path: Optional[Path | str] = None,
) -> Dict[str, Any]:
    if not state:
        return {"state": "", "status": "expired", "platform": "", "account": None, "error": "State kosong."}
    init_db(state_db_path)
    now = datetime.now(timezone.utc).timestamp()
    with _db_lock:
        conn = _connect(state_db_path)
        try:
            row = conn.execute(
                "SELECT state, platform, status, account_id, error_message, expires_at FROM oauth_states WHERE state = ?",
                (state,),
            ).fetchone()
        finally:
            conn.close()
    if not row:
        return {"state": state, "status": "expired", "platform": "", "account": None, "error": "Sesi otorisasi tidak ditemukan atau sudah kadaluarsa."}
    status = str(row["status"] or "pending")
    if status in ("pending", "processing") and float(row["expires_at"] or 0) <= now:
        return {
            "state": state,
            "platform": str(row["platform"] or ""),
            "status": "expired",
            "account": None,
            "error": "Sesi otorisasi kadaluarsa. Ulangi koneksi akun.",
        }
    account = None
    if status == "completed" and row["account_id"]:
        account = get_social_account(str(row["account_id"]), include_tokens=False, db_path=account_db_path)
    return {
        "state": state,
        "platform": str(row["platform"] or ""),
        "status": status,
        "account": account,
        "error": str(row["error_message"] or "") or None,
    }
