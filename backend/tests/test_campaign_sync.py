import sys
from pathlib import Path
from unittest.mock import patch

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import web_app
from shorts_generator import campaign_sync, clipper_store


def test_detect_access_block_cloudflare_and_login_wall():
    cf = campaign_sync.detect_access_block(
        url="https://motionklip.online/campaigns",
        title="Just a moment...",
        body_text="Checking your browser before accessing motionklip.online. Cloudflare Ray ID: 1234",
    )
    assert cf is not None
    assert cf["status"] == "blocked_challenge"

    turnstile = campaign_sync.detect_access_block(
        url="https://app.ternakklip.com/",
        title="TernakKlip",
        body_text="Verify you are human cf-turnstile widget",
    )
    assert turnstile is not None
    assert turnstile["status"] == "blocked_challenge"

    login_redirect = campaign_sync.detect_access_block(
        url="https://app.ternakklip.com/login?next=/campaigns",
        title="Masuk - TernakKlip",
        body_text="Masuk ke akun Anda untuk melihat campaign.",
    )
    assert login_redirect is not None
    assert login_redirect["status"] == "login_required"

    login_inline = campaign_sync.detect_access_block(
        url="https://motionklip.online/",
        title="Motion Klip",
        body_text="Sign in with Google or Continue with Discord",
    )
    assert login_inline is not None
    assert login_inline["status"] == "login_required"

    dashboard = campaign_sync.detect_access_block(
        url="https://app.ternakklip.com/explore",
        title="Explore Campaigns - TernakKlip",
        body_text="Campaign Aktif\nPodcast Malam Ep 22\nCPM Rp 4.500 / 1K views\nSisa budget 82%",
    )
    assert dashboard is None


def test_motion_klip_and_ternakklip_selector_extract_and_dedup(tmp_path: Path):
    db_file = tmp_path / "sync_hub.db"
    profile_dir = tmp_path / ".playwright_profile"

    first_snapshot = {
        "final_url": "https://motionklip.online/campaigns",
        "title": "Motion Klip Campaigns",
        "body_text": "Motion Klip Active Campaigns",
        "cards": [
            {
                "data_id": "mk-101",
                "title": "Windah Live Highlights",
                "href": "/campaigns/mk-101",
                "source_url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                "text": (
                    "Windah Live Highlights\n"
                    "CPM Rp 5.000 / 1K views\n"
                    "Total Budget Rp 20 juta\n"
                    "Sisa budget 85%\n"
                    "Cap per klip Rp 500.000\n"
                    "18 clipper\n"
                    "Durasi 30-90 detik\n"
                    "#windah #motionklip"
                ),
            },
            {
                "data_id": "mk-102",
                "title": "Podcast Horor Malam",
                "href": "/campaigns/mk-102",
                "source_url": "",
                "text": (
                    "Podcast Horor Malam\n"
                    "Rp 2.500/1k views\n"
                    "Budget Rp 5.000.000\n"
                    "Sisa 10%\n"
                    "140 clipper\n"
                    "#horor"
                ),
            },
        ],
    }

    res1 = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: first_snapshot,
    )
    assert res1["status"] == "ok"
    assert res1["extraction_mode"] == "selector"
    assert res1["created_count"] == 2
    assert res1["updated_count"] == 0
    assert res1["synced_count"] == 2

    rows = clipper_store.list_campaigns(platform="motion_klip", db_path=db_file)
    assert len(rows) == 2
    by_ext = {r["external_id"]: r for r in rows}
    assert by_ext["mk-101"]["cpm_idr"] == 5000
    assert by_ext["mk-101"]["profit_tier"] == "green"
    assert by_ext["mk-101"]["min_duration_sec"] == 30
    assert by_ext["mk-101"]["max_duration_sec"] == 90
    assert by_ext["mk-101"]["required_hashtags"] == ["#windah", "#motionklip"]
    assert by_ext["mk-102"]["profit_tier"] == "red"

    # Re-sync same platform with updated remaining budget -> updates in-place (dedup)
    updated_snapshot = {
        **first_snapshot,
        "cards": [
            {
                **first_snapshot["cards"][0],
                "text": first_snapshot["cards"][0]["text"].replace("Sisa budget 85%", "Sisa budget 55%"),
            },
            first_snapshot["cards"][1],
        ],
    }
    res2 = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: updated_snapshot,
    )
    assert res2["status"] == "ok"
    assert res2["created_count"] == 0
    assert res2["updated_count"] == 2
    rows_after = clipper_store.list_campaigns(platform="motion_klip", db_path=db_file)
    assert len(rows_after) == 2
    assert {r["external_id"]: r for r in rows_after}["mk-101"]["remaining_budget_pct"] == 55.0

    # TernakKlip adapter stays isolated by platform
    tk_snapshot = {
        "final_url": "https://app.ternakklip.com/explore",
        "title": "TernakKlip Explore",
        "body_text": "TernakKlip Campaigns",
        "cards": [
            {
                "data_id": "",
                "title": "Tech Talk Indonesia",
                "href": "/campaign/tech-talk-99",
                "source_url": "https://youtu.be/abcd1234",
                "text": "Tech Talk Indonesia\nCPM Rp 4.000/1k\nBudget Rp 10jt\nSisa 75%\n#techtalk",
            }
        ],
    }
    res_tk = campaign_sync.sync_campaigns_from_platform(
        platform="ternakklip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: tk_snapshot,
    )
    assert res_tk["status"] == "ok"
    assert res_tk["created_count"] == 1
    tk_rows = clipper_store.list_campaigns(platform="ternakklip", db_path=db_file)
    assert len(tk_rows) == 1
    assert tk_rows[0]["external_id"] == "tech-talk-99"
    assert tk_rows[0]["cpm_idr"] == 4000


