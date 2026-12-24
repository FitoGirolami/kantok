# KANTOK

**Any song. Your voice.**  
*Intelligent Music & Vocal Studio* · AI Karaoke · Intelligent Vocal Correction · Sing with Your Own Voice.

- **Web oficial (Alpha experimental):** https://kantok.app
- **Repositorio oficial:** https://github.com/FitoGirolami/kantok
- **Fundador:** Fito Girolami · Ecuador · 24 de diciembre de 2026

> **Estado actual (Fase III — Alpha Pública Experimental):**  
> KANTOK ejecuta en el navegador el motor de karaoke sincronizado, la detección de afinación (`AudioWorklet` YIN/MPM), la corrección vocal en tiempo real (**TD-PSOLA con preservación de formantes**) y la cadena de adaptación acústica **Vocal Match** de forma **100% local**, sin enviar tu voz ni tus archivos a servidores externos.  
> La separación musical y transcripción desde MP3 (`Demucs v4 + faster-whisper + Librosa`) se ejecuta actualmente de forma local mediante el motor Python (`music-engine/`), generando paquetes reutilizables `.rockvox` (v1.0.0) que puedes abrir directamente en https://kantok.app. GitHub Pages sirve una aplicación estática y **no simula ni ejecuta separación de MP3 en el servidor**.

---

## Qué puedes hacer hoy en KANTOK Alpha

1. **Elegir canción:** Abre una carpeta `.rockvox` preparada localmente o prueba al instante la demostración original CC0-1.0 incluida.
2. **Preparar canción:** KANTOK carga la pista instrumental, la letra sincronizada, la melodía de referencia y el perfil acústico de la voz original sin exigirte conocimientos musicales.
3. **Cantar:** Activa tu micrófono con consentimiento explícito para habilitar automáticamente la asistencia vocal en preset **Studio** (con presets simples **Natural**, **Studio** e **Intensa**), pantalla completa, letras sincronizadas de gran formato y protección anti-acople.

Para ingeniería y diagnóstico técnico, el **Laboratorio de Audio** completo (Fases I–II: analizador $f_0$, curva en cents, calibrador acústico RTL, parámetros DSP avanzados y editor manual de letras) permanece disponible desde el botón **Lab** o agregando `?lab=1` a la URL.

---

## Privacidad y Derechos de Autor

- **Procesamiento 100% local:** El micrófono y los paquetes `.rockvox` que abras se procesan íntegramente en tu dispositivo. No existen cuentas obligatorias, publicidad, pagos ni carga de audio a la nube.
- **Sin material protegido:** Este repositorio y el despliegue público en `kantok.app` no incluyen canciones comerciales, stems, modelos pesados ni letras protegidas. La canción de demostración es síntesis procedural original bajo licencia **CC0-1.0**.
- **Recomendación de latencia:** Para escuchar tu voz procesada con la menor latencia posible, utiliza auriculares con cable; los auriculares Bluetooth añaden retardo propio del enlace inalámbrico.

---

## Ejecución Local (Frontend Web)

Requisitos: **Node.js 20+** (probado en Node 22) y navegador moderno con soporte para `AudioWorklet` (Chrome, Edge, Firefox o Safari reciente).

```bash
# 1. Instalar dependencias
npm install

# 2. Iniciar entorno de desarrollo
npm run dev

# 3. Verificación estricta de tipos y pruebas automatizadas (DSP + UI)
npm run typecheck
npm test

# 4. Compilar bundle estático de producción (compatible con GitHub Pages)
npm run build
npm run preview
```

---

## Preparar canciones MP3 localmente (Motor Python `music-engine/`)

Para convertir un archivo MP3 propio en un paquete `.rockvox` reutilizable compatible con `kantok.app`:

```bash
# Crear entorno virtual aislado dentro de music-engine/.venv
python -m venv music-engine/.venv

# Instalar dependencias (PyTorch CUDA o CPU + Demucs + faster-whisper + Librosa)
pip install -r music-engine/requirements.txt

# Colocar tu MP3 en corpus/originales/ y ejecutar el pipeline local
python music-engine/run_pilot.py --input "corpus/originales/tu-cancion.mp3"
```

Los directorios `corpus/originales/`, `corpus/procesados/`, `models/` y `music-engine/.venv/` están excluidos explícitamente en `.gitignore`.

---

## Documentación Técnica y Auditorías

### Fase III — Identidad, UX y Despliegue Web (`kantok.app`)
- [KANTOK_PHASE_III_REPORT.md](./KANTOK_PHASE_III_REPORT.md) — Informe consolidado de Fase III, evidencias y estado de validación.
- [KANTOK_BRAND_GUIDELINES.md](./KANTOK_BRAND_GUIDELINES.md) — Sistema visual (`#101113`, `#1C1D20`, `#FFB343`), logotipo `K` y tono de marca.
- [KANTOK_UX_SPEC.md](./KANTOK_UX_SPEC.md) — Especificación UX de pantalla principal (<10 s de comprensión), flujo de 3 pasos e i18n (ES/EN/PT).
- [WEB_DEPLOYMENT_REPORT.md](./WEB_DEPLOYMENT_REPORT.md) — Configuración de GitHub Pages, Actions, HTTPS, rutas de AudioWorklets y verificación en vivo.
- [PUBLIC_RELEASE_AUDIT.md](./PUBLIC_RELEASE_AUDIT.md) — Auditoría de privacidad, licencias, seguridad y limpieza de `dist/`.
- [BROWSER_COMPATIBILITY_REPORT.md](./BROWSER_COMPATIBILITY_REPORT.md) — Matriz de compatibilidad en escritorio y móvil.
- [ROADMAP_WEB_PROCESSING.md](./ROADMAP_WEB_PROCESSING.md) — Investigación arquitectónica para futuro procesamiento autónomo (WebGPU/WASM vs backend híbrido).

### Fases 0, I, I-B y II — Motor DSP, ROCKVOX y Validación Experimental
- [KANTOK_VOCAL_ENGINE_ARCHITECTURE.md](./KANTOK_VOCAL_ENGINE_ARCHITECTURE.md) · [VOCAL_MATCH_SPEC.md](./VOCAL_MATCH_SPEC.md) · [PHASE_II_VALIDATION.md](./PHASE_II_VALIDATION.md)
- [REALTIME_LATENCY_REPORT.md](./REALTIME_LATENCY_REPORT.md) · [DSP_LICENSE_AUDIT.md](./DSP_LICENSE_AUDIT.md) · [PITCH_CORRECTION_BENCHMARK.json](./PITCH_CORRECTION_BENCHMARK.json)
- [ROCKVOX_FORMAT_SPEC.md](./ROCKVOX_FORMAT_SPEC.md) · [MUSIC_ENGINE_ARCHITECTURE.md](./MUSIC_ENGINE_ARCHITECTURE.md) · [MUSIC_ENGINE_LICENSE_MATRIX.md](./MUSIC_ENGINE_LICENSE_MATRIX.md)
- [ARCHITECTURE.md](./ARCHITECTURE.md) · [AUDIO_ENGINE_RESEARCH.md](./AUDIO_ENGINE_RESEARCH.md) · [LICENSES.md](./LICENSES.md) · [TEST_PLAN.md](./TEST_PLAN.md) · [PHASE_0_1_REPORT.md](./PHASE_0_1_REPORT.md)
