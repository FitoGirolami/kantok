# ROCK & VOZ — Roadmap Estratégico v2.0

Esta versión extiende el roadmap original ([ROADMAP.md](./ROADMAP.md)) incorporando la **plataforma local de importación inteligente y formato ROCKVOX**, manteniendo la arquitectura abierta, privada y compatible con GitHub Pages.

---

## Estado Consolidado de Fases

| Fase | Nombre | Estado | Entregables Clave |
| :--- | :--- | :--- | :--- |
| **Fase 0** | Investigación DSP, Licencias y Latencia | **Completada** | `AUDIO_ENGINE_RESEARCH.md`, `ARCHITECTURE.md`, `LICENSES.md`, `TEST_PLAN.md` |
| **Fase I** | Laboratorio de Audio Web (`AudioWorklet` YIN/MPM) | **Completada** | Prototipo React+TS+Vite, 36 pruebas DSP, medidor RTL, protección anti-acople |
| **Fase I-B** | Ampliación Estratégica: Motor IA Local + Formato ROCKVOX | **Infraestructura lista · Piloto pendiente de MP3** | Diagnóstico hardware (GTX 1060), corpus privado + `.gitignore`, `music-engine/` Python aislado, formato `ROCKVOX v1.0`, integración aditiva de letras + voz guía + comparador melódico |
| **Fase I-C** | Ejecución y Calibración de Canción Piloto Real | **Siguiente paso inmediato** | Procesamiento de 1 MP3 local del usuario en `corpus/originales/`, auditoría real de calidad vocal/letra/melodía/acordes y benchmark en GTX 1060 |
| **Fase II** | Motor de Corrección Vocal en Tiempo Real (WASM) | **Planificada** | TD-PSOLA en Rust→WASM (baja latencia + formantes), modo guiado por `melody.json` de ROCKVOX y modo guiado por escala; preservación de vibrato y *retune speed* |
| **Fase III** | Experiencia Karaoke Avanzada & Transposición | **Planificada** | Piano-roll melódico interactivo, sincronización palabra por palabra (`words[]`), transposición instrumental con `signalsmith-stretch` (MIT), mejora opcional de alineación con WhisperX y separación vocal MDX-Net/RoFormer |
| **Fase IV** | PWA Completa, Grabación Multipista y Exportación | **Planificada** | Grabación vocal local con compensación automática de latencia RTL, mezcla final WAV/Opus en navegador, biblioteca IndexedDB de paquetes ROCKVOX y modo escenario móvil |

---

## Decisiones Técnicas Clave Incorporadas en v2.0

1. **Arquitectura Dual Desacoplada:**
   - **Procesamiento pesado (offline, 1 vez por canción):** `music-engine/` en Python local aprovechando la GPU NVIDIA GTX 1060 (`sm_61`, CUDA 12.1).
   - **Ejecución de karaoke en vivo (tiempo real):** Frontend web estático 100% cliente (React + Web Audio API + `AudioWorklet` + futuro WASM) leyendo paquetes `ROCKVOX` locales sin depender de Python ni internet.
2. **Calidad antes que cantidad:** Validar exhaustivamente la **canción piloto única** (calidad de separación de guitarras distorsionadas de rock latino, inteligibilidad en español rioplatense/chileno, precisión de `pYIN` frente a vibrato/rasgado y tiempos reales en GTX 1060) antes de procesar bibliotecas completas.
3. **Almacenamiento inteligente:** Para bibliotecas grandes futuras, permitir configurar `models/` y `corpus/procesados/` en la unidad `F:` (1.36 TB libres) y evaluar compresión opcional Opus/OGG para stems en ROCKVOX v1.1.
