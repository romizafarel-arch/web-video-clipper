import base64
import json
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import web_app
from shorts_generator import clipper_store
from shorts_generator.campaign_engine import (
    calculate_profitability_score,
    parse_campaign_brief,
    parse_idr_int,
)
from shorts_generator.job_manager import job_manager
from shorts_generator.pipeline import ANALYSIS_FILENAME


def test_sqlite_schema_and_crud_dedup(tmp_path: Path):
    db_file = tmp_path / "clipper_hub.db"
    clipper_store.init_db(db_file)

    conn = sqlite3.connect(str(db_file))
    try:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
    finally:
        conn.close()

    assert {"campaigns", "social_accounts", "publish_records"}.issubset(tables)

    first = clipper_store.upsert_campaign(
        {
            "platform": "Motion Klip",
            "external_id": "mk-001",
            "title": "Podcast Malam Ep 10",
            "creator_name": "Studio Malam",
            "source_url": "https://www.youtube.com/watch?v=abc123xyz",
            "cpm_idr": 4500,
            "remaining_budget_pct": 85,
            "required_hashtags": ["podcast", "#malam"],
            "profit_score": 88,
            "profit_tier": "green",
            "score_reasons": ["CPM bagus"],
        },
        db_path=db_file,
    )
    assert first["platform"] == "motion_klip"
    assert first["required_hashtags"] == ["#podcast", "#malam"]

    # Same (platform, external_id) updates in-place instead of duplicating
    deduped = clipper_store.upsert_campaign(
        {
            "platform": "motion_klip",
            "external_id": "mk-001",
            "title": "Podcast Malam Ep 10 Updated",
            "cpm_idr": 5000,
            "remaining_budget_pct": 60,
            "profit_score": 82,
            "profit_tier": "green",
        },
        db_path=db_file,
    )
    assert deduped["id"] == first["id"]
    assert deduped["title"] == "Podcast Malam Ep 10 Updated"
    assert len(clipper_store.list_campaigns(db_path=db_file)) == 1

    # Manual rows with empty external_id stay distinct
    manual_a = clipper_store.upsert_campaign(
        {"platform": "discord", "title": "Manual A", "profit_score": 40, "profit_tier": "red"},
        db_path=db_file,
    )
    manual_b = clipper_store.upsert_campaign(
        {"platform": "discord", "title": "Manual B", "profit_score": 92, "profit_tier": "green"},
        db_path=db_file,
    )
    assert manual_a["id"] != manual_b["id"]

    ranked = clipper_store.list_campaigns(db_path=db_file)
    assert [c["id"] for c in ranked] == [manual_b["id"], first["id"], manual_a["id"]]

    patched = clipper_store.update_campaign(
        manual_a["id"], {"status": "completed", "remaining_budget_pct": 0}, db_path=db_file
    )
    assert patched is not None
    assert patched["status"] == "completed"
    assert len(clipper_store.list_campaigns(status="completed", db_path=db_file)) == 1

    assert clipper_store.delete_campaign(manual_a["id"], db_path=db_file) is True
    assert clipper_store.get_campaign(manual_a["id"], db_path=db_file) is None
    assert clipper_store.delete_campaign("missing-id", db_path=db_file) is False


