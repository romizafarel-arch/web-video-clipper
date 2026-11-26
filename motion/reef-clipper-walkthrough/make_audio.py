"""K02 Reef Clipper soundtrack: original synthesized music bed (120 BPM) + motion SFX.
All sound is generated here from oscillators and seeded noise; no samples or third-party audio.
Cue times mirror the animation timeline in index.html.  Output: audio/mix.wav (48 kHz, stereo, 16-bit)."""
import os, wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

SR, DUR = 48000, 20.0
N = int(SR * DUR)
rng = np.random.default_rng(2026)
music = np.zeros((N, 2)); sfx = np.zeros((N, 2))

def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def lp(x, f, o=2): return sosfilt(butter(o, f, 'low', fs=SR, output='sos'), x)
def hp(x, f, o=2): return sosfilt(butter(o, f, 'high', fs=SR, output='sos'), x)
def bp(x, lo, hi, o=2): return sosfilt(butter(o, [lo, hi], 'band', fs=SR, output='sos'), x)
def tvec(d): return np.arange(int(d * SR)) / SR
def add(buf, t0, sig, pan=0.0, g=1.0):
    i = int(t0 * SR)
    if i >= N: return
    if sig.ndim == 1:
        l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        sig = np.stack([sig * l, sig * r], 1)
    j = min(N, i + len(sig)); buf[i:j] += sig[: j - i] * g

def ir(seconds=1.6, decay=3.2):
    t = tvec(seconds); n = rng.standard_normal((len(t), 2)) * np.exp(-decay * t)[:, None]
    n[:, 0] = lp(n[:, 0], 6000); n[:, 1] = lp(n[:, 1], 6000); return n / np.abs(n).sum(0).max() * 6

def reverb(x, mix=0.25, seconds=1.6, decay=3.2):
    h = ir(seconds, decay); y = np.stack([fftconvolve(x[:, k], h[:, k])[: len(x)] for k in range(2)], 1)
    return x * (1 - mix) + y * mix

# ---------------- music ----------------
CH = [(0.0, 4.0, 45, [57, 60, 64, 71]), (4.0, 9.0, 41, [53, 57, 60, 64]), (9.0, 12.0, 48, [55, 60, 64, 71]),
      (12.0, 15.0, 43, [55, 62, 67, 69]), (15.0, 18.45, 45, [57, 60, 64, 69]), (18.45, 20.0, 41, [53, 57, 60, 67, 72])]
def saw(f, t):
    y = np.zeros_like(t)
    for h in range(1, 9): y += np.sin(2 * np.pi * f * h * t) / h
    return y
pad = np.zeros((N, 2))
for (a, b, root, notes) in CH:
    d = b - a + 0.6; t = tvec(d)
    env = np.minimum(1, t / 0.45) * np.minimum(1, np.maximum(0, (d - t) / 0.6))
    for k, m in enumerate(notes):
        f = mtof(m)
        l = saw(f * 1.003, t); r = saw(f * 0.997, t + 0.01)
        add(pad, a, np.stack([l, r], 1) * env[:, None], g=0.045)
pad[:, 0] = lp(pad[:, 0], 1400); pad[:, 1] = lp(pad[:, 1], 1400)
swell = np.interp(np.arange(N) / SR, [0, 1, 4, 9, 15, 17.3, 18.3, 18.45, 19.2, 20], [0.0, 0.7, 0.75, 0.8, 0.85, 0.9, 0.55, 1.1, 1.0, 0.0])
music += pad * swell[:, None]

def bassnote(t0, m, d, g):
    t = tvec(d); f = mtof(m); env = np.exp(-t * 3.2) * np.minimum(1, t / 0.008)
    add(music, t0, (np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t)) * env, g=g)
for (a, b, root, _) in CH:
    if a < 4: bassnote(0.0, root, 4.2, 0.20); continue
    step = 0.5 if a < 9 or a >= 15 else 0.25
    t0 = a
    while t0 < min(b, 17.3) - 1e-6:
        bassnote(t0, root, step * 0.95, 0.22 if step == 0.5 else 0.15); t0 += step

def kick(t0, g=0.55):
    t = tvec(0.35); f = 45 + 90 * np.exp(-t * 30); ph = 2 * np.pi * np.cumsum(f) / SR
    add(music, t0, np.sin(ph) * np.exp(-t * 9), g=g)
