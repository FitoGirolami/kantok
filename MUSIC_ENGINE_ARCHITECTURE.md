# ROCK & VOZ — Arquitectura del Motor de Inteligencia Musical (`music-engine/`)

## 1. Principio de Desacoplamiento

El **Motor de Inteligencia Musical** opera como un subsistema **Python 3.12 totalmente aislado** (`music-engine/.venv/`), completamente independiente del frontend React/Vite/TypeScript.

- **Frontend (Navegador / GitHub Pages):** 100% estático y local; reproduce paquetes **ROCKVOX** ya procesados sin depender de Python ni de servidores.
- **Music Engine (CLI local en el equipo del usuario):** Toma un archivo MP3 local desde `corpus/originales/` (en modo de solo lectura), ejecuta el pipeline de IA/DSP en GPU/CPU local y emite un paquete reutilizable `corpus/procesados/<slug>.rockvox/`.

---

## 2. Flujo del Pipeline de Procesamiento

```text
corpus/originales/<cancion>.mp3   (SOLO LECTURA — nunca se modifica)
            │
            ├──► [1. Inspección & Integridad] (utils.py + ffprobe)
            │       • SHA-256 del archivo fuente
            │       • Duración, sample rate, canales, tags ID3
            │
            ├──► [2. Separación de Pistas] (separator.py — Demucs v4 htdemucs en CUDA)
            │       • stems/vocals.wav        (pista vocal aislada, guía silenciada por defecto)
            │       • stems/drums.wav         (batería)
            │       • stems/bass.wav          (bajo)
            │       • stems/other.wav         (guitarras, teclados, otros)
            │       • stems/instrumental.wav  (suma segura drums + bass + other, sin clipping)
            │       • (Subproceso cerrado → libera 100% de la VRAM de la GTX 1060)
            │
            ├──► [3. Transcripción Sincronizada] (transcriber.py — faster-whisper sobre vocals.wav)
            │       • Idioma español ('es'), filtro VAD, timestamps por línea y por palabra
            │       • Descarte de alucinaciones (no_speech_prob >= 0.85)
            │       • Etiquetado honesto uncertain: true cuando confidence < 0.55
            │       • Emite lyrics.lrc y lyrics.json
            │
            ├──► [4. Mapa Melódico Vocal] (analyzer.py — Librosa pYIN sobre vocals.wav)
            │       • Curva temporal f0 (Hz, MIDI continuo, probabilidad de sonoridad)
            │       • Segmentación a notas vocales discretas (MIDI, inicio, duración, confianza)
            │       • Rango vocal real detectado (minNote–maxNote)
            │       • Emite melody.json
            │
            ├──► [5. Análisis Armónico y Tempo] (analyzer.py — Librosa CQT sobre instrumental.wav)
            │       • BPM y posición de pulsos (beat_track)
            │       • Tonalidad global vía correlación Krumhansl-Schmuckler (24 perfiles)
            │       • Acordes por ventana (tríadas M/m); si confianza < 0.58 → chord: null + uncertain: true
            │       • Emite chords.json
            │
            └──► [6. Empaquetado ROCKVOX v1.0] (pipeline.py)
                    • manifest.json + processing_report.json
                    • Salida lista en corpus/procesados/<slug>.rockvox/
```

---

## 3. Gestión de Memoria y Cachés Locales

- **Caché de modelos centralizada en `models/`:** `configure_model_cache()` redirige `TORCH_HOME`, `HF_HOME` y `XDG_CACHE_HOME` hacia `rock-y-voz/models/` (excluida en `.gitignore`).
- **Aislamiento de VRAM (6 GB GTX 1060):** Demucs corre en subproceso independiente para garantizar liberación total de memoria GPU antes de inicializar `faster-whisper`. Si CUDA falla en `faster-whisper` (por falta de cuDNN o VRAM), realiza respaldo automático limpio a `CPU int8`.

---

## 4. Ejecución del Motor (CLI)

```powershell
# Desde la raíz del proyecto:
.\music-engine\.venv\Scripts\python.exe -m rockvox_engine.pipeline

# O especificando archivo y parámetros:
.\music-engine\.venv\Scripts\python.exe -m rockvox_engine.pipeline --input ".\corpus\originales\mi_tema.mp3" --language es --whisper-model medium
```

---

## 5. Integración con el Frontend Existente (Fase I + Fase I-B)

- `AudioLabEngine.ts` incorpora un canal adicional **`guideVocalBuffer` / `guideVocalGain`** (ganancia `0` por defecto), sincronizado al mismo reloj hardware `AudioContext.currentTime` que `trackBuffer`.
- `RockvoxKaraokePanel.tsx` carga localmente cualquier carpeta `*.rockvox/` desde el navegador mediante `<input type="file" webkitdirectory>` sin requerir servidor, sincroniza letras (`lrcParser.ts`), actualiza la tonalidad del afinador y compara en tiempo real la altura YIN/MPM del usuario contra `melody.json` (`melodyComparator.ts`).