def test_profitability_score_matrix():
    ref_now = datetime(2026, 11, 25, 12, 0, 0, tzinfo=timezone.utc)

    low_budget = calculate_profitability_score(
        {
            "cpm_idr": 10_000,
            "remaining_budget_pct": 10,
            "competitor_count": 5,
            "per_clip_cap_idr": 1_000_000,
        },
        now=ref_now,
    )
    assert low_budget["profit_tier"] == "red"
    assert low_budget["profit_score"] <= 25
    assert any("budget kritis" in r.lower() for r in low_budget["score_reasons"])

    tight_deadline = calculate_profitability_score(
        {
            "cpm_idr": 6000,
            "remaining_budget_pct": 90,
            "competitor_count": 10,
            "deadline_at": (ref_now + timedelta(hours=3)).isoformat(),
        },
        now=ref_now,
    )
    assert tight_deadline["profit_tier"] == "red"
    assert tight_deadline["profit_score"] <= 20

    ideal = calculate_profitability_score(
        {
            "cpm_idr": 5000,
            "remaining_budget_pct": 85,
            "competitor_count": 20,
            "per_clip_cap_idr": 500_000,
            "deadline_at": (ref_now + timedelta(hours=72)).isoformat(),
        },
        now=ref_now,
    )
    assert ideal["profit_tier"] == "green"
    assert ideal["profit_score"] >= 70

    mid = calculate_profitability_score(
        {
            "cpm_idr": 2000,
            "remaining_budget_pct": 45,
            "competitor_count": 90,
            "per_clip_cap_idr": 150_000,
        },
        now=ref_now,
    )
    assert mid["profit_tier"] == "yellow"
    assert 45 <= mid["profit_score"] <= 69

    dirty = calculate_profitability_score(
        {
            "cpm_idr": -100,
            "remaining_budget_pct": None,
            "competitor_count": "tidak ada",
            "per_clip_cap_idr": "Rp 50.000",
            "deadline_at": "invalid-date",
        },
        now=ref_now,
    )
    assert 0 <= dirty["profit_score"] <= 100
    assert dirty["profit_tier"] in ("green", "yellow", "red")
    for r in dirty["score_reasons"] + ideal["score_reasons"] + low_budget["score_reasons"]:
        assert "—" not in r


def test_parse_idr_shorthands():
    assert parse_idr_int("Rp 4.500") == 4500
    assert parse_idr_int("500rb") == 500_000
    assert parse_idr_int("15 juta") == 15_000_000
    assert parse_idr_int("-250") == 0


def test_parse_campaign_brief_text_and_multimodal():
    fenced_llm_json = """Berikut hasil ekstraksi brief:
```json
{
  "platform": "TernakKlip",
  "title": "Clipper Challenge Brand Kopi",
  "creator_name": "Kopi Nusantara",
  "source_url": "",
  "cpm_idr": "Rp 4.500",
  "total_budget_idr": "20jt",
  "remaining_budget_pct": 80,
  "per_clip_cap_idr": "500rb",
  "competitor_count": 18,
  "deadline_at": null,
  "min_duration_sec": 30,
  "max_duration_sec": 90,
  "required_hashtags": ["kopinusantara", "#ngopipagi", "KopiNusantara"],
  "forbidden_rules": "Dilarang akun kosong",
  "sound_note": "Bebas pilih musik"
}
```"""

    raw_brief = (
        "Garap campaign Kopi Nusantara! Link bahan VOD: https://www.youtube.com/watch?v=dQw4w9WgXcQ "
        "CPM Rp 4.500/1k views, sisa budget 80%."
    )

    with patch(
        "shorts_generator.campaign_engine.create_llm_callable",
        return_value=lambda _prompt: fenced_llm_json,
    ):
        parsed = parse_campaign_brief(raw_text=raw_brief, config={"llm_provider": "openai"})

    assert parsed["platform"] == "ternakklip"
    assert parsed["cpm_idr"] == 4500
    assert parsed["total_budget_idr"] == 20_000_000
    assert parsed["per_clip_cap_idr"] == 500_000
    assert parsed["source_url"] == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    assert parsed["required_hashtags"] == ["#kopinusantara", "#ngopipagi"]
    assert parsed["profit_tier"] == "green"
    assert parsed["profit_score"] >= 70

    tiny_png_b64 = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii")

    with pytest.raises(ValueError, match="Gemini"):
        parse_campaign_brief(raw_text="", image_b64=tiny_png_b64, config={"llm_provider": "openai"})

    with patch(
        "shorts_generator.campaign_engine._call_gemini_multimodal",
        return_value=json.dumps(
            {
                "platform": "motion_klip",
                "title": "Screenshot Brief Gaming",
                "cpm_idr": 5000,
                "remaining_budget_pct": 90,
                "competitor_count": 12,
                "per_clip_cap_idr": 0,
                "required_hashtags": ["#gamingindo"],
            }
        ),
    ):
        vision_parsed = parse_campaign_brief(
            raw_text="", image_b64=tiny_png_b64, config={"llm_provider": "gemini"}
        )
    assert vision_parsed["platform"] == "motion_klip"
    assert vision_parsed["profit_tier"] == "green"


