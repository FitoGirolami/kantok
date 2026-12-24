# KANTOK — Informe de Despliegue Web Oficial (GitHub Pages · `kantok.app`)

**Estado del despliegue:** `ACTIVO EN PRODUCCIÓN (ALPHA EXPERIMENTAL)`  
**URL pública verificada:** https://kantok.app  
**Repositorio oficial:** https://github.com/FitoGirolami/kantok  
**Rama publicada:** `main`  
**Commit de lanzamiento inicial:** `b9377b2d00553d1e29b4f01382cb4c4f98c2f093`  
**Workflow de despliegue verificado:** `Deploy KANTOK to GitHub Pages` · Run ID [`51659919686`](https://github.com/FitoGirolami/kantok/actions/runs/51659919686)  
**Fecha:** 24 de diciembre de 2026  

---

## 1. Preservación del Repositorio y Configuración DNS/Pages

- **Historial preservado:** El repositorio local se conectó a `origin/main` tomando como ancestro directo el commit remoto previo `dbbf5e2a895bddb869868c1cc3bebb13f83865bf` (`Create CNAME`), sin reescritura de historial ni *force-push*.
- **DNS intacto:** No se modificó ningún registro DNS en Dynadot. El archivo `CNAME` (`kantok.app`) fue preservado en la raíz del repositorio y replicado en `public/CNAME` (copiado automáticamente a `dist/CNAME`).
- **Migración de fuente de GitHub Pages:** Se cambió `build_type` de `"legacy"` (`main /`) a `"workflow"` (GitHub Actions) conservando:
  - `cname`: `kantok.app`
  - `html_url`: `https://kantok.app/`
  - `https_enforced`: `true`
  - Certificado TLS/HTTPS activo y verificado por GitHub Pages.

### Incidencia real detectada y resuelta durante la transición
Al realizar el primer `git push` mientras `build_type` aún pasaba de `legacy` a `workflow`, el trabajo heredado `pages-build-deployment` (`51659709343`) comenzó 2 segundos antes del cambio y terminó 3 segundos después de `Deploy KANTOK to GitHub Pages` (`51659713237`), sirviendo momentáneamente el `index.html` sin compilar de la raíz.  
La verificación en vivo detectó inmediatamente el error `404` en `/worklets/*` y el fallo de MIME en `/src/main.tsx`. Al disparar un despliegue limpio exclusivo por GitHub Actions (`workflow_dispatch`, Run `51659919686`), `dist/` quedó publicado de forma limpia y definitiva en `https://kantok.app/`.

---

## 2. Pipeline CI/CD (`.github/workflows/deploy.yml`)

Cada publicación a `main` ejecuta dos trabajos secuenciales en `ubuntu-latest` con Node.js 22:

1. **`build-and-audit` (`18 s` en Run `51659919686`):**
   - `npm ci` (usando `package-lock.json` comprometido en Git).
   - `npm run typecheck` (`tsc --noEmit` — **0 errores**).
   - `npm test` (**8 archivos · 58/58 pruebas Vitest aprobadas**).
   - `npm run build` (`vite build` con `base: '/'` para dominio raíz).
   - **Compuerta de privacidad e integridad (`dist/`):** Verifica existencia y contenido exacto de `dist/CNAME` (`kantok.app`), presencia de ambos `AudioWorklets` y **0 archivos multimedia/protegidos** (`*.mp3`, `*.wav`, `*.flac`, `*.lrc`, `*.rockvox`).
   - Empaquetado mediante `actions/configure-pages@v5` + `actions/upload-pages-artifact@v3`.
2. **`deploy` (`9 s` en Run `51659919686`):**
   - Publicación atómica en el entorno `github-pages` mediante `actions/deploy-pages@v4`.

---

## 3. Verificación Real de Endpoints HTTPS en Producción (`kantok.app`)

Todos los recursos críticos respondieron **`200 OK`** por HTTPS con el `Content-Type` correcto:

| Recurso | Estado HTTP | `Content-Type` | Tamaño |
| :--- | :---: | :--- | :---: |
| `https://kantok.app/` | `200 OK` | `text/html; charset=utf-8` | `3,602 B` |
| `https://kantok.app/worklets/pitch-detector.worklet.js` | `200 OK` | `application/javascript; charset=utf-8` | `9,226 B` |
| `https://kantok.app/worklets/kantok-pitch-corrector.worklet.js` | `200 OK` | `application/javascript; charset=utf-8` | `15,852 B` |
| `https://kantok.app/robots.txt` | `200 OK` | `text/plain; charset=utf-8` | `64 B` |
| `https://kantok.app/sitemap.xml` | `200 OK` | `application/xml` | `261 B` |
| `https://kantok.app/favicon.svg` | `200 OK` | `image/svg+xml` | `872 B` |
| `https://kantok.app/manifest.webmanifest` | `200 OK` | `application/manifest+json; charset=utf-8` | `544 B` |
| `https://kantok.app/og-kantok.svg` | `200 OK` | `image/svg+xml` | `1,590 B` |
| `https://kantok.app/catalog/demo-catalog.json` | `200 OK` | `application/json; charset=utf-8` | `2,166 B` |

---

## 4. Verificación Funcional y Visual en Navegador Real sobre `https://kantok.app/`

Se validó el sitio público desplegado en un navegador real (`1280×800`) con resultados observados por el host:

- **Origen verificado:** `https://kantok.app` (HTTPS válido, 0 orígenes bloqueados).
- **Título servido:** `KANTOK — Any song. Your voice. | Intelligent Music & Vocal Studio`.
- **Errores de consola:** `0`.
- **Solicitudes HTTP fallidas (`>= 400`):** `0`.
- **Internacionalización en vivo:** Conmutación verificada `ES ↔ EN` (`Abrir canción` ↔ `Open song`, `Activar micrófono` ↔ `Enable microphone`, `Música/Voz` ↔ `Music/Voice`).
- **Flujo de canciones (3 pasos) y demo CC0:** Modal `Elegir canción` distingue correctamente paquetes `.rockvox`, canción demo CC0 y aviso honesto sobre MP3 pendientes de procesamiento local. Al cargar la demo CC0 y pulsar `Reproducir`, el tiempo avanzó (`0:04 → 0:21 / 0:33`) con resaltado en ámbar `#FFB343` sobre la línea activa (`56.5%` de altura visible del escenario de letras, sin telemetría técnica).
- **Presets vocales y Laboratorio interno:** Presets `Natural / Studio / Intensa` visibles con `Studio` activo por defecto; botón `Lab` abre el Laboratorio Técnico de Diagnóstico sin errores y `Volver a KANTOK` retorna limpiamente a la pantalla principal.

---

## 5. Alcance Honesto del Despliegue Estático

- **Operativo en `https://kantok.app`:** Reproducción instrumental local, importación de carpetas `.rockvox` desde el dispositivo del usuario, demo CC0 incorporada, letras sincronizadas, pantalla completa, detección $f_0$ + corrección TD-PSOLA + cadena Vocal Match 100% locales en el navegador (bajo HTTPS, requisito obligatorio de `getUserMedia` y `AudioWorklet`).
- **No ejecutado en GitHub Pages:** La separación de fuentes y transcripción desde MP3 (`Demucs + faster-whisper`) continúa ejecutándose en el motor Python local (`music-engine/`) y **no se simula** en la web pública.
