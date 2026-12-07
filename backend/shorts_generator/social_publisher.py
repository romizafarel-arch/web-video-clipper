"""TikTok OAuth2 PKCE + Inbox/Draft chunked uploader + QR LAN/Tunnel transfer."""
import base64
import hashlib
import html
import io
import math
import secrets
import socket
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode, urlparse

import requests
import segno

import shorts_generator.config as cfg
from shorts_generator import clipper_store
from shorts_generator.tunnel_manager import tunnel_manager

TIKTOK_AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/"
TIKTOK_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/"
TIKTOK_USER_INFO_URL = "https://open.tiktokapis.com/v2/user/info/"
TIKTOK_INBOX_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/"
TIKTOK_PUBLISH_STATUS_URL = "https://open.tiktokapis.com/v2/post/publish/status/fetch/"

YOUTUBE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
YOUTUBE_TOKEN_URL = "https://oauth2.googleapis.com/token"
YOUTUBE_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels"
YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"

_PKCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"
_PLACEHOLDER_SECRETS = {
    "",
    "your_tiktok_client_key_here",
    "your_tiktok_client_secret_here",
}
_YOUTUBE_PLACEHOLDER_SECRETS = {
    "",
    "your_youtube_client_id_here",
    "your_youtube_client_secret_here",
}
VALID_YOUTUBE_PRIVACY = {"private", "unlisted", "public"}

MIN_CHUNK_BYTES = 5_000_000
MAX_CHUNK_BYTES = 64_000_000
DEFAULT_CHUNK_BYTES = 10_000_000
MAX_TOTAL_CHUNKS = 1000


def generate_pkce_pair(length: int = 64) -> Tuple[str, str]:
    """Generate TikTok OAuth v2 PKCE (code_verifier, lowercase SHA-256 hex code_challenge)."""
    clamped_len = max(43, min(128, int(length)))
    verifier = "".join(secrets.choice(_PKCE_ALPHABET) for _ in range(clamped_len))
    # TikTok OAuth v2 Desktop/Mobile PKCE requires lowercase hex SHA-256, not base64url.
    challenge = hashlib.sha256(verifier.encode("utf-8")).hexdigest()
    return verifier, challenge


