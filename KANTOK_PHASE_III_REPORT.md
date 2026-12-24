# KANTOK — Informe Técnico de Fase III (Simplificación, Identidad y Primer Despliegue Web)

**Estado:** `FASE III COMPLETADA Y DESPLEGADA EN PRODUCCIÓN (ALPHA EXPERIMENTAL)`  
**Fecha:** 24 de diciembre de 2026  
**Identidad oficial:** **KANTOK** · *Any song. Your voice.* · *Intelligent Music & Vocal Studio.*  
**Posicionamiento:** `AI Karaoke · Intelligent Vocal Correction · Sing with Your Own Voice.`  
**Fundador:** Fito Girolami · Ecuador  
**URL pública en producción:** https://kantok.app  
**URL local de desarrollo:** `http://localhost:5173/`  
**Repositorio oficial:** https://github.com/FitoGirolami/kantok  
**Commit del despliegue Alpha:** `b9377b2d00553d1e29b4f01382cb4c4f98c2f093` (Run [`51659919686`](https://github.com/FitoGirolami/kantok/actions/runs/51659919686))  

---

## 1. Registro Honesto de Validación Humana Previa (Fase II)

Se registró formalmente en [PHASE_II_VALIDATION.md](./PHASE_II_VALIDATION.md) la validación humana parcial confirmada por el fundador:
- **Validado auditivamente por el fundador:** El motor vocal de Fase II (**KANTOK Pitch Engine + Vocal Match**) resulta efectivamente audible al cantar con auriculares Bluetooth.
- **No declarado como validado todavía:** Latencia total percibida en condiciones cuantitativas sobre voz humana real (especialmente Bluetooth vs cableado), precisión perceptual en voz humana cantada completa, pruebas sobre dispositivos móviles reales (iOS Safari / Android Chrome) y estabilidad en sesiones prolongadas.

---

## 2. Preservación Tecnológica Obligatoria

- **Snapshot previo SHA-256:** Generado en `benchmarks/phase_2_sha256_manifest.json` (`86` archivos verificados) y respaldado localmente en `benchmarks/snapshots/phase_2/` (excluido de Git por `.gitignore`).
- **Motores preservados intactos:** Ningún algoritmo DSP funcional fue reescrito por motivos estéticos. Se conservaron íntegros:
  - `public/worklets/pitch-detector.worklet.js` (YIN / MPM).
  - `public/worklets/kantok-pitch-corrector.worklet.js` y `src/dsp/kantokPitchCorrector.ts` (TD-PSOLA con preservación de formantes, error residual `0.07–0.11 cents` en benchmarks sintéticos).
  - `src/dsp/vocalMatchAnalyzer.ts` y `src/audio/VocalMatchChain.ts`.
  - Pipeline Python aislado en `music-engine/` y compatibilidad total con paquetes **ROCKVOX v1.0.0**.
  - **Laboratorio Técnico de Diagnóstico** accesible en cualquier momento mediante el botón `Lab` o `?lab=1`.

---

## 3. Cambios Implementados en Fase III

### 3.1 Identidad y Sistema Visual (`KANTOK_BRAND_GUIDELINES.md`)
- Paleta minimalista de estudio contemporáneo: fondo grafito `#101113`, superficies `#1C1D20`, acento principal ámbar `#FFB343`.
- Logotipo geométrico `K` original inspirado en ondas y movimiento (`src/components/KantokLogo.tsx`, `public/kantok-logo.svg`, `public/favicon.svg`, `public/og-kantok.svg`).
- Metadatos SEO verificables en `index.html`: `title`, `description`, `canonical`, Open Graph, Twitter Card, `SoftwareApplication` JSON-LD, `public/robots.txt`, `public/sitemap.xml` y `public/manifest.webmanifest`.

### 3.2 Experiencia Principal Simplificada (`KANTOK_UX_SPEC.md`)
- **Pantalla única de karaoke (`src/components/KantokKaraokeStage.tsx`):** Letras sincronizadas como foco central (`56.5%–64%` de altura visible del viewport), con línea anterior atenuada, línea activa destacada en ámbar `#FFB343`, próximas líneas, desplazamiento automático suave y modo pantalla completa.
- **Cero telemetría en la pantalla principal:** Sin gráficas de frecuencia, piano-roll, notas MIDI, cents, latencias ni ecualizadores visibles para el usuario general.
- **Automatización vocal segura:** Al cargar un paquete compatible se preparan automáticamente instrumental, letras, melodía de referencia y perfil Vocal Match. Al activar el micrófono con interacción explícita se habilita automáticamente el procesamiento vocal en preset **`Studio`** (basado en `Rock Studio` de Fase II), con 3 presets simples (**Natural**, **Studio**, **Intensa**), aviso discreto de latencia Bluetooth y protección anti-acople activa.
- **Flujo de canciones en 3 pasos (`src/components/SongPickerModal.tsx`):** `1. Elegir canción → 2. Preparar canción → 3. Cantar`, mostrando estados reales (nunca porcentajes ficticios) y distinguiendo claramente paquetes `.rockvox` listos, demo CC0 incluida y MP3 pendientes de procesamiento local en `music-engine/` (sin simular separación en GitHub Pages).
- **Internacionalización (`src/i18n/translations.ts`):** Español (`ES`), Inglés (`EN`) y Portugués (`PT`) con detección automática de idioma del navegador y selector manual en la barra superior.

---

## 4. Resultados de Pruebas, Auditoría y Verificación en Vivo

| Verificación | Resultado Real | Detalle |
| :--- | :---: | :--- |
| **TypeScript (`npm run typecheck`)** | **APROBADO** | `0` errores |
| **Suite Frontend (`npm test` / Vitest)** | **58 / 58 APROBADAS** | 8 archivos (YIN, MPM, FeedbackGuard, MusicTheory, ROCKVOX, Pitch Engine, Vocal Match, Fase III UI/i18n/SEO) |
| **Suite Python (`pytest music-engine/tests`)** | **5 / 5 APROBADAS** | Sin regresiones en el motor local |
| **Build de producción (`npm run build`)** | **APROBADO** | `dist/index.html` 3.60 kB · CSS 22.09 kB · JS 305.52 kB (90.34 kB gzip) |
| **Auditoría de privacidad (`dist/` y Git)** | **APROBADO (`0` fugas)** | `0` archivos `.mp3/.wav/.flac/.lrc/.rockvox`, `corpus/`, `models/`, `.venv/` ni credenciales |
| **Despliegue GitHub Pages (`kantok.app`)** | **ACTIVO (HTTPS)** | Run `51659919686` verde · `9/9` endpoints `200 OK` (incluidos ambos AudioWorklets) |
| **Verificación en vivo (`https://kantok.app/`)** | **APROBADO** | `0` errores de consola, `0` HTTP `>= 400`, ES/EN/PT, demo CC0 + letras ámbar (`56.5%` viewport), presets y toggle `Lab` verificados visualmente |

---

## 5. Estado Honesto: Verificado vs. Pendiente

### Verificado experimentalmente
- Compilación, pruebas automatizadas (63/63), privacidad de repositorio y `dist/`.
- Carga pública por HTTPS en `https://kantok.app/` con ambos `AudioWorklets` servidos correctamente.
- Interfaz minimalista de karaoke, flujo de 3 pasos, i18n ES/EN/PT, reproducción de demo CC0, sincronización de letras, presets simplificados y acceso al Laboratorio Técnico.
- Funcionamiento local con el paquete piloto privado en `http://localhost:5173/`.

### Pendiente de validación o fase futura
- **Validación humana en producción (`https://kantok.app`):** Prueba real del fundador con micrófono conectado (cableado y Bluetooth) y carga de su carpeta `.rockvox` local desde la web pública.
- **Pruebas en hardware móvil real:** Verificación física en iOS Safari y Android Chrome (gestión de micrófono, Bluetooth y diseño táctil en campo).
- **Procesamiento autónomo de MP3 en la web:** Documentado estratégicamente en [ROADMAP_WEB_PROCESSING.md](./ROADMAP_WEB_PROCESSING.md) (WebGPU/WASM vs backend híbrido futuro, sin costos recurrentes no autorizados).

---

## 6. Índice de Entregables de Fase III

1. [KANTOK_PHASE_III_REPORT.md](./KANTOK_PHASE_III_REPORT.md) *(este documento)*
2. [KANTOK_BRAND_GUIDELINES.md](./KANTOK_BRAND_GUIDELINES.md)
3. [KANTOK_UX_SPEC.md](./KANTOK_UX_SPEC.md)
4. [WEB_DEPLOYMENT_REPORT.md](./WEB_DEPLOYMENT_REPORT.md)
5. [PUBLIC_RELEASE_AUDIT.md](./PUBLIC_RELEASE_AUDIT.md)
6. [BROWSER_COMPATIBILITY_REPORT.md](./BROWSER_COMPATIBILITY_REPORT.md)
7. [ROADMAP_WEB_PROCESSING.md](./ROADMAP_WEB_PROCESSING.md)
