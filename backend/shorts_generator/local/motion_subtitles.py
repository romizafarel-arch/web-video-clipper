"""Motion subtitle presets: animated, per-word ASS captions (prototype).

The legacy presets in ``clipper.create_ass_subtitle_file`` are a single static
style (font + colours + outline) plus a ``\\k``/``\\kf`` colour sweep. Motion
presets are built differently:

* every word is its own Dialogue event placed with ``\\pos``. Word positions
  are computed from the real font metrics, so the active word can pop, tilt or
  change size without pushing its neighbours around (no reflow jitter);
* the active word swaps to an animated event for exactly its spoken span;
* optional extra layers (neon halo), per-preset layout (bottom block, one huge
  word in the centre, words revealed one by one with a mixed-font keyword).

Output is plain ASS, rendered by libass through FFmpeg's ``ass`` filter.

Cue contract (``build_validated_cues``): ``{"start", "end", "text",
"words": [{"word", "duration_cs"}]}``, times in seconds relative to the clip.
"""

from __future__ import annotations

import os
import re
import struct
from dataclasses import dataclass, replace
from functools import lru_cache
from typing import Dict, List, Optional, Sequence, Tuple

FONTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "assets", "fonts"))

# Family names as stored in the bundled files' name tables (what libass matches on).
FONT_MONTSERRAT = "Montserrat Black"
FONT_ANTON = "Anton"
FONT_BANGERS = "Bangers"
FONT_POPPINS = "Poppins"
FONT_CINZEL = "Cinzel"

_UNSAFE_ASS_CHARS = re.compile(r"[{}\\\r\n]")


# --------------------------------------------------------------------------- #
# Font metrics (stdlib-only TrueType/OpenType reader: cmap + hmtx)
# --------------------------------------------------------------------------- #

