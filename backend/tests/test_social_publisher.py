import base64
import hashlib
import io
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List
from urllib.parse import parse_qs, urlparse
from unittest.mock import patch

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import web_app
import shorts_generator.config as cfg
from shorts_generator import clipper_store, social_publisher
from shorts_generator.tunnel_manager import TunnelManager


class _DummyResponse:
    def __init__(self, status_code: int = 200, json_body: Any = None, headers: Dict[str, str] | None = None):
        self.status_code = status_code
        self._json = json_body
        self.headers = headers or {}

    def json(self) -> Any:
        if isinstance(self._json, Exception):
            raise self._json
        return self._json


class _FakeHttpClient:
    def __init__(self) -> None:
        self.calls: List[Dict[str, Any]] = []
        self.post_queue: List[_DummyResponse] = []
        self.get_queue: List[_DummyResponse] = []
        self.put_queue: List[_DummyResponse] = []

    def post(self, url: str, **kwargs: Any) -> _DummyResponse:
        self.calls.append({"method": "POST", "url": url, **kwargs})
        return self.post_queue.pop(0) if self.post_queue else _DummyResponse(200, {})

    def get(self, url: str, **kwargs: Any) -> _DummyResponse:
        self.calls.append({"method": "GET", "url": url, **kwargs})
        return self.get_queue.pop(0) if self.get_queue else _DummyResponse(200, {})

    def put(self, url: str, **kwargs: Any) -> _DummyResponse:
        self.calls.append({"method": "PUT", "url": url, **kwargs})
        return self.put_queue.pop(0) if self.put_queue else _DummyResponse(201, {})


def test_social_accounts_multi_account_crud_and_token_masking(tmp_path: Path):
    db = tmp_path / "hub.db"
    future_iso = (datetime.now(timezone.utc) + timedelta(hours=12)).isoformat()
    past_iso = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()

    first = clipper_store.upsert_social_account(
        {
            "platform": "tiktok",
            "label": "Akun Utama",
            "niche": "podcast",
            "external_user_id": "open_001",
            "username": "clipper_utama",
            "access_token": "secret_access_1",
            "refresh_token": "secret_refresh_1",
            "token_expires_at": future_iso,
        },
        db_path=db,
    )
    assert first["is_default"] is True
    assert first["has_access_token"] is True
    assert first["token_status"] == "valid"
    assert "access_token" not in first
    assert "refresh_token" not in first

    second = clipper_store.upsert_social_account(
        {
            "platform": "tiktok",
            "label": "Akun Gaming",
            "niche": "gaming",
            "external_user_id": "open_002",
            "username": "clipper_gaming",
            "access_token": "secret_access_2",
            "refresh_token": "secret_refresh_2",
            "token_expires_at": past_iso,
        },
        db_path=db,
    )
    assert second["is_default"] is False
    assert second["token_status"] == "expired"

    promoted = clipper_store.update_social_account(second["id"], {"is_default": True}, db_path=db)
    assert promoted is not None and promoted["is_default"] is True
    first_reloaded = clipper_store.get_social_account(first["id"], db_path=db)
    assert first_reloaded is not None and first_reloaded["is_default"] is False

    assert clipper_store.delete_social_account(second["id"], db_path=db) is True
    remaining = clipper_store.list_social_accounts("tiktok", db_path=db)
    assert len(remaining) == 1
    assert remaining[0]["id"] == first["id"]
    assert remaining[0]["is_default"] is True


def test_tunnel_manager_parses_trycloudflare_url_and_stops_cleanly(tmp_path: Path):
    fake_exe = tmp_path / "cloudflared.exe"
    fake_exe.write_bytes(b"MZ")

    class _FakeProc:
        def __init__(self) -> None:
            self.pid = 43210
            self.returncode = None
            self._terminated = False
            self.stdout = io.StringIO(
                "2026-11-26 INF Starting tunnel\n"
                "2026-11-26 INF +---------------------------------------------+\n"
                "2026-11-26 INF | https://reef-test-99.trycloudflare.com     |\n"
            )

        def poll(self):
            return 0 if self._terminated else None

        def terminate(self):
            self._terminated = True

        def wait(self, timeout=None):
            self._terminated = True
            return 0

        def kill(self):
            self._terminated = True

    mgr = TunnelManager(binary_path=fake_exe)
    with patch("shorts_generator.tunnel_manager.subprocess.Popen", return_value=_FakeProc()) as mock_popen:
        st = mgr.start(port=5001, timeout_sec=3.0)
        assert st["running"] is True
        assert st["public_url"] == "https://reef-test-99.trycloudflare.com"
        assert st["port"] == 5001

        st_again = mgr.start(port=5001, timeout_sec=3.0)
        assert st_again["public_url"] == "https://reef-test-99.trycloudflare.com"
        assert mock_popen.call_count == 1

    stopped = mgr.stop()
    assert stopped["running"] is False
    assert stopped["public_url"] is None


