import argparse
import json
import math
import wave
from pathlib import Path
import numpy as np
from scipy.fft import rfft, rfftfreq

GAME_DIR = Path(__file__).resolve().parents[1]
AUDIO_DIR = GAME_DIR / "public" / "assets" / "audio"


def read_wav(path: Path):
    with wave.open(str(path), "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        framerate = wf.getframerate()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)

    if sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    elif sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float64) - 128.0) / 128.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float64) / 2147483648.0
    else:
        raise ValueError(f"Unsupported sample width {sampwidth}")

    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    return data, framerate, channels


def log_band_fingerprint(samples: np.ndarray, sr: int, bands: int = 32):
    if len(samples) < 64:
        return np.zeros(bands)
    win = np.hanning(len(samples))
    spec = np.abs(rfft(samples * win))
    freqs = rfftfreq(len(samples), 1.0 / sr)
    edges = np.geomspace(60.0, min(14000.0, sr / 2.0 - 10.0), bands + 1)
    vec = np.zeros(bands, dtype=np.float64)
    for i in range(bands):
        mask = (freqs >= edges[i]) & (freqs < edges[i + 1])
        vec[i] = float(np.mean(spec[mask])) if np.any(mask) else 0.0
    vec = np.log1p(vec)
    norm = np.linalg.norm(vec)
    return vec / norm if norm > 1e-12 else vec


def analyze_wav(path: Path):
    name = path.name
    kind = "bgm" if name.startswith("bgm_") else ("amb" if name.startswith("amb_") else "sfx")
    issues = []
    try:
        samples, sr, ch = read_wav(path)
    except Exception as exc:
        return {"file": name, "kind": kind, "error": str(exc), "issues": ["decode_failed"]}, None

    dur = len(samples) / float(sr)
    peak = float(np.max(np.abs(samples))) if len(samples) else 0.0
    rms = float(np.sqrt(np.mean(samples ** 2))) if len(samples) else 0.0
    dc = float(np.mean(samples)) if len(samples) else 0.0
    peak_dbfs = round(20.0 * math.log10(max(peak, 1e-9)), 2)
    rms_dbfs = round(20.0 * math.log10(max(rms, 1e-9)), 2)

    # Consecutive near-full-scale samples -> hard clipping
    clipped_mask = np.abs(samples) >= 0.995
    clipped_count = int(np.sum(clipped_mask))
    if clipped_count >= 8:
        issues.append(f"hard_clipping:{clipped_count}_samples")

    if rms_dbfs < -38.0:
        issues.append(f"too_quiet:{rms_dbfs}dBFS")
    elif rms_dbfs > -4.5:
        issues.append(f"too_loud:{rms_dbfs}dBFS")

    if abs(dc) > 0.025:
        issues.append(f"dc_offset:{round(dc, 4)}")

    if kind == "bgm" and dur < 4.0:
        issues.append(f"bgm_too_short:{round(dur, 2)}s")
    elif kind == "amb" and dur < 3.0:
        issues.append(f"amb_too_short:{round(dur, 2)}s")
    elif kind == "sfx" and (dur < 0.025 or dur > 4.5):
        issues.append(f"sfx_duration_out_of_range:{round(dur, 2)}s")

    seam_jump = None
    if kind in ("bgm", "amb") and len(samples) > 100:
        seam_jump = round(float(abs(samples[-1] - samples[0])), 4)
        # Check cross-fade boundary jump against RMS
        if seam_jump > max(0.14, rms * 1.6):
            issues.append(f"loop_seam_click:jump={seam_jump}")

    fp = log_band_fingerprint(samples, sr) if kind == "sfx" else None

    return {
        "file": name,
        "kind": kind,
        "sampleRate": sr,
        "channels": ch,
        "durationSec": round(dur, 3),
        "peakDbfs": peak_dbfs,
        "rmsDbfs": rms_dbfs,
        "clippedSamples": clipped_count,
        "seamJump": seam_jump,
        "issues": issues,
    }, fp


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=str(GAME_DIR / "qa" / "runs" / "latest" / "audio_dsp_audit.json"))
    args = parser.parse_args()

    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    wavs = sorted(AUDIO_DIR.glob("*.wav"))
    tracks = []
    sfx_fps = []
    for w in wavs:
        info, fp = analyze_wav(w)
        tracks.append(info)
        if fp is not None:
            sfx_fps.append((info["file"], info["durationSec"], fp))

    # Pairwise spectral similarity check among SFX
    similar_pairs = []
    for i in range(len(sfx_fps)):
        n1, d1, f1 = sfx_fps[i]
        for j in range(i + 1, len(sfx_fps)):
            n2, d2, f2 = sfx_fps[j]
            dur_ratio = min(d1, d2) / max(d1, d2, 1e-6)
            if dur_ratio < 0.88:
                continue
            sim = float(np.dot(f1, f2))
            if sim > 0.992:
                similar_pairs.append({"a": n1, "b": n2, "cosineSimilarity": round(sim, 4), "durRatio": round(dur_ratio, 3)})

    failures = [t for t in tracks if any(i.startswith(("decode_failed", "hard_clipping")) for i in t["issues"])]
    warnings = [t for t in tracks if t["issues"] and t not in failures]

    status = "FAIL" if failures else ("WARN" if (warnings or similar_pairs) else "PASS")
    report = {
        "status": status,
        "totalWavs": len(tracks),
        "bgmCount": sum(1 for t in tracks if t["kind"] == "bgm"),
        "ambCount": sum(1 for t in tracks if t["kind"] == "amb"),
        "sfxCount": sum(1 for t in tracks if t["kind"] == "sfx"),
        "failures": failures,
        "warnings": warnings,
        "similarSfxPairs": similar_pairs,
        "tracks": tracks,
    }
    out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"=== Audio DSP Audit ({status}) ===")
    print(f"Scanned {len(tracks)} WAVs (BGM={report['bgmCount']}, AMB={report['ambCount']}, SFX={report['sfxCount']}) | failures={len(failures)} | warnings={len(warnings)} | similarPairs={len(similar_pairs)}")
    for t in (failures + warnings)[:8]:
        print(f"  - {t['file']}: {', '.join(t['issues'])}")
    for p in similar_pairs[:5]:
        print(f"  - Similar SFX: {p['a']} <-> {p['b']} (cos={p['cosineSimilarity']})")


if __name__ == "__main__":
    main()