class FontMetrics:
    """Horizontal advances of one font file, sized the way libass sizes fonts.

    libass requests ``FT_SIZE_REQUEST_TYPE_REAL_DIM`` with ascender/descender
    taken from OS/2 usWinAscent/usWinDescent (GDI compatible), so the em size in
    pixels is ``fontsize * unitsPerEm / (winAscent + winDescent)``.
    """

    def __init__(self, path: str):
        data = open(path, "rb").read()
        if data[:4] == b"ttcf":
            raise ValueError("font collections are not supported")
        tables: Dict[bytes, Tuple[int, int]] = {}
        num = struct.unpack_from(">H", data, 4)[0]
        for i in range(num):
            tag, _chk, off, length = struct.unpack_from(">4sIII", data, 12 + 16 * i)
            tables[tag] = (off, length)

        head = tables[b"head"][0]
        self.upem = struct.unpack_from(">H", data, head + 18)[0] or 1000

        hhea = tables[b"hhea"][0]
        asc, desc = struct.unpack_from(">hh", data, hhea + 4)
        n_hmetrics = struct.unpack_from(">H", data, hhea + 34)[0]
        line_units = asc - desc
        if b"OS/2" in tables:
            os2, os2_len = tables[b"OS/2"]
            if os2_len >= 78:
                win_asc, win_desc = struct.unpack_from(">HH", data, os2 + 74)
                if win_asc + win_desc > 0:
                    line_units = win_asc + win_desc
        self.line_units = line_units if line_units > 0 else self.upem

        hmtx = tables[b"hmtx"][0]
        self._advances = [struct.unpack_from(">H", data, hmtx + 4 * i)[0] for i in range(n_hmetrics)]
        self._cmap = self._read_cmap(data, tables[b"cmap"][0])
        self._space = self._advance_units(" ") or self.upem // 4

    @staticmethod
    def _read_cmap(data: bytes, cmap: int) -> Dict[int, int]:
        n = struct.unpack_from(">H", data, cmap + 2)[0]
        candidates: List[Tuple[int, int]] = []
        for i in range(n):
            pid, eid, off = struct.unpack_from(">HHI", data, cmap + 4 + 8 * i)
            fmt = struct.unpack_from(">H", data, cmap + off)[0]
            if fmt == 12 and (pid, eid) in ((3, 10), (0, 4), (0, 6)):
                candidates.append((0, cmap + off))
            elif fmt == 4 and (pid, eid) in ((3, 1), (0, 3), (0, 1), (0, 0)):
                candidates.append((1, cmap + off))
        if not candidates:
            return {}
        _, sub = sorted(candidates)[0]
        fmt = struct.unpack_from(">H", data, sub)[0]
        out: Dict[int, int] = {}
        if fmt == 12:
            n_groups = struct.unpack_from(">I", data, sub + 12)[0]
            for g in range(n_groups):
                start, end, gid = struct.unpack_from(">III", data, sub + 16 + 12 * g)
                if end - start > 0x3000:  # skip huge CJK ranges, not needed for widths here
                    end = start + 0x3000
                for c in range(start, end + 1):
                    out[c] = gid + (c - start)
            return out
        seg_x2 = struct.unpack_from(">H", data, sub + 6)[0]
        seg = seg_x2 // 2
        ends = sub + 14
        starts = ends + seg_x2 + 2
        deltas = starts + seg_x2
        ranges = deltas + seg_x2
        for i in range(seg):
            end = struct.unpack_from(">H", data, ends + 2 * i)[0]
            start = struct.unpack_from(">H", data, starts + 2 * i)[0]
            delta = struct.unpack_from(">h", data, deltas + 2 * i)[0]
            ro = struct.unpack_from(">H", data, ranges + 2 * i)[0]
            if start == 0xFFFF:
                continue
            for c in range(start, end + 1):
                if ro == 0:
                    gid = (c + delta) & 0xFFFF
                else:
                    addr = ranges + 2 * i + ro + 2 * (c - start)
                    if addr + 2 > len(data):
                        continue
                    gid = struct.unpack_from(">H", data, addr)[0]
                    if gid:
                        gid = (gid + delta) & 0xFFFF
                if gid:
                    out[c] = gid
        return out

    def _advance_units(self, text: str) -> int:
        total = 0
        last = self._advances[-1] if self._advances else self.upem // 2
        for ch in text:
            gid = self._cmap.get(ord(ch))
            if gid is None:
                total += self.upem // 2  # missing glyph -> rough guess
            elif gid < len(self._advances):
                total += self._advances[gid]
            else:
                total += last
        return total

    def em_px(self, fontsize: float) -> float:
        return fontsize * self.upem / self.line_units

    def width(self, text: str, fontsize: float) -> float:
        return self._advance_units(text) * self.em_px(fontsize) / self.upem

    def space(self, fontsize: float) -> float:
        return self._space * self.em_px(fontsize) / self.upem


class _FallbackMetrics:
    """Used when a font file cannot be found or parsed: average glyph width."""

    def width(self, text: str, fontsize: float) -> float:
        return 0.58 * fontsize * len(text)

    def space(self, fontsize: float) -> float:
        return 0.25 * fontsize


def _family_names(path: str) -> List[str]:
    """Family names (name IDs 1 and 16) of a font file, lowercased."""
    try:
        data = open(path, "rb").read()
        num = struct.unpack_from(">H", data, 4)[0]
        name_off = None
        for i in range(num):
            tag, _c, off, _l = struct.unpack_from(">4sIII", data, 12 + 16 * i)
            if tag == b"name":
                name_off = off
        if name_off is None:
            return []
        _fmt, count, str_off = struct.unpack_from(">HHH", data, name_off)
        names = set()
        for i in range(count):
            pid, _eid, _lid, nid, ln, off = struct.unpack_from(">HHHHHH", data, name_off + 6 + 12 * i)
            if nid not in (1, 4, 16):
                continue
            raw = data[name_off + str_off + off: name_off + str_off + off + ln]
            try:
                names.add((raw.decode("utf-16-be") if pid in (0, 3) else raw.decode("latin-1")).strip().lower())
            except UnicodeDecodeError:
                continue
        return sorted(names)
    except (OSError, struct.error):
        return []


