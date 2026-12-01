import os
import sys
from pathlib import Path

# Auto-detect local virtual environment packages if running under global/external python
_root = Path(__file__).resolve().parent.parent
for _candidate in (_root / ".venv", _root / "venv"):
    _site = _candidate / "Lib" / "site-packages"
    if not _site.exists():
        _lib_dirs = list((_candidate / "lib").glob("python*/site-packages")) if (_candidate / "lib").exists() else []
        if _lib_dirs:
            _site = _lib_dirs[0]
    if _site.exists() and str(_site) not in sys.path:
        sys.path.insert(0, str(_site))
        break

from dotenv import load_dotenv

load_dotenv(_root / ".env")
load_dotenv()

PORT = int(os.getenv("PORT", "5001"))

MUAPI_API_KEY = os.getenv("MUAPI_API_KEY", "").strip()
MUAPI_BASE_URL = os.getenv("MUAPI_BASE_URL", "https://api.muapi.ai/api/v1").rstrip("/")

POLL_INTERVAL_SECONDS = float(os.getenv("MUAPI_POLL_INTERVAL", "5"))
POLL_TIMEOUT_SECONDS = float(os.getenv("MUAPI_POLL_TIMEOUT", "600"))

# Local-mode (--mode local) settings — only consulted when running offline.
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "").strip()
OPENAI_BASE_URL = os.getenv("OPENAI_BASE_URL", "").strip() or None
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
GEMINI_TRANSCRIBER_MODEL = os.getenv("GEMINI_TRANSCRIBER_MODEL", "gemini-3.5-transcribe")
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
TRANSCRIBER_PROVIDER = os.getenv("TRANSCRIBER_PROVIDER", "gemini").strip().lower()  # gemini or whisper
LOCAL_WHISPER_MODEL = os.getenv("LOCAL_WHISPER_MODEL", "base")
LOCAL_WHISPER_DEVICE = os.getenv("LOCAL_WHISPER_DEVICE", "auto")  # auto / cpu / cuda
LOCAL_OUTPUT_DIR = os.getenv("LOCAL_OUTPUT_DIR", "output")
JOB_TIMEOUT_SECONDS = float(os.getenv("JOB_TIMEOUT_SECONDS", "1800"))
AUTO_DELETE_SOURCE_VIDEO = os.getenv("AUTO_DELETE_SOURCE_VIDEO", "true").strip().lower() in ("true", "1", "yes")
# Analyzed sessions that were never rendered are deleted after this many seconds (default 24h).
ANALYSIS_TTL_SECONDS = float(os.getenv("ANALYSIS_TTL_SECONDS", "86400"))
# Pull YouTube "Most replayed" heatmap + timestamped comments to rank highlights (best-effort).
ENABLE_VIEWER_SIGNALS = os.getenv("ENABLE_VIEWER_SIGNALS", "true").strip().lower() in ("true", "1", "yes")
REEF_FLOW_WEBHOOK_URL = os.getenv("REEF_FLOW_WEBHOOK_URL", "").strip()
REEF_FLOW_API_KEY = os.getenv("REEF_FLOW_API_KEY", "").strip()

TIKTOK_CLIENT_KEY = os.getenv("TIKTOK_CLIENT_KEY", "").strip()
TIKTOK_CLIENT_SECRET = os.getenv("TIKTOK_CLIENT_SECRET", "").strip()
TIKTOK_REDIRECT_URI = os.getenv("TIKTOK_REDIRECT_URI", "").strip()
TIKTOK_SCOPES = os.getenv("TIKTOK_SCOPES", "user.info.basic,video.upload").strip()

YOUTUBE_CLIENT_ID = os.getenv("YOUTUBE_CLIENT_ID", "").strip()
YOUTUBE_CLIENT_SECRET = os.getenv("YOUTUBE_CLIENT_SECRET", "").strip()
YOUTUBE_REDIRECT_URI = os.getenv("YOUTUBE_REDIRECT_URI", "").strip()
YOUTUBE_SCOPES = os.getenv(
    "YOUTUBE_SCOPES",
    "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
).strip()

# VAD (Voice Activity Detection) settings for faster-whisper
# Default threshold is 0.5; lower = more sensitive, higher = less sensitive
# Default min_speech_duration_ms is 250ms; increase to avoid tiny false positives
# Default min_silence_duration_ms is 2000ms; increase to avoid splitting mid-sentence
# DISABLED by default because VAD is too aggressive on mixed speech/music content
LOCAL_WHISPER_VAD_FILTER = os.getenv("LOCAL_WHISPER_VAD_FILTER", "false").strip().lower() == "true"
_vad_params_env = os.getenv("LOCAL_WHISPER_VAD_PARAMETERS", "")
if _vad_params_env:
    import json
    LOCAL_WHISPER_VAD_PARAMETERS = json.loads(_vad_params_env)
else:
    # Match faster-whisper defaults when VAD is enabled
    LOCAL_WHISPER_VAD_PARAMETERS = {
        "threshold": 0.5,
        "min_speech_duration_ms": 250,
        "max_speech_duration_s": float("inf"),
        "min_silence_duration_ms": 2000,
        "speech_pad_ms": 400,
    }


def require_api_key() -> str:
    if not MUAPI_API_KEY:
        raise RuntimeError(
            "MUAPI_API_KEY is not set. Add it to your .env file or export it as an env var."
        )
    return MUAPI_API_KEY


def require_openai_key() -> str:
    if not OPENAI_API_KEY:
        raise RuntimeError(
            "OPENAI_API_KEY is not set. Local mode needs an OpenAI key for highlight ranking. "
            "Add it to your .env or export it, or switch back to --mode api."
        )
    return OPENAI_API_KEY


def require_gemini_key() -> str:
    if not GEMINI_API_KEY:
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Local mode needs a Gemini key when LLM_PROVIDER=gemini. "
            "Add it to your .env or export it, or switch LLM_PROVIDER back to openai."
        )
    return GEMINI_API_KEY
