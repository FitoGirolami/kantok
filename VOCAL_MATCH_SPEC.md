# KANTOK Vocal Match — Especificación Técnica y Ética (Fase II)

## 1. Principio Rector: Adaptación Acústica Sin Clonación de Identidad

**KANTOK Vocal Match** adapta el encaje espectral, dinámico y espacial de la voz del usuario dentro de la mezcla instrumental usando como referencia el análisis objetivo de `stems/vocals.wav`.

- **NO realiza clonación de voz**, ni conversión de timbre hacia el cantante original, ni síntesis neuronal de identidad vocal.
- Todos los ajustes de ecualización están estrictamente **acotados (`±3.0` a `±4.5 dB`)** y la saturación armónica se limita a un rango moderado (`drive <= 0.26`), preservando siempre la identidad vocal natural del cantante.

---

## 2. Separación Estricta Entre Parámetros Medidos y Estimados

### 2.1 Parámetros MEDIDOS (Deterministas sobre `vocals.wav`)
Calculados en `src/dsp/vocalMatchAnalyzer.ts` mediante FFT radix-2 (`2048` muestras, ventana Hann, hasta 160 tramas vocales activas) y envolventes de `50 ms`:

| Parámetro Medido | Definición Matemática |
| :--- | :--- |
| `rmsDbfs`, `peakDbfs` | Nivel cuadrático medio y pico absoluto global en dBFS |
| `crestFactorDb` | `peakDbfs - rmsDbfs` (indica relación pico/cuerpo de la señal) |
| `dynamicRangeDb` | `P95 - P10` de los niveles RMS por trama sobre segmentos con voz (`> -40 dBFS`) |
| `spectralCentroidHz` | Centro de masa espectral ponderado por magnitud FFT (brillo objetivo) |
| `bandsDbRelative` | Energía relativa (dB respecto al total) en 6 bandas: `subLow (<120 Hz)`, `warmth (120–350 Hz)`, `lowMid (350–800 Hz)`, `presence (1.5–4.5 kHz)`, `sibilance (5.5–9 kHz)`, `air (9–15 kHz)` |
| `sibilanceRatioDb` | `bandsDbRelative.sibilance - bandsDbRelative.lowMid` |

### 2.2 Parámetros ESTIMADOS (Heurísticos — Nunca Presentados Como Cadena Original Identificada)

| Parámetro Estimado | Base Acústica | Limitación Explícita |
| :--- | :--- | :--- |
| `reverbTailRatio` / `reverbCategory` | Retención energética `150–300 ms` tras caídas de frase (`> 6 dB`) | Puede verse influida por sangrado residual de Demucs; no identifica el tipo exacto de cámara/plugin original |
| `compressionHint` | Derivado de `crestFactorDb` y `dynamicRangeDb` | No distingue compresión analógica, limitación de mastering ni técnica de micrófono |
| `harmonicDensityHint` | Relación presencia/calidez + compresión | Indicio general de densidad armónica; no identifica preamplificadores ni saturadores originales |

---

## 3. Cadena DSP Web Audio (`src/audio/VocalMatchChain.ts`)

Todos los controles escalan de forma continua con `vocalMatchIntensity` (`0..100%`) y los sliders independientes de `Reverberación` y `Compresión`:

1. **Filtro Pasa-Altos (`highPass`):** `80–95 Hz` (`Q = 0.707`).
2. **EQ Paramétrica de 4 Bandas (`BiquadFilterNode`):**
   - Calidez (`240 Hz`, peaking, `±3.5 dB` máx.)
   - Medios-graves (`550 Hz`, peaking, `-3.0` a `+2.5 dB`)
   - Presencia (`3200 Hz`, peaking, `-2.5` a `+4.5 dB`)
   - Aire/Brillo (`10000 Hz`, highshelf, `-2.5` a `+4.0 dB`)
3. **De-Esser Dinámico (`6.8 kHz`, `Q = 2.4`):** Analiza en tiempo real la banda `5.5–9 kHz` y atenúa dinámicamente hasta `-5.5 dB` únicamente cuando la sibilancia supera el umbral.
4. **Compresor Vocal (`DynamicsCompressorNode`):** Umbral `-6` a `-28 dB`, ratio `1.2:1` a `10:1`, ataque `8 ms`, release `140 ms`.
5. **Saturación Armónica Moderada (`WaveShaperNode`):** Curva simétrica suave `tanh(k·x)/tanh(k)` con `oversample: '2x'` en mezcla paralela.
6. **Reverberación de Estudio (`ConvolverNode`):** Respuesta al impulso estéreo procedural original (CC0) con pre-delay de `18 ms` y amortiguación progresiva de agudos (`decay 0.9–2.1 s`).
7. **Delay Corto de Estudio (`DelayNode`):** `95–138 ms`, filtro pasa-bajos `2.8 kHz`, realimentación suave `0.15`.
8. **Limitador de Salida (`DynamicsCompressorNode`):** Umbral `-3 dBFS`, ratio `12:1`, ataque `2 ms`.