def test_tunnel_manager_missing_binary_raises(tmp_path: Path):
    mgr = TunnelManager(binary_path=tmp_path / "missing.exe")
    with pytest.raises(FileNotFoundError):
        mgr.start(port=5001, timeout_sec=1.0)


def test_tiktok_pkce_hex_and_one_time_oauth_completion(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db = tmp_path / "oauth.db"
    monkeypatch.setattr(cfg, "TIKTOK_CLIENT_KEY", "sbaw_test_key")
    monkeypatch.setattr(cfg, "TIKTOK_CLIENT_SECRET", "sbaw_test_secret")
    monkeypatch.setattr(cfg, "TIKTOK_REDIRECT_URI", "https://example.trycloudflare.com/api/social/tiktok/callback")

    verifier, challenge = social_publisher.generate_pkce_pair(64)
    assert len(verifier) == 64
    assert len(challenge) == 64
    assert challenge == hashlib.sha256(verifier.encode("utf-8")).hexdigest()

    started = social_publisher.start_tiktok_oauth(label="Sandbox Utama", niche="podcast", auto_tunnel=False)
    parsed = urlparse(started["auth_url"])
    qs = parse_qs(parsed.query)
    assert qs["client_key"] == ["sbaw_test_key"]
    assert qs["code_challenge_method"] == ["S256"]
    assert len(qs["code_challenge"][0]) == 64
    state = started["state"]

    fake_http = _FakeHttpClient()
    fake_http.post_queue.append(
        _DummyResponse(
            200,
            {
                "access_token": "act_live_123",
                "refresh_token": "rft_live_456",
                "expires_in": 86400,
                "refresh_expires_in": 31536000,
                "open_id": "tt_open_999",
            },
        )
    )
    fake_http.get_queue.append(
        _DummyResponse(
            200,
            {"data": {"user": {"open_id": "tt_open_999", "username": "romiclipper", "display_name": "Romi Clipper"}}},
        )
    )

    saved = social_publisher.complete_tiktok_oauth(
        code="auth_code_xyz",
        state=state,
        db_path=db,
        http_client=fake_http,
    )
    assert saved["username"] == "romiclipper"
    assert saved["label"] == "Sandbox Utama"
    assert saved["is_default"] is True
    assert "access_token" not in saved

    token_call = fake_http.calls[0]
    assert token_call["data"]["grant_type"] == "authorization_code"
    assert len(token_call["data"]["code_verifier"]) == 64

    with pytest.raises(ValueError, match="State OAuth"):
        social_publisher.complete_tiktok_oauth(
            code="auth_code_xyz",
            state=state,
            db_path=db,
            http_client=fake_http,
        )


def test_ensure_valid_tiktok_token_auto_refreshes_expired_token(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db = tmp_path / "refresh.db"
    monkeypatch.setattr(cfg, "TIKTOK_CLIENT_KEY", "sbaw_key")
    monkeypatch.setattr(cfg, "TIKTOK_CLIENT_SECRET", "sbaw_secret")

    expired_iso = (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat()
    acc = clipper_store.upsert_social_account(
        {
            "platform": "tiktok",
            "label": "Clipper AutoRefresh",
            "external_user_id": "open_r1",
            "username": "refreshtest",
            "access_token": "old_access",
            "refresh_token": "old_refresh",
            "token_expires_at": expired_iso,
        },
        db_path=db,
    )

    fake_http = _FakeHttpClient()
    fake_http.post_queue.append(
        _DummyResponse(
            200,
            {
                "access_token": "new_access_777",
                "refresh_token": "new_refresh_888",
                "expires_in": 86400,
            },
        )
    )

    valid_acc = social_publisher.ensure_valid_tiktok_token(
        account_id=acc["id"],
        db_path=db,
        http_client=fake_http,
    )
    assert valid_acc["access_token"] == "new_access_777"
    assert len(fake_http.calls) == 1
    assert fake_http.calls[0]["data"]["grant_type"] == "refresh_token"

    # Second call with fresh token must not hit HTTP again.
    still_valid = social_publisher.ensure_valid_tiktok_token(
        account_id=acc["id"],
        db_path=db,
        http_client=fake_http,
    )
    assert still_valid["access_token"] == "new_access_777"
    assert len(fake_http.calls) == 1


def test_calculate_tiktok_chunks_boundaries():
    assert social_publisher.calculate_tiktok_chunks(1_200_000) == (1_200_000, 1)
    assert social_publisher.calculate_tiktok_chunks(25_000_000) == (25_000_000, 1)
    assert social_publisher.calculate_tiktok_chunks(64_000_000) == (64_000_000, 1)
    # 65 MB with 10 MB chunk -> floor(65/10) = 6 chunks, final chunk absorbs trailing 15 MB.
    assert social_publisher.calculate_tiktok_chunks(65_000_000, preferred_chunk_size=10_000_000) == (10_000_000, 6)
    with pytest.raises(ValueError):
        social_publisher.calculate_tiktok_chunks(0)


def test_publish_video_to_tiktok_inbox_multichunk_ranges(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db = tmp_path / "upload.db"
    monkeypatch.setattr(cfg, "TIKTOK_CLIENT_KEY", "sbaw_key")
    monkeypatch.setattr(cfg, "TIKTOK_CLIENT_SECRET", "sbaw_secret")

    future_iso = (datetime.now(timezone.utc) + timedelta(hours=6)).isoformat()
    clipper_store.upsert_social_account(
        {
            "platform": "tiktok",
            "label": "Clipper Upload",
            "external_user_id": "open_up1",
            "username": "uploader_id",
            "access_token": "act_valid_1",
            "refresh_token": "rft_valid_1",
            "token_expires_at": future_iso,
        },
        db_path=db,
    )

    video = tmp_path / "short_01.mp4"
    video.write_bytes(b"A" * 100 + b"B" * 100 + b"C" * 50)  # 250 bytes

    # Shrink chunk bounds in test so 250 bytes exercises 2 chunks (100 + 150 trailing absorption).
    monkeypatch.setattr(social_publisher, "MIN_CHUNK_BYTES", 50)
    monkeypatch.setattr(social_publisher, "MAX_CHUNK_BYTES", 200)

    fake_http = _FakeHttpClient()
    fake_http.post_queue.append(
        _DummyResponse(
            200,
            {
                "data": {
                    "publish_id": "v_inbox_file~v2.12345",
                    "upload_url": "https://open-upload.tiktokapis.com/video/?upload_id=abc",
                },
                "error": {"code": "ok", "message": ""},
            },
        )
    )
    fake_http.put_queue.extend([_DummyResponse(206), _DummyResponse(201)])
    fake_http.post_queue.append(
        _DummyResponse(
            200,
            {"data": {"status": "SEND_TO_USER_INBOX"}, "error": {"code": "ok", "message": ""}},
        )
    )

    result = social_publisher.publish_video_to_tiktok_inbox(
        video_path=video,
        db_path=db,
        http_client=fake_http,
        preferred_chunk_size=100,
    )
    assert result["publish_id"] == "v_inbox_file~v2.12345"
    assert result["status"] == "SEND_TO_USER_INBOX"
    assert result["total_chunks"] == 2
    assert result["uploaded_bytes"] == 250

    put_calls = [c for c in fake_http.calls if c["method"] == "PUT"]
    assert len(put_calls) == 2
    assert put_calls[0]["headers"]["Content-Range"] == "bytes 0-99/250"
    assert len(put_calls[0]["data"]) == 100
    assert put_calls[1]["headers"]["Content-Range"] == "bytes 100-249/250"
    assert len(put_calls[1]["data"]) == 150


def test_flask_qr_transfer_and_external_tunnel_guard(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db = tmp_path / "flask_social.db"
    out_dir = tmp_path / "output"
    session_dir = out_dir / "sess_reels_01"
    session_dir.mkdir(parents=True)
    clip_file = session_dir / "short_01.mp4"
    clip_file.write_bytes(b"\x00\x00\x00\x18ftypmp42fake_video_bytes")

    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", db)
    monkeypatch.setattr(web_app, "OUTPUT_DIR", out_dir)
    clipper_store.init_db(db)

    client = web_app.app.test_client()

    # 1. Create QR LAN transfer (without starting real cloudflared).
    res = client.post(
        "/api/publish/qr-transfer",
        json={
            "session_folder": "sess_reels_01",
            "clip_index": 1,
            "caption": "Hook <script>alert(1)</script> mantap",
            "hashtags": ["#reels", "#podcast"],
            "title": "Klip Uji Reels",
            "use_tunnel": False,
        },
    )
    assert res.status_code == 200
    body = res.get_json()
    assert body["mode"] == "lan"
    assert body["qr_data_uri"].startswith("data:image/svg+xml;base64,")
    svg_text = base64.b64decode(body["qr_data_uri"].split(",", 1)[1]).decode("utf-8")
    assert "<svg" in svg_text
    assert body["lan_warning"] is not None

    token = body["token"]

    # 2. External/Cloudflare traffic MUST be blocked on internal API routes.
    blocked = client.get("/api/config", headers={"CF-Connecting-IP": "203.0.113.10"})
    assert blocked.status_code == 403

    blocked_campaigns = client.get("/api/campaigns", headers={"CF-Ray": "abc123"})
    assert blocked_campaigns.status_code == 403

    # 3. External/Cloudflare traffic IS allowed on tokenized /share/<token> routes and escapes HTML.
    share_page = client.get(f"/share/{token}", headers={"CF-Connecting-IP": "203.0.113.10"})
    assert share_page.status_code == 200
    html_text = share_page.get_data(as_text=True)
    assert "<script>alert(1)</script>" not in html_text
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in html_text
    assert "#reels #podcast" in html_text

    dl_resp = client.get(f"/share/{token}/download", headers={"CF-Connecting-IP": "203.0.113.10"})
    assert dl_resp.status_code == 200
    assert dl_resp.data == b"\x00\x00\x00\x18ftypmp42fake_video_bytes"

    # 4. Publish TikTok draft endpoint saves publish_records status & remote_publish_id.
    mock_result = {
        "publish_id": "v_inbox_999",
        "status": "SEND_TO_USER_INBOX",
        "account_id": "acc_1",
        "account_label": "Akun Utama",
        "username": "romiclipper",
        "uploaded_bytes": clip_file.stat().st_size,
        "total_chunks": 1,
        "chunk_size": clip_file.stat().st_size,
        "message": "Video terkirim ke Inbox/Draft TikTok.",
    }
    with patch("web_app.publish_video_to_tiktok_inbox", return_value=mock_result):
        pub_res = client.post(
            "/api/publish/tiktok-draft",
            json={
                "session_folder": "sess_reels_01",
                "clip_index": 1,
                "caption": "Cek hook ini",
                "hashtags": ["#fyp"],
            },
        )
    assert pub_res.status_code == 200
    pub_body = pub_res.get_json()
    assert pub_body["success"] is True
    assert pub_body["draft"]["publish_status"] == "published"
    assert pub_body["draft"]["remote_publish_id"] == "v_inbox_999"


def test_youtube_oauth_profile_sync_and_shorts_upload(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db = tmp_path / "yt_social.db"
    clipper_store.init_db(db)
    monkeypatch.setattr(cfg, "YOUTUBE_CLIENT_ID", "yt_client_123")
    monkeypatch.setattr(cfg, "YOUTUBE_CLIENT_SECRET", "yt_secret_456")
    monkeypatch.setattr(cfg, "YOUTUBE_REDIRECT_URI", "")

    start = social_publisher.start_youtube_oauth(
        label="Channel Utama",
        niche="podcast, finance",
        local_base_url="http://127.0.0.1:5001",
    )
    parsed = urlparse(start["auth_url"])
    qs = parse_qs(parsed.query)
    assert qs["client_id"][0] == "yt_client_123"
    assert qs["redirect_uri"][0] == "http://127.0.0.1:5001/api/social/youtube/callback"
    assert qs["code_challenge_method"][0] == "S256"
    assert qs["access_type"][0] == "offline"

    fake_http = _FakeHttpClient()
    fake_http.post_queue.append(
        _DummyResponse(
            200,
            {
                "access_token": "yt_acc_1",
                "refresh_token": "yt_ref_1",
                "expires_in": 3600,
                "scope": "https://www.googleapis.com/auth/youtube.upload",
            },
        )
    )
    fake_http.get_queue.append(
        _DummyResponse(
            200,
            {
                "items": [
                    {
                        "id": "UC_channel_abc",
                        "snippet": {
                            "title": "Romi Clips",
                            "customUrl": "@romiclips",
                            "thumbnails": {"medium": {"url": "https://yt.gg/avatar.jpg"}},
                        },
                        "statistics": {"subscriberCount": "12400", "videoCount": "42"},
                    }
                ]
            },
        )
    )

    saved = social_publisher.complete_youtube_oauth(
        code="auth_code_yt",
        state=start["state"],
        db_path=db,
        http_client=fake_http,
    )
    assert saved["platform"] == "youtube"
    assert saved["username"] == "@romiclips"
    assert saved["avatar_url"] == "https://yt.gg/avatar.jpg"
    assert saved["followers_count"] == 12400
    assert saved["video_count"] == 42
    assert saved["niche"] == "podcast, finance"
    assert saved["profile_synced_at"] is not None

    # Sync profile updates stats
    fake_http.get_queue.append(
        _DummyResponse(
            200,
            {
                "items": [
                    {
                        "id": "UC_channel_abc",
                        "snippet": {"title": "Romi Clips", "customUrl": "@romiclips"},
                        "statistics": {"subscriberCount": "13000", "videoCount": "45"},
                    }
                ]
            },
        )
    )
    synced = social_publisher.sync_social_account_profile(saved["id"], db_path=db, http_client=fake_http)
    assert synced["followers_count"] == 13000
    assert synced["video_count"] == 45

    # Upload Shorts via Resumable Upload
    clip_file = tmp_path / "short_01.mp4"
    clip_file.write_bytes(b"video_payload_bytes")
    fake_http.post_queue.append(
        _DummyResponse(
            200,
            {},
            headers={"Location": "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=up_789"},
        )
    )
    fake_http.put_queue.append(_DummyResponse(200, {"id": "yt_vid_999"}))

    up_res = social_publisher.publish_video_to_youtube_shorts(
        video_path=clip_file,
        title="Clip Podcast Viral",
        description="Momen paling gokil",
        hashtags=["#podcast"],
        privacy_status="unlisted",
        account_id=saved["id"],
        db_path=db,
        http_client=fake_http,
    )
    assert up_res["video_id"] == "yt_vid_999"
    assert up_res["watch_url"] == "https://www.youtube.com/shorts/yt_vid_999"
    assert up_res["privacy_status"] == "unlisted"

    init_call = [c for c in fake_http.calls if c["method"] == "POST" and "upload/youtube" in c["url"]][0]
    assert "#Shorts" in init_call["json"]["snippet"]["description"]
    assert init_call["json"]["status"]["privacyStatus"] == "unlisted"


def test_tiktok_profile_sync_graceful_stats_fallback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db = tmp_path / "tt_sync.db"
    clipper_store.init_db(db)
    monkeypatch.setattr(cfg, "TIKTOK_CLIENT_KEY", "tt_key")
    monkeypatch.setattr(cfg, "TIKTOK_CLIENT_SECRET", "tt_sec")

    acc = clipper_store.upsert_social_account(
        {
            "platform": "tiktok",
            "label": "TT Sandbox",
            "username": "old_name",
            "external_user_id": "open_1",
            "access_token": "tok_1",
            "refresh_token": "ref_1",
            "token_expires_at": (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat(),
        },
        db_path=db,
    )
    fake_http = _FakeHttpClient()
    # First call (with stats) fails scope; second call (basic fields) succeeds
    fake_http.get_queue.append(_DummyResponse(400, {"error": {"code": "scope_not_authorized"}}))
    fake_http.get_queue.append(
        _DummyResponse(
            200,
            {
                "data": {
                    "user": {
                        "open_id": "open_1",
                        "username": "new_tt_user",
                        "display_name": "New TT",
                    }
                }
            },
        )
    )
    synced = social_publisher.sync_social_account_profile(acc["id"], db_path=db, http_client=fake_http)
    assert synced["username"] == "new_tt_user"
    assert synced["profile_synced_at"] is not None


def test_flask_youtube_publish_and_records_routes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db = tmp_path / "flask_yt.db"
    out_dir = tmp_path / "output"
    session_dir = out_dir / "sess_yt_01"
    session_dir.mkdir(parents=True)
    clip_file = session_dir / "short_01.mp4"
    clip_file.write_bytes(b"\x00\x00\x00\x18ftypmp42yt_bytes")

    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", db)
    monkeypatch.setattr(web_app, "OUTPUT_DIR", out_dir)
    monkeypatch.setattr(cfg, "YOUTUBE_CLIENT_ID", "yt_cid_123456")
    monkeypatch.setattr(cfg, "YOUTUBE_CLIENT_SECRET", "yt_csec_7890")
    clipper_store.init_db(db)

    client = web_app.app.test_client()

    cfg_res = client.get("/api/config")
    assert cfg_res.status_code == 200
    cfg_json = cfg_res.get_json()
    assert cfg_json["has_youtube_credentials"] is True
    assert "yt_c" in cfg_json["youtube_client_id_masked"]

    mock_yt_res = {
        "video_id": "yt_short_888",
        "watch_url": "https://www.youtube.com/shorts/yt_short_888",
        "privacy_status": "private",
        "title": "Klip Test #Shorts",
        "account_id": "yt_acc_1",
        "account_label": "Romi Clips",
        "username": "@romiclips",
        "uploaded_bytes": clip_file.stat().st_size,
        "message": "Video berhasil diunggah ke YouTube Shorts (private).",
    }
    with patch("web_app.publish_video_to_youtube_shorts", return_value=mock_yt_res):
        pub_res = client.post(
            "/api/publish/youtube",
            json={
                "session_folder": "sess_yt_01",
                "clip_index": 1,
                "title": "Klip Test",
                "caption": "Cek shorts ini",
                "hashtags": ["#podcast"],
                "privacy_status": "private",
            },
        )
    assert pub_res.status_code == 200
    pub_body = pub_res.get_json()
    assert pub_body["success"] is True
    assert pub_body["draft"]["platform"] == "youtube"
    assert pub_body["draft"]["remote_publish_id"] == "yt_short_888"

    rec_res = client.get("/api/publish-records")
    assert rec_res.status_code == 200
    rec_body = rec_res.get_json()
    assert rec_body["total"] == 1
    assert rec_body["records"][0]["remote_publish_id"] == "yt_short_888"


def test_youtube_oauth_canonical_loopback_and_persistent_status_polling(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db = tmp_path / "oauth_poll.db"
    clipper_store.init_db(db)
    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", db)
    monkeypatch.setattr(cfg, "PORT", 5001)
    monkeypatch.setattr(cfg, "YOUTUBE_CLIENT_ID", "yt_cid")
    monkeypatch.setattr(cfg, "YOUTUBE_CLIENT_SECRET", "yt_csec")
    monkeypatch.setattr(cfg, "YOUTUBE_REDIRECT_URI", "")

    started = social_publisher.start_youtube_oauth(
        label="Poll Test",
        local_base_url="http://localhost:5173",
    )
    assert started["redirect_uri"] == "http://127.0.0.1:5001/api/social/youtube/callback"
    state = started["state"]

    # Simulate backend restart: clear in-memory dict; state must still resolve from SQLite.
    social_publisher.oauth_state_store._items.clear()
    pending_status = social_publisher.get_oauth_status(state, db_path=db)
    assert pending_status["status"] == "pending"
    assert pending_status["platform"] == "youtube"

    fake_http = _FakeHttpClient()
    fake_http.post_queue.append(
        _DummyResponse(200, {"access_token": "tok_poll", "refresh_token": "ref_poll", "expires_in": 3600})
    )
    fake_http.get_queue.append(
        _DummyResponse(
            200,
            {
                "items": [
                    {
                        "id": "UC_POLL_99",
                        "snippet": {"title": "Poll Channel", "customUrl": "@pollch"},
                        "statistics": {"subscriberCount": "1200", "videoCount": "9"},
                    }
                ]
            },
        )
    )
    saved = social_publisher.complete_youtube_oauth(code="code_ok", state=state, db_path=db, http_client=fake_http)
    assert saved["username"] == "@pollch"

    done_status = social_publisher.get_oauth_status(state, db_path=db)
    assert done_status["status"] == "completed"
    assert done_status["account"]["id"] == saved["id"]

    client = web_app.app.test_client()
    api_res = client.get(f"/api/social/oauth/status/{state}")
    assert api_res.status_code == 200
    assert api_res.get_json()["status"] == "completed"
