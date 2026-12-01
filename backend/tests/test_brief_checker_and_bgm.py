import io
import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import web_app
from shorts_generator import clipper_store
from shorts_generator.brief_checker import (
    audit_clip_for_publish,
    has_mp4_faststart,
    probe_video_metadata,
)
from shorts_generator.pipeline import ANALYSIS_FILENAME
from shorts_generator.sfx_manager import mix_bgm_to_video


def _run_ffmpeg(args: list[str]) -> None:
    res = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], capture_output=True, text=True, check=False)
    assert res.returncode == 0, f"ffmpeg failed: {res.stderr}"


def _make_clean_vertical_clip(path: Path, duration: float = 3.0) -> Path:
    _run_ffmpeg([
        "-f", "lavfi", "-i", f"color=c=black:s=360x640:r=24:d={duration}",
        "-f", "lavfi", "-i", f"sine=frequency=440:sample_rate=44100:duration={duration}",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k",
        "-movflags", "+faststart",
        str(path),
    ])
    return path


def _make_dead_air_clip(path: Path, silence_sec: float = 1.8, tone_sec: float = 1.4) -> Path:
    total = silence_sec + tone_sec
    _run_ffmpeg([
        "-f", "lavfi", "-i", f"color=c=black:s=360x640:r=24:d={total}",
        "-f", "lavfi", "-i", f"anullsrc=r=44100:cl=mono:d={silence_sec}",
        "-f", "lavfi", "-i", f"sine=frequency=440:sample_rate=44100:duration={tone_sec}",
        "-filter_complex", "[1:a][2:a]concat=n=2:v=0:a=1[aout]",
        "-map", "0:v:0", "-map", "[aout]",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k",
        "-movflags", "+faststart",
        str(path),
    ])
    return path


def _make_bgm_wav(path: Path, duration: float = 1.0) -> Path:
    _run_ffmpeg([
        "-f", "lavfi", "-i", f"sine=frequency=220:sample_rate=44100:duration={duration}",
        "-c:a", "pcm_s16le",
        str(path),
    ])
    return path


def test_mix_bgm_to_video_preserves_video_stream_and_faststart(tmp_path: Path):
    src = _make_clean_vertical_clip(tmp_path / "src.mp4", duration=3.0)
    bgm = _make_bgm_wav(tmp_path / "bgm.wav", duration=1.0)
    out = tmp_path / "mixed.mp4"

    before = probe_video_metadata(src)
    result_path = mix_bgm_to_video(str(src), str(out), str(bgm), bgm_volume=0.18)
    assert Path(result_path) == out.resolve()

    after = probe_video_metadata(out)
    assert after["video_codec"] == "h264"
    assert after["audio_codec"] == "aac"
    assert after["width"] == before["width"] == 360
    assert after["height"] == before["height"] == 640
    assert abs(after["duration_sec"] - before["duration_sec"]) <= 0.25
    assert after["faststart"] is True
    assert has_mp4_faststart(out) is True

    # In-place mixing should replace atomically without breaking faststart or codec.
    in_place = _make_clean_vertical_clip(tmp_path / "inplace.mp4", duration=2.5)
    mix_bgm_to_video(str(in_place), str(in_place), str(bgm), bgm_volume=0.2)
    in_place_meta = probe_video_metadata(in_place)
    assert in_place_meta["video_codec"] == "h264"
    assert in_place_meta["audio_codec"] == "aac"
    assert in_place_meta["faststart"] is True


def test_brief_checker_deterministic_dead_air_duration_and_hashtags(tmp_path: Path):
    dead_clip = _make_dead_air_clip(tmp_path / "dead.mp4", silence_sec=1.8, tone_sec=1.4)
    strict_campaign = {
        "title": "Campaign Podcast Malam",
        "min_duration_sec": 15,
        "max_duration_sec": 60,
        "required_hashtags": ["#motionklip", "#podcast"],
    }

    blocked = audit_clip_for_publish(
        video_path=dead_clip,
        campaign=strict_campaign,
        caption="Cuplikan keren tanpa tag",
        hashtags=[],
        run_ai=False,
    )
    checks_by_id = {c["id"]: c for c in blocked["checks"]}
    assert blocked["metadata"]["intro_dead_air_sec"] > 1.2
    assert checks_by_id["intro_dead_air"]["status"] == "fail"
    assert checks_by_id["duration"]["status"] == "fail"
    assert checks_by_id["required_hashtags"]["status"] == "fail"
    assert blocked["missing_hashtags"] == ["#motionklip", "#podcast"]
    assert blocked["readiness"] == "blocked"

    clean_clip = _make_clean_vertical_clip(tmp_path / "clean.mp4", duration=3.0)
    ok_campaign = {
        "title": "Campaign Cepat",
        "min_duration_sec": 2,
        "max_duration_sec": 10,
        "required_hashtags": ["#motionklip"],
    }
    ready = audit_clip_for_publish(
        video_path=clean_clip,
        campaign=ok_campaign,
        caption="Jangan skip bagian ini #MotionKlip",
        hashtags=[],
        run_ai=False,
    )
    ready_checks = {c["id"]: c for c in ready["checks"]}
    assert ready_checks["intro_dead_air"]["status"] == "pass"
    assert ready_checks["duration"]["status"] == "pass"
    assert ready_checks["required_hashtags"]["status"] == "pass"
    assert ready_checks["codec_faststart"]["status"] == "pass"
    assert ready_checks["aspect_ratio"]["status"] == "pass"
    assert ready["readiness"] == "ready"
    assert ready["score"] == 100


