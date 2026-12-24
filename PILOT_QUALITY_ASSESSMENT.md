# ROCK & VOZ — Evaluación de Calidad del Piloto Real (Fase I-B)

**Canción piloto evaluada:** `14-ciudad-baig-n.rockvox` (`5 min 27 s`, rock argentino)  
**Estado:** Métricas objetivas medidas y auditadas · **Evaluación perceptiva/humana PENDIENTE de confirmación del fundador**.

---

## 1. Diagnóstico Técnico Objetivo de los Resultados Reales

| Dimensión | Métrica Real Medida | Valoración Técnica Objetiva | Acción / Recomendación |
| :--- | :--- | :--- | :--- |
| **Integridad y Alineación de Stems** | `maxFrameDelta = 0` (`14,435,712` muestras en las 5 pistas), `0` muestras con clipping, `13/13` SHA-256 OK | **Sobresaliente** | Sin desincronización posible entre pistas por reloj `AudioContext`. |
| **Rendimiento en GTX 1060 (`sm_61`)** | `183.52 s` totales (`Demucs` 61.7 s, `faster-whisper` 50.0 s en GPU `int8_float32`, `Librosa` 64.4 s), 0 fugas VRAM | **Sobresaliente** | Viable para uso local doméstico sin infraestructura externa. |
| **Tempo y Estabilidad Rítmica** | `117.5 BPM`, `606` pulsos, estabilidad `0.976` | **Muy sólida** | Adecuada para sincronización futura de compases y metrónomo visual. |
| **Tonalidad y Acordes** | `E minor` (`conf=0.838`, margen `0.101`), `158/164` ventanas (`96.3%`) sobre umbral | **Buena (pendiente de oído humano)** | Confirmar auditivamente si el centro tonal percibido coincide con Mi menor. |
| **Transcripción (`faster-whisper medium`)** | `31` líneas, `232` palabras, confianza media `0.748`, `21/31` líneas marcadas `uncertain`, `24/232` palabras `< 0.55` | **Funcional con revisión manual recomendada** | Esperable en rock argentino con voz rasgada y reverberación; el editor manual en UI permite pulir errores y exportar `.lrc`/`.json`. |
| **Extracción Melódica (`librosa.pyin`)** | `121` notas, `93` silencios, **`voicedRatio = 0.079` (7.9%)**, confianza `0.68`, rango `A#2–F5` | **Limitación importante detectada** | La voz rasgada/aperiódica provoca que `pYIN` descarte muchos fragmentos en vez de inventar notas, y genera algunos outliers agudos (`F5`). Evaluar **`torchcrepe` (PyTorch MIT)** + filtro mediano anti-octava antes de depender de `melody.json` para corrección automática en Fase II. |
| **Tamaño del Paquete ROCKVOX** | `277.11 MB` (5 WAV PCM 16-bit de `55.07 MB` c/u) | **Funcional pero pesado en disco** | Evaluar opción de compresión FLAC/Opus para stems en ROCKVOX v1.1 y/o almacenar biblioteca en disco `F:`. |

---

## 2. Hallazgos Clave del Experimento Real (Valor Real de Haber Probado Rock Argentino Auténtico)

1. **`Demucs + faster-whisper` corren 100% en GPU Pascal (`sm_61`):** Contra el temor inicial de incompatibilidad, tanto `htdemucs` como `faster-whisper medium` (`int8_float32`) ejecutaron completamente en la GTX 1060 sin fallback a CPU y sin agotar los 6 GB de VRAM.
2. **La voz rasgada del rock argentino exige un extractor de $f_0$ más robusto que `pYIN` estándar:** Un `voicedRatio` de `7.9%` confirma que un algoritmo estrictamente basado en periodicidad temporal descarta pasajes cantados con distorsión glotal. Para Fase II (corrección guiada por melodía), incorporar `torchcrepe` (que aprovecha PyTorch CUDA ya instalado) es una mejora de altísimo impacto.
3. **El marcado de incertidumbre y el editor manual de letras son indispensables:** Que `21/31` líneas se marquen `uncertain` demuestra honestidad del sistema (no disfraza errores de ASR cantado como certeza) y valida la utilidad del editor manual integrado en `RockvoxKaraokePanel`.

---

## 3. Evaluación Humana (Pendiente — No Aprobada Automáticamente)

Todos los aspectos perceptivos (limpieza de guitarras/voz, naturalidad, fidelidad real de la letra, exactitud auditiva de la melodía, micrófono y latencia percibida) permanecen **PENDIENTES DE VALIDACIÓN HUMANA** en [PILOT_VALIDATION_CHECKLIST.md](./PILOT_VALIDATION_CHECKLIST.md).