for i in range(int(9 / 0.5), int(17.3 / 0.5)):
    if i % 2 == 0: kick(i * 0.5)

def hat(t0, g):
    t = tvec(0.05); add(music, t0, hp(rng.standard_normal(len(t)), 7000) * np.exp(-t * 90), pan=0.25, g=g)
t0 = 4.0
while t0 < 17.3:
    s = 0.25 if 9 <= t0 < 15 else 0.5
    hat(t0 + (0.25 if s == 0.5 else 0), 0.05 if s == 0.5 else 0.035); t0 += s

# riser 16.9 -> 18.45
t = tvec(1.55); nz = rng.standard_normal(len(t))
rise = np.zeros_like(nz); seg = 8
for k in range(seg):
    lo, hi = 300 * 2 ** (k * 0.55), 900 * 2 ** (k * 0.55)
    part = bp(nz, lo, min(hi, 18000)); w = np.clip(1 - np.abs(np.linspace(0, seg - 1, len(t)) - k), 0, 1); rise += part * w
rise *= (t / t[-1]) ** 2.2
add(music, 16.9, rise, g=0.18)
music = reverb(music, 0.22, 1.8, 2.6)

# ---------------- sfx ----------------
def whoosh(t0, d, f0=400, f1=2400, g=0.35, pan0=-0.4, pan1=0.4):
    t = tvec(d); nz = rng.standard_normal(len(t))
    a_ = lp(hp(nz, 120), f0); b_ = lp(hp(nz, 120), f1); k = t / d
    sig = a_ * (1 - k) + b_ * k
    env = np.sin(np.pi * np.clip(k, 0, 1)) ** 1.6
    pan = pan0 + (pan1 - pan0) * k
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    add(sfx, t0, np.stack([sig * env * l, sig * env * r], 1), g=g)
def click(t0, g=0.32):
    t = tvec(0.03); s = hp(rng.standard_normal(len(t)), 2500) * np.exp(-t * 400) + np.sin(2 * np.pi * 1900 * t) * np.exp(-t * 260) * 0.6
    add(sfx, t0, s, g=g)
def tick(t0, f=3200, g=0.12, pan=0.0):
    t = tvec(0.04); add(sfx, t0, np.sin(2 * np.pi * f * t) * np.exp(-t * 160), pan=pan, g=g)
def pop(t0, f=520, g=0.28):
    t = tvec(0.12); fr = f * (1 + 0.8 * np.exp(-t * 60)); ph = 2 * np.pi * np.cumsum(fr) / SR
    add(sfx, t0, np.sin(ph) * np.exp(-t * 28), g=g)
def chime(t0, notes=(84, 88, 91), g=0.12):
    t = tvec(1.4)
    for k, m in enumerate(notes):
        add(sfx, t0 + k * 0.045, (np.sin(2 * np.pi * mtof(m) * t) + 0.3 * np.sin(4 * np.pi * mtof(m) * t)) * np.exp(-t * 3.5), pan=-0.2 + 0.2 * k, g=g)
def snap(t0, g=0.3):
    t = tvec(0.18); s = lp(rng.standard_normal(len(t)), 3000) * np.exp(-t * 70) * 0.6 + np.sin(2 * np.pi * 90 * t) * np.exp(-t * 22)
    add(sfx, t0, s, g=g); tick(t0 + 0.005, 4200, 0.1)
def impact(t0, g=0.6):
    t = tvec(1.8); f = 38 + 70 * np.exp(-t * 7); ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.sin(ph) * np.exp(-t * 2.2) + lp(rng.standard_normal(len(t)), 900) * np.exp(-t * 10) * 0.5
    add(sfx, t0, s, g=g)

whoosh(0.02, 0.45, 1500, 6000, 0.16, -0.7, 0.6)      # slash draws
whoosh(0.20, 0.85, 300, 2600, 0.20, -0.5, 0.5)       # wipe reveal
whoosh(0.95, 1.05, 150, 900, 0.20, 0.2, 0.2)         # camera push
click(2.50); tick(2.58, 5200, 0.10); pop(2.74, 700, 0.10)
whoosh(3.30, 0.70, 250, 3200, 0.30, -0.2, 0.6)       # pill -> bar
for k in range(28): tick(3.95 + k * 0.032, 1800 + k * 70, 0.035, -0.8 + k * 0.06)
whoosh(4.85, 1.10, 120, 700, 0.24, -0.3, 0.3)        # plane tilt
t = tvec(1.5); nz = rng.standard_normal(len(t)); sw = np.zeros_like(nz)
for k in range(6):
    w = np.clip(1 - np.abs(np.linspace(0, 5, len(t)) - k), 0, 1); sw += bp(nz, 600 * 1.45 ** k, 1400 * 1.45 ** k) * w