def test_brief_checker_ai_audit_and_graceful_fallback(tmp_path: Path):
    clean_clip = _make_clean_vertical_clip(tmp_path / "ai_clip.mp4", duration=3.0)
    vtt = tmp_path / "ai_clip.vtt"
    vtt.write_text(
        "WEBVTT\n\n00:00:00.000 --> 00:00:02.400\nTernyata 90 persen pemula salah di langkah pertama!\n",
        encoding="utf-8",
    )

    mock_json = """```json
    {
      "hook_score": 86,
      "hook_verdict": "kuat",
      "hook_feedback": "Angka 90 persen langsung memicu rasa penasaran di 2 detik awal.",
      "brief_compliance": "patuh",
      "brief_notes": ["Tidak melanggar aturan campaign."],
      "caption_suggestions": [
        "Baru tahu ternyata 90% pemula kejebak di step ini",
        "Cek dulu langkah 1 sebelum mulai biar ga rugi",
        "Setuju atau nggak sama poin ini? Tulis di komentar"
      ]
    }
    ```"""

    res = audit_clip_for_publish(
        video_path=clean_clip,
        vtt_path=vtt,
        campaign={"title": "Test", "min_duration_sec": 2, "max_duration_sec": 10, "required_hashtags": []},
        run_ai=True,
        llm_callable=lambda _prompt: mock_json,
    )
    assert res["ai_used"] is True
    assert res["ai_error"] is None
    assert res["hook_audit"]["score"] == 86
    assert res["hook_audit"]["verdict"] == "kuat"
    assert "90 persen" in res["hook_audit"]["first_3s_text"]
    assert len(res["caption_suggestions"]) == 3

    def _boom(_prompt: str) -> str:
        raise RuntimeError("API key belum diisi")

    fallback = audit_clip_for_publish(
        video_path=clean_clip,
        vtt_path=vtt,
        run_ai=True,
        llm_callable=_boom,
    )
    assert fallback["ai_used"] is False
    assert "API key" in (fallback["ai_error"] or "")
    assert len(fallback["checks"]) >= 4


