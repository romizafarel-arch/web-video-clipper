import os

# Tests must never reach YouTube for "Most replayed"/comment signals: pipeline tests use
# fake video ids and would otherwise block on real yt-dlp network calls. Set before any
# shorts_generator import so config picks it up; viewer-signal tests call the
# scoring functions directly and don't depend on this flag.
os.environ["ENABLE_VIEWER_SIGNALS"] = "false"
