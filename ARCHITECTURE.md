# ROCK & VOZ — Arquitectura del Sistema y del Motor de Audio

## 1. Principios Arquitectónicos

- **100% Procesamiento Local (*Privacy-by-Design*):** La señal de micrófono jamás abandona la memoria del navegador. No existen servidores backend, APIs de pago ni envío de datos biométricos vocales.
- **Compatibilidad nativa con GitHub Pages y PWA:** Empaquetado estático mediante Vite con `base: './'`, `manifest.webmanifest`, Service Worker offline (`public/sw.js`) y `AudioWorklet` cargado como módulo ES independiente sin requerir cabeceras HTTP `COOP/COEP` ni `SharedArrayBuffer`.
- **Separación estricta de responsabilidades:**
  - `src/dsp/`: Matemática DSP pura, determinista y testeable en Node.js con Vitest (sin dependencia del DOM ni Web Audio).
  - `public/worklets/`: Código de tiempo real ejecutado en `AudioWorkletGlobalScope` con memoria preasignada (*zero-allocation* en `process()`).
  - `src/audio/`: Orquestación de Web Audio API (`AudioLabEngine`, `latencyCalibrator`).
  - `src/components/`: Interfaz de estudio de grabación reactiva y modular.
  - `src/types/`: Contratos TypeScript para motor de audio, catálogo JSON, futuras letras LRC y mapas melódicos MIDI.

---

## 2. Topología del Grafo Web Audio (Fase I)

```text
                       ┌──────────────────────────┐
                       │  Micrófono (getUserMedia)│
                       │  AEC/NS/AGC OFF por def. │
                       └────────────┬─────────────┘
                                    │
                       ┌────────────▼─────────────┐
                       │ HighPassFilter (80 Hz)   │  Elimina rumble / golpes de pie
                       └────────────┬─────────────┘
                                    │
                       ┌────────────▼─────────────┐
                       │      MicGainNode         │  Control independiente de volumen voz
                       └────────────┬─────────────┘
                                    │
                ┌───────────────────┴────────────────────┐
                │ (Rama de análisis paralela: 0 ms extra │ (Rama de monitorización)
                │  sobre la escucha del cantante)        │
                ▼                                        ▼
 ┌──────────────────────────────┐         ┌──────────────────────────────┐
 │ AudioWorkletNode             │         │ MicAnalyserNode (FFT 2048)   │
 │ rock-voz-pitch-processor     │         │ • VU / Peak Meter            │
 │ • RingBuffer 2048 muestras   │         │ • FeedbackGuard anti-acople  │
 │ • Hop 512 muestras (~10.7ms) │         └──────────────┬───────────────┘
 │ • YIN / McLeod (MPM)         │                        │
 └──────────────┬───────────────┘         ┌──────────────▼───────────────┐
                │ MessagePort (f0,        │ VocalLimiter (Compressor)    │
                │ clarity, rmsDb, peakDb) │ Threshold -8 dB, Ratio 8:1   │
                ▼                         └──────────────┬───────────────┘
         [UI Afinador & Trazado]                         │
                                          ┌──────────────▼───────────────┐
                                          │ MonitorGainNode              │
                                          │ (0.0 por defecto / AutoMute) │
                                          └──────────────┬───────────────┘
                                                         │
 ┌──────────────────────────────┐                        │
 │ Pista Instrumental           │                        │
 │ (Archivo local o Base CC0)   │                        │
 │ AudioBufferSourceNode        │                        │
 └──────────────┬───────────────┘                        │
                │                                        │
 ┌──────────────▼───────────────┐                        │
 │ TrackGainNode → TrackAnalyser├────────────────────────┤
 └──────────────────────────────┘                        │
                                                         ▼
                                          ┌──────────────────────────────┐
                                          │ MasterLimiter (Compressor)   │
                                          │ Threshold -3 dB, Ratio 12:1  │
                                          └──────────────┬───────────────┘
                                                         │
                                          ┌──────────────▼───────────────┐
                                          │ MasterAnalyser → Destination │
                                          └──────────────────────────────┘
```

> **Ruta de calibración sintética:** Un `OscillatorNode` (senoide, diente de sierra o vocal `/a/` con 3 filtros formantes paralelos `BiquadFilterNode` en 730 / 1090 / 2440 Hz) puede inyectarse directamente al `AudioWorkletNode` para pruebas deterministas de Hz y cents sin micrófono físico.

