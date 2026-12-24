# ROCK & VOZ — Matriz de Licencias del Motor de Inteligencia Musical

> **Auditoría de licencias verificadas (Fase I-B)** para garantizar un ecosistema **open source permisivo, auditable y ejecutable 100% localmente** sin servicios comerciales de pago.

---

## 1. Comparativa de Candidatos Evaluados

| Herramienta / Modelo | Categoría | Licencia de Código | Consideraciones de Pesos / Dependencias | Compatibilidad GTX 1060 (6 GB) | Decisión ROCK & VOZ |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Demucs v4 (`htdemucs`)** *(Meta FAIR)* | Separación 4 stems (voz, batería, bajo, otros) | **MIT** | Pesos oficiales bajo MIT; excelente balance calidad/velocidad | **Óptima** (~2.5 GB VRAM) | **SELECCIONADO (Principal)** |
| **Ultimate Vocal Remover (UVR)** | GUI de separación multi-modelo | **MIT** (aplicación GUI) | Cada modelo de terceros descargado dentro de UVR posee licencia propia; es app de escritorio, no librería CLI ligera | Alta | Referencia (reemplazado por CLI modular) |
| **MDX-Net (vía `audio-separator`)** | Separación vocal/instrumental ONNX | **MIT** (wrapper) | Pesos comunitarios variados: auditar tarjeta de modelo por archivo | Alta (ONNX CPU/CUDA) | **Opcional Fase II-B** para mejora de aislamiento vocal |
| **BS-RoFormer / Mel-Band RoFormer** | Separación vocal SOTA (Transformers) | **MIT** (código ref.) | Pesos de terceros (ByteDance/comunidad) requieren auditoría individual; alto consumo de VRAM | Justa al límite de 6 GB | **Evaluación futura** (no requerido en piloto) |
| **OpenAI Whisper** | Transcripción ASR | **MIT** | Más lento y mayor consumo de VRAM que CTranslate2 | Media | Superado por `faster-whisper` |
| **faster-whisper** *(SYSTRAN / CTranslate2)* | Transcripción ASR rápida con timestamps por palabra y VAD | **MIT** | Pesos Whisper bajo MIT; motor CTranslate2 bajo MIT; hasta 4x más rápido y soporta `int8` | **Óptima** (`cuda float32` o `cpu int8`) | **SELECCIONADO (Principal)** |
| **WhisperX** *(m-bain)* | Alineación forzada a nivel fonema/palabra | **BSD-2-Clause** | Depende de modelos externos de alineación (`wav2vec2`) y diarización (`pyannote`, que puede exigir token/condiciones de uso) | Media-Alta | **Opcional futuro** (solo módulo de alineación sin pyannote) |
| **Librosa (`pYIN`, `chroma_cqt`, `beat_track`)** | Extracción $f_0$, notas, BPM, tonalidad y acordes | **ISC** (equivalente a MIT) | Sin pesos propietarios; determinista, liviano y ejecutable en CPU | **Óptima** (<400 MB RAM) | **SELECCIONADO (Principal)** |
| **Basic Pitch** *(Spotify)* | Audio a MIDI polifónico | **Apache-2.0** | Requiere TensorFlow / CoreML / ONNX; pensado para polifonía general (más propenso a notas espurias en voz con vibrato que `pYIN`) | Media (añade peso de runtime) | **Opcional futuro** para extraer melodía de guitarra/teclado |
| **CREPE / `torchcrepe`** | Detección $f_0$ monofónica por CNN | **MIT** | `crepe` original exige TensorFlow (~1.5 GB); `torchcrepe` (MIT) reutiliza PyTorch | Alta (`torchcrepe`) | **Respaldo futuro** si `pYIN` resulta insuficiente en voces muy rasgadas |

---

## 2. Dependencias Instaladas en `music-engine/.venv/`

| Paquete | Licencia | Propósito |
| :--- | :--- | :--- |
| `torch==2.5.1+cu121`, `torchaudio==2.5.1+cu121` | BSD-3-Clause | Inferencia acelerada en GPU NVIDIA GTX 1060 (`sm_61`) |
| `demucs` | MIT | Separación en 4 stems (`vocals`, `drums`, `bass`, `other`) |
| `faster-whisper` + `ctranslate2` | MIT | Transcripción local en español con timestamps por palabra |
| `librosa` | ISC | `pYIN` ($f_0$ vocal), BPM, tonalidad y estimación de acordes |
| `soundfile` | BSD-3-Clause | Lectura/escritura WAV PCM 16-bit sin pérdida |
| `scipy`, `numpy` | BSD-3-Clause | Procesamiento numérico y señal |
| `onnxruntime` | MIT | Soporte base para modelos ONNX (VAD Silero / futuro MDX-Net) |
| `pytest` | MIT | Pruebas automatizadas del motor Python |
| `ffmpeg` / `ffprobe` *(CLI externa del sistema)* | GPL/LGPL (ejecutable externo, no enlazado) | Inspección de metadatos ID3 y decodificación MP3 por subproceso |

> **Nota de higiene de licencias:** Se evitó deliberadamente `mutagen` (GPL-2.0) y cualquier librería de enlace GPL dentro del entorno Python, delegando la lectura de metadatos MP3 a `ffprobe` por subproceso estándar.

---

## 3. Separación Entre Licencias de Código y Derechos de Contenido Musical

- Todo el código de `music-engine/` y el frontend React permanece **100% open source permisivo**.
- Los archivos dentro de `corpus/originales/` y `corpus/procesados/` pertenecen al uso privado del usuario y están **excluidos en `.gitignore`** para impedir cualquier publicación o redistribución accidental de obras, fonogramas o letras protegidas.
