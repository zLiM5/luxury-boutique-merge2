import os
import wave
import numpy as np

GAME_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO_DIR = os.path.join(GAME_DIR, "public", "assets", "audio")
SR = 22050
AMB_SR = 16000


def write_wav(filename: str, samples: np.ndarray, sr: int = SR):
    os.makedirs(AUDIO_DIR, exist_ok=True)
    peak = float(np.max(np.abs(samples))) if len(samples) else 0.0
    if peak > 0.92:
        samples = samples * (0.90 / peak)
    pcm = np.int16(np.clip(samples, -1.0, 1.0) * 32767)
    path = os.path.join(AUDIO_DIR, filename)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    size_kb = os.path.getsize(path) / 1024.0
    print(f"[WAV] {filename} ({len(pcm)/sr:.2f}s, {size_kb:.1f}KB)")


def env_exp(n: int, decay: float, attack_s: float = 0.005) -> np.ndarray:
    t = np.linspace(0, n / SR, n, endpoint=False)
    attack = np.minimum(1.0, t / max(0.001, attack_s))
    return attack * np.exp(-decay * t)


def gen_marimba(freq: float, dur: float, amp: float = 0.5) -> np.ndarray:
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    sig = (
        np.sin(2 * np.pi * freq * t) * 1.0
        + np.sin(2 * np.pi * freq * 2.0 * t) * 0.32 * np.exp(-12 * t)
        + np.sin(2 * np.pi * freq * 3.98 * t) * 0.18 * np.exp(-24 * t)
    )
    return sig * env_exp(n, 10.5) * amp


def gen_epiano(freq: float, dur: float, amp: float = 0.28) -> np.ndarray:
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    bell = np.sin(2 * np.pi * freq * 4.0 * t) * np.exp(-28 * t) * 0.14
    body = np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(2 * np.pi * freq * 2.0 * t) * np.exp(-4.5 * t)
    env = np.minimum(1.0, t / 0.012) * np.exp(-2.8 * t)
    return (body * 0.85 + bell) * env * amp


def gen_harp(freq: float, dur: float, amp: float = 0.26) -> np.ndarray:
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    sig = (
        np.sin(2 * np.pi * freq * t)
        + 0.38 * np.sin(2 * np.pi * freq * 2 * t) * np.exp(-6 * t)
        + 0.14 * np.sin(2 * np.pi * freq * 3 * t) * np.exp(-12 * t)
    )
    return sig * np.minimum(1.0, t / 0.008) * np.exp(-4.2 * t) * amp


def gen_bass(freq: float, dur: float, amp: float = 0.26) -> np.ndarray:
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    sig = np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(2 * np.pi * freq * 2 * t) * np.exp(-9 * t)
    return sig * np.minimum(1.0, t / 0.01) * np.exp(-5.5 * t) * amp


def gen_pizz(freq: float, dur: float, amp: float = 0.28) -> np.ndarray:
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    sig = (
        np.sin(2 * np.pi * freq * t)
        + 0.45 * np.sin(2 * np.pi * freq * 2 * t) * np.exp(-18 * t)
        + 0.20 * np.sin(2 * np.pi * freq * 3 * t) * np.exp(-26 * t)
    )
    return sig * np.minimum(1.0, t / 0.004) * np.exp(-15.0 * t) * amp


def gen_pad(freq: float, dur: float, amp: float = 0.12) -> np.ndarray:
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    sig = (
        np.sin(2 * np.pi * freq * t)
        + 0.4 * np.sin(2 * np.pi * freq * 1.003 * t)
        + 0.22 * np.sin(2 * np.pi * freq * 2.0 * t)
    )
    env = np.sin(np.pi * np.minimum(1.0, t / dur)) ** 0.75
    return sig * env * amp


def gen_shaker(rng: np.random.Generator, dur: float = 0.055, amp: float = 0.06) -> np.ndarray:
    n = int(SR * dur)
    raw = rng.normal(0, 1, n)
    hp = raw - np.convolve(raw, np.ones(6) / 6, mode="same")
    return hp * env_exp(n, 45.0, 0.004) * amp


def gen_kick(dur: float = 0.14, amp: float = 0.36) -> np.ndarray:
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    freq = 125 * np.exp(-24 * t) + 48
    phase = 2 * np.pi * np.cumsum(freq) / SR
    return np.sin(phase) * env_exp(n, 18.0, 0.003) * amp


