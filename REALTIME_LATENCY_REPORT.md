# KANTOK — Informe de Latencia en Tiempo Real (Fase II)

## 1. Presupuesto Exacto de Latencia Añadida por KANTOK Vocal Engine

| Componente de la Cadena | Muestras (@ 48 kHz) | Latencia (@ 48 kHz) | Latencia (@ 44.1 kHz) | Notas |
| :--- | :---: | :---: | :---: | :--- |
| **Quantum `AudioWorklet`** | `128` | `2.67 ms` | `2.90 ms` | Fijo por especificación Web Audio API |
| **KANTOK Pitch Engine (TD-PSOLA lookback + centro fijo)** | `1360` | **`28.33 ms`** | **`30.84 ms`** | Constante y determinista (`ANALYSIS_DELAY=680 + OUT_CENTER=680`); cubre hasta `73 Hz` |
| **KANTOK Pitch Engine en Bypass (`OFF` o `0%`)** | **`0`** | **`0.00 ms`** | **`0.00 ms`** | Bypass real directo sin retardo añadido |
| **KANTOK Vocal Match (EQ + De-Esser + Comp + WaveShaper + Reverb/Delay paralelos)** | `0` (mínima fase IIR) | **`< 1.0 ms`** | **`< 1.0 ms`** | Procesamiento IIR/paralelo sin FFT adicional |
| **Total Latencia Algorítmica (Procesamiento Activo)** | `1488` | **`~31.0 ms`** | **`~33.7 ms`** | Sumada a la latencia del driver del sistema operativo |

---

## 2. Latencia Total Estimada de Ida y Vuelta (RTL) por Plataforma

$$\text{RTL}_{\text{procesada}} = \text{RTL}_{\text{hardware/OS (Fase I)}} + 28.33\text{ ms (TD-PSOLA)}$$

| Plataforma (Auriculares Cableados) | RTL Base Navegador (Medida/Típica) | RTL Estimada con Corrección Activa | Evaluación Práctica para Canto en Vivo |
| :--- | :---: | :---: | :--- |
| **Windows (Equipo de Prueba · WASAPI)** | `baseLatency: 10 ms` (verificado en Chrome/Edge @ 44.1 kHz); RTL típica `30–50 ms` | `~58–80 ms` | Utilizable con monitorización baja o usando auriculares semi-abiertos; validar percepción humana en `PHASE_II_VALIDATION.md`. |
| **macOS (CoreAudio)** | `15–28 ms` | `~43–56 ms` | Muy buena respuesta para interpretación vocal en vivo. |
| **iOS (CoreAudio / WebKit)** | `20–35 ms` | `~48–63 ms` | Viable con auriculares cableados (Lightning/USB-C). |
| **Android (AAudio / OpenSL ES)** | `50–140 ms` | `~78–170 ms` | Alta fragmentación OEM; recomendable reducir monitorización o usar modo visual en equipos lentos. |
| **Bluetooth (Cualquier SO)** | `150–350 ms` | `> 180 ms` | **No recomendable** para monitorización vocal en tiempo real. |

---

## 3. Compensación de Latencia Entre Voz, Referencia Melódica e Instrumental

1. **Compensación de referencia `melody.json`:** En `App.tsx`, la consulta a `findActiveMelodyNote()` compensa `(latency.outputLatencyMs ?? 15) + 28 ms` para alinear la nota objetivo que se envía al `AudioWorklet` con el instante real en el que el cantante escucha el instrumental y emite la voz.
2. **Alineación interna Voiced ↔ Unvoiced:** Dentro del `AudioWorklet`, la señal dry usada para consonantes/respiraciones se retarda exactamente `1360` muestras (`TOTAL_ALGO_DELAY`) para empatar en fase y tiempo con los granos TD-PSOLA, evitando saltos de tiempo o ecos metálicos al cruzar de consonante a vocal.
3. **Consumo Real de CPU (`PITCH_CORRECTION_BENCHMARK.json`):**
   - Presupuesto por quantum de `128` muestras a `48 kHz`: **`2666.67 µs`**.
   - Consumo promedio medido del motor TD-PSOLA + YIN 2x: **`165 – 409 µs`** (**`6.2% – 15.3%`** del presupuesto de un núcleo), dejando amplio margen para la cadena `VocalMatchChain` y la interfaz React.
   - *Oportunidad futura (Fase II-B / III):* Portar el núcleo TD-PSOLA a **Rust → WebAssembly** permitiría reducir los picos de GC de JS (`maxCpuUs`) y rebajar `ANALYSIS_DELAY` en registros agudos para acercarse a `~16–20 ms`.
