import os

import pytest

# Tests must never reach YouTube for "Most replayed"/comment signals: pipeline tests use
# fake video ids and would otherwise block on real yt-dlp network calls. Set before any
# shorts_generator import so config picks it up; viewer-signal tests call the
# scoring functions directly and don't depend on this flag.
os.environ["ENABLE_VIEWER_SIGNALS"] = "false"

# Heavy FFmpeg/OpenCV rendering and timeout-sleep tests (>5s each). Marked centrally so
# test files stay pytest-import-free and `pytest -m "not slow"` stays fast for dev checks.
_SLOW_TEST_NAMES = frozenset({
    "test_04_render_gaming_2layer_corners",
    "test_06_standard_modes_zero_regression",
    "test_09_gaming_auto_fallback_when_no_face_detected",
    "test_05_gaming_reframe_render_integration",
    "test_09_smart_face_validation",
    "test_clipper_pipeline_integration_small_fixture",
    "test_09_physical_ffmpeg_burn_karaoke_visual_color_transition",
    "test_03_dual_wajah_split_render",
    "test_c01_worker_cancel_during_staging_verification",
    "test_c01_worker_timeout_during_staging_verification",
    "test_real_ffmpeg_normal_render_passes_verification",
    "test_06_mocked_classification_failure",
})


def pytest_collection_modifyitems(items):
    slow_marker = pytest.mark.slow
    for item in items:
        if item.name in _SLOW_TEST_NAMES:
            item.add_marker(slow_marker)