def generate_google_pkce_pair(length: int = 64) -> Tuple[str, str]:
    """Generate RFC 7636 OAuth2 PKCE (code_verifier, base64url SHA-256 code_challenge)."""
    clamped_len = max(43, min(128, int(length)))
    verifier = "".join(secrets.choice(_PKCE_ALPHABET) for _ in range(clamped_len))
    digest = hashlib.sha256(verifier.encode("utf-8")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


class OAuthStateStore:
    """One-time, TTL-scoped PKCE state store persisted in SQLite for OAuth callbacks & polling."""

    def __init__(self, ttl_seconds: int = 600, persist: bool = True, db_path: Optional[Path | str] = None):
        self._lock = threading.RLock()
        self._ttl_seconds = ttl_seconds
        self._persist = persist
        self._db_path = db_path
        self._items: Dict[str, Dict[str, Any]] = {}

    def _prune_locked(self) -> None:
        now = time.time()
        expired = [k for k, v in self._items.items() if v["expires_at"] <= now]
        for k in expired:
            self._items.pop(k, None)

    def create(
        self,
        redirect_uri: str,
        code_verifier: str,
        label: str = "",
        niche: str = "",
        platform: str = "tiktok",
    ) -> str:
        state = secrets.token_urlsafe(24)
        now = time.time()
        norm_platform = str(platform or "tiktok").strip().lower()
        if self._persist:
            clipper_store.create_oauth_state(
                state=state,
                platform=norm_platform,
                redirect_uri=redirect_uri,
                code_verifier=code_verifier,
                label=label,
                niche=niche,
                ttl_seconds=self._ttl_seconds,
                db_path=self._db_path,
            )
        with self._lock:
            self._prune_locked()
            self._items[state] = {
                "platform": norm_platform,
                "redirect_uri": redirect_uri,
                "code_verifier": code_verifier,
                "label": label.strip(),
                "niche": niche.strip(),
                "status": "pending",
                "account_id": None,
                "error": None,
                "created_at": now,
                "expires_at": now + self._ttl_seconds,
            }
        return state

    def consume(self, state: str) -> Optional[Dict[str, Any]]:
        if not state:
            return None
        if self._persist:
            entry = clipper_store.consume_oauth_state(state, db_path=self._db_path)
            with self._lock:
                self._items.pop(state, None)
            return entry
        with self._lock:
            self._prune_locked()
            entry = self._items.pop(state, None)
            if not entry or entry["expires_at"] <= time.time():
                return None
            return entry

    def mark_result(
        self,
        state: str,
        ok: bool,
        account_id: Optional[str] = None,
        error_message: str = "",
    ) -> None:
        if not state:
            return
        if self._persist:
            clipper_store.finish_oauth_state(
                state=state,
                ok=ok,
                account_id=account_id,
                error_message=error_message,
                db_path=self._db_path,
            )
        with self._lock:
            entry = self._items.get(state)
            if entry:
                entry["status"] = "completed" if ok else "failed"
                entry["account_id"] = account_id
                entry["error"] = error_message or None
                entry["expires_at"] = max(entry["expires_at"], time.time() + 180.0)

    def get_status(
        self,
        state: str,
        account_db_path: Optional[Path | str] = None,
    ) -> Dict[str, Any]:
        if self._persist:
            return clipper_store.get_oauth_state_status(
                state=state,
                account_db_path=account_db_path,
                state_db_path=self._db_path,
            )
        with self._lock:
            self._prune_locked()
            entry = self._items.get(state)
            if not entry:
                return {"state": state, "platform": "", "status": "expired", "account": None, "error": "Sesi otorisasi kadaluarsa."}
            return {
                "state": state,
                "platform": entry.get("platform", ""),
                "status": entry.get("status", "pending"),
                "account": None,
                "error": entry.get("error"),
            }


def get_oauth_status(state: str, db_path: Optional[Path | str] = None) -> Dict[str, Any]:
    return oauth_state_store.get_status(state, account_db_path=db_path)


class ShareTokenStore:
    """TTL-scoped token registry for temporary phone video transfer links."""

    def __init__(self, default_ttl_seconds: int = 900, max_entries: int = 100):
        self._lock = threading.RLock()
        self._default_ttl = default_ttl_seconds
        self._max_entries = max_entries
        self._entries: Dict[str, Dict[str, Any]] = {}

    def _prune_locked(self) -> None:
        now = time.time()
        expired = [k for k, v in self._entries.items() if v["expires_ts"] <= now]
        for k in expired:
            self._entries.pop(k, None)
        if len(self._entries) > self._max_entries:
            oldest = sorted(self._entries.items(), key=lambda kv: kv[1]["created_ts"])
            for k, _ in oldest[: len(self._entries) - self._max_entries]:
                self._entries.pop(k, None)

    def create(
        self,
        session_folder: str,
        clip_index: int,
        video_path: Path,
        caption: str = "",
        hashtags: Optional[List[str]] = None,
        title: str = "",
        ttl_seconds: Optional[int] = None,
    ) -> Dict[str, Any]:
        ttl = max(60, min(3600, int(ttl_seconds or self._default_ttl)))
        token = secrets.token_urlsafe(24)
        now = time.time()
        clean_tags = [t if t.startswith("#") else f"#{t}" for t in (hashtags or []) if str(t).strip()]
        pack_text = build_publish_pack_text(caption, clean_tags)
        entry = {
            "token": token,
            "session_folder": session_folder,
            "clip_index": int(clip_index),
            "video_path": str(video_path),
            "filename": video_path.name,
            "title": str(title or "").strip(),
            "caption": str(caption or ""),
            "hashtags": clean_tags,
            "publish_pack_text": pack_text,
            "created_ts": now,
            "expires_ts": now + ttl,
            "expires_at": datetime.fromtimestamp(now + ttl, tz=timezone.utc).isoformat(),
            "ttl_seconds": ttl,
        }
        with self._lock:
            self._prune_locked()
            self._entries[token] = entry
        return dict(entry)

    def get(self, token: str) -> Optional[Dict[str, Any]]:
        if not token:
            return None
        with self._lock:
            self._prune_locked()
            entry = self._entries.get(token)
            if not entry or entry["expires_ts"] <= time.time():
                self._entries.pop(token, None)
                return None
            return dict(entry)

    def revoke(self, token: str) -> bool:
        with self._lock:
            return self._entries.pop(token, None) is not None


oauth_state_store = OAuthStateStore()
share_token_store = ShareTokenStore()


def build_publish_pack_text(caption: str, hashtags: List[str]) -> str:
    clean_caption = str(caption or "").strip()
    lower_caption = clean_caption.lower()
    extra_tags = [t for t in hashtags if t.lower() not in lower_caption]
    if not clean_caption:
        return " ".join(extra_tags)
    if not extra_tags:
        return clean_caption
    return f"{clean_caption}\n\n{' '.join(extra_tags)}"


def _require_tiktok_credentials() -> Tuple[str, str]:
    client_key = str(getattr(cfg, "TIKTOK_CLIENT_KEY", "") or "").strip()
    client_secret = str(getattr(cfg, "TIKTOK_CLIENT_SECRET", "") or "").strip()
    if client_key in _PLACEHOLDER_SECRETS or client_secret in _PLACEHOLDER_SECRETS:
        raise ValueError(
            "TIKTOK_CLIENT_KEY dan TIKTOK_CLIENT_SECRET belum diisi. Simpan kredensial TikTok Developer di Pengaturan."
        )
    return client_key, client_secret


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


def _expires_iso(seconds: Any, default_seconds: int) -> str:
    try:
        secs = int(seconds)
        if secs <= 0:
            secs = default_seconds
    except (TypeError, ValueError):
        secs = default_seconds
    return (datetime.now(timezone.utc) + timedelta(seconds=secs)).isoformat()


def _extract_tiktok_error(payload: Any, fallback: str) -> Optional[str]:
    if not isinstance(payload, dict):
        return None
    err = payload.get("error")
    if isinstance(err, dict):
        code = str(err.get("code") or "").strip().lower()
        if code and code != "ok":
            msg = str(err.get("message") or "").strip()
            log_id = str(err.get("log_id") or "").strip()
            suffix = f" (log_id: {log_id})" if log_id else ""
            return f"TikTok API error [{code}]: {msg or fallback}{suffix}"
    elif isinstance(err, str) and err.strip():
        desc = str(payload.get("error_description") or "").strip()
        return f"TikTok OAuth error [{err.strip()}]: {desc or fallback}"
    return None


def start_tiktok_oauth(
    redirect_uri: Optional[str] = None,
    label: str = "",
    niche: str = "",
    auto_tunnel: bool = True,
    port: Optional[int] = None,
) -> Dict[str, Any]:
    client_key, _ = _require_tiktok_credentials()
    resolved_redirect = str(redirect_uri or getattr(cfg, "TIKTOK_REDIRECT_URI", "") or "").strip()
    tunnel_url: Optional[str] = None

    if not resolved_redirect:
        if not auto_tunnel:
            raise ValueError(
                "TIKTOK_REDIRECT_URI belum diisi dan auto_tunnel dimatikan. Aktifkan tunnel atau isi Redirect URI."
            )
        t_status = tunnel_manager.start(port=port)
        tunnel_url = t_status.get("public_url")
        if not tunnel_url:
            raise RuntimeError("Tunnel cloudflared aktif tapi URL publik tidak tersedia.")
        resolved_redirect = f"{tunnel_url}/api/social/tiktok/callback"

    verifier, challenge = generate_pkce_pair()
    state = oauth_state_store.create(
        redirect_uri=resolved_redirect,
        code_verifier=verifier,
        label=label,
        niche=niche,
    )
    scopes = str(getattr(cfg, "TIKTOK_SCOPES", "user.info.basic,video.upload") or "user.info.basic,video.upload").strip()
    params = {
        "client_key": client_key,
        "scope": scopes,
        "response_type": "code",
        "redirect_uri": resolved_redirect,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return {
        "auth_url": f"{TIKTOK_AUTH_URL}?{urlencode(params)}",
        "redirect_uri": resolved_redirect,
        "state": state,
        "scopes": scopes,
        "tunnel_url": tunnel_url,
        "expires_in_sec": 600,
    }


def _fetch_tiktok_profile(access_token: str, http_client: Any = requests) -> Dict[str, Any]:
    field_sets = (
        "open_id,display_name,username,avatar_url,follower_count,likes_count,video_count",
        "open_id,display_name,username",
    )
    for idx, fields in enumerate(field_sets):
        try:
            resp = http_client.get(
                TIKTOK_USER_INFO_URL,
                params={"fields": fields},
                headers={"Authorization": f"Bearer {access_token}"},
                timeout=15,
            )
            if resp.status_code != 200:
                if idx == 0:
                    continue
                return {}
            body = resp.json()
            if _extract_tiktok_error(body, ""):
                if idx == 0:
                    continue
                return {}
            user = (body.get("data") or {}).get("user") if isinstance(body, dict) else None
            if not isinstance(user, dict):
                return {}
            return {
                "open_id": str(user.get("open_id") or "").strip(),
                "username": str(user.get("username") or "").strip(),
                "display_name": str(user.get("display_name") or "").strip(),
                "avatar_url": str(user.get("avatar_url") or "").strip(),
                "followers_count": int(user.get("follower_count") or 0),
                "likes_count": int(user.get("likes_count") or 0),
                "video_count": int(user.get("video_count") or 0),
            }
        except Exception:
            if idx == 0:
                continue
            return {}
    return {}


def complete_tiktok_oauth(
    code: str,
    state: str,
    error: Optional[str] = None,
    error_description: Optional[str] = None,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
) -> Dict[str, Any]:
    if error:
        desc = f": {error_description}" if error_description else ""
        msg = f"Otorisasi TikTok ditolak ({error}{desc})."
        oauth_state_store.mark_result(state, ok=False, error_message=msg)
        raise ValueError(msg)
    if not code or not state:
        msg = "Parameter OAuth 'code' dan 'state' wajib ada."
        oauth_state_store.mark_result(state, ok=False, error_message=msg)
        raise ValueError(msg)

    pending = oauth_state_store.consume(state)
    if not pending or pending.get("platform", "tiktok") != "tiktok":
        raise ValueError("State OAuth tidak valid atau sudah kadaluarsa. Ulangi koneksi dari Profil.")

    try:
        client_key, client_secret = _require_tiktok_credentials()
        resp = http_client.post(
            TIKTOK_TOKEN_URL,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            data={
                "client_key": client_key,
                "client_secret": client_secret,
                "code": code,
                "grant_type": "authorization_code",
                "redirect_uri": pending["redirect_uri"],
                "code_verifier": pending["code_verifier"],
            },
            timeout=25,
        )
        try:
            payload = resp.json()
        except Exception as exc:
            raise RuntimeError(f"Respons token TikTok bukan JSON valid (HTTP {resp.status_code}).") from exc

        api_err = _extract_tiktok_error(payload, "Gagal menukar authorization code menjadi token.")
        if resp.status_code >= 400 or api_err:
            raise RuntimeError(api_err or f"Gagal menukar token TikTok (HTTP {resp.status_code}).")

        token_data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
        access_token = str(token_data.get("access_token") or "").strip()
        refresh_token = str(token_data.get("refresh_token") or "").strip()
        open_id = str(token_data.get("open_id") or "").strip()
        if not access_token or not open_id:
            raise RuntimeError("TikTok tidak mengembalikan access_token atau open_id.")

        profile = _fetch_tiktok_profile(access_token, http_client=http_client)
        username = profile.get("username") or profile.get("display_name") or open_id[:12]
        label = pending.get("label") or profile.get("display_name") or (f"@{username}" if not username.startswith("@") else username)

        saved = clipper_store.upsert_social_account(
            {
                "platform": "tiktok",
                "label": label,
                "niche": pending.get("niche", ""),
                "external_user_id": open_id,
                "username": username,
                "avatar_url": profile.get("avatar_url", ""),
                "followers_count": profile.get("followers_count", 0),
                "likes_count": profile.get("likes_count", 0),
                "video_count": profile.get("video_count", 0),
                "profile_synced_at": datetime.now(timezone.utc).isoformat() if profile else None,
                "scopes": str(token_data.get("scope") or getattr(cfg, "TIKTOK_SCOPES", "") or "").strip(),
                "access_token": access_token,
                "refresh_token": refresh_token,
                "token_expires_at": _expires_iso(token_data.get("expires_in"), 86400),
                "refresh_expires_at": _expires_iso(token_data.get("refresh_expires_in"), 365 * 86400),
            },
            include_tokens=False,
            db_path=db_path,
        )
        oauth_state_store.mark_result(state, ok=True, account_id=str(saved.get("id") or ""))
        return saved
    except Exception as exc:
        oauth_state_store.mark_result(state, ok=False, error_message=str(exc))
        raise


def refresh_tiktok_token(
    account_id: str,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
) -> Dict[str, Any]:
    account = clipper_store.get_social_account(account_id, include_tokens=True, db_path=db_path)
    if not account:
        raise ValueError("Akun TikTok tidak ditemukan.")
    if account.get("platform") != "tiktok":
        raise ValueError("Refresh token hanya didukung untuk akun TikTok.")
    refresh_tok = str(account.get("refresh_token") or "").strip()
    if not refresh_tok:
        raise ValueError("Refresh token tidak tersedia. Hubungkan ulang akun TikTok di Pengaturan.")

    client_key, client_secret = _require_tiktok_credentials()
    resp = http_client.post(
        TIKTOK_TOKEN_URL,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        data={
            "client_key": client_key,
            "client_secret": client_secret,
            "grant_type": "refresh_token",
            "refresh_token": refresh_tok,
        },
        timeout=25,
    )
    try:
        payload = resp.json()
    except Exception as exc:
        raise RuntimeError(f"Respons refresh token TikTok bukan JSON valid (HTTP {resp.status_code}).") from exc

    api_err = _extract_tiktok_error(payload, "Gagal memperbarui token TikTok.")
    if resp.status_code >= 400 or api_err:
        raise RuntimeError(api_err or f"Gagal memperbarui token TikTok (HTTP {resp.status_code}).")

    token_data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    new_access = str(token_data.get("access_token") or "").strip()
    if not new_access:
        raise RuntimeError("TikTok tidak mengembalikan access_token baru saat refresh.")

    updated = clipper_store.update_social_account(
        account_id,
        {
            "access_token": new_access,
            "refresh_token": str(token_data.get("refresh_token") or refresh_tok).strip(),
            "token_expires_at": _expires_iso(token_data.get("expires_in"), 86400),
            "refresh_expires_at": (
                _expires_iso(token_data.get("refresh_expires_in"), 365 * 86400)
                if token_data.get("refresh_expires_in")
                else account.get("refresh_expires_at")
            ),
        },
        include_tokens=True,
        db_path=db_path,
    )
    if not updated:
        raise RuntimeError("Gagal menyimpan token TikTok yang diperbarui.")
    return updated


def ensure_valid_tiktok_token(
    account_id: Optional[str] = None,
    leeway_seconds: int = 300,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
) -> Dict[str, Any]:
    account = (
        clipper_store.get_social_account(account_id, include_tokens=True, db_path=db_path)
        if account_id
        else clipper_store.get_default_social_account("tiktok", include_tokens=True, db_path=db_path)
    )
    if not account:
        raise ValueError("Belum ada akun TikTok terhubung. Sambungkan akun TikTok di Pengaturan terlebih dulu.")

    access_token = str(account.get("access_token") or "").strip()
    expires_dt = _parse_iso_utc(account.get("token_expires_at"))
    needs_refresh = not access_token
    if expires_dt is not None:
        remaining = (expires_dt - datetime.now(timezone.utc)).total_seconds()
        if remaining <= leeway_seconds:
            needs_refresh = True

    if needs_refresh:
        account = refresh_tiktok_token(account["id"], db_path=db_path, http_client=http_client)
    return account


def calculate_tiktok_chunks(
    video_size: int,
    preferred_chunk_size: int = DEFAULT_CHUNK_BYTES,
) -> Tuple[int, int]:
    """Compute (chunk_size, total_chunk_count) obeying TikTok's 5MB..64MB and trailing-chunk rules."""
    if video_size <= 0:
        raise ValueError("Ukuran file video harus lebih besar dari 0 byte.")
    if video_size <= MAX_CHUNK_BYTES:
        return video_size, 1

    chunk_size = max(MIN_CHUNK_BYTES, min(MAX_CHUNK_BYTES, int(preferred_chunk_size)))
    # TikTok absorbs trailing remainder bytes into the final chunk (up to 128 MB), so floor division applies.
    total_chunks = max(1, video_size // chunk_size)
    if total_chunks > MAX_TOTAL_CHUNKS:
        chunk_size = min(MAX_CHUNK_BYTES, math.ceil(video_size / MAX_TOTAL_CHUNKS))
        total_chunks = max(1, video_size // chunk_size)
    return chunk_size, total_chunks


def publish_video_to_tiktok_inbox(
    video_path: Path | str,
    account_id: Optional[str] = None,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
    preferred_chunk_size: int = DEFAULT_CHUNK_BYTES,
) -> Dict[str, Any]:
    path = Path(video_path)
    if not path.is_file():
        raise FileNotFoundError(f"File video klip tidak ditemukan: {path.name}")
    video_size = path.stat().st_size
    if video_size <= 0:
        raise ValueError("File video kosong (0 byte).")

    account = ensure_valid_tiktok_token(account_id=account_id, db_path=db_path, http_client=http_client)
    access_token = account["access_token"]
    chunk_size, total_chunks = calculate_tiktok_chunks(video_size, preferred_chunk_size=preferred_chunk_size)

    init_resp = http_client.post(
        TIKTOK_INBOX_INIT_URL,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
        },
        json={
            "source_info": {
                "source": "FILE_UPLOAD",
                "video_size": video_size,
                "chunk_size": chunk_size,
                "total_chunk_count": total_chunks,
            }
        },
        timeout=30,
    )
    try:
        init_payload = init_resp.json()
    except Exception as exc:
        raise RuntimeError(f"Respons init upload TikTok tidak valid (HTTP {init_resp.status_code}).") from exc

    init_err = _extract_tiktok_error(init_payload, "Gagal inisialisasi upload TikTok Inbox.")
    if init_resp.status_code >= 400 or init_err:
        raise RuntimeError(init_err or f"Gagal inisialisasi upload TikTok (HTTP {init_resp.status_code}).")

    init_data = init_payload.get("data") if isinstance(init_payload.get("data"), dict) else {}
    publish_id = str(init_data.get("publish_id") or "").strip()
    upload_url = str(init_data.get("upload_url") or "").strip()
    if not publish_id or not upload_url:
        raise RuntimeError("TikTok tidak mengembalikan publish_id atau upload_url.")

    uploaded_bytes = 0
    with path.open("rb") as fh:
        for idx in range(total_chunks):
            start = idx * chunk_size
            end_exclusive = video_size if idx == total_chunks - 1 else (idx + 1) * chunk_size
            to_read = end_exclusive - start
            chunk_bytes = fh.read(to_read)
            if len(chunk_bytes) != to_read:
                raise RuntimeError(f"Gagal membaca chunk #{idx + 1} dari file video.")
            end_inclusive = start + len(chunk_bytes) - 1
            put_resp = http_client.put(
                upload_url,
                headers={
                    "Content-Type": "video/mp4",
                    "Content-Length": str(len(chunk_bytes)),
                    "Content-Range": f"bytes {start}-{end_inclusive}/{video_size}",
                },
                data=chunk_bytes,
                timeout=120,
            )
            if put_resp.status_code not in (200, 201, 206):
                raise RuntimeError(
                    f"Upload chunk #{idx + 1}/{total_chunks} ke TikTok gagal (HTTP {put_resp.status_code})."
                )
            uploaded_bytes += len(chunk_bytes)

    remote_status = "SEND_TO_USER_INBOX"
    try:
        status_resp = http_client.post(
            TIKTOK_PUBLISH_STATUS_URL,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json; charset=UTF-8",
            },
            json={"publish_id": publish_id},
            timeout=15,
        )
        if status_resp.status_code == 200:
            s_body = status_resp.json()
            s_data = s_body.get("data") if isinstance(s_body, dict) and isinstance(s_body.get("data"), dict) else {}
            if s_data.get("status"):
                remote_status = str(s_data["status"])
    except Exception:
        pass

    return {
        "publish_id": publish_id,
        "status": remote_status,
        "account_id": account["id"],
        "account_label": account.get("label") or account.get("username") or "TikTok",
        "username": account.get("username") or "",
        "uploaded_bytes": uploaded_bytes,
        "total_chunks": total_chunks,
        "chunk_size": chunk_size,
        "message": "Video terkirim ke Inbox/Draft TikTok. Buka aplikasi TikTok di HP untuk tambah trending sound dan posting.",
    }


def _require_youtube_credentials() -> Tuple[str, str]:
    client_id = str(getattr(cfg, "YOUTUBE_CLIENT_ID", "") or "").strip()
    client_secret = str(getattr(cfg, "YOUTUBE_CLIENT_SECRET", "") or "").strip()
    if client_id in _YOUTUBE_PLACEHOLDER_SECRETS or client_secret in _YOUTUBE_PLACEHOLDER_SECRETS:
        raise ValueError(
            "YOUTUBE_CLIENT_ID dan YOUTUBE_CLIENT_SECRET belum diisi. Simpan kredensial Google OAuth di Profil atau Pengaturan."
        )
    return client_id, client_secret


def _extract_google_error(payload: Any, fallback: str) -> Optional[str]:
    if not isinstance(payload, dict):
        return None
    err = payload.get("error")
    if isinstance(err, dict):
        code = err.get("code")
        msg = str(err.get("message") or "").strip()
        return f"YouTube API error [{code}]: {msg or fallback}"
    if isinstance(err, str) and err.strip():
        desc = str(payload.get("error_description") or "").strip()
        return f"Google OAuth error [{err.strip()}]: {desc or fallback}"
    return None


def _fetch_youtube_channel(access_token: str, http_client: Any = requests) -> Dict[str, Any]:
    resp = http_client.get(
        YOUTUBE_CHANNELS_URL,
        params={"part": "snippet,statistics", "mine": "true"},
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=15,
    )
    try:
        body = resp.json()
    except Exception as exc:
        raise RuntimeError(f"Respons channel YouTube bukan JSON valid (HTTP {resp.status_code}).") from exc

    api_err = _extract_google_error(body, "Gagal mengambil profil channel YouTube.")
    if resp.status_code >= 400 or api_err:
        raise RuntimeError(api_err or f"Gagal mengambil profil channel YouTube (HTTP {resp.status_code}).")

    items = body.get("items") if isinstance(body, dict) else None
    if not isinstance(items, list) or not items:
        raise ValueError("Akun Google ini belum memiliki channel YouTube aktif.")

    ch = items[0] if isinstance(items[0], dict) else {}
    snippet = ch.get("snippet") if isinstance(ch.get("snippet"), dict) else {}
    stats = ch.get("statistics") if isinstance(ch.get("statistics"), dict) else {}
    thumbs = snippet.get("thumbnails") if isinstance(snippet.get("thumbnails"), dict) else {}
    thumb_url = ""
    for size in ("medium", "default", "high"):
        t_obj = thumbs.get(size)
        if isinstance(t_obj, dict) and t_obj.get("url"):
            thumb_url = str(t_obj["url"]).strip()
            break

    channel_id = str(ch.get("id") or "").strip()
    title = str(snippet.get("title") or "").strip()
    custom_url = str(snippet.get("customUrl") or "").strip()
    return {
        "channel_id": channel_id,
        "title": title,
        "username": custom_url or title or channel_id,
        "avatar_url": thumb_url,
        "followers_count": int(stats.get("subscriberCount") or 0),
        "video_count": int(stats.get("videoCount") or 0),
        "likes_count": 0,
    }


def _canonical_youtube_local_base(local_base_url: Optional[str]) -> str:
    port = int(getattr(cfg, "PORT", 5001))
    canonical = f"http://127.0.0.1:{port}"
    raw = str(local_base_url or "").strip().rstrip("/")
    if not raw:
        return canonical
    parsed = urlparse(raw)
    host = (parsed.hostname or "").lower()
    if host in {"localhost", "127.0.0.1", "::1"}:
        return canonical
    return raw


def start_youtube_oauth(
    redirect_uri: Optional[str] = None,
    label: str = "",
    niche: str = "",
    local_base_url: Optional[str] = None,
) -> Dict[str, Any]:
    client_id, _ = _require_youtube_credentials()
    resolved_redirect = str(redirect_uri or getattr(cfg, "YOUTUBE_REDIRECT_URI", "") or "").strip()
    if not resolved_redirect:
        base = _canonical_youtube_local_base(local_base_url)
        resolved_redirect = f"{base}/api/social/youtube/callback"

    verifier, challenge = generate_google_pkce_pair()
    state = oauth_state_store.create(
        redirect_uri=resolved_redirect,
        code_verifier=verifier,
        label=label,
        niche=niche,
        platform="youtube",
    )
    scopes = str(
        getattr(
            cfg,
            "YOUTUBE_SCOPES",
            "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
        )
        or "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly"
    ).strip()
    params = {
        "client_id": client_id,
        "redirect_uri": resolved_redirect,
        "response_type": "code",
        "scope": scopes,
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return {
        "auth_url": f"{YOUTUBE_AUTH_URL}?{urlencode(params)}",
        "redirect_uri": resolved_redirect,
        "state": state,
        "scopes": scopes,
        "expires_in_sec": 600,
    }


def complete_youtube_oauth(
    code: str,
    state: str,
    error: Optional[str] = None,
    error_description: Optional[str] = None,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
) -> Dict[str, Any]:
    if error:
        desc = f": {error_description}" if error_description else ""
        msg = f"Otorisasi YouTube ditolak ({error}{desc})."
        oauth_state_store.mark_result(state, ok=False, error_message=msg)
        raise ValueError(msg)
    if not code or not state:
        msg = "Parameter OAuth 'code' dan 'state' wajib ada."
        oauth_state_store.mark_result(state, ok=False, error_message=msg)
        raise ValueError(msg)

    pending = oauth_state_store.consume(state)
    if not pending or pending.get("platform") != "youtube":
        raise ValueError("State OAuth YouTube tidak valid atau sudah kadaluarsa. Ulangi koneksi dari Profil.")

    try:
        client_id, client_secret = _require_youtube_credentials()
        resp = http_client.post(
            YOUTUBE_TOKEN_URL,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "code": code,
                "grant_type": "authorization_code",
                "redirect_uri": pending["redirect_uri"],
                "code_verifier": pending["code_verifier"],
            },
            timeout=25,
        )
        try:
            payload = resp.json()
        except Exception as exc:
            raise RuntimeError(f"Respons token Google bukan JSON valid (HTTP {resp.status_code}).") from exc

        api_err = _extract_google_error(payload, "Gagal menukar authorization code Google menjadi token.")
        if resp.status_code >= 400 or api_err:
            raise RuntimeError(api_err or f"Gagal menukar token Google (HTTP {resp.status_code}).")

        access_token = str(payload.get("access_token") or "").strip()
        refresh_token = str(payload.get("refresh_token") or "").strip()
        if not access_token:
            raise RuntimeError("Google tidak mengembalikan access_token.")

        channel = _fetch_youtube_channel(access_token, http_client=http_client)
        channel_id = channel["channel_id"]
        if not channel_id:
            raise RuntimeError("Channel ID YouTube tidak ditemukan pada respons Google.")

        label = pending.get("label") or channel.get("title") or channel.get("username") or "YouTube Channel"
        saved = clipper_store.upsert_social_account(
            {
                "platform": "youtube",
                "label": label,
                "niche": pending.get("niche", ""),
                "external_user_id": channel_id,
                "username": channel.get("username") or label,
                "avatar_url": channel.get("avatar_url", ""),
                "followers_count": channel.get("followers_count", 0),
                "video_count": channel.get("video_count", 0),
                "likes_count": 0,
                "profile_synced_at": datetime.now(timezone.utc).isoformat(),
                "scopes": str(payload.get("scope") or getattr(cfg, "YOUTUBE_SCOPES", "") or "").strip(),
                "access_token": access_token,
                "refresh_token": refresh_token,
                "token_expires_at": _expires_iso(payload.get("expires_in"), 3600),
            },
            include_tokens=False,
            db_path=db_path,
        )
        oauth_state_store.mark_result(state, ok=True, account_id=str(saved.get("id") or ""))
        return saved
    except Exception as exc:
        oauth_state_store.mark_result(state, ok=False, error_message=str(exc))
        raise


def refresh_youtube_token(
    account_id: str,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
) -> Dict[str, Any]:
    account = clipper_store.get_social_account(account_id, include_tokens=True, db_path=db_path)
    if not account:
        raise ValueError("Akun YouTube tidak ditemukan.")
    if account.get("platform") != "youtube":
        raise ValueError("Refresh token YouTube hanya untuk akun YouTube.")
    refresh_tok = str(account.get("refresh_token") or "").strip()
    if not refresh_tok:
        raise ValueError("Refresh token YouTube tidak tersedia. Hubungkan ulang akun YouTube.")

    client_id, client_secret = _require_youtube_credentials()
    resp = http_client.post(
        YOUTUBE_TOKEN_URL,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        data={
            "client_id": client_id,
            "client_secret": client_secret,
            "grant_type": "refresh_token",
            "refresh_token": refresh_tok,
        },
        timeout=25,
    )
    try:
        payload = resp.json()
    except Exception as exc:
        raise RuntimeError(f"Respons refresh token Google bukan JSON valid (HTTP {resp.status_code}).") from exc

    api_err = _extract_google_error(payload, "Gagal memperbarui token YouTube.")
    if resp.status_code >= 400 or api_err:
        raise RuntimeError(api_err or f"Gagal memperbarui token YouTube (HTTP {resp.status_code}).")

    new_access = str(payload.get("access_token") or "").strip()
    if not new_access:
        raise RuntimeError("Google tidak mengembalikan access_token baru saat refresh.")

    updated = clipper_store.update_social_account(
        account_id,
        {
            "access_token": new_access,
            "refresh_token": str(payload.get("refresh_token") or refresh_tok).strip(),
            "token_expires_at": _expires_iso(payload.get("expires_in"), 3600),
        },
        include_tokens=True,
        db_path=db_path,
    )
    if not updated:
        raise RuntimeError("Gagal menyimpan token YouTube yang diperbarui.")
    return updated


def ensure_valid_youtube_token(
    account_id: Optional[str] = None,
    leeway_seconds: int = 300,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
) -> Dict[str, Any]:
    account = (
        clipper_store.get_social_account(account_id, include_tokens=True, db_path=db_path)
        if account_id
        else clipper_store.get_default_social_account("youtube", include_tokens=True, db_path=db_path)
    )
    if not account:
        raise ValueError("Belum ada akun YouTube terhubung. Sambungkan akun YouTube di Profil terlebih dulu.")

    access_token = str(account.get("access_token") or "").strip()
    expires_dt = _parse_iso_utc(account.get("token_expires_at"))
    needs_refresh = not access_token
    if expires_dt is not None:
        if (expires_dt - datetime.now(timezone.utc)).total_seconds() <= leeway_seconds:
            needs_refresh = True

    if needs_refresh:
        account = refresh_youtube_token(account["id"], db_path=db_path, http_client=http_client)
    return account


def sync_social_account_profile(
    account_id: str,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
) -> Dict[str, Any]:
    existing = clipper_store.get_social_account(account_id, include_tokens=False, db_path=db_path)
    if not existing:
        raise ValueError("Akun media sosial tidak ditemukan.")

    plat = existing["platform"]
    now_iso = datetime.now(timezone.utc).isoformat()
    if plat == "tiktok":
        account = ensure_valid_tiktok_token(account_id=account_id, db_path=db_path, http_client=http_client)
        profile = _fetch_tiktok_profile(account["access_token"], http_client=http_client)
        if not profile:
            raise RuntimeError("Gagal menarik metadata profil TikTok dari API.")
        patch: Dict[str, Any] = {
            "username": profile.get("username") or existing.get("username") or "",
            "avatar_url": profile.get("avatar_url") or existing.get("avatar_url") or "",
            "profile_synced_at": now_iso,
        }
        for stat_key in ("followers_count", "likes_count", "video_count"):
            if profile.get(stat_key, 0) > 0:
                patch[stat_key] = profile[stat_key]
        updated = clipper_store.update_social_account(account_id, patch, include_tokens=False, db_path=db_path)
    elif plat == "youtube":
        account = ensure_valid_youtube_token(account_id=account_id, db_path=db_path, http_client=http_client)
        channel = _fetch_youtube_channel(account["access_token"], http_client=http_client)
        updated = clipper_store.update_social_account(
            account_id,
            {
                "username": channel.get("username") or existing.get("username") or "",
                "avatar_url": channel.get("avatar_url") or existing.get("avatar_url") or "",
                "followers_count": channel.get("followers_count", 0),
                "video_count": channel.get("video_count", 0),
                "profile_synced_at": now_iso,
            },
            include_tokens=False,
            db_path=db_path,
        )
    else:
        raise ValueError(f"Sync profil tidak didukung untuk platform '{plat}'.")

    if not updated:
        raise RuntimeError("Gagal menyimpan pembaruan profil akun.")
    return updated


def publish_video_to_youtube_shorts(
    video_path: Path | str,
    title: str = "",
    description: str = "",
    hashtags: Optional[List[str]] = None,
    privacy_status: str = "private",
    account_id: Optional[str] = None,
    db_path: Optional[Path | str] = None,
    http_client: Any = requests,
) -> Dict[str, Any]:
    path = Path(video_path)
    if not path.is_file():
        raise FileNotFoundError(f"File video klip tidak ditemukan: {path.name}")
    video_size = path.stat().st_size
    if video_size <= 0:
        raise ValueError("File video kosong (0 byte).")

    privacy = str(privacy_status or "private").strip().lower()
    if privacy not in VALID_YOUTUBE_PRIVACY:
        privacy = "private"

    clean_tags = [t if t.startswith("#") else f"#{t}" for t in (hashtags or []) if str(t).strip()]
    if not any(t.lower() == "#shorts" for t in clean_tags) and "#shorts" not in str(description or "").lower():
        clean_tags.append("#Shorts")

    full_description = build_publish_pack_text(description, clean_tags)
    clean_title = (str(title or "").strip() or path.stem)[:100]
    if "#shorts" not in clean_title.lower() and len(clean_title) <= 92:
        clean_title = f"{clean_title} #Shorts"

    account = ensure_valid_youtube_token(account_id=account_id, db_path=db_path, http_client=http_client)
    access_token = account["access_token"]

    snippet_tags = [t.lstrip("#") for t in clean_tags if t.lstrip("#")][:30]
    init_resp = http_client.post(
        YOUTUBE_UPLOAD_URL,
        params={"uploadType": "resumable", "part": "snippet,status"},
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": str(video_size),
            "X-Upload-Content-Type": "video/mp4",
        },
        json={
            "snippet": {
                "title": clean_title,
                "description": full_description[:5000],
                "tags": snippet_tags,
                "categoryId": "22",
            },
            "status": {
                "privacyStatus": privacy,
                "selfDeclaredMadeForKids": False,
            },
        },
        timeout=30,
    )
    if init_resp.status_code >= 400:
        try:
            err_body = init_resp.json()
        except Exception:
            err_body = None
        api_err = _extract_google_error(err_body, f"Gagal inisialisasi upload YouTube (HTTP {init_resp.status_code}).")
        raise RuntimeError(api_err or f"Gagal inisialisasi upload YouTube (HTTP {init_resp.status_code}).")

    upload_url = ""
    resp_headers = getattr(init_resp, "headers", None) or {}
    for k, v in resp_headers.items():
        if str(k).lower() == "location":
            upload_url = str(v).strip()
            break
    if not upload_url:
        raise RuntimeError("YouTube tidak mengembalikan header Location untuk upload resumable.")

    video_bytes = path.read_bytes()
    put_resp = http_client.put(
        upload_url,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "video/mp4",
            "Content-Length": str(len(video_bytes)),
        },
        data=video_bytes,
        timeout=300,
    )
    if put_resp.status_code not in (200, 201):
        try:
            err_body = put_resp.json()
        except Exception:
            err_body = None
        api_err = _extract_google_error(err_body, f"Upload video YouTube gagal (HTTP {put_resp.status_code}).")
        raise RuntimeError(api_err or f"Upload video YouTube gagal (HTTP {put_resp.status_code}).")

    try:
        result_payload = put_resp.json()
    except Exception as exc:
        raise RuntimeError("Respons upload YouTube bukan JSON valid.") from exc

    video_id = str(result_payload.get("id") or "").strip()
    if not video_id:
        raise RuntimeError("YouTube tidak mengembalikan video ID setelah upload.")

    return {
        "video_id": video_id,
        "watch_url": f"https://www.youtube.com/shorts/{video_id}",
        "privacy_status": privacy,
        "title": clean_title,
        "account_id": account["id"],
        "account_label": account.get("label") or account.get("username") or "YouTube",
        "username": account.get("username") or "",
        "uploaded_bytes": len(video_bytes),
        "message": f"Video berhasil diunggah ke YouTube Shorts ({privacy}).",
    }


