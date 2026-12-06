"""Prepare depth-masked foreground alpha video (VP9 yuva420p) and per-frame audio RMS energy.

Outputs:
  1. <out_dir>/<stem>_fg.webm       - Transparent foreground person cutout for Text-Behind-Person
  2. <out_dir>/<stem>_audio.json    - Per-frame normalized 0..1 audio RMS envelope for audio-reactive FX
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np

MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/"
    "image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite"
)
DEFAULT_MODEL_PATH = (
    Path(__file__).resolve().parents[1] / "assets" / "models" / "selfie_segmenter.tflite"
)


def ensure_model(model_path: Path) -> Path:
    if model_path.is_file() and model_path.stat().st_size > 10_000:
        return model_path
    model_path.parent.mkdir(parents=True, exist_ok=True)
    print(f"[mask] Downloading MediaPipe selfie_segmenter.tflite -> {model_path}", flush=True)
    urllib.request.urlretrieve(MODEL_URL, str(model_path))
    return model_path


def extract_audio_energy(video_path: Path, fps: float, total_frames: int) -> list[float]:
    sample_rate = 16000
    cmd = [
        "ffmpeg",
        "-v", "error",
        "-i", str(video_path),
        "-ac", "1",
        "-ar", str(sample_rate),
        "-f", "s16le",
        "pipe:1",
    ]
    res = subprocess.run(cmd, capture_output=True, check=True)
    pcm = np.frombuffer(res.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    if pcm.size == 0 or total_frames <= 0:
        return [0.0] * max(1, total_frames)

    samples_per_frame = max(1, int(round(sample_rate / fps)))
    raw = np.zeros(total_frames, dtype=np.float32)
    for i in range(total_frames):
        s0 = i * samples_per_frame
        s1 = min(pcm.size, s0 + samples_per_frame)
        if s0 < pcm.size and s1 > s0:
            chunk = pcm[s0:s1]
            raw[i] = float(np.sqrt(np.mean(chunk * chunk)))

    p95 = float(np.percentile(raw, 95)) if np.any(raw > 0) else 1.0
    norm = np.clip(raw / max(p95, 1e-4), 0.0, 1.0)

    # Fast attack, smooth release envelope so visuals feel punchy yet organic
    smoothed = np.zeros_like(norm)
    prev = 0.0
    for i, val in enumerate(norm):
        coeff = 0.65 if val > prev else 0.25
        prev = prev + coeff * (float(val) - prev)
        smoothed[i] = prev
    return [round(float(x), 3) for x in smoothed]


def detect_footage_tone(video_path: Path) -> dict[str, object]:
    """Sample 3 frames to classify footage lighting/color mood for theme harmony."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return {"tone": "dark_studio", "mean_luma": 60.0, "warmth": 0.0}

    total = max(1, int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 1))
    sample_indices = [int(total * r) for r in (0.15, 0.5, 0.85)]
    lumas: list[float] = []
    warmths: list[float] = []
    try:
        for idx in sample_indices:
            cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, idx))
            ok, bgr = cap.read()
            if not ok or bgr is None:
                continue
            small = cv2.resize(bgr, (96, 170), interpolation=cv2.INTER_AREA)
            b, g, r = cv2.split(small.astype(np.float32))
            lumas.append(float(np.mean(0.114 * b + 0.587 * g + 0.299 * r)))
            # Positive warmth = red/yellow dominant; negative = blue/slate dominant
            warmths.append(float(np.mean(r - b)))
    finally:
        cap.release()

    mean_luma = float(np.mean(lumas)) if lumas else 80.0
    warmth = float(np.mean(warmths)) if warmths else 0.0

    if mean_luma < 58:
        tone = "dark_studio"
    elif warmth <= -6.0:
        tone = "cool_slate"
    elif warmth >= 12.0:
        tone = "warm_indoor"
    else:
        tone = "neutral_studio"

    return {
        "tone": tone,
        "mean_luma": round(mean_luma, 1),
        "warmth": round(warmth, 1),
    }