add(sfx, 5.95, sw * np.sin(np.pi * t / t[-1]), pan=0.2, g=0.07)   # scan sweep
for k, tt in enumerate([6.61, 6.73, 6.77]): pop(tt, 620 + 120 * k, 0.2)
whoosh(7.54, 0.30, 2500, 9000, 0.22, -0.8, 0.8)      # cut
whoosh(7.86, 0.70, 300, 1800, 0.24, 0.0, 0.0)        # cards lift
pop(7.96, 760, 0.09)
whoosh(8.62, 0.60, 250, 1600, 0.22, 0.4, -0.3)       # to editor
whoosh(8.80, 0.55, 400, 1400, 0.10, 0.8, 0.5)        # panel in
whoosh(9.42, 0.40, 150, 700, 0.12)                   # push
for k in range(8): tick(9.86 + k * 0.036, 2600, 0.06, 0.4)
for k in range(5): tick(10.40 + k * 0.04, 2400, 0.06, 0.45)
whoosh(10.60, 0.35, 700, 160, 0.10)
click(11.12); click(11.42)
whoosh(11.46, 0.45, 200, 1800, 0.22, 0.3, -0.4)      # expand to 16:9
whoosh(11.98, 0.52, 350, 2400, 0.26, -0.6, 0.5)      # window slide
snap(12.46, 0.34)
whoosh(12.56, 0.42, 1600, 300, 0.18, 0.4, 0.2)       # collapse
click(13.30); click(13.56, 0.25); click(13.62, 0.25)
for k in range(10): tick(13.66 + k * 0.03, 3600 + (k % 3) * 300, 0.05, 0.3)
click(14.00); whoosh(14.18, 0.22, 900, 3000, 0.12, 0.5, -0.1); click(14.43)
click(14.80, 0.36)
chime(15.18)
whoosh(15.22, 0.66, 300, 2000, 0.24, -0.3, 0.1)
whoosh(15.50, 0.62, 250, 1600, 0.16, -0.9, -0.4); whoosh(15.56, 0.62, 250, 1600, 0.16, 0.9, 0.4)
click(16.60); pop(16.68, 820, 0.14); tick(16.95, 5200, 0.12)
whoosh(17.32, 0.62, 250, 1900, 0.24, 0.6, -0.6)
whoosh(17.92, 0.52, 3000, 400, 0.20, 0.0, 0.0)       # merge into slash
impact(18.44, 0.55); chime(18.46, (81, 84, 88, 93), 0.09)
for tt in (3.20, 8.64, 15.02): whoosh(tt, 0.30, 2500, 9000, 0.15, -0.8, 0.8)   # scene-change cut lines
whoosh(12.98, 0.30, 150, 700, 0.12)                  # push to VTT editor
whoosh(14.47, 0.30, 700, 160, 0.09)                  # pull back
whoosh(15.90, 0.60, 120, 500, 0.08)                  # export push
whoosh(18.70, 0.70, 300, 1200, 0.07)
sfx = reverb(sfx, 0.12, 0.9, 5.0)

# ---------------- mix ----------------
mix = music * 0.9 + sfx
fade = np.ones(N); fl = int(0.6 * SR); fade[-fl:] = np.linspace(1, 0, fl) ** 1.5; fade[: int(0.01 * SR)] = np.linspace(0, 1, int(0.01 * SR))
mix *= fade[:, None]
mix = hp(mix.T, 25).T
peak = np.abs(mix).max(); mix = mix / peak * 10 ** (-1.5 / 20)
# gentle soft limiter: +4.5 dB drive, tanh knee, re-normalise to -1.5 dBFS sample peak
drive = 10 ** (4.5 / 20); mix = np.tanh(mix * drive * 1.1) / 1.1
peak = np.abs(mix).max(); mix = mix / peak * 10 ** (-1.5 / 20)
os.makedirs('audio', exist_ok=True)
pcm = (np.clip(mix, -1, 1) * 32767).astype('<i2')
with wave.open('audio/mix.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('peak dBFS', round(20 * np.log10(np.abs(mix).max()), 2), 'seconds', len(mix) / SR)
