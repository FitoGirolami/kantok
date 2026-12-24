# KANTOK Vocal Engine — Arquitectura Técnica (Fase II)

**Proyecto:** `rock-y-voz` (futura identidad comercial **KANTOK** · dominio oficial `kantok.app`; carpetas y compatibilidad ROCKVOX preservadas intactas).  
**Alcance:** Motor real de corrección de afinación vocal en tiempo real (**KANTOK Pitch Engine**) + sistema de adaptación acústica (**KANTOK Vocal Match**), ejecutados **100% localmente en el navegador** mediante Web Audio API y `AudioWorklet`.

---

## 1. Selección Tecnológica Comparada (TD-PSOLA vs Alternativas)

| Tecnología Evaluada | Latencia Algorítmica | Preservación de Formantes | Costo CPU / Complejidad Web | Licencia | Veredicto Fase II |
| :--- | :---: | :--- | :--- | :--- | :--- |
| **TD-PSOLA propio en `AudioWorklet`** *(sub-muestra + epoch locking)* | **`28.33 ms`** (1360 muestras @ 48 kHz) | **Sí (inherente)**: granos Hann `2·T₀` sin reescalar eje temporal interno | **Muy bajo** (~6–9% del presupuesto 48 kHz en JS puro; ~165–240 µs / 128 muestras) | **MIT** (autoría propia) | **SELECCIONADO (Motor Principal en Vivo)** |
| **WSOLA / SoundTouchJS** | ~35–55 ms | **No** (efecto *chipmunk* al desplazar) | Bajo | MPL-2.0 | Descartado para voz cantada |
| **Phase Vocoder (`signalsmith-stretch`)** | ~45–85 ms (STFT) | Sí (`formantCompensation`) | Medio-Alto (WASM) | MIT | Reservado para transposición de pistas instrumentales y modo estudio diferido |
| **Rubber Band Library (WASM)** | ~35–70 ms | Sí (R3) | Alto | **GPL-2.0+** / Comercial | Descartado por incompatibilidad de licencia permisiva |
| **OLA por remuestreo interno** | ~28 ms | **No** | Muy bajo | MIT (propio) | Incorporado como modo conmutable `Formantes: OFF` para comparación A/B experimental |

---

## 2. Topología Real de la Cadena de Audio (Fase II)

```text
[Micrófono getUserMedia] ─► [HighPass 80 Hz] ─► [MicGain] ─► [MicAnalyser (VU + FeedbackGuard)]
                                                    │
                    ┌───────────────────────────────┴───────────────────────────────┐
                    ▼ (Rama de análisis independiente)                              ▼ (Rama de procesamiento y escucha real)
      [PitchDetector Worklet]                                            [VocalChainInput]
      (YIN / McLeod visual)                                                     │
                                                          ┌─────────────────────┴──────────────────────┐
                                                          ▼ (Rama A: Original Dry)                     ▼ (Rama B: Procesada)
                                                     [DryABGain]                         [KantokPitchCorrectorWorklet]
                                                          │                              • YIN 2x downsampled (hop 256)
                                                          │                              • TD-PSOLA sub-muestra + Formant Lock
                                                          │                              • Bypass consonantes/sin voz
                                                          │                              • Seguimiento melody.json + octava
                                                          │                              • Preservación vibrato (naturalness)
                                                          │                                            │
                                                          │                                            ▼
                                                          │                              [KANTOK VocalMatchChain]
                                                          │                              • HighPass + EQ Paramétrica 4 bandas
                                                          │                              • De-Esser dinámico (6.8 kHz)
                                                          │                              • Compresor vocal
                                                          │                              • Saturación armónica tanh 2x (paralela)
                                                          │                              • Reverb ConvolverNode (IR CC0) + Delay
                                                          │                              • Limitador de salida (-3 dBFS)
                                                          │                                            │
                                                          │                                   [ProcessedABGain]
                                                          └─────────────────────┬──────────────────────┘
                                                                                ▼
                                                                      [VocalLimiter (-8 dB)]
                                                                                │
                                                                          [MonitorGain] (OFF por defecto / anti-acople)
                                                                                │
[Pista Instrumental] ─► [TrackGain] ────────────────────────────────────────────┤
[Voz Guía ROCKVOX]   ─► [GuideVocalGain (silenciada por def.)] ─────────────────┴─► [MasterLimiter (-3 dB)] ─► Destination
```

---

## 3. Componentes Implementados

1. **`public/worklets/kantok-pitch-corrector.worklet.js` y `src/dsp/kantokPitchCorrector.ts`:**
   - **Detección continua $f_0$:** YIN optimizado con submuestreo 2x (reducción de 4x en carga CPU), hop de `256` muestras (`5.33 ms` @ 48 kHz), interpolación parabólica y protección anti-salto de octava.
   - **Síntesis TD-PSOLA sub-muestra:** Alineación de época glotal con interpolación parabólica y posicionamiento fraccional `-synthCountdown`, logrando **error residual `< 0.15 cents`** en señales sintéticas de prueba con **`1.000`** de claridad.
   - **Modos de referencia:** `melody` (alimentado en tiempo real por `melody.json` con compensación de latencia + adaptación de octava ±12 st y respaldo seguro a escala ante huecos de `pYIN`), `scale` y `chromatic`.
   - **Preservación de vibrato (`naturalness`):** Separa la línea base lenta (`tau = 220 ms`) de la modulación rápida de vibrato (4.5–7.5 Hz) y reinyecta proporcionalmente el vibrato sobre la nota corregida.
   - **Tratamiento diferenciado sin voz:** Consonantes fricativas/oclusivas, respiraciones y silencios (`clarity < 0.84` o bajo puerta de ruido) realizan crossfade suave de `8 ms` hacia la señal dry alineada en latencia (`1360` muestras), evitando artefactos robóticos.
   - **Bypass real e inmediato:** Con `enabled = false` o `intensity = 0%`, la salida coincide exactamente con la señal de entrada sin modificar y con `0` muestras de latencia añadida.
2. **`src/dsp/vocalMatchAnalyzer.ts` y `src/audio/VocalMatchChain.ts`:** Análisis real de `vocals.wav` y cadena de efectos Web Audio API.
3. **`src/components/KantokVoicePanel.tsx`:** Panel unificado con 4 presets (`Natural`, `Rock Studio`, `Profesional`, `Corrección intensa`), controles DSP 100% efectivos, conmutación A/B instantánea y telemetría en vivo.
