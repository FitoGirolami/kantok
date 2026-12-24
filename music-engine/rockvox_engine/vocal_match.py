"""
KANTOK Vocal Match — Extractor acústico determinista en Python para vocals.wav.

Replica 1:1 el análisis de src/dsp/vocalMatchAnalyzer.ts para precalcular y guardar
vocal_match.json dentro de cada paquete .rockvox, evitando recalcularlo en cada
reproducción en el navegador.

Distingue explícitamente parámetros MEDIDOS de parámetros ESTIMADOS.
No realiza clonación de voz ni altera la identidad del usuario.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf


def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(value)))


def _linear_to_db(value: float, floor_db: float = -96.0) -> float:
    if value <= 1e-6:
        return floor_db
    return max(floor_db, 20.0 * math.log10(float(value)))


def _percentile(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return -60.0
    idx = int(_clamp(math.floor((len(sorted_vals) - 1) * p), 0, len(sorted_vals) - 1))
    return sorted_vals[idx]


def analyze_vocal_match_samples(
    samples: np.ndarray,
    sample_rate: int,
    source_name: str = "vocals.wav",
) -> dict[str, Any]:
    """Analiza una señal vocal mono float32 y genera el perfil JSON compatible con VocalMatchProfile."""
    mono = np.asarray(samples, dtype=np.float32)
    if mono.ndim > 1:
        mono = np.mean(mono, axis=1, dtype=np.float32)

    n = int(mono.shape[0])
    duration_sec = n / max(1, sample_rate)

    # 1. Nivel global RMS y Peak
    if n > 0:
        global_rms = float(np.sqrt(np.mean(np.square(mono, dtype=np.float64))))
        global_peak = float(np.max(np.abs(mono)))
    else:
        global_rms = 0.0
        global_peak = 0.0

    rms_dbfs = round(_linear_to_db(global_rms), 2)
    peak_dbfs = round(_linear_to_db(global_peak), 2)
    crest_factor_db = round(max(0.0, peak_dbfs - rms_dbfs), 2)

    # 2. Análisis por tramas de 50 ms para rango dinámico y decaimiento temporal (indicio de reverb)
    frame_len = max(256, int(round(sample_rate * 0.05)))
    frame_count = n // frame_len

    frame_rms_dbs: list[float] = []
    voiced_rms_dbs: list[float] = []
    if frame_count > 0:
        framed = mono[: frame_count * frame_len].reshape(frame_count, frame_len)
        frame_rms = np.sqrt(np.mean(np.square(framed, dtype=np.float64), axis=1))
        for val in frame_rms:
            db = _linear_to_db(float(val))
            frame_rms_dbs.append(db)
            if db > -40.0:
                voiced_rms_dbs.append(db)

    voiced_frame_ratio = round(len(voiced_rms_dbs) / max(1, frame_count), 3)
    sorted_voiced = sorted(voiced_rms_dbs)
    dynamic_range_db = round(
        max(0.0, _percentile(sorted_voiced, 0.95) - _percentile(sorted_voiced, 0.10)),
        2,
    )

    tail_sum = 0.0
    tail_obs = 0
    for f in range(1, max(1, len(frame_rms_dbs) - 6)):
        if frame_rms_dbs[f] > -22.0 and frame_rms_dbs[f + 1] < frame_rms_dbs[f] - 6.0:
            decay300 = (frame_rms_dbs[f + 3] + frame_rms_dbs[f + 5]) * 0.5
            drop = frame_rms_dbs[f] - decay300
            score = _clamp(1.0 - (drop - 12.0) / 26.0, 0.0, 1.0)
            tail_sum += score
            tail_obs += 1

    reverb_tail_ratio = round((tail_sum / tail_obs) if tail_obs > 0 else 0.25, 3)
    if reverb_tail_ratio < 0.28:
        reverb_category = "dry"
    elif reverb_tail_ratio < 0.58:
        reverb_category = "studio_room"
    else:
        reverb_category = "hall"

    # 3. Análisis espectral por bandas (FFT 2048 con ventana Hann sobre hasta 160 tramas vocales activas)
    fft_size = 2048
    hann = np.hanning(fft_size).astype(np.float64)
    active_starts = [
        f * frame_len
        for f in range(frame_count)
        if frame_rms_dbs[f] > -36.0 and f * frame_len + fft_size <= n
    ]

    max_windows = 160
    stride = max(1, len(active_starts) // max_windows) if active_starts else 1
    selected_starts = active_starts[::stride][:max_windows]

    freqs = np.fft.rfftfreq(fft_size, d=1.0 / sample_rate)
    # Excluir bin DC (0) y Nyquist para empatar con b = 1..halfFft-1 en vocalMatchAnalyzer.ts
    valid_slice = slice(1, fft_size // 2)
    f_valid = freqs[valid_slice]

    mask_sub = f_valid < 120.0
    mask_warmth = (f_valid >= 120.0) & (f_valid < 350.0)
    mask_low_mid = (f_valid >= 350.0) & (f_valid < 800.0)
    mask_presence = (f_valid >= 1500.0) & (f_valid < 4500.0)
    mask_sibilance = (f_valid >= 5500.0) & (f_valid < 9000.0)
    mask_air = (f_valid >= 9000.0) & (f_valid <= 15000.0)

    e_sub = 0.0
    e_warmth = 0.0
    e_low_mid = 0.0
    e_presence = 0.0
    e_sibilance = 0.0
    e_air = 0.0
    e_total = 0.0
    centroid_num = 0.0
    centroid_den = 0.0

    for start in selected_starts:
        seg = mono[start : start + fft_size].astype(np.float64) * hann
        spec = np.fft.rfft(seg)[valid_slice]
        mag_sq = (spec.real * spec.real) + (spec.imag * spec.imag)
        mag = np.sqrt(mag_sq)

        e_total += float(np.sum(mag_sq))
        centroid_num += float(np.sum(f_valid * mag))
        centroid_den += float(np.sum(mag))

        e_sub += float(np.sum(mag_sq[mask_sub]))
        e_warmth += float(np.sum(mag_sq[mask_warmth]))
        e_low_mid += float(np.sum(mag_sq[mask_low_mid]))
        e_presence += float(np.sum(mag_sq[mask_presence]))
        e_sibilance += float(np.sum(mag_sq[mask_sibilance]))
        e_air += float(np.sum(mag_sq[mask_air]))

    safe_total = max(e_total, 1e-12)

    def rel_db(energy: float) -> float:
        return round(_clamp(10.0 * math.log10(max(energy, 1e-12) / safe_total), -48.0, 0.0), 2)

    bands_db_relative = {
        "subLow": rel_db(e_sub),
        "warmth": rel_db(e_warmth),
        "lowMid": rel_db(e_low_mid),
        "presence": rel_db(e_presence),
        "sibilance": rel_db(e_sibilance),
        "air": rel_db(e_air),
    }

    spectral_centroid_hz = round((centroid_num / centroid_den) if centroid_den > 0 else 1400.0, 1)
    sibilance_ratio_db = round(
        _clamp(bands_db_relative["sibilance"] - bands_db_relative["lowMid"], -30.0, 15.0),
        2,
    )

    # 4. Indicios estimados (claramente etiquetados como estimaciones)
    compression_hint = round(_clamp(1.0 - (crest_factor_db - 7.0) / 14.0, 0.15, 0.92), 3)
    harmonic_density_hint = round(
        _clamp(((bands_db_relative["presence"] + 18.0) / 16.0) * 0.6 + compression_hint * 0.4, 0.05, 0.85),
        3,
    )

    measured = {
        "sampleRate": int(sample_rate),
        "analyzedDurationSec": round(duration_sec, 2),
        "voicedFrameRatio": voiced_frame_ratio,
        "rmsDbfs": rms_dbfs,
        "peakDbfs": peak_dbfs,
        "crestFactorDb": crest_factor_db,
        "dynamicRangeDb": dynamic_range_db,
        "spectralCentroidHz": spectral_centroid_hz,
        "bandsDbRelative": bands_db_relative,
        "sibilanceRatioDb": sibilance_ratio_db,
    }

    estimated = {
        "reverbTailRatio": reverb_tail_ratio,
        "reverbCategory": reverb_category,
        "harmonicDensityHint": harmonic_density_hint,
        "compressionHint": compression_hint,
        "disclaimer": (
            "Los parámetros de reverberación, compresión y densidad armónica son estimaciones "
            "acústicas derivadas de vocals.wav; no identifican ni garantizan la cadena de "
            "hardware/plugins original del estudio."
        ),
    }

    # 5. Objetivos DSP acotados que preservan la identidad vocal del usuario
    warmth_gain_db = round(_clamp((bands_db_relative["warmth"] - (-9.5)) * 0.32, -3.5, 3.5), 1)
    low_mid_gain_db = round(_clamp((bands_db_relative["lowMid"] - (-6.5)) * 0.25, -3.0, 2.5), 1)
    presence_gain_db = round(_clamp((bands_db_relative["presence"] - (-11.5)) * 0.35 + 1.2, -2.5, 4.5), 1)
    air_gain_db = round(_clamp((bands_db_relative["air"] - (-22.0)) * 0.28 + 0.8, -2.5, 4.0), 1)

    dsp_targets = {
        "highPassHz": 95 if bands_db_relative["subLow"] < -18.0 else 80,
        "warmthGainDb": warmth_gain_db,
        "lowMidGainDb": low_mid_gain_db,
        "presenceGainDb": presence_gain_db,
        "airGainDb": air_gain_db,
        "deEsserThresholdDb": -24 if sibilance_ratio_db > -8.0 else -18,
        "deEsserMaxCutDb": 5.5 if sibilance_ratio_db > -8.0 else 3.5,
        "compressorThresholdDb": round(_clamp(-12.0 - compression_hint * 14.0, -26.0, -12.0), 1),
        "compressorRatio": round(_clamp(2.5 + compression_hint * 4.0, 2.5, 6.5), 1),
        "saturationDrive": round(_clamp(harmonic_density_hint * 0.28, 0.04, 0.26), 3),
        "reverbWet": round(_clamp(0.08 + reverb_tail_ratio * 0.26, 0.08, 0.34), 3),
        "reverbDecaySec": round(_clamp(0.9 + reverb_tail_ratio * 1.2, 0.9, 2.1), 2),
        "delayWet": round(_clamp(0.04 + reverb_tail_ratio * 0.10, 0.04, 0.14), 3),
        "delayTimeMs": 95 if reverb_category == "dry" else (118 if reverb_category == "studio_room" else 138),
    }

    return {
        "sourceName": source_name,
        "analyzedAt": datetime.now(timezone.utc).isoformat(),
        "measured": measured,
        "estimated": estimated,
        "dspTargets": dsp_targets,
    }


def analyze_vocal_match_file(vocals_wav: Path, source_name: str | None = None) -> dict[str, Any]:
    """Carga stems/vocals.wav con soundfile y calcula su perfil KANTOK Vocal Match."""
    data, sr = sf.read(str(vocals_wav), dtype="float32", always_2d=True)
    mono = np.mean(data, axis=1, dtype=np.float32)
    return analyze_vocal_match_samples(mono, int(sr), source_name or vocals_wav.name)