def test_llm_fallback_when_selectors_change(tmp_path: Path):
    db_file = tmp_path / "fallback.db"
    profile_dir = tmp_path / ".playwright_profile"

    # DOM selector returns no cards because platform changed markup, but body_text has brief
    snapshot = {
        "final_url": "https://app.ternakklip.com/explore",
        "title": "TernakKlip",
        "body_text": (
            "Campaign Baru: Finansial Santai Ep 5\n"
            "Bayaran Rp 4.500 per 1K views, sisa budget 80%, cap Rp 400rb.\n"
            "Hashtag #finansialsantai https://www.youtube.com/watch?v=xyz987"
        ),
        "cards": [],
    }

    calls = []

    def fake_llm_parser(raw_text="", platform_hint="", config=None):
        calls.append((raw_text, platform_hint))
        return {
            "platform": platform_hint or "ternakklip",
            "title": "Finansial Santai Ep 5",
            "creator_name": "Finansial Santai",
            "source_url": "https://www.youtube.com/watch?v=xyz987",
            "cpm_idr": 4500,
            "total_budget_idr": 15_000_000,
            "remaining_budget_pct": 80.0,
            "per_clip_cap_idr": 400_000,
            "competitor_count": 12,
            "deadline_at": None,
            "min_duration_sec": 30,
            "max_duration_sec": 60,
            "required_hashtags": ["#finansialsantai"],
            "forbidden_rules": "",
            "sound_note": "",
            "raw_brief": raw_text,
        }

    first = campaign_sync.sync_campaigns_from_platform(
        platform="ternakklip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: snapshot,
        llm_parser_fn=fake_llm_parser,
    )
    assert first["status"] == "ok"
    assert first["extraction_mode"] == "llm_fallback"
    assert first["created_count"] == 1
    assert len(calls) == 1

    # Running fallback sync again deduplicates via deterministic external_id
    second = campaign_sync.sync_campaigns_from_platform(
        platform="ternakklip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: snapshot,
        llm_parser_fn=fake_llm_parser,
    )
    assert second["status"] == "ok"
    assert second["created_count"] == 0
    assert second["updated_count"] == 1
    assert len(clipper_store.list_campaigns(platform="ternakklip", db_path=db_file)) == 1


