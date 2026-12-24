# KANTOK — Auditoría de Licencias DSP (Fase II)

**Fecha de auditoría:** 2026-12-24  
**Objetivo:** Confirmar que la incorporación del **KANTOK Pitch Engine** y **KANTOK Vocal Match** mantiene el 100% del proyecto libre de dependencias GPL enlazadas, sin licencias comerciales propietarias y sin servicios externos pagos.

---

## 1. Inventario de Código y Dependencias Agregadas en Fase II

| Módulo / Artefacto | Origen / Autoría | Licencia | Dependencias Externas Nuevas | Cumplimiento |
| :--- | :--- | :---: | :---: | :--- |
| `src/dsp/kantokPitchCorrector.ts` | Código propio KANTOK / ROCK & VOZ (TD-PSOLA + YIN) | **MIT** | Ninguna | Aprobado |
| `public/worklets/kantok-pitch-corrector.worklet.js` | Código propio AudioWorklet zero-allocation | **MIT** | Ninguna (Web Audio API estándar) | Aprobado |
| `src/dsp/vocalMatchAnalyzer.ts` | Código propio (FFT radix-2 + estadísticas espectrales) | **MIT** | Ninguna | Aprobado |
| `src/audio/VocalMatchChain.ts` | Código propio (Web Audio Biquad/Compressor/WaveShaper/Convolver/Delay + IR procedural) | **MIT / CC0 (IR procedural)** | Ninguna | Aprobado |
| `src/components/KantokVoicePanel.tsx` | Código propio React | **MIT** | `lucide-react` (ISC, ya instalada) | Aprobado |
| `src/types/kantokVoice.ts` | Código propio TypeScript | **MIT** | Ninguna | Aprobado |

---

## 2. Resultado de la Auditoría

- **Nuevas dependencias npm agregadas en Fase II:** **`0`** (cero aumento de superficie de licencias ni vulnerabilidades externas).
- **Bibliotecas descartadas por licencia/costo (verificadas y ausentes):** `rubberband-wasm` (GPL-2.0+), `aubiojs` (GPL-3.0), `Superpowered Web Audio SDK` (propietario comercial), librerías de clonación vocal o APIs cloud.
- **Compatibilidad global:** El stack completo de frontend (Fases 0, I, I-B y II) y el motor Python offline (`music-engine/`) permanecen 100% bajo licencias open source permisivas (**MIT / Apache-2.0 / BSD-3-Clause / ISC**).
