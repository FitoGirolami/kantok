# ROCK & VOZ — Informe de Preparación para Fase II (`PHASE_II_READINESS_REPORT.md`)

**Veredicto actual:** **`PENDIENTE DE VALIDACIÓN HUMANA (NO-GO AUTOMÁTICO PARA FASE II)`**  
*(Se completó exitosamente el procesamiento experimental del piloto real en GTX 1060; la Fase II NO se iniciará hasta recibir confirmación humana del fundador según `PILOT_VALIDATION_CHECKLIST.md`.)*

---

## 1. Matriz de Compuertas de Preparación (*Readiness Gates*)

| Compuerta | Criterio Requerido Antes de Fase II | Estado Real | Evidencia Medida |
| :--- | :--- | :--- | :--- |
| **G1 — Base DSP Web Audio (Fase I)** | 36/36 pruebas originales + build limpio sin regresiones | **CUMPLIDA** | `vitest` **40/40 OK**, `tsc --noEmit` 0 errores, `vite build` OK |
| **G2 — Entorno Python IA Aislado + CUDA `sm_61`** | `music-engine/.venv/` con CUDA real en GTX 1060 y pruebas `pytest` | **CUMPLIDA** | `torch==2.5.1+cu121` (`CUDA=True`, `sm_61`), `pytest` **5/5 OK** |
| **G3 — Formato y Lector ROCKVOX v1.0** | Verificación SHA-256, audición individual de stems, letras, editor manual y `MelodyRollCanvas` | **CUMPLIDA** | Implementado y compilado; servidor local dev con autocarga `/?pilot=1` |
| **G4 — Procesamiento de Canción Piloto Real** | Ejecutar pipeline secuencial sobre 1 MP3 real sin modificarlo y validar integridad | **CUMPLIDA** | `14-ciudad-baig-n.rockvox` generado en `183.52 s` (GPU), `0` clipping, `maxFrameDelta=0`, `13/13` SHA-256 OK, MP3 original intacto |
| **G5 — Validación Humana del Fundador** | Confirmación auditiva de stems, letras, sincronización, melodía, micrófono y latencia real | **PENDIENTE** | Sesión abierta en `http://localhost:5173/?pilot=1` + `PILOT_VALIDATION_CHECKLIST.md` |
| **G6 — Auditoría de Licencias (Código + Pesos)** | 100% stack open source permisivo sin GPL enlazado ni servicios pagos | **CUMPLIDA** | Sección 2 auditada |

---

## 2. Auditoría Consolidada de Licencias (Código, Dependencias y Pesos)

- **Frontend:** `react`/`react-dom`/`vite`/`vitest` (**MIT**), `typescript` (**Apache-2.0**), `lucide-react` (**ISC**), DSP propio `AudioWorklet` (**MIT**).
- **Motor Python y Pesos Descargados en `models/`:**
  - `torch==2.5.1+cu121`, `torchaudio==2.5.1+cu121`, `scipy`, `numpy`, `soundfile`: **BSD-3-Clause**.
  - `demucs==4.1.0` y pesos `adefossez/HTDemucs`: **MIT**.
  - `faster-whisper==1.2.1`, `ctranslate2==4.9.4`, pesos `Systran/faster-whisper-medium` (derivados de OpenAI Whisper) y **Silero VAD ONNX**: **MIT**.
  - `librosa==1.0.1`: **ISC** · `onnxruntime==1.32.0`: **MIT** · `av==19.1.0`: **BSD-3-Clause**.
  - `ffmpeg`/`ffprobe`: invocado exclusivamente como subproceso CLI externo del sistema.

---

## 3. Recomendación Técnica Antes de Autorizar Fase II

1. **Cerrar G5 (Validación Humana)** escuchando `14-ciudad-baig-n.rockvox` en `http://localhost:5173/?pilot=1` con auriculares cableados.
2. **Evaluar mejora puntual del extractor melódico (`torchcrepe` MIT)** si durante la escucha humana se confirma que el `voicedRatio = 7.9%` de `librosa.pyin` deja demasiados huecos en voces rock rasgadas — contar con un mapa melódico denso y limpio mejorará directamente el rendimiento de la corrección vocal guiada por melodía en Fase II.
3. **Aprobar el diseño de Fase II (TD-PSOLA Rust→WASM + opcional `signalsmith-stretch` MIT)** y planificar posteriormente la transición de marca a **KANTOK (`kantok.app`)** en una fase dedicada.