def test_stops_cleanly_on_login_wall_or_cloudflare_without_writing_db(tmp_path: Path):
    db_file = tmp_path / "blocked.db"
    profile_dir = tmp_path / ".playwright_profile"

    login_res = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: {
            "final_url": "https://motionklip.online/login",
            "title": "Login Motion Klip",
            "body_text": "Masuk ke akun Motion Klip",
            "cards": [],
        },
    )
    assert login_res["status"] == "login_required"
    assert login_res["synced_count"] == 0
    assert clipper_store.list_campaigns(db_path=db_file) == []

    cf_res = campaign_sync.sync_campaigns_from_platform(
        platform="ternakklip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: {
            "final_url": "https://app.ternakklip.com/",
            "title": "Just a moment...",
            "body_text": "Verify you are human Cloudflare Ray ID: abcdef",
            "cards": [],
        },
    )
    assert cf_res["status"] == "blocked_challenge"
    assert cf_res["synced_count"] == 0
    assert clipper_store.list_campaigns(db_path=db_file) == []


def test_playwright_missing_invalid_url_and_busy_lock(tmp_path: Path):
    with patch.object(campaign_sync, "is_playwright_installed", return_value=False):
        missing_sync = campaign_sync.sync_campaigns_from_platform(
            platform="motion_klip",
            db_path=tmp_path / "m.db",
            profile_dir=tmp_path / "prof",
        )
        assert missing_sync["status"] == "playwright_missing"
        assert "requirements-sync.txt" in missing_sync["install_hint"]

        missing_login = campaign_sync.open_login_browser(
            platform="ternakklip",
            profile_dir=tmp_path / "prof",
        )
        assert missing_login["status"] == "playwright_missing"

    with pytest.raises(ValueError):
        campaign_sync.validate_sync_url("file:///C:/Windows/win.ini", "https://motionklip.online")
    with pytest.raises(ValueError):
        campaign_sync.validate_sync_url("javascript:alert(1)", "https://motionklip.online")
    with pytest.raises(ValueError):
        campaign_sync.sync_campaigns_from_platform(platform="unknown_platform")

    # Concurrency lock prevents overlapping profile launches
    acquired = campaign_sync._browser_lock.acquire(blocking=False)
    assert acquired is True
    try:
        busy_res = campaign_sync.sync_campaigns_from_platform(
            platform="motion_klip",
            db_path=tmp_path / "busy.db",
            profile_dir=tmp_path / "prof",
            fetch_snapshot_fn=lambda *args, **kwargs: {},
        )
        assert busy_res["status"] == "busy"
    finally:
        campaign_sync._browser_lock.release()


