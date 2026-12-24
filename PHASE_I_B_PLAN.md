# ROCK & VOZ — Plan de Ejecución de Fase I-B (Ampliación Estratégica)

**Enfoque:** Estrictamente aditivo sobre las Fases 0 y I consolidadas (sin reiniciar el proyecto, sin eliminar archivos existentes y conservando operativas las 36 pruebas previas).

---

## 1. Consolidación Base (Punto 01)

- **Integridad verificada:** Reejecución limpia de `tsc --noEmit` (0 errores), `vitest run` (**36/36 pruebas aprobadas**) y `vite build` (compilación de producción aprobada).
- **Snapshot local y manifiesto SHA-256:**
  - 43 archivos de código y documentación de Fases 0–I respaldados localmente en `benchmarks/snapshots/phase_0_1/`.
  - Manifiestos generados en `benchmarks/phase_0_1_sha256_manifest.json` y `benchmarks/phase_0_1_manifest.sha256`.
  - Informes originales (`PHASE_0_1_REPORT.md` y toda la documentación de Fase 0) conservados intactos.
- **Validaciones registradas como PENDIENTES de hardware/navegador real:**
  - Prueba con micrófono físico en Windows (WASAPI), Android e iOS.
  - Medición empírica de latencia ida y vuelta (RTL) por impulso acústico de 1.85 kHz con auriculares cableados y exportación JSON.
  - Validación interactiva completa en navegador real del flujo de monitorización vocal y protección `FeedbackGuard` en condiciones acústicas reales.

---

## 2. Arquitectura Aditiva de Fase I-B

| Bloque | Implementación | Estado |
| :--- | :--- | :--- |
| **01 — Consolidación** | Reejecución de pruebas + build + snapshot SHA-256 de 43 archivos | **Completado** |
| **02 — Diagnóstico Hardware** | Detección real de CPU, GPU GTX 1060 6 GB (`sm_61`), RAM, discos, Python 3.12 y FFmpeg | **Completado** (`HARDWARE_DIAGNOSTIC.md`) |
| **03 — Corpus y Privacidad** | Carpetas `corpus/originales/`, `corpus/procesados/`, `models/`, `music-engine/`, `benchmarks/` + `.gitignore` estricto | **Completado** |
| **04 — Motor de Inteligencia Musical** | Matriz de licencias verificada + entorno Python aislado `music-engine/.venv/` + pipeline modular (`separator`, `transcriber`, `analyzer`, `pipeline`) | **Implementado y validado con tests sintéticos** |
| **05 — Procesamiento Piloto** | Detenido de forma controlada: **0 archivos MP3** en `corpus/originales/`. A la espera de archivo piloto del usuario. | **Pendiente de MP3 piloto** |
| **06 — Integración Frontend Aditiva** | `RockvoxKaraokePanel` + canal sincronizado de voz guía silenciada por defecto + visor LRC/JSON + comparador melódico YIN/MPM + demo CC0 | **Completado y probado** |
| **07 — Formato ROCKVOX v1.0** | Especificación formal `ROCKVOX_FORMAT_SPEC.md` + parser/validador TS + empaquetador Python | **Completado** |

---

## 3. Reglas de Seguridad y Cumplimiento

- Ningún archivo MP3, pista separada ni letra protegida sale del equipo local.
- El MP3 original en `corpus/originales/` se lee en modo de solo lectura y jamás se modifica.
- Toda transcripción, acorde o nota melódica con baja probabilidad se marca explícitamente como `uncertain: true` o `null` (nunca se inventan letras, notas ni acordes).
- No se implementa ni simula corrección vocal automática en esta fase.
