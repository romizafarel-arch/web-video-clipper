"""Focused unit tests for AI Motion Director theme selection, validation, and fallback."""
from __future__ import annotations

import json

from shorts_generator.motion_director import (
    VALID_THEMES,
    _clean_short,
    find_hook_mask_window,
    generate_hybrid_motion_spec,
    recommend_theme,
    validate_and_clamp_spec,
)


def test_clean_short_breaks_on_word_boundary():
    out = _clean_short("BISEXUAL, AND TRANSGENDER ALLIANCE", 28)
    assert out == "BISEXUAL, AND TRANSGENDER…"
    assert len(out) <= 28


def test_recommend_theme_matches_content_context():
    assert recommend_theme("Kalau kita gak punya uang dan saldo dompet kosong Rp 0") == "olive_finance"
    assert recommend_theme("Bayangin lu jatuh luka terus infeksi gak sembuh-sembuh") == "slate_crimson"
    assert recommend_theme("Model AI dan algoritma database sistem SaaS ini bikin coding cepat") == "midnight_tech"
    assert recommend_theme("Cerita hidup keluarga dan relasi butuh waktu dan sabar") == "warm_editorial"
    # Neutral transcript falls back to footage lighting harmony
    assert recommend_theme("halo semuanya hari ini kita mulai", footage_tone="warm_indoor") == "warm_editorial"
    assert recommend_theme("halo semuanya hari ini kita mulai", footage_tone="cool_slate") == "slate_crimson"


def test_generate_spec_uses_llm_and_clamps_invalid_bounds():
    sample_words = [
        {"word": "Bayangin", "startMs": 0, "endMs": 300},
        {"word": "luka", "startMs": 1400, "endMs": 1900},
        {"word": "infeksi", "startMs": 2700, "endMs": 3400},
        {"word": "ditambel", "startMs": 6800, "endMs": 7400},
        {"word": "parah", "startMs": 12700, "endMs": 13300},
        {"word": "baik-baik", "startMs": 17300, "endMs": 18500},
    ]

    def fake_llm(_prompt: str) -> str:
        return json.dumps({
            "theme": "nonexistent_theme",
            "scenes": [
                {
                    "kind": "talking_head",
                    "id": "s1",
                    "startMs": -200,
                    "endMs": 4200,
                    "behindHeadTitle": {"eyebrow": "ANALOGI", "title": "LUKA"},
                    "captions": [{"id": "c1", "startMs": 0, "endMs": 3500, "leadText": "LUKA", "highlightText": "INFEKSI", "highlightStyle": "pill"}],
                },
                {
                    "kind": "explainer",
                    "id": "s2",
                    "startMs": 4000,  # overlaps s1 intentionally -> validator must stitch cleanly
                    "endMs": 15000,
                    "payload": {
                        "archetype": "surface_vs_depth",
                        "headerPrefix": "AKIBATNYA",
                        "headerHighlight": "DI DALAM",
                        "tags": [{"text": "PARAH", "appearMs": 12700, "tone": "danger"}],
                        "surfaceLabel": "LUAR",
                        "surfaceTitle": "TERTUTUP",
                        "depthLabel": "INFEKSI",
                        "metricFrom": 15,
                        "metricTo": 100,
                        "calloutLabel": "KONDISI",
                        "calloutStages": [{"appearMs": 12700, "highlight": "MAKIN PARAH", "tone": "danger"}],
                    },
                },
                {
                    "kind": "talking_head",
                    "id": "s3",
                    "startMs": 15000,
                    "endMs": 25000,  # exceeds duration -> validator must clamp to 19500
                    "captions": [{"id": "c2", "startMs": 17300, "endMs": 19300, "leadText": "KELIATAN", "highlightText": "BAIK AJA", "highlightStyle": "solid_pill"}],
                },
            ],
        })

    spec, source = generate_hybrid_motion_spec(
        sample_words,
        video_src="short_01.mp4",
        duration_sec=19.5,
        llm_fn=fake_llm,
    )
    assert source == "ai_director"
    assert spec["version"] == 2
    assert spec["theme"] == "slate_crimson"
    assert len(spec["scenes"]) == 3
    assert spec["scenes"][0]["startMs"] == 0
    assert spec["scenes"][1]["startMs"] == spec["scenes"][0]["endMs"]  # overlap stitched
    assert spec["scenes"][-1]["endMs"] == 19500
    assert find_hook_mask_window(spec) == (0.0, 4.35)