def test_flask_sync_endpoints(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    client = web_app.app.test_client()

    status_resp = client.get("/api/campaigns/sync/status")
    assert status_resp.status_code == 200
    status_data = status_resp.get_json()
    assert isinstance(status_data["playwright_installed"], bool)
    platform_ids = [p["id"] for p in status_data["platforms"]]
    assert platform_ids == ["motion_klip", "ternakklip", "discord"]

    bad_login = client.post("/api/campaigns/sync/login", json={"platform": "tidak_ada"})
    assert bad_login.status_code == 400

    monkeypatch.setattr(
        web_app,
        "open_login_browser",
        lambda platform, target_url=None: {
            "status": "browser_opened",
            "platform": platform,
            "platform_label": "Motion Klip",
            "target_url": target_url or "https://motionklip.online",
            "message": "Browser dibuka.",
        },
    )
    ok_login = client.post("/api/campaigns/sync/login", json={"platform": "motion_klip"})
    assert ok_login.status_code == 200
    assert ok_login.get_json()["status"] == "browser_opened"

    monkeypatch.setattr(
        web_app,
        "sync_campaigns_from_platform",
        lambda platform, target_url=None, config=None, max_items=30: {
            "status": "ok",
            "platform": platform,
            "platform_label": "TernakKlip",
            "target_url": target_url or "https://app.ternakklip.com",
            "final_url": target_url or "https://app.ternakklip.com",
            "extraction_mode": "selector",
            "synced_count": 1,
            "created_count": 1,
            "updated_count": 0,
            "campaigns": [],
            "message": "Sync TernakKlip selesai via selector DOM: 1 baru, 0 diperbarui.",
        },
    )
    ok_sync = client.post("/api/campaigns/sync", json={"platform": "ternakklip", "max_items": 10})
    assert ok_sync.status_code == 200
    assert ok_sync.get_json()["created_count"] == 1

    bad_max = client.post("/api/campaigns/sync", json={"platform": "ternakklip", "max_items": "abc"})
    assert bad_max.status_code == 400


def test_learned_post_login_url_reused_when_no_override(tmp_path: Path):
    profile_dir = tmp_path / ".playwright_profile"
    db_file = tmp_path / "learned.db"

    assert campaign_sync._is_usable_post_login_url(
        "https://motionklip.online/campaigns",
        "https://motionklip.online",
    )
    assert not campaign_sync._is_usable_post_login_url(
        "https://motionklip.online/login",
        "https://motionklip.online",
    )
    assert not campaign_sync._is_usable_post_login_url(
        "https://accounts.google.com/signin",
        "https://motionklip.online",
    )

    campaign_sync._save_learned_sync_url(
        profile_dir,
        "motion_klip",
        "https://motionklip.online/dashboard/campaigns",
    )

    seen_urls = []

    def fake_fetch(meta, resolved_url, prof, max_items=100):
        seen_urls.append((resolved_url, max_items))
        return {
            "final_url": resolved_url,
            "title": "Dashboard",
            "body_text": "Campaign",
            "cards": [],
        }

    campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=fake_fetch,
    )
    assert seen_urls == [("https://motionklip.online/dashboard/campaigns", 100)]

    campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        target_url="https://motionklip.online/custom",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=fake_fetch,
    )
    assert seen_urls[-1] == ("https://motionklip.online/custom", 100)


def test_motion_klip_explore_progress_bar_budget_creators_and_discord_href(tmp_path: Path):
    db_file = tmp_path / "mk_explore.db"
    profile_dir = tmp_path / ".playwright_profile"

    # Stale root landing URL in last_urls.json must not override /explore default
    campaign_sync._save_learned_sync_url(profile_dir, "motion_klip", "https://www.motionklip.online/")
    meta = campaign_sync._resolve_platform_meta("motion_klip")
    assert campaign_sync._read_learned_sync_url(profile_dir, "motion_klip", base_url=meta["resolved_url"]) is None

    snapshot = {
        "final_url": "https://www.motionklip.online/explore",
        "title": "Explore Campaign — Motion Klip",
        "body_text": "Explore Campaigns",
        "cards": [
            {
                "data_id": "",
                "title": "Windah Campaign is Back",
                "creator_name": "Windah Basudara",
                "href": "https://discord.gg/motionklip",
                "source_url": "",
                "progress_pct": 82,
                "competitor_count": 220,
                "text": (
                    "Clipping\nCreator\n🔥 Hot\nWindah Basudara\n"
                    "Windah Campaign is Back\n"
                    "Budget terpakai\nRp 20jt\n"
                    "CPM\nRp 6.000/1k views\n220\nGabung Campaign"
                ),
            },
            {
                "data_id": "",
                "title": "Velixir x Windah",
                "creator_name": "Velixir Parfums",
                "href": "https://discord.gg/motionklip",
                "source_url": "",
                "progress_pct": None,
                "competitor_count": None,
                "text": (
                    "Clipping\nBrand\nVelixir Parfums\nVelixir x Windah\n"
                    "CPM\nRp 5.500/1k views\n"
                    "Total Hadiah\nRp 18jt\n"
                    "Creators\n150"
                ),
            },
        ],
    }

    res = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: snapshot,
    )
    assert res["status"] == "ok"
    assert res["created_count"] == 2

    rows = {r["title"]: r for r in clipper_store.list_campaigns(platform="motion_klip", db_path=db_file)}
    assert len(rows) == 2

    windah = rows["Windah Campaign is Back"]
    assert windah["creator_name"] == "Windah Basudara"
    assert windah["total_budget_idr"] == 20_000_000
    assert windah["remaining_budget_pct"] == 18.0
    assert windah["competitor_count"] == 220
    assert windah["source_url"] == ""
    assert windah["profit_tier"] == "yellow"

    velixir = rows["Velixir x Windah"]
    assert velixir["creator_name"] == "Velixir Parfums"
    assert velixir["total_budget_idr"] == 18_000_000
    assert velixir["competitor_count"] == 150
    assert velixir["source_url"] == ""
    assert velixir["budget_pct_known"] is False
    assert any("tidak tercantum" in r.lower() and "+12" in r for r in velixir["score_reasons"])


