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
