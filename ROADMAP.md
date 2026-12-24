# ROCK & VOZ — Hoja de Ruta (Roadmap Técnico)

## Estado Actual del Proyecto

| Fase | Nombre | Estado | Resumen |
| :--- | :--- | :--- | :--- |
| **Fase 0** | Investigación y Validación DSP/Legal | **Completada** | Matriz de librerías, licencias, formantes, latencia por SO, marco legal LATAM y plan de pruebas. |
| **Fase I** | Prototipo Funcional — Laboratorio de Audio | **Completada** | Micrófono, pistas locales y bases CC0, `AudioWorklet` YIN/MPM, afinador en cents, tonalidad/escala, mezclador, monitorización, medición RTL y protección anti-acople. |
| **Fase II** | Motor de Corrección Tonal Modular (WASM) | **Pendiente (Próxima)** | Pitch shifting en tiempo real con preservación de formantes, velocidad de corrección, humanización y preservación de vibrato. |
| **Fase III** | Letras LRC, Mapas MIDI y Transposición | **Planificada** | Parser `.lrc` sincronizado, guía melódica visual MIDI y transposición de pista instrumental con `signalsmith-stretch`. |
| **Fase IV** | PWA Completa, Grabación y Escenario Móvil | **Planificada** | Modo offline completo, grabación multipista local con compensación de latencia, exportación WAV y presets de escenario. |

---

## Detalle de Próximas Fases (Sujetas a Aprobación Post-Fase I)

### Fase II — Motor de Corrección de Afinación en Tiempo Real
- **Núcleo WASM (Rust o C++):**
  - Implementar motor **TD-PSOLA** compilado a WebAssembly (sin hilos compartidos para mantener compatibilidad directa con GitHub Pages) con preservación natural de formantes.
  - Exponer controles musicales reales:
    - **Velocidad de corrección (*Retune Speed*):** de 10 ms (efecto moderno marcado) a 180 ms (corrección natural de estudio).
    - **Humanización y preservación de vibrato:** evitar aplanar modulaciones naturales de 4.5–7 Hz típicas del rock en español.
    - **Mezcla Dry/Wet** y **bypass conmutado sin clics**.
- **Modo Estudio Alternativo (`signalsmith-stretch` MIT):**
  - Integrar opción de transposición y corrección espectral con `formantCompensation: true` para equipos con holgura de CPU o procesamiento post-toma.
- **Cadena vocal musical opcional:** EQ paramétrica ligera (presencia 3–5 kHz), de-esser suave y reverberación de sala corta por convolución (`ConvolverNode` con respuesta al impulso sintética libre de derechos).

### Fase III — Experiencia Karaoke Inteligente
- **Sincronización de letras `.lrc` locales:** Carga de archivo `.lrc` acompañando la pista local del usuario, con soporte para marcas de tiempo por línea y *Enhanced LRC* por palabra/sílaba.
- **Mapas melódicos MIDI (`.mid` / JSON):** Piano-roll vocal en tiempo real superpuesto a la traza de $f_0$ del cantante, permitiendo corregir hacia la melodía exacta de la canción y calcular puntuación de afinación real.
- **Transposición de pista instrumental (±6 semitonos):** Usando `signalsmith-stretch` para adaptar canciones exigentes de rock argentino/chileno al registro cómodo de cada cantante sin cambiar el BPM.

### Fase IV — Producto PWA y Comunidad Open Source
- **Grabación local de sesión y mezcla final:** Grabación de voz seca + procesada en `IndexedDB` con alineación automática usando la `measuredRoundTripMs` calibrada en Fase I, y exportación local a WAV/WebM.
- **Optimización móvil táctil:** Modo paisaje/retrato de escenario, bloqueo de suspensión de pantalla (`Wake Lock API`) y guía interactiva de configuración de auriculares por sistema operativo.
- **Catálogo comunitario abierto:** Especificación validada para que bandas independientes latinoamericanas publiquen pistas instrumentales + LRC + MIDI bajo licencias Creative Commons.