def build_foreground_alpha_webm(
    video_path: Path,
    out_webm: Path,
    model_path: Path,
    mask_width: int = 540,
    start_sec: float = 0.0,
    end_sec: float | None = None,
) -> tuple[float, int]:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {video_path}")

    src_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    src_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    scale = min(1.0, mask_width / max(1, src_w))
    out_w = max(2, int(round((src_w * scale) / 2) * 2))
    out_h = max(2, int(round((src_h * scale) / 2) * 2))

    start_frame = max(0, int(round(max(0.0, start_sec) * fps)))
    max_frames: int | None = None
    if end_sec is not None and end_sec > start_sec:
        max_frames = max(1, int(round((end_sec - max(0.0, start_sec)) * fps)))
    if start_frame > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, start_frame)

    options = mp.tasks.vision.ImageSegmenterOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model_path)),
        running_mode=mp.tasks.vision.RunningMode.VIDEO,
        output_category_mask=False,
        output_confidence_masks=True,
    )

    out_webm.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_cmd = [
        "ffmpeg",
        "-y",
        "-v", "error",
        "-f", "rawvideo",
        "-pix_fmt", "rgba",
        "-s", f"{out_w}x{out_h}",
        "-r", f"{fps:.6f}",
        "-i", "pipe:0",
        "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuva420p",
        "-auto-alt-ref", "0",
        "-b:v", "0",
        "-crf", "32",
        "-deadline", "realtime",
        "-cpu-used", "6",
        "-an",
        str(out_webm),
    ]
    proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None

    prev_alpha: np.ndarray | None = None
    frame_idx = 0
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))

    try:
        with mp.tasks.vision.ImageSegmenter.create_from_options(options) as segmenter:
            while True:
                if max_frames is not None and frame_idx >= max_frames:
                    break
                ok, bgr = cap.read()
                if not ok:
                    break
                if (out_w, out_h) != (src_w, src_h):
                    bgr = cv2.resize(bgr, (out_w, out_h), interpolation=cv2.INTER_AREA)
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                ts_ms = int(round((frame_idx / fps) * 1000))
                result = segmenter.segment_for_video(mp_img, ts_ms)

                # Confidence mask: index 0 or 1 depending on selfie_segmenter output
                masks = result.confidence_masks
                if len(masks) >= 2:
                    conf = masks[1].numpy_view()
                else:
                    conf = masks[0].numpy_view()
                if conf.ndim == 3:
                    conf = conf[:, :, 0]
                if conf.shape != (out_h, out_w):
                    conf = cv2.resize(conf, (out_w, out_h), interpolation=cv2.INTER_LINEAR)

                # Clean binary+soft alpha edge with temporal EMA to kill edge jitter
                alpha = np.clip((conf - 0.32) / 0.42, 0.0, 1.0).astype(np.float32)
                alpha = cv2.morphologyEx(alpha, cv2.MORPH_OPEN, kernel)
                alpha = cv2.GaussianBlur(alpha, (5, 5), 1.1)
                if prev_alpha is not None:
                    alpha = 0.72 * alpha + 0.28 * prev_alpha
                prev_alpha = alpha

                alpha_u8 = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
                rgba = np.dstack((rgb, alpha_u8))
                proc.stdin.write(rgba.tobytes())
                frame_idx += 1
    finally:
        cap.release()
        proc.stdin.close()
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError(f"FFmpeg VP9 alpha encoding failed with exit code {ret}")

    return fps, frame_idx


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--video", required=True)
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--mask-width", type=int, default=540)
    parser.add_argument("--start-sec", type=float, default=0.0)
    parser.add_argument("--end-sec", type=float, default=None)
    parser.add_argument("--skip-audio", action="store_true")
    args = parser.parse_args()

    video_path = Path(args.video).resolve()
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = video_path.stem

    model_path = ensure_model(DEFAULT_MODEL_PATH)
    is_segment = args.end_sec is not None or args.start_sec > 0.0
    out_webm = out_dir / (f"{stem}_hook_fg.webm" if is_segment else f"{stem}_fg.webm")
    out_audio = out_dir / f"{stem}_audio.json"
    out_meta = out_dir / f"{stem}_layer_meta.json"

    tone_info = detect_footage_tone(video_path)
    print(f"[tone] Detected footage tone: {tone_info}", flush=True)

    print(
        f"[mask] Extracting foreground alpha VP9 ({args.start_sec}s..{args.end_sec or 'end'}) -> {out_webm}",
        flush=True,
    )
    fps, encoded_frames = build_foreground_alpha_webm(
        video_path,
        out_webm,
        model_path,
        mask_width=args.mask_width,
        start_sec=args.start_sec,
        end_sec=args.end_sec,
    )
    print(
        f"[mask] Done ({encoded_frames} frames @ {fps:.2f}fps, {out_webm.stat().st_size // 1024} KB)",
        flush=True,
    )

    meta = {
        "video": str(video_path),
        "mask_webm": str(out_webm),
        "mask_start_sec": args.start_sec,
        "mask_frames": encoded_frames,
        "fps": fps,
        "footage_tone": tone_info,
    }
    out_meta.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    if not args.skip_audio:
        cap = cv2.VideoCapture(str(video_path))
        full_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or encoded_frames)
        cap.release()
        energy = extract_audio_energy(video_path, fps, full_frames)
        out_audio.write_text(
            json.dumps({"fps": fps, "frames": full_frames, "energy": energy}),
            encoding="utf-8",
        )
        print(f"[audio] Saved {len(energy)} frame RMS samples -> {out_audio}", flush=True)


if __name__ == "__main__":
    main()
