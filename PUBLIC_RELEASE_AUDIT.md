# KANTOK — Auditoría Pre-Despliegue Público (`PUBLIC_RELEASE_AUDIT.md`)

**Versión auditada:** `0.3.0-alpha` (`https://kantok.app`)  
**Fecha de auditoría:** 2026-12-24

---

## 1. Compuerta de Seguridad y Privacidad

| Verificación | Resultado Real | Evidencia |
| :--- | :---: | :--- |
| **Cero archivos musicales protegidos en `dist/`** | **APROBADO** | `DIST_LEAKED_MEDIA_COUNT: 0` (`*.mp3`, `*.wav`, `*.flac`, `*.lrc`, `*.rockvox`) |
| **Cero archivos del corpus privado en Git** | **APROBADO** | `.gitignore` excluye `corpus/originales/*`, `corpus/procesados/*`, `models/*`, `music-engine/.venv/`, `benchmarks/snapshots/` |
| **Cero credenciales, tokens o claves API** | **APROBADO** | Sin secretos en código fuente ni variables de entorno; procesamiento 100% cliente |
| **Procesamiento vocal 100% local** | **APROBADO** | Cero envío de audio o grabaciones a servidores; sin cuentas obligatorias, pagos ni publicidad |
| **Consentimiento explícito de micrófono y anti-acople** | **APROBADO** | `getUserMedia` solo tras clic del usuario; `FeedbackGuard` + doble limitador activos |
| **Honestidad de funcionalidades** | **APROBADO** | MP3 local etiquetado explícitamente como pendiente de procesamiento; sin separación simulada ni porcentajes ficticios |

---

## 2. Auditoría de Licencias de Distribución Pública (`dist/`)

Todo el código y activos distribuidos públicamente en `https://kantok.app` utilizan exclusivamente licencias open source permisivas o autoría propia:

| Componente Distribuido | Licencia | Riesgo Legal |
| :--- | :---: | :---: |
| `react`, `react-dom` (`18.3.1`) | **MIT** | Ninguno |
| `lucide-react` (`0.469.0`) | **ISC** | Ninguno |
| `vite`, `vitest` (solo build/test) | **MIT** | Ninguno |
| `typescript` (solo build) | **Apache-2.0** | Ninguno |
| Motores DSP propios (`yin.ts`, `mpm.ts`, `kantokPitchCorrector.ts`, `vocalMatchAnalyzer.ts`, `VocalMatchChain.ts`, `pitch-detector.worklet.js`, `kantok-pitch-corrector.worklet.js`) | **MIT** (autoría propia) | Ninguno |
| Logotipo SVG `K`, `favicon.svg`, `og-kantok.svg`, IR de reverb procedural y demo CC0 | **Propia / CC0-1.0** | Ninguno |
| Dependencias GPL / comerciales en `dist/` | **Ninguna (`0`)** | Ninguno |

---

## 3. Integridad Técnica y Regresión Verificada

- **TypeScript (`tsc --noEmit`):** `0` errores.
- **Pruebas automatizadas Frontend (`vitest run`):** **8 archivos · 58/58 pruebas aprobadas** (incluye Fase I YIN/MPM/Teoría/Anti-acople, Fase I-B ROCKVOX, Fase II TD-PSOLA ±25/±50/±100 cents & Vocal Match, Fase III i18n/Presets/Metadatos).
- **Pruebas automatizadas Python (`pytest`):** **5/5 pruebas aprobadas** (motor local preservado).
- **Activos obligatorios en `dist/`:** `dist/CNAME` (`kantok.app`), `dist/robots.txt`, `dist/sitemap.xml`, `dist/favicon.svg`, `dist/kantok-logo.svg`, `dist/og-kantok.svg`, `dist/manifest.webmanifest`, `dist/worklets/pitch-detector.worklet.js`, `dist/worklets/kantok-pitch-corrector.worklet.js`.
- **Decisión de publicación:** **APROBADO PARA DESPLIEGUE ALPHA EXPERIMENTAL EN `https://kantok.app`**.