def test_web_app_audit_bgm_and_publish_draft_endpoints(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "clipper_hub.db"
    out_dir = tmp_path / "output"
    bgm_dir = tmp_path / "bgm"
    session_dir = out_dir / "sess_demo_01"
    session_dir.mkdir(parents=True, exist_ok=True)
    bgm_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(clipper_store, "DEFAULT_DB_PATH", db_file)
    monkeypatch.setattr(web_app, "OUTPUT_DIR", out_dir)
    monkeypatch.setattr(web_app, "BGM_DIR", bgm_dir)
    clipper_store.init_db(db_file)

    campaign = clipper_store.upsert_campaign({
        "platform": "motion_klip",
        "title": "Podcast Teknologi Ep 9",
        "cpm_idr": 4000,
        "remaining_budget_pct": 80,
        "min_duration_sec": 2,
        "max_duration_sec": 20,
        "required_hashtags": ["#motionklip", "#techid"],
        "profit_score": 85,
        "profit_tier": "green",
    })

    clip_path = _make_clean_vertical_clip(session_dir / "short_01.mp4", duration=3.0)
    (session_dir / "short_01.vtt").write_text(
        "WEBVTT\n\n00:00:00.100 --> 00:00:02.500\nIni rahasia setup studio murah.\n",
        encoding="utf-8",
    )
    (session_dir / ANALYSIS_FILENAME).write_text(
        json.dumps({"campaign_id": campaign["id"], "highlights": []}),
        encoding="utf-8",
    )

    bgm_sample = _make_bgm_wav(tmp_path / "sample_bgm.wav", duration=1.0)
    client = web_app.app.test_client()

    # 1. GET publish draft auto-links session campaign and prefills required hashtags.
    get_res = client.get("/api/publish-drafts/sess_demo_01/1")
    assert get_res.status_code == 200
    body = get_res.get_json()
    assert body["campaign"]["id"] == campaign["id"]
    assert body["draft"]["hashtags"] == ["#motionklip", "#techid"]

    # 2. PUT publish draft persists changes.
    put_res = client.put(
        "/api/publish-drafts/sess_demo_01/1",
        json={
            "campaign_id": campaign["id"],
            "platform": "tiktok",
            "caption": "Setup murah tapi hasil tajam",
            "hashtags": ["#motionklip", "#techid", "#fyp"],
        },
    )
    assert put_res.status_code == 200
    assert put_res.get_json()["draft"]["caption"] == "Setup murah tapi hasil tajam"

    # 3. POST /api/clips/audit with mocked LLM.
    mock_reply = json.dumps({
        "hook_score": 78,
        "hook_verdict": "kuat",
        "hook_feedback": "Langsung masuk topik tanpa intro panjang.",
        "brief_compliance": "patuh",
        "brief_notes": [],
        "caption_suggestions": ["Setup studio murah meriah", "Cek alat ini dulu", "Cocok buat pemula"],
    })
    with patch("shorts_generator.brief_checker.create_llm_callable", return_value=lambda _p: mock_reply):
        audit_res = client.post(
            "/api/clips/audit",
            json={
                "session_folder": "sess_demo_01",
                "clip_index": 1,
                "caption": "Setup murah tapi hasil tajam",
                "hashtags": ["#motionklip", "#techid"],
                "run_ai": True,
            },
        )
    assert audit_res.status_code == 200
    audit_body = audit_res.get_json()
    assert audit_body["audit"]["readiness"] == "ready"
    assert audit_body["audit"]["hook_audit"]["score"] == 78

    # 4. BGM upload -> list -> mix -> ffprobe verify -> remove BGM -> delete BGM.
    upload_res = client.post(
        "/api/bgm/upload",
        data={"bgm_file": (io.BytesIO(bgm_sample.read_bytes()), "lofi_beat.wav")},
        content_type="multipart/form-data",
    )
    assert upload_res.status_code == 201
    uploaded_filename = upload_res.get_json()["track"]["filename"]

    list_res = client.get("/api/bgm")
    assert list_res.status_code == 200
    assert any(t["filename"] == uploaded_filename for t in list_res.get_json()["tracks"])

    mix_res = client.post(
        "/api/clips/mix-bgm",
        json={
            "session_folder": "sess_demo_01",
            "clip_index": 1,
            "bgm_filename": uploaded_filename,
            "bgm_volume": 0.2,
        },
    )
    assert mix_res.status_code == 200
    mix_body = mix_res.get_json()
    assert mix_body["success"] is True
    assert mix_body["bgm_filename"] == uploaded_filename
    assert (session_dir / ".nobgm_short_01.mp4").is_file()

    probed = probe_video_metadata(clip_path)
    assert probed["video_codec"] == "h264"
    assert probed["audio_codec"] == "aac"
    assert probed["faststart"] is True

    # Restore voice-only clip by clearing bgm_filename.
    restore_res = client.post(
        "/api/clips/mix-bgm",
        json={"session_folder": "sess_demo_01", "clip_index": 1, "bgm_filename": None},
    )
    assert restore_res.status_code == 200
    assert restore_res.get_json()["bgm_filename"] is None
    assert not (session_dir / ".nobgm_short_01.mp4").exists()

    del_res = client.delete(f"/api/bgm/{uploaded_filename}")
    assert del_res.status_code == 200

    # 5. Path traversal guard.
    bad_res = client.post(
        "/api/clips/mix-bgm",
        json={"session_folder": "../outside", "clip_index": 1, "bgm_filename": "x.mp3"},
    )
    assert bad_res.status_code == 400


def test_visual_watermark_brief_audit(tmp_path: Path):
    clip = _make_clean_vertical_clip(tmp_path / "wm_check.mp4", duration=8.0)
    seen_bytes: list[bytes] = []

    def fake_visual_fail(_prompt: str, img_bytes: bytes, mime: str) -> str:
        seen_bytes.append(img_bytes)
        assert mime == "image/png"
        assert img_bytes.startswith(b"\x89PNG")
        return json.dumps({
            "status": "fail",
            "detail": "Watermark logo brand tidak terlihat di frame.",
        })

    campaign_wm = {
        "title": "Campaign Wajib Watermark",
        "forbidden_rules": "Wajib cantumkan watermark logo brand di pojok kanan atas.",
        "required_hashtags": ["#brand"],
    }
    res_fail = audit_clip_for_publish(
        video_path=clip,
        campaign=campaign_wm,
        caption="Test",
        hashtags=["#brand"],
        run_ai=True,
        llm_callable=lambda _p: json.dumps({
            "hook_score": 80,
            "hook_verdict": "kuat",
            "hook_feedback": "Bagus.",
            "brief_compliance": "patuh",
            "brief_notes": [],
            "caption_suggestions": [],
        }),
        visual_llm_callable=fake_visual_fail,
    )
    assert len(seen_bytes) == 1
    visual_checks = [c for c in res_fail["checks"] if c["id"] == "visual_brief"]
    assert len(visual_checks) == 1
    assert visual_checks[0]["status"] == "fail"
    assert res_fail["readiness"] == "blocked"

    # When visual check passes, readiness is ready
    res_pass = audit_clip_for_publish(
        video_path=clip,
        campaign=campaign_wm,
        caption="Test",
        hashtags=["#brand"],
        run_ai=True,
        llm_callable=lambda _p: json.dumps({
            "hook_score": 80,
            "hook_verdict": "kuat",
            "hook_feedback": "Bagus.",
            "brief_compliance": "patuh",
            "brief_notes": [],
            "caption_suggestions": [],
        }),
        visual_llm_callable=lambda _p, _b, _m: json.dumps({
            "status": "pass",
            "detail": "Watermark terlihat jelas di pojok atas.",
        }),
    )
    assert res_pass["readiness"] == "ready"