def test_flask_campaign_endpoints_and_session_metadata(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    temp_db = tmp_path / "test_hub.db"
    temp_out = tmp_path / "output"
    temp_out.mkdir()

    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", temp_db)
    monkeypatch.setattr(web_app, "OUTPUT_DIR", temp_out)

    with job_manager._admission_lock:
        job_manager._jobs.clear()
    web_app.jobs.clear()
    web_app.app.config["TESTING"] = True
    client = web_app.app.test_client()

    bad_resp = client.post("/api/campaigns", json={"cpm_idr": 5000})
    assert bad_resp.status_code == 400

    low_resp = client.post(
        "/api/campaigns",
        json={
            "platform": "ayoklip",
            "title": "Campaign Budget Tipis",
            "cpm_idr": 4000,
            "remaining_budget_pct": 8,
        },
    )
    assert low_resp.status_code == 201
    low_camp = low_resp.get_json()["campaign"]
    assert low_camp["profit_tier"] == "red"

    high_resp = client.post(
        "/api/campaigns",
        json={
            "platform": "motion_klip",
            "title": "Campaign Podcast Gacor",
            "source_url": "https://www.youtube.com/watch?v=0tUqIHwHDEc",
            "cpm_idr": 5500,
            "remaining_budget_pct": 90,
            "competitor_count": 15,
            "per_clip_cap_idr": 500_000,
            "required_hashtags": ["podcastgacor"],
        },
    )
    assert high_resp.status_code == 201
    high_camp = high_resp.get_json()["campaign"]
    assert high_camp["profit_tier"] == "green"
    assert high_camp["required_hashtags"] == ["#podcastgacor"]

    list_resp = client.get("/api/campaigns")
    assert list_resp.status_code == 200
    items = list_resp.get_json()["campaigns"]
    assert [c["id"] for c in items] == [high_camp["id"], low_camp["id"]]

    with patch(
        "web_app.parse_campaign_brief",
        return_value={
            "platform": "ternakklip",
            "title": "Parsed Auto Save",
            "cpm_idr": 4800,
            "remaining_budget_pct": 75,
            "profit_score": 85,
            "profit_tier": "green",
            "score_reasons": ["CPM bagus"],
        },
    ):
        parse_resp = client.post(
            "/api/campaigns/parse",
            json={"raw_text": "Brief teks contoh", "save": True},
        )
    assert parse_resp.status_code == 200
    assert parse_resp.get_json()["saved"] is True
    parsed_id = parse_resp.get_json()["campaign"]["id"]

    put_resp = client.put(
        f"/api/campaigns/{high_camp['id']}",
        json={"remaining_budget_pct": 5},
    )
    assert put_resp.status_code == 200
    updated_camp = put_resp.get_json()["campaign"]
    assert updated_camp["profit_tier"] == "red"
    assert updated_camp["profit_score"] <= 25

    del_resp = client.delete(f"/api/campaigns/{parsed_id}")
    assert del_resp.status_code == 200
    assert client.delete(f"/api/campaigns/{parsed_id}").status_code == 404

    def _fake_analyze_shorts(**kwargs):
        out_p = Path(kwargs["out_dir"]) / ANALYSIS_FILENAME
        out_p.write_text(
            json.dumps({"version": 1, "url": kwargs["youtube_url"], "highlights": []}),
            encoding="utf-8",
        )
        return {"mode": "local", "highlights": [], "analysis_file": ANALYSIS_FILENAME}

    with patch("web_app.analyze_shorts", side_effect=_fake_analyze_shorts):
        with patch("threading.Thread") as mock_thread:
            gen_resp = client.post(
                "/api/analyze",
                json={
                    "url": "https://www.youtube.com/watch?v=0tUqIHwHDEc",
                    "mode": "local",
                    "campaign_id": high_camp["id"],
                },
            )
            assert gen_resp.status_code == 200
            job_id = gen_resp.get_json()["job_id"]
            _, thread_kwargs = mock_thread.call_args
            worker_args = mock_thread.call_args.args if mock_thread.call_args.args else ()
            target_fn = thread_kwargs.get("target")
            call_args = thread_kwargs.get("args") or worker_args
            target_fn(*call_args)

    job_ctx = job_manager.get_job(job_id)
    assert job_ctx is not None
    session_dir = temp_out / job_ctx.session_folder
    job_meta = json.loads((session_dir / f"job_{job_id}.json").read_text(encoding="utf-8"))
    analysis_meta = json.loads((session_dir / ANALYSIS_FILENAME).read_text(encoding="utf-8"))
    assert job_meta["campaign_id"] == high_camp["id"]
    assert analysis_meta["campaign_id"] == high_camp["id"]


def test_unknown_budget_neutral_score_and_dynamic_deadline_rescore(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    ref_now = datetime(2026, 11, 25, 12, 0, 0, tzinfo=timezone.utc)

    known_65 = calculate_profitability_score(
        {"cpm_idr": 5000, "remaining_budget_pct": 65, "competitor_count": 20, "per_clip_cap_idr": 500_000},
        now=ref_now,
    )
    unknown = calculate_profitability_score(
        {"cpm_idr": 5000, "remaining_budget_pct": 100, "budget_pct_known": False, "competitor_count": 20, "per_clip_cap_idr": 500_000},
        now=ref_now,
    )
    assert unknown["profit_score"] < known_65["profit_score"]
    assert known_65["profit_score"] - unknown["profit_score"] == 8
    assert any("tidak tercantum" in r.lower() and "+12" in r for r in unknown["score_reasons"])
    assert all("—" not in r for r in unknown["score_reasons"])

    # Legacy SQLite table without budget_pct_known migrates cleanly
    legacy_db = tmp_path / "legacy.db"
    conn = sqlite3.connect(str(legacy_db))
    conn.execute(
        """CREATE TABLE campaigns (
            id TEXT PRIMARY KEY,
            platform TEXT NOT NULL DEFAULT 'lainnya',
            external_id TEXT,
            title TEXT NOT NULL DEFAULT '',
            creator_name TEXT NOT NULL DEFAULT '',
            source_url TEXT NOT NULL DEFAULT '',
            cpm_idr INTEGER NOT NULL DEFAULT 0,
            total_budget_idr INTEGER NOT NULL DEFAULT 0,
            remaining_budget_pct REAL NOT NULL DEFAULT 100.0,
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
        )"""
    )
    conn.commit()
    conn.close()

    clipper_store.init_db(legacy_db)
    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", legacy_db)

    stale_expired = clipper_store.upsert_campaign(
        {
            "platform": "motion_klip",
            "title": "Stale Expired High Score",
            "cpm_idr": 6000,
            "remaining_budget_pct": 95,
            "budget_pct_known": True,
            "deadline_at": (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat(),
            "profit_score": 95,
            "profit_tier": "green",
            "score_reasons": ["Stale cached score"],
        },
        db_path=legacy_db,
    )
    fresh_active = clipper_store.upsert_campaign(
        {
            "platform": "motion_klip",
            "title": "Fresh Active",
            "cpm_idr": 5000,
            "remaining_budget_pct": 85,
            "budget_pct_known": True,
            "competitor_count": 15,
            "profit_score": 80,
            "profit_tier": "green",
        },
        db_path=legacy_db,
    )

    web_app.app.config["TESTING"] = True
    client = web_app.app.test_client()
    resp = client.get("/api/campaigns")
    assert resp.status_code == 200
    items = resp.get_json()["campaigns"]
    assert [c["id"] for c in items] == [fresh_active["id"], stale_expired["id"]]
    assert items[1]["profit_tier"] == "red"
    assert items[1]["profit_score"] <= 20
    assert any("berakhir" in r.lower() for r in items[1]["score_reasons"])


def test_campaign_brief_guides_highlights_and_publish_stats(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    from shorts_generator.highlights import get_highlights

    prompts_seen: list[str] = []

    def fake_llm(prompt: str) -> str:
        prompts_seen.append(prompt)
        if "Analyze this video transcript sample" in prompt:
            return json.dumps({"content_type": "podcast", "density": "high"})
        return json.dumps({
            "highlights": [
                {
                    "title": "Terlalu Panjang Tapi Skor Tinggi",
                    "start_time": 0.0,
                    "end_time": 95.0,
                    "score": 96,
                    "hook_sentence": "Ini panjang banget",
                    "virality_reason": "Skor tinggi tapi over duration",
                },
                {
                    "title": "Pas Durasi Brief",
                    "start_time": 100.0,
                    "end_time": 145.0,
                    "score": 82,
                    "hook_sentence": "Hook pas",
                    "virality_reason": "Masuk rentang 30-60 detik",
                },
            ]
        })

    transcript = {
        "duration": 180.0,
        "segments": [
            {"start": 0.0, "end": 40.0, "text": "Segmen satu"},
            {"start": 100.0, "end": 145.0, "text": "Segmen dua"},
        ],
    }
    brief = {
        "title": "Podcast Fintech",
        "min_duration_sec": 30,
        "max_duration_sec": 60,
        "forbidden_rules": "Dilarang bahas judol",
    }

    res = get_highlights(transcript, num_clips=2, llm_fn=fake_llm, campaign_brief=brief)
    hl = res["highlights"]
    assert len(hl) == 2
    # Compliant candidate is prioritized above non-compliant despite lower raw score
    assert hl[0]["title"] == "Pas Durasi Brief"
    assert "brief_duration_warning" not in hl[0]
    assert hl[1]["title"] == "Terlalu Panjang Tapi Skor Tinggi"
    assert "brief_duration_warning" in hl[1]
    assert any("30 and 60 seconds" in p and "Dilarang bahas judol" in p for p in prompts_seen)

    # Zero compliant candidates fallback still returns candidates with warnings
    strict_res = get_highlights(
        transcript,
        num_clips=1,
        llm_fn=fake_llm,
        campaign_brief={"min_duration_sec": 10, "max_duration_sec": 20},
    )
    assert len(strict_res["highlights"]) == 2
    assert all("brief_duration_warning" in h for h in strict_res["highlights"])

    # publish_stats aggregation on GET /api/campaigns
    db_file = tmp_path / "stats.db"
    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", db_file)
    camp = clipper_store.upsert_campaign(
        {"platform": "motion_klip", "title": "Campaign Tracked", "cpm_idr": 5000, "remaining_budget_pct": 80},
        db_path=db_file,
    )
    clipper_store.upsert_publish_record(
        {"session_folder": "sess_1", "clip_index": 1, "platform": "tiktok", "campaign_id": camp["id"], "publish_status": "draft"},
        db_path=db_file,
    )
    clipper_store.upsert_publish_record(
        {"session_folder": "sess_1", "clip_index": 2, "platform": "instagram", "campaign_id": camp["id"], "publish_status": "published"},
        db_path=db_file,
    )

    web_app.app.config["TESTING"] = True
    client = web_app.app.test_client()
    resp = client.get("/api/campaigns")
    assert resp.status_code == 200
    fetched = resp.get_json()["campaigns"][0]
    assert fetched["publish_stats"] == {"total": 2, "draft": 1, "queued": 0, "published": 1, "failed": 0}


def test_burn_rate_snapshot_and_kill_switch(tmp_path: Path):
    db_file = tmp_path / "burn.db"
    created = clipper_store.upsert_campaign(
        {
            "platform": "motion_klip",
            "external_id": "burn-01",
            "title": "High Burn Campaign",
            "cpm_idr": 6000,
            "per_clip_cap_idr": 300_000,
            "remaining_budget_pct": 80.0,
            "budget_pct_known": True,
            "competitor_count": 12,
        },
        db_path=db_file,
    )
    assert created["prev_budget_pct"] is None

    # Update remaining_budget_pct -> shifts old 80% into prev_budget_pct
    updated = clipper_store.update_campaign(
        created["id"],
        {"remaining_budget_pct": 40.0},
        db_path=db_file,
    )
    assert updated is not None
    assert updated["prev_budget_pct"] == 80.0
    assert updated["prev_budget_at"] is not None

    # Immediate update (< 15 min) must NOT trigger noisy burn rate
    immediate_score = calculate_profitability_score(updated)
    assert immediate_score["burn_rate_pct_per_hour"] is None
    assert immediate_score["views_to_cap"] == 50_000

    # Simulate 2 hours elapsed: 80% -> 40% = 20%/hr -> 2.0h left -> red kill-switch
    two_hours_ago = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    fast_burn = calculate_profitability_score({
        **updated,
        "prev_budget_at": two_hours_ago,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    })
    assert fast_burn["burn_rate_pct_per_hour"] == pytest.approx(20.0, abs=0.2)
    assert fast_burn["estimated_hours_to_empty"] == pytest.approx(2.0, abs=0.2)
    assert fast_burn["profit_tier"] == "red"
    assert fast_burn["profit_score"] <= 30
    assert any("burn rate" in r.lower() for r in fast_burn["score_reasons"])


def test_campaign_submissions_crud_roi_and_cascade(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "submissions.db"
    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", db_file)

    camp = clipper_store.upsert_campaign(
        {
            "platform": "ternakklip",
            "title": "Podcast Tech ROI",
            "cpm_idr": 5000,
            "per_clip_cap_idr": 200_000,
            "remaining_budget_pct": 90.0,
        },
        db_path=db_file,
    )

    web_app.app.config["TESTING"] = True
    client = web_app.app.test_client()

    # Invalid URL rejected
    bad_url = client.post(
        f"/api/campaigns/{camp['id']}/submissions",
        json={"platform": "tiktok", "post_url": "ftp://invalid.test/video"},
    )
    assert bad_url.status_code == 400

    # Create submission with 30,000 views -> 30 * 5000 = Rp 150.000
    created_res = client.post(
        f"/api/campaigns/{camp['id']}/submissions",
        json={
            "platform": "tiktok",
            "post_url": "https://www.tiktok.com/@rom/video/123",
            "clip_title": "Hook #1",
            "views_count": 30_000,
        },
    )
    assert created_res.status_code == 201
    sub = created_res.get_json()["submission"]
    assert sub["payout_idr"] == 150_000
    assert created_res.get_json()["campaign"]["submission_stats"]["estimated_payout_idr"] == 150_000

    # Update views to 60,000 -> capped at per_clip_cap_idr (Rp 200.000) & mark paid
    upd_res = client.put(
        f"/api/submissions/{sub['id']}",
        json={"views_count": 60_000, "payout_status": "paid"},
    )
    assert upd_res.status_code == 200
    upd_body = upd_res.get_json()
    assert upd_body["submission"]["payout_idr"] == 200_000
    assert upd_body["campaign"]["submission_stats"]["paid_idr"] == 200_000
    assert upd_body["campaign"]["submission_stats"]["total_views"] == 60_000

    # List submissions
    list_res = client.get(f"/api/campaigns/{camp['id']}/submissions")
    assert list_res.status_code == 200
    assert list_res.get_json()["total"] == 1

    # Delete campaign cascades submissions
    del_camp = client.delete(f"/api/campaigns/{camp['id']}")
    assert del_camp.status_code == 200
    assert clipper_store.list_campaign_submissions(camp["id"], db_path=db_file) == []