def mix_wrap(buf: np.ndarray, note: np.ndarray, offset_s: float):
    """Wrap-around mixing so trailing tails seamlessly continue into loop start."""
    n = len(buf)
    start = int(round(offset_s * SR)) % n
    m = len(note)
    end = start + m
    if end <= n:
        buf[start:end] += note
    else:
        first = n - start
        buf[start:] += note[:first]
        rem = m - first
        if rem <= n:
            buf[:rem] += note[first:]
        else:
            buf[:] += note[first : first + n]


def finalize_loop(buf: np.ndarray, target_rms: float = 0.16) -> np.ndarray:
    rms = float(np.sqrt(np.mean(buf ** 2))) + 1e-8
    buf = buf * (target_rms / rms)
    buf = np.tanh(buf * 1.15) * 0.85
    # Short cross-smoothing across loop boundary
    xf = min(128, len(buf) // 20)
    t = np.linspace(0, 1, xf)
    head = buf[:xf].copy()
    tail = buf[-xf:].copy()
    mid = 0.5 * (head[0] + tail[-1])
    buf[:xf] = head * t + mid * (1 - t)
    buf[-xf:] = tail * (1 - t) + mid * t
    return buf


# ==================== 5 BGM LOOPS ====================

def gen_bgm_lobby():
    """96 BPM 4 bars (10.0s): French chic boutique jazz e-piano + warm bass + soft brush shaker."""
    beat = 60.0 / 96.0  # 0.625s
    dur = beat * 16.0   # 10.0s
    buf = np.zeros(int(SR * dur))
    rng = np.random.default_rng(101)

    chords = [
        ([261.63, 329.63, 392.00, 493.88, 587.33], 130.81),  # Cmaj9
        ([220.00, 261.63, 329.63, 392.00, 493.88], 110.00),  # Am9
        ([174.61, 220.00, 261.63, 329.63, 392.00], 87.31),   # Fmaj9
        ([196.00, 246.94, 293.66, 349.23, 440.00], 98.00),   # G9
    ]
    melodies = [
        [(0.5, 659.25), (1.5, 783.99), (2.5, 987.77), (3.25, 880.00)],
        [(0.5, 523.25), (1.5, 659.25), (2.5, 783.99), (3.5, 659.25)],
        [(0.5, 523.25), (1.5, 698.46), (2.5, 880.00), (3.25, 783.99)],
        [(0.5, 587.33), (1.5, 783.99), (2.5, 880.00), (3.5, 783.99)],
    ]

    for bar, ((notes, bass_f), mel) in enumerate(zip(chords, melodies)):
        t0 = bar * 4 * beat
        for idx, nf in enumerate(notes):
            mix_wrap(buf, gen_epiano(nf, 1.85, 0.14), t0 + idx * 0.035)
        mix_wrap(buf, gen_epiano(notes[1], 1.1, 0.10), t0 + 2.5 * beat)
        mix_wrap(buf, gen_epiano(notes[2], 1.1, 0.10), t0 + 2.5 * beat + 0.03)
        mix_wrap(buf, gen_bass(bass_f, 0.85, 0.24), t0)
        mix_wrap(buf, gen_bass(bass_f * 1.5, 0.65, 0.18), t0 + 2.0 * beat)
        for off, mf in mel:
            mix_wrap(buf, gen_marimba(mf, 0.42, 0.16), t0 + off * beat)
        for step in range(8):
            amp = 0.055 if step % 2 == 1 else 0.032
            mix_wrap(buf, gen_shaker(rng, 0.05, amp), t0 + step * 0.5 * beat)

    write_wav("bgm_lobby.wav", finalize_loop(buf, 0.14))


def gen_bgm_board():
    """112 BPM 4 bars (8.57s): Upbeat bouncy merge marimba + warm pluck bass."""
    beat = 60.0 / 112.0
    dur = beat * 16.0
    buf = np.zeros(int(round(SR * dur)))
    rng = np.random.default_rng(202)

    prog = [
        ([261.63, 329.63, 392.00, 523.25], 130.81),
        ([196.00, 246.94, 293.66, 392.00], 98.00),
        ([220.00, 261.63, 329.63, 440.00], 110.00),
        ([174.61, 220.00, 261.63, 349.23], 87.31),
    ]
    arp_idx = [0, 1, 2, 3, 2, 1, 3, 2]

    for bar, (chord, bass_f) in enumerate(prog):
        t0 = bar * 4 * beat
        mix_wrap(buf, gen_bass(bass_f, 0.45, 0.22), t0)
        mix_wrap(buf, gen_bass(bass_f * 1.5, 0.4, 0.16), t0 + 1.5 * beat)
        mix_wrap(buf, gen_bass(bass_f, 0.45, 0.20), t0 + 2.5 * beat)
        for i, ci in enumerate(arp_idx):
            f = chord[ci] * (2.0 if i % 4 == 3 else 1.0)
            mix_wrap(buf, gen_marimba(f, 0.30, 0.17), t0 + i * 0.5 * beat)
        for b in range(4):
            if b in (0, 2):
                mix_wrap(buf, gen_kick(0.11, 0.16), t0 + b * beat)
            mix_wrap(buf, gen_shaker(rng, 0.04, 0.045), t0 + (b + 0.5) * beat)

    write_wav("bgm_board.wav", finalize_loop(buf, 0.13))


def gen_bgm_drama():
    """108 BPM 4 bars (8.89s): Playful suspense pizzicato strings + cheeky plot-twist pulse."""
    beat = 60.0 / 108.0
    dur = beat * 16.0
    buf = np.zeros(int(round(SR * dur)))
    rng = np.random.default_rng(303)

    # A minor -> F -> Dm -> E7 suspense comedy progression
    bars = [
        ([220.00, 261.63, 329.63, 440.00], 110.00, [440.00, 523.25, 493.88, 659.25]),
        ([174.61, 220.00, 261.63, 349.23], 87.31,  [349.23, 440.00, 523.25, 493.88]),
        ([146.83, 174.61, 220.00, 293.66], 146.83, [587.33, 523.25, 440.00, 392.00]),
        ([164.81, 207.65, 246.94, 329.63], 164.81, [329.63, 415.30, 493.88, 659.25]),
    ]

    for bar, (chord, bass_f, lead) in enumerate(bars):
        t0 = bar * 4 * beat
        for b in range(4):
            mix_wrap(buf, gen_pizz(bass_f, 0.25, 0.26), t0 + b * beat)
            mix_wrap(buf, gen_pizz(chord[(b + 1) % 4], 0.22, 0.18), t0 + (b + 0.5) * beat)
            mix_wrap(buf, gen_pizz(lead[b] * 2.0, 0.24, 0.16), t0 + b * beat + 0.25 * beat)
            if b in (1, 3):
                mix_wrap(buf, gen_shaker(rng, 0.045, 0.05), t0 + b * beat)
        mix_wrap(buf, gen_pad(chord[0], 4 * beat, 0.06), t0)

    write_wav("bgm_drama.wav", finalize_loop(buf, 0.13))


def gen_bgm_live():
    """128 BPM 4 bars (7.5s): High-energy livestream shopping pop beat."""
    beat = 60.0 / 128.0
    dur = beat * 16.0
    buf = np.zeros(int(round(SR * dur)))
    rng = np.random.default_rng(404)

    prog = [
        (130.81, [523.25, 659.25, 783.99, 1046.50]),
        (98.00,  [392.00, 493.88, 587.33, 783.99]),
        (110.00, [440.00, 523.25, 659.25, 880.00]),
        (87.31,  [349.23, 440.00, 523.25, 698.46]),
    ]

    for bar, (bass_f, chord) in enumerate(prog):
        t0 = bar * 4 * beat
        for b in range(4):
            mix_wrap(buf, gen_kick(0.13, 0.34), t0 + b * beat)
            if b in (1, 3):
                mix_wrap(buf, gen_shaker(rng, 0.06, 0.14), t0 + b * beat)
            mix_wrap(buf, gen_bass(bass_f, 0.22, 0.22), t0 + (b + 0.5) * beat)
            mix_wrap(buf, gen_marimba(chord[b % 4], 0.22, 0.19), t0 + b * beat)
            mix_wrap(buf, gen_marimba(chord[(b + 2) % 4], 0.18, 0.14), t0 + (b + 0.5) * beat)

    write_wav("bgm_live.wav", finalize_loop(buf, 0.16))


def gen_bgm_care():
    """96 BPM 4 bars (10.0s): Soothing luxury spa care harp & warm pad."""
    beat = 60.0 / 96.0
    dur = beat * 16.0
    buf = np.zeros(int(SR * dur))

    prog = [
        [261.63, 329.63, 392.00, 493.88, 659.25],
        [220.00, 261.63, 329.63, 440.00, 523.25],
        [174.61, 220.00, 261.63, 349.23, 523.25],
        [196.00, 246.94, 293.66, 392.00, 587.33],
    ]
    for bar, notes in enumerate(prog):
        t0 = bar * 4 * beat
        mix_wrap(buf, gen_pad(notes[0], 4 * beat, 0.09), t0)
        mix_wrap(buf, gen_pad(notes[2], 4 * beat, 0.06), t0)
        for i in range(8):
            nf = notes[i % len(notes)] * (2.0 if i >= 5 else 1.0)
            mix_wrap(buf, gen_harp(nf, 1.1, 0.16), t0 + i * 0.5 * beat)

    write_wav("bgm_care.wav", finalize_loop(buf, 0.12))


# ==================== 3 AMBIENCE LOOPS (16kHz, 5.0s) ====================

def cross_loop_noise(noise: np.ndarray) -> np.ndarray:
    """Seamless circular crossfade for noise-based ambience."""
    n = len(noise)
    half = n // 2
    fade = np.linspace(0.0, 1.0, n, endpoint=False)
    win = np.sin(np.pi * fade)
    rolled = np.roll(noise, half)
    return noise * win + rolled * np.roll(win, half)


def gen_amb_rain():
    dur = 5.0
    n = int(AMB_SR * dur)
    rng = np.random.default_rng(501)
    white = rng.normal(0, 1, n)
    # Soft warm rain bed (smoothed high-end so loop seam stays gentle)
    low = np.convolve(white, np.ones(22) / 22, mode="same")
    rain = (white - low * 0.55) * 0.14
    rain = np.convolve(rain, np.array([0.25, 0.5, 0.25]), mode="same")
    rain = cross_loop_noise(rain)
    # Subtle water droplets well inside safe interior (never touching seam)
    for idx in range(1, 13):
        pos = int((0.28 + idx * 0.34 + (idx % 3) * 0.05) * AMB_SR)
        if pos + 700 >= n - 800:
            continue
        dn = 700
        dt = np.linspace(0, dn / AMB_SR, dn, endpoint=False)
        f = 950 + (idx % 5) * 240
        drop = np.sin(2 * np.pi * f * dt) * np.exp(-26 * dt) * 0.08
        rain[pos : pos + dn] += drop
    # Zero-seam boundary taper + circular smooth so samples[-1] == samples[0] == 0
    seam = int(0.015 * AMB_SR)
    ramp = 0.5 * (1.0 - np.cos(np.pi * np.linspace(0, 1, seam)))
    rain[:seam] *= ramp
    rain[-seam:] *= ramp[::-1]
    write_wav("amb_rain.wav", rain, sr=AMB_SR)


def gen_amb_gala():
    dur = 5.0
    n = int(AMB_SR * dur)
    rng = np.random.default_rng(502)
    white = rng.normal(0, 1, n)
    # Warm low murmur room tone
    murmur = np.convolve(white, np.ones(42) / 42, mode="same") * 0.22
    murmur = cross_loop_noise(murmur)
    # Subtle champagne glass clinks
    for pos_s, f in [(0.8, 2240), (2.4, 2680), (4.1, 2410)]:
        pos = int(pos_s * AMB_SR)
        dn = int(0.42 * AMB_SR)
        dt = np.linspace(0, dn / AMB_SR, dn, endpoint=False)
        clink = (np.sin(2 * np.pi * f * dt) + 0.5 * np.sin(2 * np.pi * f * 1.48 * dt)) * np.exp(-14 * dt) * 0.06
        end = min(n, pos + dn)
        murmur[pos:end] += clink[: end - pos]
    write_wav("amb_gala.wav", murmur, sr=AMB_SR)


def gen_amb_live():
    dur = 5.0
    n = int(AMB_SR * dur)
    rng = np.random.default_rng(503)
    white = rng.normal(0, 1, n)
    room = np.convolve(white, np.ones(28) / 28, mode="same") * 0.14
    room = cross_loop_noise(room)
    # Soft studio shimmer & notification blips
    for i in range(10):
        pos = int((0.25 + i * 0.47) * AMB_SR)
        dn = int(0.14 * AMB_SR)
        dt = np.linspace(0, dn / AMB_SR, dn, endpoint=False)
        f = 1320 + (i % 4) * 220
        blip = np.sin(2 * np.pi * f * dt) * np.exp(-24 * dt) * 0.045
        end = min(n, pos + dn)
        room[pos:end] += blip[: end - pos]
    write_wav("amb_live.wav", room, sr=AMB_SR)


# ==================== 32 SFX ====================

def gen_brush_scrub():
    dur = 0.24
    n = int(SR * dur)
    rng = np.random.default_rng(42)
    white = rng.normal(0, 1, n)
    t = np.linspace(0, dur, n, endpoint=False)
    mod = np.sin(np.pi * t / dur) ** 1.2 * (0.6 + 0.4 * np.sin(2 * np.pi * 12 * t))
    smooth = np.convolve(white, np.ones(12) / 12, mode="same")
    hp = white - smooth
    sig = hp * mod * 0.38
    write_wav("sfx_brush_scrub.wav", sig)


def gen_care_spray():
    """Crisp luxury foam mist spray hiss."""
    dur = 0.26
    n = int(SR * dur)
    rng = np.random.default_rng(601)
    white = rng.normal(0, 1, n)
    smooth = np.convolve(white, np.ones(5) / 5, mode="same")
    hp = white - smooth
    t = np.linspace(0, dur, n, endpoint=False)
    burst = np.minimum(1.0, t / 0.015) * np.exp(-10 * t)
    sig = hp * burst * 0.46
    write_wav("sfx_care_spray.wav", sig)


def gen_care_cloth():
    """Silky velvet buffing swish + soft crystal gleam."""
    dur = 0.25
    n = int(SR * dur)
    rng = np.random.default_rng(602)
    white = rng.normal(0, 1, n)
    smooth = np.convolve(white, np.ones(8) / 8, mode="same")
    band = smooth - np.convolve(white, np.ones(22) / 22, mode="same")
    t = np.linspace(0, dur, n, endpoint=False)
    env = np.sin(np.pi * t / dur) ** 1.1
    gleam = np.sin(2 * np.pi * 2637 * t) * np.exp(-14 * t) * 0.08
    write_wav("sfx_care_cloth.wav", band * env * 0.65 + gleam)


def gen_cash_register():
    dur = 0.62
    n = int(SR * dur)
    buf = np.zeros(n)
    notes = [(1046.5, 0.0), (1318.5, 0.055), (1567.98, 0.11), (2093.0, 0.17)]
    for freq, offset in notes:
        s = gen_marimba(freq, 0.4, 0.35)
        idx = int(offset * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_cash_register.wav", buf)


def gen_stamp_slam():
    dur = 0.38
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    thump = np.sin(2 * np.pi * (145 * np.exp(-14 * t) + 45) * t) * env_exp(n, 16) * 0.7
    rng = np.random.default_rng(7)
    burst = rng.normal(0, 1, n) * env_exp(n, 28) * 0.45
    ring = gen_marimba(987.77, 0.26, 0.25)
    buf = thump + burst
    idx = int(0.08 * SR)
    buf[idx : idx + len(ring)] += ring[: n - idx]
    write_wav("sfx_stamp_slam.wav", buf)


def gen_polish_sparkle():
    dur = 0.72
    n = int(SR * dur)
    buf = np.zeros(n)
    arp = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0]
    for i, f in enumerate(arp):
        s = gen_marimba(f, 0.32, 0.24)
        idx = int(i * 0.055 * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_polish_sparkle.wav", buf)


def gen_crate_break():
    dur = 0.3
    n = int(SR * dur)
    rng = np.random.default_rng(99)
    noise = rng.normal(0, 1, n) * env_exp(n, 22) * 0.55
    hit = gen_marimba(440, 0.16, 0.28)
    buf = noise
    buf[: len(hit)] += hit
    write_wav("sfx_crate_break.wav", buf)


def gen_merge_chime():
    """Base C6 crystal marimba chord designed for smooth playbackRate pitch-scaling."""
    dur = 0.30
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    buf = gen_marimba(1046.5, dur, 0.42) + gen_marimba(1318.51, dur, 0.32)
    crystal = np.sin(2 * np.pi * 2093.0 * t) * np.exp(-18 * t) * 0.09
    write_wav("sfx_merge_chime.wav", buf + crystal)


def gen_ur_merge():
    """Lv.8+ UR grand diamond crystal chime + warm pad swell (distinct from renovate harp)."""
    dur = 0.92
    n = int(SR * dur)
    t_full = np.linspace(0, dur, n, endpoint=False)
    buf = np.zeros(n)
    # Warm low luxury pad foundation (F3 + C4)
    buf += (np.sin(2 * np.pi * 174.61 * t_full) + 0.6 * np.sin(2 * np.pi * 261.63 * t_full)) * np.minimum(1.0, t_full / 0.04) * np.exp(-2.8 * t_full) * 0.28
    # FM crystalline bells on bright Lydian chord
    bells = [698.46, 880.0, 1046.5, 1318.51, 1567.98, 1975.53, 2093.0]
    for i, f in enumerate(bells):
        bd = 0.42
        bn = int(SR * bd)
        bt = np.linspace(0, bd, bn, endpoint=False)
        mod = np.sin(2 * np.pi * (f * 2.41) * bt) * (1.8 * np.exp(-16 * bt))
        bell = np.sin(2 * np.pi * f * bt + mod) * np.minimum(1.0, bt / 0.004) * np.exp(-6.2 * bt) * 0.22
        idx = int(i * 0.036 * SR)
        end = min(n, idx + bn)
        buf[idx:end] += bell[: end - idx]
    write_wav("sfx_ur_merge.wav", buf)


def gen_gen_pop():
    dur = 0.16
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    freq = 260 + 620 * (1 - np.exp(-28 * t))
    phase = 2 * np.pi * np.cumsum(freq) / SR
    tone = np.sin(phase) * env_exp(n, 20) * 0.48
    rng = np.random.default_rng(314)
    air = rng.normal(0, 1, n)
    air = air - np.convolve(air, np.ones(18) / 18, mode="same")
    air *= np.sin(np.pi * np.minimum(t / 0.11, 1.0)) * np.exp(-18 * t) * 0.12
    write_wav("sfx_gen_pop.wav", tone + air)


def gen_crit_spawn():
    """Chief appraiser crit Lv.2 golden flash spawn."""
    dur = 0.42
    n = int(SR * dur)
    buf = np.zeros(n)
    for i, f in enumerate([783.99, 1046.5, 1318.51, 1567.98]):
        s = gen_marimba(f, 0.28, 0.28)
        idx = int(i * 0.045 * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_crit_spawn.wav", buf)


def gen_bubble_pop():
    dur = 0.18
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    freq = 2850 * np.exp(-8.5 * t) + 760
    phase = 2 * np.pi * np.cumsum(freq) / SR
    droplet = (np.sin(phase) + 0.24 * np.sin(2.01 * phase)) * env_exp(n, 24) * 0.36
    rng = np.random.default_rng(2718)
    snap = rng.normal(0, 1, n) * env_exp(n, 75) * 0.13
    write_wav("sfx_bubble_pop.wav", droplet + snap)


def gen_bubble_spawn():
    """Iridescent bubble floating up."""
    dur = 0.26
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    freq = 440 + 680 * (1 - np.exp(-12 * t))
    phase = 2 * np.pi * np.cumsum(freq) / SR
    sig = (np.sin(phase) + 0.2 * np.sin(2 * phase)) * env_exp(n, 14) * 0.38
    write_wav("sfx_bubble_spawn.wav", sig)


def gen_live_tap():
    dur = 0.12
    n = int(SR * dur)
    buf = np.zeros(n)
    first = gen_marimba(1760.0, 0.1, 0.31)
    second = gen_marimba(2349.32, 0.078, 0.24)
    buf[: len(first)] += first
    idx = int(0.026 * SR)
    end = min(n, idx + len(second))
    buf[idx:end] += second[: end - idx]
    write_wav("sfx_live_tap.wav", buf)


def gen_live_hype():
    """Livestream hype 85%+ x1.5 frenzy ignition."""
    dur = 0.56
    n = int(SR * dur)
    buf = np.zeros(n)
    notes = [659.25, 783.99, 987.77, 1318.51, 1567.98]
    for i, f in enumerate(notes):
        s = gen_marimba(f, 0.32, 0.28)
        idx = int(i * 0.05 * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_live_hype.wav", buf)


def gen_countdown_tick():
    dur = 0.11
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    sig = (np.sin(2 * np.pi * 1244.5 * t) + 0.3 * np.sin(2 * np.pi * 2489 * t)) * env_exp(n, 38) * 0.42
    write_wav("sfx_countdown_tick.wav", sig)


def gen_ui_click():
    dur = 0.09
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    rng = np.random.default_rng(1618)
    raw = rng.normal(0, 1, n)
    leather = np.convolve(raw, np.ones(9) / 9, mode="same") * env_exp(n, 58) * 0.42
    clasp = (
        np.sin(2 * np.pi * 620 * t) * np.exp(-48 * t) * 0.23
        + np.sin(2 * np.pi * 1860 * t) * np.exp(-72 * t) * 0.08
    )
    write_wav("sfx_ui_click.wav", leather + clasp)


def gen_drag_pick():
    dur = 0.11
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    rng = np.random.default_rng(701)
    suede = np.convolve(rng.normal(0, 1, n), np.ones(11) / 11, mode="same") * env_exp(n, 42) * 0.24
    tone = np.sin(2 * np.pi * (460 + 260 * t / dur) * t) * env_exp(n, 36) * 0.28
    write_wav("sfx_drag_pick.wav", suede + tone)


def gen_drop_tile():
    dur = 0.12
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    thump = np.sin(2 * np.pi * (240 * np.exp(-16 * t) + 120) * t) * env_exp(n, 32) * 0.40
    tap = gen_marimba(392.0, 0.10, 0.18)
    buf = thump
    buf[: len(tap)] += tap
    write_wav("sfx_drop_tile.wav", buf)


def gen_error_buzz():
    dur = 0.26
    n = int(SR * dur)
    buf = np.zeros(n)
    a = gen_marimba(220.0, 0.15, 0.34)
    b = gen_marimba(185.0, 0.18, 0.34)
    buf[: len(a)] += a
    idx = int(0.08 * SR)
    buf[idx : idx + len(b)] += b[: n - idx]
    write_wav("sfx_error_buzz.wav", buf)


def gen_unlock_dust():
    dur = 0.42
    n = int(SR * dur)
    buf = np.zeros(n)
    rng = np.random.default_rng(702)
    sweep = (rng.normal(0, 1, n) - np.convolve(rng.normal(0, 1, n), np.ones(7) / 7, mode="same")) * env_exp(n, 16) * 0.22
    buf += sweep
    for i, f in enumerate([659.25, 987.77, 1318.51, 1567.98]):
        s = gen_harp(f, 0.28, 0.24)
        idx = int(i * 0.048 * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_unlock_dust.wav", buf)


def gen_uv_scan():
    """High-tech UV torch electric sweep."""
    dur = 0.32
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    carrier = np.sin(2 * np.pi * (920 + 680 * np.sin(2 * np.pi * 3.5 * t)) * t)
    hum = np.sin(2 * np.pi * 180 * t) * 0.22
    mod = 0.65 + 0.35 * np.sin(2 * np.pi * 24 * t)
    env = np.sin(np.pi * t / dur) ** 0.7
    write_wav("sfx_uv_scan.wav", (carrier * 0.26 + hum) * mod * env)


def gen_coin_fly():
    dur = 0.16
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    sig = (
        np.sin(2 * np.pi * 2093.0 * t) * 0.36
        + np.sin(2 * np.pi * 3135.96 * t) * 0.22 * np.exp(-14 * t)
    ) * env_exp(n, 22)
    write_wav("sfx_coin_fly.wav", sig)


def gen_star_get():
    dur = 0.28
    n = int(SR * dur)
    buf = np.zeros(n)
    for i, f in enumerate([1174.66, 1567.98, 2349.32]):
        s = gen_harp(f, 0.20, 0.25)
        idx = int(i * 0.036 * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_star_get.wav", buf)


def gen_energy_gain():
    dur = 0.26
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    freq = 420 + 980 * (t / dur) ** 0.8
    phase = 2 * np.pi * np.cumsum(freq) / SR
    sig = (np.sin(phase) + 0.3 * np.sin(2 * phase)) * env_exp(n, 13) * 0.36
    write_wav("sfx_energy_gain.wav", sig)


def gen_drama_shock():
    """Comedic plot-twist bass drop + stinger."""
    dur = 0.45
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    drop_f = 220 * np.exp(-7.5 * t) + 55
    phase = 2 * np.pi * np.cumsum(drop_f) / SR
    sub = np.sin(phase) * env_exp(n, 8.0) * 0.55
    stinger = gen_pizz(622.25, 0.25, 0.28) + gen_pizz(659.25, 0.25, 0.25)
    buf = sub
    buf[: len(stinger)] += stinger
    write_wav("sfx_drama_shock.wav", buf)


def gen_drama_flash():
    """Snappy spotlight / camera flash counterattack."""
    dur = 0.28
    n = int(SR * dur)
    rng = np.random.default_rng(703)
    whoosh = (rng.normal(0, 1, n) - np.convolve(rng.normal(0, 1, n), np.ones(8) / 8, mode="same")) * env_exp(n, 18) * 0.32
    chord = gen_harp(1046.5, dur, 0.28) + gen_harp(1567.98, dur, 0.24)
    m = min(n, len(chord))
    buf = whoosh.copy()
    buf[:m] += chord[:m]
    write_wav("sfx_drama_flash.wav", buf)


def gen_renovate_magic():
    dur = 0.82
    n = int(SR * dur)
    buf = np.zeros(n)
    arp = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0]
    for i, f in enumerate(arp):
        s = gen_harp(f, 0.44, 0.25)
        idx = int(i * 0.055 * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_renovate_magic.wav", buf)


def gen_staff_hire():
    """Bright fanfare triad for staff onboarding."""
    dur = 0.58
    n = int(SR * dur)
    buf = np.zeros(n)
    notes = [(523.25, 0.0), (659.25, 0.07), (783.99, 0.14), (1046.5, 0.22)]
    for f, off in notes:
        s = gen_marimba(f, 0.34, 0.32)
        idx = int(off * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_staff_hire.wav", buf)


def gen_chest_open():
    """Milestone / codex / unlock celebration chime."""
    dur = 0.62
    n = int(SR * dur)
    buf = np.zeros(n)
    notes = [(587.33, 0.0), (739.99, 0.06), (880.00, 0.12), (1174.66, 0.18), (1479.98, 0.25)]
    for f, off in notes:
        s = gen_harp(f, 0.34, 0.28)
        idx = int(off * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_chest_open.wav", buf)


def gen_level_up():
    """Shop level-up & act completion triumphant fanfare."""
    dur = 0.78
    n = int(SR * dur)
    buf = np.zeros(n)
    notes = [(523.25, 0.0), (659.25, 0.08), (783.99, 0.16), (1046.5, 0.25), (1318.51, 0.34), (1567.98, 0.42)]
    for f, off in notes:
        s = gen_marimba(f, 0.36, 0.30)
        idx = int(off * SR)
        end = min(n, idx + len(s))
        buf[idx:end] += s[: end - idx]
    write_wav("sfx_level_up.wav", buf)


def gen_vault_store():
    """Leather luxury safe clasp lock click."""
    dur = 0.18
    n = int(SR * dur)
    t = np.linspace(0, dur, n, endpoint=False)
    thud = np.sin(2 * np.pi * 165 * t) * env_exp(n, 36) * 0.42
    latch = np.sin(2 * np.pi * 1480 * t) * np.exp(-42 * t) * 0.22
    idx = int(0.05 * SR)
    buf = thud
    buf[idx:] += latch[: n - idx]
    write_wav("sfx_vault_store.wav", buf)


def main():
    # 5 BGMs
    gen_bgm_lobby()
    gen_bgm_board()
    gen_bgm_drama()
    gen_bgm_live()
    gen_bgm_care()

    # 3 Ambiences
    gen_amb_rain()
    gen_amb_gala()
    gen_amb_live()

    # 32 SFX
    gen_brush_scrub()
    gen_care_spray()
    gen_care_cloth()
    gen_cash_register()
    gen_stamp_slam()
    gen_polish_sparkle()
    gen_crate_break()
    gen_merge_chime()
    gen_ur_merge()
    gen_gen_pop()
    gen_crit_spawn()
    gen_bubble_pop()
    gen_bubble_spawn()
    gen_live_tap()
    gen_live_hype()
    gen_countdown_tick()
    gen_ui_click()
    gen_drag_pick()
    gen_drop_tile()
    gen_error_buzz()
    gen_unlock_dust()
    gen_uv_scan()
    gen_coin_fly()
    gen_star_get()
    gen_energy_gain()
    gen_drama_shock()
    gen_drama_flash()
    gen_renovate_magic()
    gen_staff_hire()
    gen_chest_open()
    gen_level_up()
    gen_vault_store()


if __name__ == "__main__":
    main()
