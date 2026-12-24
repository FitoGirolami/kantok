# ROCK & VOZ — Informe de Procesamiento Piloto Real (Fase I-B)

**Estado actual:** `PROCESAMIENTO PILOTO COMPLETADO — PENDIENTE DE VALIDACIÓN HUMANA`  
**Fecha de ejecución real:** 2026-12-24  
**Nota de identidad:** El proyecto conserva durante Fase I-B la nomenclatura `rock-y-voz` / **ROCK & VOZ** / **ROCKVOX** (sin renombrado hacia KANTOK / `kantok.app` en esta etapa).  
**Política de derechos de autor:** Este informe registra únicamente métricas técnicas objetivas; no reproduce letras ni distribuye audio protegido.

---

## 1. Archivo Fuente Auditado (Solo Lectura)

| Campo | Valor Medido |
| :--- | :--- |
| **Archivo en `corpus/originales/`** | `14.Ciudad Baigón.mp3` |
| **Metadatos ID3 (`ffprobe`)** | `Ciudad Baigón` — `Indio Solari` (`El tesoro de los inocentes`, `2004`) |
| **Tamaño** | `7,858,176` bytes (`7.49 MB`) |
| **Duración / Codec** | `327.346 s` (`5 min 27 s`) · MP3 · `192 kbps` · `44100 Hz` · Estéreo (`2 ch`) |
| **SHA-256 (Antes)** | `79ce23c7e75c72eb1c5df3adfae8eec49489bd56e9d54941eca890c38ff360df` |
| **SHA-256 (Después)** | `79ce23c7e75c72eb1c5df3adfae8eec49489bd56e9d54941eca890c38ff360df` (**Original intacto**) |

---

## 2. Recursos del Hardware y Compatibilidad Pascal `sm_61`

- **GPU:** NVIDIA GeForce GTX 1060 (`6144 MiB` VRAM, Pascal `sm_61`, Driver `555.99`, CUDA `12.5`).
- **RAM:** `15.86 GB` totales · `1.70 GB` libres pre-ejecución → `3.07 GB` libres post-ejecución.
- **VRAM:** `446 MiB` usados pre-ejecución → `450 MiB` usados post-ejecución (**liberación limpia sin fugas**; temperatura GPU `58 °C → 68 °C`).
- **Almacenamiento `C:`:** `23.27 GB` libres pre-ejecución → `21.49 GB` libres post-ejecución (`1.78 GB` consumidos en total entre pesos `htdemucs` + `faster-whisper medium` + paquete ROCKVOX de `277.11 MB`). Unidad `F:` conserva `1360.28 GB` libres como opción futura.
- **Incidencia técnica real resuelta durante el piloto:** `av==19.1.0` eliminó el parámetro `metadata_errors` invocado internamente por `faster_whisper.audio.decode_audio()`. Se resolvió de forma limpia en `rockvox_engine/transcriber.py` cargando `vocals.wav` a `16 kHz mono float32` con `librosa.load()` y entregando el `np.ndarray` directamente a `WhisperModel.transcribe()`.

---

## 3. Resultados Reales por Etapa (Ejecución Secuencial — `183.52 s` totales)

### Etapa 1 — Separación Musical (`Demucs v4 htdemucs` en CUDA `sm_61`)
- **Tiempo total de etapa:** `61.71 s` (`25 s` de inferencia GPU a `13–16x` tiempo real + escritura WAV y auditoría; **0 respaldos a CPU**).
- **Alineación temporal:** Todas las pistas tienen exactamente **`14,435,712` muestras** (`327.3404 s` @ `44100 Hz` estéreo, **`maxFrameDelta = 0`**).
- **Clipping y coherencia:** **0 muestras recortadas (`hasClipping: false`)** en las 5 pistas. La suma `drums + bass + other` alcanzó pico `1.07623` y fue normalizada automáticamente a `-0.18 dBFS` (`peakLinear = 0.98`, diferencia de reconstrucción `-34.3 dBFS`).

| Pista | Tamaño | Duración | Pico (dBFS) | RMS (dBFS) | Clipping |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `stems/vocals.wav` | `55.07 MB` | `327.3404 s` | `-1.56 dBFS` | `-22.11 dBFS` | `0` |
| `stems/drums.wav` | `55.07 MB` | `327.3404 s` | `-0.09 dBFS` | `-18.75 dBFS` | `0` |
| `stems/bass.wav` | `55.07 MB` | `327.3404 s` | `-3.24 dBFS` | `-18.81 dBFS` | `0` |
| `stems/other.wav` | `55.07 MB` | `327.3404 s` | `-0.72 dBFS` | `-17.92 dBFS` | `0` |
| `stems/instrumental.wav` | `55.07 MB` | `327.3404 s` | `-0.18 dBFS` | `-14.15 dBFS` | `0` |

### Etapa 2 — Transcripción y Sincronización (`faster-whisper medium`, CUDA `int8_float32`)
- **Tiempo de etapa:** `49.96 s` (**en GPU GTX 1060 sin respaldo CPU**).
- **Idioma detectado:** `es` (`probabilidad = 1.00`).
- **Resultados:** `31` líneas y `232` palabras sincronizadas entre `41.62 s` y `278.86 s`.
- **Confianza real:** promedio **`0.748`** (`21/31` segmentos marcados `uncertain` por umbrales estrictos sobre canto rock rasgado; `24/232` palabras por debajo de `0.55`). Generados `lyrics.json`, `lyrics.lrc` y `lyrics.txt`.

### Etapa 3 — Extracción Melódica Vocal (`librosa.pyin` sobre `vocals.wav`)
- **Tiempo de etapa:** `35.07 s`.
- **Resultados:** `121` notas vocales discretas, `93` segmentos sin voz explícitos (`unvoicedSegments`), `voicedRatio = 0.079` (`7.9%`), confianza media `0.68`, rango estimado `A#2–F5` (`MIDI 46–77`).

### Etapa 4 — Análisis Armónico, Tempo y Secciones (`librosa` sobre `instrumental.wav`)
- **Tiempo de etapa:** `29.28 s`.
- **BPM / Beats (`beats.json`):** **`117.5 BPM`**, `606` pulsos detectados, estabilidad rítmica **`0.976`**.
- **Tonalidad (`chords.json`):** **`E minor` (Mi menor)**, confianza `0.838`, margen `0.101` (`keyUncertain: false`).
- **Acordes:** `158 / 164` ventanas (`96.3%`) con confianza suficiente (`>= 0.58`); `6` ventanas marcadas `null` por incertidumbre.
- **Cambios de sección (conservadores):** `3` fronteras con evidencia estadística (`121.0 s` z=3.77, `183.0 s` z=2.30, `289.0 s` z=3.42).

---

## 4. Integridad del Paquete ROCKVOX Generado

- **Ruta local:** `C:\Users\nosve\.gemini\antigravity\scratch\rock-y-voz\corpus\procesados\14-ciudad-baig-n.rockvox\`
- **Tamaño total:** `277.11 MB` (`15` archivos: `manifest.json`, `metadata.json`, `checksums.sha256`, `processing_report.json`, `5` WAV en `stems/`, `lyrics.{json,lrc,txt}`, `melody.json`, `chords.json`, `beats.json`).
- **Auditoría SHA-256 independiente (`checksums.sha256`):** **`13 OK | 0 FAILED`**.