def test_generate_spec_falls_back_gracefully_on_llm_error():
    words = [
        {"word": "Uang", "startMs": 0, "endMs": 400},
        {"word": "dompet", "startMs": 1200, "endMs": 1700},
        {"word": "kosong", "startMs": 5000, "endMs": 5600},
        {"word": "pusing", "startMs": 9500, "endMs": 10200},
    ]

    def failing_llm(_prompt: str) -> str:
        raise RuntimeError("network timeout")

    spec, source = generate_hybrid_motion_spec(
        words,
        video_src="demo.mp4",
        duration_sec=12.0,
        llm_fn=failing_llm,
    )
    assert source == "heuristic_fallback"
    assert spec["theme"] == "olive_finance"
    assert spec["theme"] in VALID_THEMES
    assert len(spec["scenes"]) == 3
    assert spec["scenes"][0]["kind"] == "talking_head"
    assert spec["scenes"][1]["kind"] == "explainer"
    assert spec["scenes"][2]["kind"] == "talking_head"


def _make_fake_session(tmp_path, monkeypatch):
    import web_app

    monkeypatch.setattr(web_app, "OUTPUT_DIR", tmp_path)
    sess_dir = tmp_path / "sess_motion_test"
    sess_dir.mkdir(parents=True, exist_ok=True)
    clip_mp4 = sess_dir / "short_01.mp4"
    clip_mp4.write_bytes(b"ORIGINAL_MP4_BYTES_123456")
    job_data = {
        "result": {
            "shorts": [
                {
                    "clip_index": 1,
                    "filename": "short_01.mp4",
                    "aspect_ratio": "9:16",
                    "start_time": 0.0,
                    "end_time": 12.0,
                    "web_url": "/output/sess_motion_test/short_01.mp4",
                }
            ]
        }
    }
    (sess_dir / "job_001.json").write_text(json.dumps(job_data), encoding="utf-8")
    return web_app, sess_dir, clip_mp4


def test_motion_mask_cache_invalidation_and_exact_start_sec(tmp_path, monkeypatch):
    web_app, sess_dir, clip_mp4 = _make_fake_session(tmp_path, monkeypatch)
    motion_dir = sess_dir / "_motion"
    motion_dir.mkdir(parents=True, exist_ok=True)

    mask_file = motion_dir / "short_01_hook_fg.webm"
    mask_file.write_bytes(b"WEBM_ALPHA_DATA")
    # Missing meta -> invalid
    assert web_app._get_valid_hook_mask(clip_mp4, motion_dir, "short_01", (1.25, 5.4)) == (None, None)

    # Matching meta with non-zero start_sec -> valid and returns exact 1.25 (not hardcoded 0)
    web_app._write_hook_mask_meta(clip_mp4, motion_dir, "short_01", 1.25, 5.4)
    found_path, found_start = web_app._get_valid_hook_mask(clip_mp4, motion_dir, "short_01", (1.25, 5.4))
    assert found_path == mask_file
    assert found_start == 1.25

    # Different hook window -> invalidated
    assert web_app._get_valid_hook_mask(clip_mp4, motion_dir, "short_01", (0.0, 4.0)) == (None, None)

    # Re-trimmed clip (different size) -> invalidated
    clip_mp4.write_bytes(b"RETRIMMED_CLIP_WITH_DIFFERENT_SIZE_99999999")
    assert web_app._get_valid_hook_mask(clip_mp4, motion_dir, "short_01", (1.25, 5.4)) == (None, None)