@lru_cache(maxsize=64)
def get_metrics(family: str, fonts_dir: str = FONTS_DIR):
    """Metrics for a family name found in ``fonts_dir`` (fallback metrics otherwise)."""
    wanted = (family or "").strip().lower()
    try:
        files = sorted(os.listdir(fonts_dir))
    except OSError:
        files = []
    for name in files:
        if not name.lower().endswith((".ttf", ".otf")):
            continue
        path = os.path.join(fonts_dir, name)
        if wanted in _family_names(path):
            try:
                return FontMetrics(path)
            except (ValueError, KeyError, struct.error, OSError):
                break
    return _FallbackMetrics()


# --------------------------------------------------------------------------- #
# Presets
# --------------------------------------------------------------------------- #

@dataclass(frozen=True)
class MotionPreset:
    id: str
    font: str
    size: float                      # font size as a fraction of video height
    base: str                        # idle word colour, #RRGGBB
    active: str                      # active word colour
    outline_col: str
    outline: float                   # border in px at 1080 px height
    bold: bool = False               # only for fonts whose file is a Bold face
    shadow: float = 0.0
    shadow_col: str = "#000000"
    shadow_alpha: int = 0x60         # 0 = solid, 255 = invisible
    shadow_xy: Optional[Tuple[float, float]] = None  # directional hard shadow
    uppercase: bool = True
    lowercase: bool = False
    spacing: float = 0.0             # extra px per character
    anim: str = "pop"                # pop | slam | rise
    layout: str = "block"            # block | single | reveal
    active_scale: int = 112
    tilt: float = 0.0                # active word rotation in degrees
    glow: Optional[str] = None       # halo colour of idle words (extra layer)
    glow_active: Optional[str] = None
    palette: Tuple[str, ...] = ()    # colours cycled per word ("single")
    key_font: Optional[str] = None   # keyword font ("reveal")
    key_col: Optional[str] = None
    key_scale: float = 1.0           # keyword size relative to base size
    max_width: float = 0.86          # usable line width, fraction of video width


MOTION_PRESETS: Dict[str, MotionPreset] = {
    # Hormozi-style: the spoken word pops in yellow, the rest stays white.
    "pop_highlight": MotionPreset(
        id="pop_highlight", font=FONT_MONTSERRAT, size=0.062,
        base="#FFFFFF", active="#FFE600", outline_col="#000000", outline=6.0,
        shadow=3.0, anim="pop", active_scale=116,
    ),
    # Crisp white text over a blurred cyan halo; the spoken word turns magenta.
    "neon_pulse": MotionPreset(
        id="neon_pulse", font=FONT_POPPINS, bold=True, size=0.060,
        base="#FFFFFF", active="#FFFFFF", outline_col="#00E5FF", outline=2.2,
        glow="#00E5FF", glow_active="#FF2BD6", anim="pop", active_scale=114,
        spacing=1.0,
    ),
    # Thick block letters with a solid pink drop; the spoken word tilts and grows.
    "block_3d": MotionPreset(
        id="block_3d", font=FONT_ANTON, size=0.074,
        base="#FFFFFF", active="#FFD400", outline_col="#111111", outline=4.0,
        shadow=10.0, shadow_col="#FF2D6B", shadow_alpha=0, shadow_xy=(5.0, 10.0),
        anim="pop", active_scale=120, tilt=-4.0, spacing=1.0,
    ),
    # One huge word at a time, slammed into the centre, colour per word.
    "big_word": MotionPreset(
        id="big_word", font=FONT_BANGERS, size=0.105,
        base="#FFFFFF", active="#FFFFFF", outline_col="#000000", outline=8.0,
        shadow=6.0, shadow_alpha=0x30, anim="slam", layout="single",
        palette=("#FFE600", "#FFFFFF", "#00E5FF", "#7CFF4F", "#FF5C9A"),
        spacing=2.0, max_width=0.84,
    ),
    # Lowercase words fade up one by one; the keyword appears in gold serif caps.
    "editorial_mix": MotionPreset(
        id="editorial_mix", font=FONT_POPPINS, bold=True, size=0.056,
        base="#FFFFFF", active="#FFFFFF", outline_col="#000000", outline=2.0,
        shadow=3.0, shadow_alpha=0x50, uppercase=False, lowercase=True,
        anim="rise", layout="reveal", key_font=FONT_CINZEL, key_col="#F2D38A",
        key_scale=1.45,
    ),
}


