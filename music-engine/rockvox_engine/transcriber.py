"""
Módulo de transcripción y sincronización de letras usando faster-whisper (MIT).
Opera preferentemente sobre la pista vocal aislada (stems/vocals.wav) para
maximizar precisión en español (rock argentino, chileno y latinoamericano).

Compatibilidad Pascal sm_61 (GTX 1060):
- CTranslate2 en sm_61 soporta {'float32', 'int8_float32', 'int8'} (NO float16).
- Intenta 'int8_float32' en CUDA (menor consumo VRAM) -> 'float32' en CUDA -> respaldo limpio 'int8' en CPU.
- No inventa letras: marca segmentos y palabras con baja confianza como inciertos.
"""

from __future__ import annotations

import math
import time
from pathlib import Path
from typing import Any


def format_lrc_timestamp(seconds: float) -> str:
    safe = max(0.0, float(seconds))
    mins = int(safe // 60)
    rem = safe - mins * 60
    return f"[{mins:02d}:{rem:05.2f}]"


def build_lrc_text(
    lines: list[dict[str, Any]],
    title: str | None = None,
    artist: str | None = None,
) -> str:
    out: list[str] = []
    if title:
        out.append(f"[ti:{title}]")
    if artist:
        out.append(f"[ar:{artist}]")
    out.append("[by:ROCK & VOZ Music Engine (faster-whisper local)]")
    out.append("")
    for line in lines:
        ts = format_lrc_timestamp(line["startSec"])
        text = line["text"].strip()
        if text:
            out.append(f"{ts}{text}")
    return "\n".join(out) + "\n"


def build_plain_lyrics_text(lines: list[dict[str, Any]]) -> str:
    """Genera lyrics.txt limpio preservando únicamente líneas detectadas."""
    out = [line["text"].strip() for line in lines if line.get("text", "").strip()]
    return ("\n".join(out) + "\n") if out else ""


def transcribe_vocals_faster_whisper(
    vocals_wav: Path,
    language: str = "es",
    model_size: str = "medium",
    device: str = "cuda",
    fp16_recommended: bool = False,
    min_confidence_flag: float = 0.55,
    min_word_confidence_flag: float = 0.55,
) -> dict[str, Any]:
    """
    Transcribe voz aislada con marcas de tiempo por segmento y por palabra.
    Registra si hubo respaldo a CPU y conserva niveles de confianza reales.
    """
    from faster_whisper import WhisperModel
    import librosa
    import numpy as np

    t0 = time.perf_counter()

    # Cargar vocals.wav a 16 kHz mono float32 vía librosa/soundfile para evitar
    # incompatibilidades de PyAV >= 19 con decode_audio(..., metadata_errors="ignore")
    audio_16k, _ = librosa.load(str(vocals_wav), sr=16000, mono=True)
    audio_16k = np.asarray(audio_16k, dtype=np.float32)

    attempts: list[tuple[str, str]] = []
    if device == "cuda":
        if fp16_recommended:
            attempts.extend([("cuda", "float16"), ("cuda", "int8_float32"), ("cpu", "int8")])
        else:
            # Pascal sm_61: int8_float32 ahorra VRAM y evita incompatibilidad fp16
            attempts.extend([("cuda", "int8_float32"), ("cuda", "float32"), ("cpu", "int8")])
    else:
        attempts.append(("cpu", "int8"))

    model = None
    used_device = "cpu"
    used_compute = "int8"
    fallback_notes: list[str] = []

    for dev_try, ct_try in attempts:
        try:
            candidate = WhisperModel(model_size, device=dev_try, compute_type=ct_try)
            # Ejecutar una verificación real al transcribir dentro del bucle si CUDA falla en inferencia
            model = candidate
            used_device = dev_try
            used_compute = ct_try
            break
        except Exception as exc:
            fallback_notes.append(f"{dev_try}/{ct_try} failed init: {type(exc).__name__}: {exc}")

    if model is None:
        raise RuntimeError(f"No se pudo inicializar faster-whisper: {'; '.join(fallback_notes)}")

    def run_transcribe(m: Any) -> tuple[list[Any], Any]:
        seg_gen, info_obj = m.transcribe(
            audio_16k,
            language=language,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 450},
            word_timestamps=True,
            condition_on_previous_text=False,
            no_speech_threshold=0.65,
        )
        return list(seg_gen), info_obj

    try:
        raw_segments, info = run_transcribe(model)
    except Exception as exc:
        if used_device == "cuda":
            fallback_notes.append(
                f"CUDA inference fallback ({used_compute} -> cpu/int8): {type(exc).__name__}: {exc}"
            )
            model = WhisperModel(model_size, device="cpu", compute_type="int8")
            used_device = "cpu"
            used_compute = "int8"
            raw_segments, info = run_transcribe(model)
        else:
            raise

    lines: list[dict[str, Any]] = []
    confidences: list[float] = []
    low_conf_words_count = 0
    total_words_count = 0

    for seg in raw_segments:
        text = (seg.text or "").strip()
        if not text:
            continue

        seg_conf = round(max(0.0, min(1.0, math.exp(float(seg.avg_logprob)))), 3)
        no_speech = round(float(seg.no_speech_prob), 3)

        # Descartar alucinaciones puras en silencio/instrumental
        if no_speech >= 0.85 and seg_conf < 0.35:
            continue

        words: list[dict[str, Any]] = []
        if seg.words:
            for w in seg.words:
                w_prob = round(float(w.probability), 3)
                w_uncertain = w_prob < min_word_confidence_flag
                total_words_count += 1
                if w_uncertain:
                    low_conf_words_count += 1
                words.append(
                    {
                        "word": w.word.strip(),
                        "startSec": round(float(w.start), 3),
                        "endSec": round(float(w.end), 3),
                        "confidence": w_prob,
                        "uncertain": w_uncertain,
                    }
                )

        uncertain = seg_conf < min_confidence_flag or no_speech > 0.55
        confidences.append(seg_conf)
        lines.append(
            {
                "id": len(lines) + 1,
                "startSec": round(float(seg.start), 3),
                "endSec": round(float(seg.end), 3),
                "text": text,
                "confidence": seg_conf,
                "noSpeechProb": no_speech,
                "uncertain": uncertain,
                "words": words,
            }
        )

    avg_conf = round(sum(confidences) / len(confidences), 3) if confidences else 0.0
    elapsed = round(time.perf_counter() - t0, 2)

    return {
        "engine": "faster-whisper",
        "model": model_size,
        "device": used_device,
        "computeType": used_compute,
        "fallbackNotes": fallback_notes,
        "detectedLanguage": info.language,
        "languageProbability": round(float(info.language_probability), 3),
        "averageConfidence": avg_conf,
        "lineCount": len(lines),
        "uncertainLineCount": sum(1 for l in lines if l["uncertain"]),
        "wordCount": total_words_count,
        "lowConfidenceWordCount": low_conf_words_count,
        "elapsedSec": elapsed,
        "lines": lines,
    }