def detect_lan_ip() -> str:
    """Detect primary LAN IPv4 address without sending packets over the network."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        return ip if ip and not ip.startswith("127.") else "127.0.0.1"
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def generate_qr_svg_data_uri(url: str) -> str:
    qr = segno.make(url, error="m")
    buf = io.BytesIO()
    qr.save(buf, kind="svg", scale=6, border=2, dark="#09090b", light="#ffffff")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/svg+xml;base64,{encoded}"


def create_qr_transfer(
    session_folder: str,
    clip_index: int,
    video_path: Path | str,
    caption: str = "",
    hashtags: Optional[List[str]] = None,
    title: str = "",
    port: Optional[int] = None,
    use_tunnel: bool = False,
    bind_host: str = "127.0.0.1",
    ttl_seconds: int = 900,
) -> Dict[str, Any]:
    path = Path(video_path)
    if not path.is_file():
        raise FileNotFoundError(f"File video klip tidak ditemukan: {path.name}")

    target_port = int(port or getattr(cfg, "PORT", 5001))
    entry = share_token_store.create(
        session_folder=session_folder,
        clip_index=clip_index,
        video_path=path,
        caption=caption,
        hashtags=hashtags,
        title=title,
        ttl_seconds=ttl_seconds,
    )
    token = entry["token"]
    lan_ip = detect_lan_ip()
    lan_url = f"http://{lan_ip}:{target_port}/share/{token}"

    tunnel_url: Optional[str] = None
    if use_tunnel:
        t_status = tunnel_manager.start(port=target_port)
        if t_status.get("public_url"):
            tunnel_url = f"{t_status['public_url']}/share/{token}"
    else:
        existing_t = tunnel_manager.status()
        if existing_t.get("running") and existing_t.get("public_url"):
            tunnel_url = f"{existing_t['public_url']}/share/{token}"

    mode = "tunnel" if (use_tunnel and tunnel_url) else "lan"
    share_url = tunnel_url if mode == "tunnel" and tunnel_url else lan_url

    lan_warning: Optional[str] = None
    if mode == "lan" and bind_host in ("127.0.0.1", "localhost"):
        lan_warning = (
            "Backend berjalan di 127.0.0.1 (lokal saja). Aktifkan Mode Tunnel HTTPS agar HP langsung bisa scan tanpa ubah HOST=0.0.0.0."
        )

    return {
        "token": token,
        "mode": mode,
        "share_url": share_url,
        "lan_url": lan_url,
        "tunnel_url": tunnel_url,
        "download_url": f"{share_url}/download",
        "qr_data_uri": generate_qr_svg_data_uri(share_url),
        "expires_at": entry["expires_at"],
        "ttl_seconds": entry["ttl_seconds"],
        "publish_pack_text": entry["publish_pack_text"],
        "filename": entry["filename"],
        "lan_warning": lan_warning,
    }


def render_mobile_transfer_html(entry: Dict[str, Any]) -> str:
    safe_title = html.escape(entry.get("title") or entry.get("filename") or "Klip Siap Upload")
    safe_pack = html.escape(entry.get("publish_pack_text") or "")
    safe_token = html.escape(entry["token"])
    safe_expires = html.escape(entry.get("expires_at") or "")
    download_href = f"/share/{safe_token}/download"
    video_src = f"/share/{safe_token}/video"

    return f"""<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Transfer Klip - {safe_title}</title>
  <style>
    :root {{ color-scheme: dark; }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0; padding: 16px; min-height: 100dvh;
      background: #09090b; color: #f4f4f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.45;
    }}
    .wrap {{ max-width: 460px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }}
    .card {{ background: #12121a; border: 1px solid rgba(255,255,255,0.12); border-radius: 14px; padding: 14px; }}
    h1 {{ margin: 0 0 4px; font-size: 16px; color: #ffffff; }}
    .meta {{ margin: 0; font-size: 12px; color: #a1a1aa; }}
    video {{ width: 100%; max-height: 56dvh; border-radius: 10px; background: #000; display: block; }}
    .btn {{
      display: flex; align-items: center; justify-content: center; gap: 8px;
      width: 100%; min-height: 48px; border-radius: 12px; border: none;
      font-size: 14px; font-weight: 700; text-decoration: none; cursor: pointer;
    }}
    .btn-primary {{ background: #7c3aed; color: #ffffff; }}
    .btn-secondary {{ background: #27272a; color: #f4f4f5; border: 1px solid rgba(255,255,255,0.14); }}
    textarea {{
      width: 100%; min-height: 112px; border-radius: 10px; padding: 10px;
      background: #060609; color: #e4e4e7; border: 1px solid rgba(255,255,255,0.12);
      font-family: inherit; font-size: 13px; resize: vertical;
    }}
    .status {{ font-size: 12px; color: #34d399; min-height: 18px; margin: 6px 0 0; }}
    ol {{ margin: 8px 0 0; padding-left: 18px; font-size: 12px; color: #d4d4d8; }}
    li {{ margin-bottom: 4px; }}
  </style>
</head>
<body>
  <main class="wrap">
    <section class="card">
      <h1>{safe_title}</h1>
      <p class="meta">Tautan transfer sementara. Berlaku sampai {safe_expires}</p>
    </section>
    <section class="card">
      <video controls playsinline preload="metadata" src="{video_src}"></video>
      <div style="margin-top: 12px;">
        <a class="btn btn-primary" href="{download_href}" download>Unduh Video MP4 ke HP</a>
      </div>
    </section>
    <section class="card">
      <label for="pack-text" style="display:block;font-size:12px;font-weight:700;margin-bottom:8px;color:#e4e4e7;">
        Caption dan Hashtag (Reels / TikTok)
      </label>
      <textarea id="pack-text" readonly>{safe_pack}</textarea>
      <div style="margin-top: 10px;">
        <button id="copy-btn" type="button" class="btn btn-secondary">Salin Caption dan Hashtag</button>
      </div>
      <p id="copy-status" class="status" role="status"></p>
      <ol>
        <li>Ketuk Unduh Video MP4 lalu simpan ke galeri HP.</li>
        <li>Ketuk Salin Caption dan Hashtag.</li>
        <li>Buka Instagram Reels atau TikTok, pilih video, tempel caption, lalu pilih trending sound di app.</li>
      </ol>
    </section>
  </main>
  <script>
    (function() {{
      var btn = document.getElementById('copy-btn');
      var area = document.getElementById('pack-text');
      var status = document.getElementById('copy-status');
      btn.addEventListener('click', function() {{
        var text = area.value || '';
        if (!text) {{ status.textContent = 'Caption masih kosong.'; return; }}
        if (navigator.clipboard && window.isSecureContext) {{
          navigator.clipboard.writeText(text).then(function() {{
            status.textContent = 'Berhasil disalin ke clipboard.';
          }}).catch(fallbackCopy);
        }} else {{
          fallbackCopy();
        }}
        function fallbackCopy() {{
          area.focus();
          area.select();
          area.setSelectionRange(0, text.length);
          var ok = false;
          try {{ ok = document.execCommand('copy'); }} catch (e) {{}}
          status.textContent = ok ? 'Berhasil disalin ke clipboard.' : 'Pilih teks manual di kotak atas untuk menyalin.';
        }}
      }});
    }})();
  </script>
</body>
</html>"""