def test_resync_preserves_user_status_and_manual_fields(tmp_path: Path):
    db_file = tmp_path / "preserve.db"
    profile_dir = tmp_path / ".playwright_profile"

    initial_snapshot = {
        "final_url": "https://www.motionklip.online/explore",
        "title": "Motion Klip",
        "body_text": "Motion Klip",
        "cards": [
            {
                "data_id": "mk-preserve-1",
                "title": "Podcast Spesial",
                "creator_name": "Host A",
                "href": "/campaigns/mk-preserve-1",
                "source_url": "",
                "text": "Podcast Spesial\nCPM Rp 4.500/1k views\nBudget Rp 15jt\nSisa budget 80%",
            }
        ],
    }
    res1 = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: initial_snapshot,
    )
    assert res1["created_count"] == 1
    camp_id = res1["campaigns"][0]["id"]

    clipper_store.update_campaign(
        camp_id,
        {
            "status": "working",
            "source_url": "https://www.youtube.com/watch?v=manualVod123",
            "forbidden_rules": "Dilarang reupload mentah",
            "sound_note": "Wajib sound resmi TikTok",
            "deadline_at": "2027-01-15T12:00:00+07:00",
            "required_hashtags": ["#wajib1"],
        },
        db_path=db_file,
    )

    # Re-sync card where listing omits manual fields and omits remaining budget %
    resync_snapshot = {
        "final_url": "https://www.motionklip.online/explore",
        "title": "Motion Klip",
        "body_text": "Motion Klip",
        "cards": [
            {
                "data_id": "mk-preserve-1",
                "title": "Podcast Spesial",
                "creator_name": "",
                "href": "/campaigns/mk-preserve-1",
                "source_url": "",
                "text": "Podcast Spesial\nCPM Rp 5.000/1k views\nBudget Rp 15jt",
            }
        ],
    }
    res2 = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: resync_snapshot,
    )
    assert res2["status"] == "ok"
    assert res2["updated_count"] == 1

    saved = clipper_store.get_campaign(camp_id, db_path=db_file)
    assert saved is not None
    assert saved["status"] == "working"
    assert saved["cpm_idr"] == 5000
    assert saved["creator_name"] == "Host A"
    assert saved["source_url"] == "https://www.youtube.com/watch?v=manualVod123"
    assert saved["forbidden_rules"] == "Dilarang reupload mentah"
    assert saved["sound_note"] == "Wajib sound resmi TikTok"
    assert saved["deadline_at"] == "2027-01-15T12:00:00+07:00"
    assert saved["required_hashtags"] == ["#wajib1"]
    assert saved["budget_pct_known"] is True
    assert saved["remaining_budget_pct"] == 80.0