def is_motion_style(style: Optional[str]) -> bool:
    return (style or "").strip().lower() in MOTION_PRESETS


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #

def _bgr(hex_rgb: str) -> str:
    h = hex_rgb.lstrip("#")
    return f"{h[4:6]}{h[2:4]}{h[0:2]}".upper()


def _col(hex_rgb: str) -> str:
    """Override-tag colour: &HBBGGRR&."""
    return f"&H{_bgr(hex_rgb)}&"


def _style_col(hex_rgb: str, alpha: int = 0) -> str:
    """Style-line colour: &HAABBGGRR."""
    return f"&H{alpha:02X}{_bgr(hex_rgb)}"


def _ass_time(seconds: float) -> str:
    total_cs = max(0, int(round(seconds * 100)))
    s = total_cs // 100
    return f"{s // 3600}:{(s // 60) % 60:02d}:{s % 60:02d}.{total_cs % 100:02d}"


def _clean(word: str, p: MotionPreset) -> str:
    w = _UNSAFE_ASS_CHARS.sub("", word).strip()
    if p.lowercase:
        return w.lower()
    return w.upper() if p.uppercase else w


def _word_spans(cue: Dict) -> List[Tuple[str, float, float]]:
    """[(word, start, end)] in clip seconds; the last word runs to the cue end."""
    c_start = float(cue["start"])
    c_end = float(cue["end"])
    words = cue.get("words") or []
    if not words:
        raw = str(cue.get("text", "")).split()
        if not raw:
            return []
        step_cs = max(1, int(round(max(0.05, c_end - c_start) * 100 / len(raw))))
        words = [{"word": w, "duration_cs": step_cs} for w in raw]

    spans: List[Tuple[str, float, float]] = []
    t = c_start
    for w in words:
        dur = max(0.01, float(w.get("duration_cs", 1)) / 100.0)
        spans.append((str(w.get("word", "")), t, t + dur))
        t += dur
    word, s, _ = spans[-1]
    spans[-1] = (word, s, max(c_end, s + 0.05))
    return spans


_STOPWORDS = {
    "yang", "dan", "di", "ke", "dari", "ini", "itu", "aku", "kamu", "kita", "saya",
    "the", "and", "you", "that", "this", "with", "for", "are", "was", "have",
}


def pick_keyword(words: Sequence[str]) -> int:
    """Index of the word to emphasise: longest non-stopword (ties -> later word)."""
    best, best_len = 0, -1
    for i, w in enumerate(words):
        core = re.sub(r"\W", "", w).lower()
        n = 0 if core in _STOPWORDS else len(core)
        if n >= best_len:
            best, best_len = i, n
    return best


@dataclass
class _Placed:
    text: str
    x: float          # centre
    y: float          # centre
    size: float       # font size in px
    font: str
    colour: str