---

## 3. Extensión Modular hacia Fase II (Corrección Tonal)

El punto de inserción del futuro motor de corrección tonal (*Pitch Correction Engine*) ya está previsto arquitectónicamente entre `MicGainNode` y `VocalLimiter`:

```text
MicGainNode ─► [Fase II: VocalPitchCorrectorWorklet (WASM TD-PSOLA)] ─► VocalLimiter ─► MonitorGain
                       ▲
                       │ (Parámetros: Key, Scale, RetuneSpeed, Humanize, FormantLock, MIDI Target)
                       └─ Controlador Tonal (musicTheory.ts + MidiMelodyMap)
```

---

## 4. Mecanismos de Sincronización (Audio, Letras LRC y Mapas MIDI)

1. **Base de tiempo única:** `trackPositionSec = ctx.currentTime - trackStartCtxTime`. Al pausar se conserva `trackOffsetSec` exacto y al reanudar se instancia un nuevo `AudioBufferSourceNode` en el offset preciso (patrón estándar inmutable de Web Audio API).
2. **Sincronización futura de letras LRC (`LrcLine[]`):** Un bucle `requestAnimationFrame` consulta la posición del reloj de audio (con compensación `outputLatencyMs`) y resuelve la línea/sílaba activa mediante búsqueda binaria $O(\log n)$.
3. **Sincronización futura de mapas melódicos MIDI (`MidiMelodyNote[]`):** El catálogo JSON enlaza opcionalmente un archivo MIDI/JSON de melodía vocal de referencia; en Fase II–III permitirá elegir entre cuantización por **escala de la canción** (ya operativa como referencia en Fase I) o por **nota melódica exacta en cada compás**.

---

## 5. Protección Contra Acoples y Saturaciones

1. **Monitorización desactivada por defecto:** Evita acople inmediato al conceder permiso de micrófono en portátiles o móviles sin auriculares.
2. **Doble etapa de limitación dinámica:** Limitador vocal (`-8 dB`, ratio `8:1`, ataque `3 ms`) + Limitador master (`-3 dB`, ratio `12:1`, ataque `2 ms`).
3. **Filtro pasa-altos configurable (50–160 Hz, defecto 80 Hz):** Corta vibraciones mecánicas, soplidos y resonancias graves.
4. **Detector espectral `FeedbackGuard`:** Analiza cada ~70 ms la prominencia de picos estrechos en la banda crítica `220–6500 Hz`. Si un pico supera `-20 dBFS` con prominencia `>= 20 dB` sobre el piso local durante `>= 5` tramas consecutivas (o saturación sostenida `>= -0.6 dBFS`), ejecuta un **silenciado automático inmediato** de `MonitorGainNode` (rampa de 5 ms) y notifica la frecuencia de acople al usuario.

---

## 6. Estructura del Repositorio

```text
rock-y-voz/
├── public/
│   ├── catalog/demo-catalog.json         # Esquema JSON con bases sintéticas CC0
│   ├── worklets/pitch-detector.worklet.js # AudioWorklet zero-allocation (YIN + MPM)
│   ├── manifest.webmanifest              # Manifiesto PWA
│   ├── sw.js                             # Service Worker offline compatible con subrutas
│   └── favicon.svg
├── src/
│   ├── audio/
│   │   ├── AudioLabEngine.ts             # Orquestador Web Audio API
│   │   └── latencyCalibrator.ts          # Medición RTL por impulso acústico
│   ├── dsp/
│   │   ├── yin.ts                        # Algoritmo YIN puro (unit-tested)
│   │   ├── mpm.ts                        # Algoritmo McLeod puro (unit-tested)
│   │   ├── musicTheory.ts                # Conversión Hz/MIDI/Cents/Escalas ES-EN
│   │   ├── feedbackGuard.ts              # Detector espectral de howling/acople
│   │   └── syntheticSignals.ts           # Pistas sintéticas rock CC0 + ondas de test
│   ├── components/                       # Paneles de consola de estudio
│   ├── types/                            # Contratos TypeScript (audio y catálogo)
│   └── __tests__/                        # Suite automatizada Vitest
└── docs (*.md)                           # Entregables de Fases 0 y I
```