def test_card_discord_url_and_detail_page_enrichment(tmp_path: Path):
    db_file = tmp_path / "detail.db"
    profile_dir = tmp_path / ".playwright_profile"

    snapshot = {
        "final_url": "https://www.motionklip.online/explore",
        "title": "Motion Klip",
        "body_text": "Motion Klip Explore",
        "cards": [
            {
                "data_id": "mk-rucas",
                "title": "Rucas Boxing Campaign",
                "href": "/campaigns/rucas-boxing",
                "all_hrefs": ["/campaigns/rucas-boxing", "https://discord.gg/rucas-clipper"],
                "source_url": "",
                "text": "Rucas Boxing Campaign\nCPM Rp 6.000/1k views\nBudget terpakai Rp 20jt\n180\nGabung Campaign",
            }
        ],
        "detail_pages": {
            "https://www.motionklip.online/campaigns/rucas-boxing": {
                "body_text": (
                    "Rucas Boxing Official Brief\n"
                    "Cap Rp 300.000\n"
                    "Durasi 25-60 detik\n"
                    "Wajib hashtag #rucasboxing #motionklip\n"
                    "VOD: https://www.youtube.com/watch?v=rucasVod99\n"
                    "Join Discord: https://discord.gg/rucas-clipper"
                ),
                "links": [
                    "https://www.youtube.com/watch?v=rucasVod99",
                    "https://discord.gg/rucas-clipper",
                ],
            }
        },
    }

    res = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *args, **kwargs: snapshot,
    )
    assert res["status"] == "ok"
    assert res["created_count"] == 1
    c = res["campaigns"][0]
    assert c["campaign_url"] == "https://www.motionklip.online/campaigns/rucas-boxing"
    assert c["discord_url"] == "https://discord.gg/rucas-clipper"
    assert c["source_url"] == "https://www.youtube.com/watch?v=rucasVod99"
    assert c["per_clip_cap_idr"] == 300_000
    assert c["min_duration_sec"] == 25
    assert c["max_duration_sec"] == 60
    assert c["required_hashtags"] == ["#rucasboxing", "#motionklip"]
    assert c["brief_readiness"] == "ready"


def test_discord_channel_enrich_existing_campaign_without_duplicate(tmp_path: Path):
    db_file = tmp_path / "enrich.db"
    profile_dir = tmp_path / ".playwright_profile"

    existing = clipper_store.upsert_campaign(
        {
            "platform": "motion_klip",
            "external_id": "mk-windah",
            "title": "Windah Campaign is Back",
            "cpm_idr": 6000,
            "total_budget_idr": 20_000_000,
            "remaining_budget_pct": 50.0,
            "budget_pct_known": True,
            "campaign_url": "https://www.motionklip.online/campaigns/windah",
            "discord_url": "https://discord.gg/windah",
            "personal_notes": "Garap malam ini",
        },
        db_path=db_file,
    )

    discord_channel_url = "https://discord.com/channels/111222333/444555666/777888999"

    def fake_discord_snapshot(meta, url, pdir, max_items=10):
        return {
            "final_url": url,
            "title": "#brief-windah | Discord",
            "body_text": (
                "BRIEF RESMI WINDAH:\n"
                "VOD Youtube: https://www.youtube.com/watch?v=windahVod1\n"
                "Hashtag wajib: #windahbasudara #klipwindah\n"
                "Dilarang reupload mentah & wajib cut jeda.\n"
                "Sound: Pakai original audio\n"
                "Durasi 20-60 detik"
            ),
            "cards": [],
        }

    def fake_llm_parser(raw_text="", image_b64=None, platform_hint="", config=None):
        return {
            "platform": "discord",
            "title": "Brief Resmi Windah",
            "creator_name": "Windah Basudara",
            "source_url": "https://www.youtube.com/watch?v=windahVod1",
            "discord_url": "",
            "campaign_url": "",
            "cpm_idr": 6000,
            "total_budget_idr": 20_000_000,
            "remaining_budget_pct": 100.0,
            "budget_pct_known": False,
            "per_clip_cap_idr": 350_000,
            "competitor_count": 0,
            "deadline_at": None,
            "min_duration_sec": 20,
            "max_duration_sec": 60,
            "required_hashtags": ["#windahbasudara", "#klipwindah"],
            "forbidden_rules": "Dilarang reupload mentah & wajib cut jeda.",
            "sound_note": "Pakai original audio",
            "raw_brief": raw_text,
        }

    result = campaign_sync.enrich_campaign_brief(
        campaign_id=existing["id"],
        discord_url=discord_channel_url,
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=fake_discord_snapshot,
        llm_parser_fn=fake_llm_parser,
    )
    assert result["status"] == "ok"
    updated = result["campaign"]
    assert updated["id"] == existing["id"]
    assert updated["platform"] == "motion_klip"
    assert updated["title"] == "Windah Campaign is Back"
    assert updated["personal_notes"] == "Garap malam ini"
    assert updated["source_url"] == "https://www.youtube.com/watch?v=windahVod1"
    assert updated["discord_url"] == discord_channel_url
    assert updated["required_hashtags"] == ["#windahbasudara", "#klipwindah"]
    assert updated["per_clip_cap_idr"] == 350_000
    assert updated["brief_readiness"] == "ready"
    assert len(clipper_store.list_campaigns(db_path=db_file)) == 1