def _layout_block(
    words: Sequence[str],
    p: MotionPreset,
    width: int,
    height: int,
    bottom_y: float,
    keyword: Optional[int],
    fonts_dir: str,
) -> List[_Placed]:
    """Greedy-wrap words into centred rows that sit on ``bottom_y``."""
    base_size = height * p.size
    base_m = get_metrics(p.font, fonts_dir)
    gap = base_m.space(base_size) + p.outline * height / 1080.0

    items = []
    for i, w in enumerate(words):
        is_key = keyword is not None and i == keyword and p.key_font
        font = p.key_font if is_key else p.font
        size = base_size * (p.key_scale if is_key else 1.0)
        text = w.upper() if is_key else w
        m = get_metrics(font, fonts_dir)
        w_px = m.width(text, size) + p.spacing * len(text)
        if p.layout == "block":
            # Reserve room for the enlarged active word so it never overlaps its neighbours.
            w_px *= max(100, p.active_scale) / 100.0
        colour = (p.key_col or p.base) if is_key else p.base
        items.append((text, w_px, size, font, colour))

    max_w = width * p.max_width
    rows: List[List[int]] = [[]]
    row_w = 0.0
    for i, (_t, w_px, _s, _f, _c) in enumerate(items):
        extra = w_px if not rows[-1] else gap + w_px
        if rows[-1] and row_w + extra > max_w:
            rows.append([i])
            row_w = w_px
        else:
            rows[-1].append(i)
            row_w += extra

    placed: List[Optional[_Placed]] = [None] * len(items)
    row_gap = base_size * 0.08
    y_bottom = bottom_y
    for row in reversed(rows):
        row_h = max(items[i][2] for i in row)
        total = sum(items[i][1] for i in row) + gap * (len(row) - 1)
        x = (width - total) / 2.0
        for i in row:
            text, w_px, size, font, colour = items[i]
            # Bottom-align words of different sizes, then centre the event on them.
            placed[i] = _Placed(text, x + w_px / 2.0, y_bottom - size / 2.0, size, font, colour)
            x += w_px + gap
        y_bottom -= row_h + row_gap
    return [pl for pl in placed if pl is not None]


def _anim(p: MotionPreset, pl: _Placed, scale: int) -> str:
    """Position + entry animation tags for an active word (times relative to event)."""
    xi, yi = int(round(pl.x)), int(round(pl.y))
    if p.anim == "slam":
        return (
            f"\\pos({xi},{yi})\\fscx{scale + 80}\\fscy{scale + 80}\\alpha&HFF&\\blur4"
            f"\\t(0,70,\\alpha&H00&\\blur0\\fscx{scale - 6}\\fscy{scale - 6})"
            f"\\t(70,150,\\fscx{scale}\\fscy{scale})"
        )
    if p.anim == "rise":
        dy = int(round(pl.size * 0.35))
        return (
            f"\\move({xi},{yi + dy},{xi},{yi},0,200)\\fscx{scale}\\fscy{scale}"
            f"\\alpha&HFF&\\blur6\\t(0,200,\\alpha&H00&\\blur0)"
        )
    low = max(40, scale - 32)
    over = scale + 12
    return (
        f"\\pos({xi},{yi})\\fscx{low}\\fscy{low}"
        f"\\t(0,70,\\fscx{over}\\fscy{over})\\t(70,150,\\fscx{scale}\\fscy{scale})"
    )


def _static(x: float, y: float) -> str:
    return f"\\pos({int(round(x))},{int(round(y))})"


def _font_tags(p: MotionPreset, pl: _Placed) -> str:
    tags = f"\\fs{int(round(pl.size))}"
    if pl.font != p.font:
        # Keyword font (Cinzel): thin strokes, so a lighter border and faux bold.
        k = pl.size / (p.size * 1080.0 * p.key_scale) if p.size else 1.0
        tags += f"\\fn{pl.font}\\b1\\bord{round(max(1.0, p.outline * 0.6) * k, 1)}"
    return tags