def test_motion_state_concurrency_cancel_and_promote_revert(tmp_path, monkeypatch):
    web_app, sess_dir, clip_mp4 = _make_fake_session(tmp_path, monkeypatch)
    monkeypatch.setattr(web_app, "_probe_video_meta", lambda _p: (12.0, 30))
    monkeypatch.setattr(web_app, "verify_rendered_video", lambda _p, **_kw: None)

    motion_dir = sess_dir / "_motion"
    motion_dir.mkdir(parents=True, exist_ok=True)
    # Seed saved spec with non-zero hook start (1.5s..5.0s) + matching hook mask
    saved_spec = {
        "version": 2,
        "videoSrc": "/old/path.mp4",
        "aspectRatio": "9:16",
        "fps": 30,
        "durationInFrames": 360,
        "theme": "slate_crimson",
        "hideTalkingCaptions": True,
        "scenes": [
            {
                "kind": "talking_head",
                "id": "s0",
                "startMs": 0,
                "endMs": 1500,
                "captions": [],
            },
            {
                "kind": "talking_head",
                "id": "s1",
                "startMs": 1500,
                "endMs": 5000,
                "behindHeadTitle": {"eyebrow": "HOOK", "title": "TEST"},
                "captions": [],
            },
            {
                "kind": "talking_head",
                "id": "s2",
                "startMs": 5000,
                "endMs": 12000,
                "captions": [],
            },
        ],
    }
    web_app._save_motion_spec_snapshot(motion_dir, "short_01", saved_spec)
    (motion_dir / "short_01_hook_fg.webm").write_bytes(b"WEBM_ALPHA")
    web_app._write_hook_mask_meta(clip_mp4, motion_dir, "short_01", 1.5, 5.15)
    motion_mp4 = sess_dir / "short_01_motion.mp4"
    motion_mp4.write_bytes(b"MOTION_RENDERED_MP4_BYTES")

    client = web_app.app.test_client()

    # 1. State endpoint restores saved spec with exact non-zero mask start & rendered output
    st_res = client.get("/api/clips/motion/state?session_folder=sess_motion_test&clip_index=1")
    assert st_res.status_code == 200
    st_data = st_res.get_json()
    assert st_data["spec"]["foregroundMaskStartSec"] == 1.5
    assert st_data["spec"]["hideTalkingCaptions"] is True
    assert st_data["spec"]["videoSrc"].startswith("/output/sess_motion_test/short_01.mp4")
    assert st_data["rendered_output"]["filename"] == "short_01_motion.mp4"
    assert st_data["is_promoted"] is False

    # 2. Concurrency guard rejects second render with 409 and cancel flips status to cancelled
    import threading
    with web_app._MOTION_RENDER_LOCK:
        web_app._MOTION_RENDER_JOBS.clear()
        web_app._MOTION_CANCEL_FLAGS.clear()
        web_app._MOTION_CANCEL_FLAGS["motion_busy1"] = threading.Event()
        web_app._MOTION_RENDER_JOBS["motion_busy1"] = {
            "job_id": "motion_busy1",
            "session_folder": "sess_motion_test",
            "clip_index": 1,
            "status": "running",
            "stage": "Rendering...",
            "progress": 40,
            "quality": "fast",
            "output_url": None,
            "filename": None,
            "size_bytes": None,
            "hook_mask_url": None,
            "hook_mask_start_sec": None,
            "error": None,
        }

    try:
        dup_res = client.post(
            "/api/clips/motion/render",
            json={"session_folder": "sess_motion_test", "clip_index": 1, "spec": saved_spec},
        )
        assert dup_res.status_code == 409
        assert dup_res.get_json()["active_job_id"] == "motion_busy1"

        cancel_res = client.post("/api/clips/motion/jobs/motion_busy1/cancel")
        assert cancel_res.status_code == 200
        assert cancel_res.get_json()["status"] == "cancelled"
        assert web_app._MOTION_CANCEL_FLAGS["motion_busy1"].is_set()
    finally:
        with web_app._MOTION_RENDER_LOCK:
            web_app._MOTION_RENDER_JOBS.clear()
            web_app._MOTION_CANCEL_FLAGS.clear()

    # 3. Promote atomically replaces short_01.mp4, keeps clean base backup, updates job JSON
    prom_res = client.post(
        "/api/clips/motion/promote",
        json={"session_folder": "sess_motion_test", "clip_index": 1, "revert": False},
    )
    assert prom_res.status_code == 200
    prom_data = prom_res.get_json()
    assert prom_data["is_promoted"] is True
    assert prom_data["can_revert"] is True
    assert "/_motion/base/short_01.mp4" in prom_data["motion_source_url"]
    assert clip_mp4.read_bytes() == b"MOTION_RENDERED_MP4_BYTES"
    assert (motion_dir / "base" / "short_01.mp4").read_bytes() == b"ORIGINAL_MP4_BYTES_123456"

    updated_job = json.loads((sess_dir / "job_001.json").read_text(encoding="utf-8"))
    assert updated_job["result"]["shorts"][0]["motion_promoted"] is True
    assert prom_data["rev_id"] in updated_job["result"]["shorts"][0]["web_url"]

    # After promote, state uses clean base backup as videoSrc (never double-composites!)
    st_after = client.get("/api/clips/motion/state?session_folder=sess_motion_test&clip_index=1").get_json()
    assert st_after["is_promoted"] is True
    assert "/_motion/base/short_01.mp4" in st_after["spec"]["videoSrc"]

    # 4. Revert restores original clip cleanly and removes base backup
    rev_res = client.post(
        "/api/clips/motion/promote",
        json={"session_folder": "sess_motion_test", "clip_index": 1, "revert": True},
    )
    assert rev_res.status_code == 200
    rev_data = rev_res.get_json()
    assert rev_data["is_promoted"] is False
    assert rev_data["can_revert"] is False
    assert "/output/sess_motion_test/short_01.mp4" in rev_data["motion_source_url"]
    assert clip_mp4.read_bytes() == b"ORIGINAL_MP4_BYTES_123456"
    assert not (motion_dir / "base" / "short_01.mp4").exists()

    # 5. Re-saving spec newer than rendered MP4 marks rendered_output as stale
    import os
    spec_path = motion_dir / "short_01_motion_spec.json"
    future_ns = motion_mp4.stat().st_mtime_ns + 5_000_000_000
    os.utime(spec_path, ns=(future_ns, future_ns))
    st_stale = client.get("/api/clips/motion/state?session_folder=sess_motion_test&clip_index=1").get_json()
    assert st_stale["rendered_output"]["is_stale"] is True