def test_flask_enrich_brief_endpoint(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "flask_enrich.db"
    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", db_file)

    created = clipper_store.upsert_campaign(
        {"platform": "motion_klip", "title": "Campaign Kosong", "cpm_idr": 5000},
        db_path=db_file,
    )
    monkeypatch.setattr(
        web_app,
        "enrich_campaign_brief",
        lambda campaign_id, **kwargs: {
            "status": "ok",
            "campaign": {**created, "source_url": "https://youtu.be/test123", "brief_readiness": "ready"},
            "message": "Brief dilengkapi.",
        },
    )

    client = web_app.app.test_client()
    resp = client.post(
        f"/api/campaigns/{created['id']}/enrich-brief",
        json={"raw_text": "VOD https://youtu.be/test123"},
    )
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["status"] == "ok"
    assert data["campaign"]["source_url"] == "https://youtu.be/test123"
    assert data["campaign"]["brief_readiness"] == "ready"


def test_sync_status_tracks_per_platform_session_and_cancel_login(tmp_path: Path):
    profile_dir = tmp_path / "profile"
    db_file = tmp_path / "sync_meta.db"

    initial = campaign_sync.get_sync_status(profile_dir=profile_dir)
    mk_init = next(p for p in initial["platforms"] if p["id"] == "motion_klip")
    assert mk_init["session_state"] == "needs_login"
    assert initial["sync_progress"]["active"] is False

    # Successful sync marks motion_klip connected while leaving ternakklip unverified.
    ok_res = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *a, **kw: {
            "final_url": "https://www.motionklip.online/explore",
            "title": "Explore Motion Klip",
            "body_text": "Campaign Podcast CPM Rp 25.000",
            "cards": [
                {
                    "text": "Podcast Bisnis Viral\nRp 25.000 / 1K\nBudget Rp 50.000.000\nSisa 80%",
                    "href": "/campaign/pod-1",
                    "links": ["https://www.motionklip.online/campaign/pod-1"],
                }
            ],
        },
    )
    assert ok_res["status"] == "ok"
    after_ok = campaign_sync.get_sync_status(profile_dir=profile_dir)
    mk_after = next(p for p in after_ok["platforms"] if p["id"] == "motion_klip")
    tk_after = next(p for p in after_ok["platforms"] if p["id"] == "ternakklip")
    assert mk_after["session_state"] == "connected"
    assert mk_after["last_synced_count"] >= 1
    assert tk_after["session_state"] == "unverified"

    # Login wall flips platform back to needs_login.
    login_res = campaign_sync.sync_campaigns_from_platform(
        platform="motion_klip",
        db_path=db_file,
        profile_dir=profile_dir,
        fetch_snapshot_fn=lambda *a, **kw: {
            "final_url": "https://www.motionklip.online/login",
            "title": "Masuk ke Akun",
            "body_text": "Sign in to Motion Klip",
            "cards": [],
        },
    )
    assert login_res["status"] == "login_required"
    after_wall = campaign_sync.get_sync_status(profile_dir=profile_dir)
    mk_wall = next(p for p in after_wall["platforms"] if p["id"] == "motion_klip")
    assert mk_wall["session_state"] == "needs_login"

    # Idle cancel returns cleanly.
    cancel = campaign_sync.cancel_login_browser()
    assert cancel["status"] == "idle"