def _header(p: MotionPreset, width: int, height: int) -> str:
    k = height / 1080.0
    fontsize = max(24, int(round(height * p.size)))
    shadow = round(p.shadow * k, 2)
    return (
        "[Script Info]\n"
        f"Title: Reef Clipper Motion - {p.id}\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {width}\n"
        f"PlayResY: {height}\n"
        "WrapStyle: 2\n"
        "ScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Default,{p.font},{fontsize},{_style_col(p.base)},{_style_col(p.active)},"
        f"{_style_col(p.outline_col)},{_style_col(p.shadow_col, p.shadow_alpha)},"
        f"{-1 if p.bold else 0},0,0,0,100,100,{p.spacing},0,1,{round(p.outline * k, 2)},"
        f"{shadow},5,0,0,0,1\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )


# --------------------------------------------------------------------------- #
# Builder
# --------------------------------------------------------------------------- #

def build_motion_ass(
    cues: Sequence[Dict],
    style: str,
    width: int = 1080,
    height: int = 1920,
    margin_v: int = 300,
    font_family: Optional[str] = None,
    allow_center: bool = True,
    fonts_dir: str = FONTS_DIR,
) -> str:
    """Full ASS document for a motion preset, or '' when there is nothing to draw.

    ``margin_v`` is the distance from the bottom edge to the bottom of the text
    block. ``allow_center`` lets the "single" layout use the frame centre (turn
    it off for layouts where a facecam sits there).
    """
    preset = MOTION_PRESETS.get((style or "").strip().lower())
    if preset is None or not cues:
        return ""
    p = replace(preset, font=font_family.strip()) if font_family and font_family.strip() else preset

    k = height / 1080.0
    events: List[str] = []
    shadow_xy = ""
    if p.shadow_xy:
        shadow_xy = f"\\xshad{round(p.shadow_xy[0] * k, 1)}\\yshad{round(p.shadow_xy[1] * k, 1)}"
    glow_r = max(4, round(7 * k))

    def emit(layer: int, t0: float, t1: float, tags: str, text: str) -> None:
        if t1 - t0 >= 0.01:
            events.append(f"Dialogue: {layer},{_ass_time(t0)},{_ass_time(t1)},Default,,0,0,0,,{{{tags}}}{text}")

    def emit_word(t0: float, t1: float, pos_tags: str, pl: _Placed, colour: str, extra: str = "",
                  glow: Optional[str] = None) -> None:
        if glow:
            emit(0, t0, t1,
                 f"{pos_tags}{_font_tags(p, pl)}\\1c{_col(glow)}\\3c{_col(glow)}\\1a&H50&\\3a&H20&"
                 f"\\bord{glow_r * 2}\\blur{glow_r}\\shad0{extra}", pl.text)
        emit(1, t0, t1, f"{pos_tags}{_font_tags(p, pl)}\\1c{_col(colour)}{shadow_xy}{extra}", pl.text)

    for cue in cues:
        spans = _word_spans(cue)
        words = [_clean(w, p) for w, _, _ in spans]
        keep = [i for i, w in enumerate(words) if w]
        if not keep:
            continue
        spans = [spans[i] for i in keep]
        words = [words[i] for i in keep]
        cue_start, cue_end = spans[0][1], spans[-1][2]

        if p.layout == "single":
            size = height * p.size
            m = get_metrics(p.font, fonts_dir)
            cy = height * 0.47 if allow_center else height - margin_v - size / 2.0
            for idx, (w, (_r, t0, t1)) in enumerate(zip(words, spans)):
                w_px = m.width(w, size) + p.spacing * len(w)
                fit = min(1.0, (width * p.max_width) / max(1.0, w_px))
                pl = _Placed(w, width / 2.0, cy, size * fit, p.font, p.base)
                colour = p.palette[idx % len(p.palette)] if p.palette else p.active
                tilt = 3 if idx % 2 else -3
                emit_word(t0, t1, _anim(p, pl, 100), pl, colour, extra=f"\\frz{tilt}")
            continue

        keyword = pick_keyword(words) if p.key_font else None
        placed = _layout_block(words, p, width, height, height - margin_v, keyword, fonts_dir)

        if p.layout == "reveal":
            for idx, pl in enumerate(placed):
                t0 = spans[idx][1]
                emit_word(t0, cue_end, _anim(p, pl, 100), pl, pl.colour)
            continue

        # "block": every word visible for the whole cue; the spoken one is swapped
        # for an animated copy during its own span.
        for idx, pl in enumerate(placed):
            w_start, w_end = spans[idx][1], spans[idx][2]
            idle = _static(pl.x, pl.y)
            emit_word(cue_start, w_start, idle, pl, p.base, glow=p.glow)
            active_extra = f"\\frz{p.tilt}" if p.tilt else ""
            emit_word(w_start, w_end, _anim(p, pl, p.active_scale), pl, p.active,
                      extra=active_extra, glow=p.glow_active or p.glow)
            emit_word(w_end, cue_end, idle, pl, p.base, glow=p.glow)

    if not events:
        return ""
    return _header(p, width, height) + "\n".join(events) + "\n"
