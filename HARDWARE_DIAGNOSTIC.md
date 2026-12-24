# ROCK & VOZ — Diagnóstico Real de Hardware y Compatibilidad Local

**Fecha de medición:** 2026-12-24  
**Equipo auditado:** Entorno local Windows (sin infraestructura externa ni nube).

---

## 1. Inventario Real Detectado

| Componente | Medición Real | Observaciones Técnicas |
| :--- | :--- | :--- |
| **Sistema Operativo** | Microsoft Windows 10 Home `10.0.19045` (64 bits) | Compatible con PyTorch CUDA, ONNX Runtime y Vite/Node.js |
| **CPU** | Intel Core i7-7700HQ @ `2.80 GHz` (4 núcleos / 8 hilos) | Adecuado para análisis DSP (`librosa`), `faster-whisper` `int8` y orquestación |
| **Memoria RAM** | **16 GB totales** (`15.86 GiB`; `~1.12 GiB` libres en el momento del diagnóstico) | **Restricción importante:** cerrar navegadores/apps pesadas antes de ejecutar modelos grandes para evitar *swapping* |
| **GPU Dedicada** | **NVIDIA GeForce GTX 1060 — 6144 MiB VRAM** (`5616 MiB` libres) | Arquitectura **Pascal (`compute_cap 6.1` / `sm_61`)**, Driver `555.99`, **CUDA 12.5** |
| **GPU Integrada** | Intel HD Graphics 630 (`1 GB`) | No utilizada para inferencia IA |
| **Almacenamiento** | `C:` **28.59 GB libres** (de ~954 GB) · `D:` 21.97 GB libres · `F:` **1360.28 GB libres** | `C:` tiene margen suficiente para el venv (~3.5 GB) y cachés moderadas; `F:` ofrece amplio respaldo para un corpus grande futuro |
| **Python** | **Python 3.12.10** (`C:\Users\nosve\AppData\Local\Programs\Python\Python312\python.exe`) | Compatible con `torch==2.5.1+cu121`, `demucs`, `faster-whisper`, `librosa` y `onnxruntime` |
| **FFmpeg / FFprobe** | **Instalado** (`ffmpeg 2023-04-10-git-b18a9c2971-full_build` en `C:\Program Files (x86)\Common Files\AutoPod\ffmpeg\bin\`) | Incluye `libmp3lame`, `libsoxr`, `libvorbis`, `libopus`, `nvdec/nvenc` |
| **Git** | Instalado (`C:\Program Files\Git\cmd\git.exe`) | Operativo localmente (sin repositorios remotos) |
| **Paquetes IA previos** | `torch`, `torchaudio`, `onnxruntime`, `librosa`, `demucs`, `faster_whisper`, `whisper`, `whisperx`, `basic_pitch`, `crepe`: **no instalados previamente** | Se crea entorno virtual aislado exclusivo en `music-engine/.venv/` |

---

## 2. Restricciones Críticas de la GPU GTX 1060 (`sm_61` / 6 GB VRAM)

1. **Arquitectura Pascal (`compute capability 6.1`) sin Tensor Cores:**
   - **PyTorch:** Versiones muy recientes (`2.7+` con CUDA 12.8) descontinuaron el soporte para `sm_61`. La versión óptima verificada para Python 3.12 + GTX 1060 + Driver 555.99 es **`torch==2.5.1+cu121` / `torchaudio==2.5.1+cu121`**.
   - **Precisión FP16 en CTranslate2 (`faster-whisper`):** Pascal tiene rendimiento FP16 muy limitado y sin Tensor Cores; por ello `transcriber.py` selecciona automáticamente **`float32` en CUDA** (o respaldo automático a **`int8` en CPU**) cuando detecta `compute_capability < 7.0`.
2. **Presupuesto de 6 GB de VRAM:**
   - Permite ejecutar **secuencialmente** (nunca en paralelo) separación de pistas + transcripción + análisis melódico sin desbordamiento de memoria (`OOM`).
   - Se debe liberar memoria GPU entre etapas (en nuestro diseño, Demucs corre en subproceso independiente, liberando el 100% de la VRAM al terminar antes de cargar `faster-whisper`).
3. **Presupuesto de espacio en `C:` (28.59 GB libres):**
   - Evitar instalar simultáneamente PyTorch + TensorFlow + múltiples checkpoints de 2–3 GB.
   - Mantener una sola pila **PyTorch + ONNX Runtime + Librosa** ahorra >4 GB de disco y evita conflictos de librerías CUDA.

---

## 3. Viabilidad Real de Modelos en Este Hardware

| Categoría | Modelo / Motor | VRAM / RAM Estimada | Viabilidad Local en GTX 1060 (6 GB) | Tiempo Estimado (Canción 4 min) |
| :--- | :--- | :--- | :--- | :--- |
| **Separación (4 stems)** | **Demucs v4 (`htdemucs`)** | ~2.2–3.0 GB VRAM | **Óptimo (Seleccionado)** | ~20 – 45 s en GPU |
| **Separación (alta calidad)** | **Demucs v4 (`htdemucs_ft`)** | ~2.8–3.5 GB VRAM | Viable (4x más lento) | ~90 – 160 s en GPU |
| **Separación (vocal pura)** | **MDX-Net (ONNX via `audio-separator`)** | ~1.5–2.5 GB VRAM / CPU | Viable como mejora opcional | ~30 – 60 s |
| **Separación (SOTA vocal)** | **BS-RoFormer / Mel-Band RoFormer** | ~4.5–6.0 GB VRAM | Ajustado al límite de 6 GB (requiere `chunk_size` reducido) | ~60 – 150 s |
| **Transcripción** | **`faster-whisper` (`small` / `medium`)** | ~1.5–3.2 GB VRAM (`float32`) o ~1.2 GB RAM (`cpu int8`) | **Óptimo (Seleccionado)** | ~20 – 65 s |
| **Transcripción** | **`faster-whisper` (`large-v3-turbo`)** | ~3.5–4.8 GB VRAM | Viable si hay VRAM libre | ~35 – 90 s |
| **Alineación forzada** | **WhisperX (wav2vec2 español)** | ~3.5–5.0 GB VRAM | Viable en etapa posterior (requiere auditar licencias de modelos wav2vec2) | ~45 – 90 s |
| **Melodía vocal ($f_0$)** | **Librosa `pYIN`** | < 400 MB RAM (CPU) | **Óptimo (Seleccionado)** | ~8 – 18 s |
| **Melodía neural** | **CREPE / Basic Pitch (TF)** | ~1.5–2.5 GB + TensorFlow | Descartado en Fase I-B por peso TF y solapamiento; opción futura `torchcrepe` (PyTorch) | ~20 – 50 s |
