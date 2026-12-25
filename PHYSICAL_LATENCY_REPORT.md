# KANTOK Native Audio Engine 1.0 — Informe de Latencia Física y Comparativa

**Estado de validación:** **EXPERIMENTAL — NO APTO TODAVÍA PARA ACTUACIONES PROFESIONALES EN VIVO** hasta completar la medición física de loopback con **Focusrite USB ASIO** instalado y las pruebas de estabilidad continua de 30 y 60 minutos.

> **Principio científico aplicado:** este informe separa explícitamente las **mediciones reales obtenidas en hardware/DSP** de las **proyecciones analíticas** y de las **pruebas físicas pendientes**.

---

## 1. Hallazgo Real de Hardware en Este Equipo

El diagnóstico ejecutado por `kantok-native-engine.exe --benchmark-json ASIO_HARDWARE_BENCHMARK.json` detectó:

1. **Interfaz Focusrite Scarlett Solo USB físicamente conectada** y configurada como dispositivo predeterminado de Windows:
   - Salida: `Speakers (Scarlett Solo USB)`
   - Entrada: `Microphone (Scarlett Solo USB)`
   - Frecuencia activa en Windows: **`44,100 Hz`**
   - Periodo WASAPI reportado por `IAudioClient::GetDevicePeriod`:
     - Periodo predeterminado (WASAPI Shared): **`10.00 ms`** (`441` muestras)
     - Periodo mínimo de hardware (WASAPI Exclusive): **`3.00 ms`** (`132` muestras @ 44.1 kHz / `144` muestras @ 48 kHz)
2. **Estado del controlador ASIO:** se detectaron `10` drivers ASIO registrados en `HKLM\SOFTWARE\ASIO` (PreSonus AudioBox/Quantum/Revelator/StudioLive y Soundcraft USB), pero **`Focusrite USB ASIO` NO está instalado todavía** en este equipo. Por ello la Scarlett Solo opera actualmente mediante el driver genérico USB Audio 2.0 de Windows.

---

## 2. Desglose de Latencia por Etapa (Medido vs Proyectado)

### A. Motor Web (Chrome + AudioWorklet + Focusrite USB Audio genérico) — *Medido en Fase III-ULL*
| Etapa | Latencia | Origen del dato |
|---|---:|---|
| Captura + mezclador Windows WASAPI Shared | `~20.0 – 30.0 ms` | Estimación/observación Chrome Windows |
| Render quantum AudioWorklet (`128 smp` @ 48 kHz) | `2.67 ms` | Exacto (especificación Web Audio) |
| TD-PSOLA Live (`640 smp` @ 48 kHz) | `13.33 ms` | **Medido / determinista** |
| Vocal Match Live (IIR 0-lookahead) + Master Limiter (`6 ms` Blink) | `6.00 ms` | **Medido** (`KANTOK_LOW_LATENCY_REPORT.md`) |
| Salida navegador + OS | `~10.0 – 15.0 ms` | `AudioContext.outputLatency` estimado |
| **Total ida y vuelta estimado (Web Live)** | **`~52 – 67 ms`** | No apto para monitoreo estricto `< 20 ms` |

### B. Motor Nativo 1.0 en Configuración Actual (WASAPI `cpal Pro Audio` sobre Scarlett Solo USB genérico) — *Medido hoy*
| Etapa | Latencia | Origen del dato |
|---|---:|---|
| Periodo de hardware WASAPI reportado (`IAudioClient`) | `10.00 ms` (in) + `10.00 ms` (out) | **Medido directamente vía COM `IAudioClient::GetDevicePeriod`** |
| Procesamiento DSP por callback (`64 smp` / `Pro Audio`) | `0.063 ms` (`62.87 µs` media) | **Medido real** (`ASIO_HARDWARE_BENCHMARK.json`) |
| TD-PSOLA Live (`640 smp`) | `14.51 ms` @ `44.1 kHz` / `13.33 ms` @ `48 kHz` | **Exacto / determinista** |
| Vocal Match Nativo + Soft-Limiter `-0.8 dBFS` | `0.00 ms` (IIR cero-lookahead) | **Exacto / determinista** |
| `FeedbackGuard` paralelo (12 bandas Goertzel) | `0.00 ms` (análisis paralelo) | **Exacto / determinista** |
| **Suma software actual (sin driver Focusrite ASIO)** | **`~34.6 ms` (WASAPI Shared)** | **NO cumple `< 20 ms` aún**; requiere driver Focusrite ASIO o Exclusive |
| **Medición física de loopback (cable salida→entrada)** | **`PENDIENTE`** | Requiere cable físico TRS/XLR en Scarlett Solo |

### C. Proyección Analítica con Driver Oficial **Focusrite USB ASIO** (`48 kHz`, buffer `64` muestras) — *PROYECCIÓN NO MEDIDA FÍSICAMENTE*
| Etapa | Latencia proyectada | Estado |
|---|---:|---|
| Round-trip físico ADC + USB + buffer ASIO (`64 smp` @ 48 kHz) + DAC (especificación Scarlett Solo Gen 3/4) | `~4.5 – 5.5 ms` | **Proyección pendiente de medición física** |
| Procesamiento DSP nativo (`64 smp` medido hoy) | `0.06 ms` | **Medido real** (`4.72% CPU`, `0` xruns) |
| TD-PSOLA Live (`640 smp` @ 48 kHz) | `13.33 ms` | **Medido determinista** |
| Vocal Match + Soft-Limiter + FeedbackGuard | `0.00 ms` | **Medido determinista** |
| **Total proyectado (objetivo experimental `< 20 ms`)** | **`~17.9 – 18.9 ms`** | **Pendiente de confirmación por loopback físico** |

> **Nota técnica clave:** con buffer `32` muestras @ 48 kHz (donde el motor nativo ya midió `31.13 µs` media y `0` xruns), la proyección bajaría a `~16.5 – 17.5 ms`. En ningún caso se declara logrado el objetivo `< 20 ms` hasta medir el pulso chirp de retorno con cable físico en la Focusrite Scarlett Solo.

---

## 3. Rendimiento Medido del Callback DSP Nativo (`48 kHz`, MMCSS `Pro Audio`)

Prueba real ejecutada sobre señal vocal continua (`5.0 s` por tamaño de buffer, TD-PSOLA Live + YIN + Vocal Match + FeedbackGuard + Soft-Limiter activos):

| Buffer (muestras) | Presupuesto de bloque | Callbacks ejecutados | Tiempo medio | Percentil 95 | Máximo | CPU media | Xruns (> presupuesto) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| **`32`** | `666.67 µs` | `7,500` | **`31.13 µs`** | `104.40 µs` | `193.00 µs` | **`4.67%`** | **`0`** |
| **`64`** | `1,333.33 µs` | `3,750` | **`62.87 µs`** | `126.60 µs` | `931.30 µs` | **`4.72%`** | **`0`** |
| **`128`** | `2,666.67 µs` | `1,875` | **`125.23 µs`** | `153.00 µs` | `639.00 µs` | **`4.70%`** | **`0`** |
| **`256`** | `5,333.33 µs` | `937` | **`248.73 µs`** | `283.00 µs` | `996.70 µs` | **`4.66%`** | **`0`** |

**Conclusión de cómputo:** el motor DSP nativo en Rust consume menos del **`5%` de un núcleo** y sostiene `0` xruns incluso con buffers de `32` muestras (`0.67 ms`), demostrando que el cuello de botella real ya no es el DSP sino el controlador Windows USB genérico frente al driver oficial `Focusrite USB ASIO`.

---

## 4. Qué Falta para Validar Físicamente `< 20 ms`

1. Instalar **Focusrite Control / Focusrite USB ASIO** oficial en Windows y configurar `48 kHz` / `64` muestras.
2. Conectar un cable físico desde la salida de línea/auriculares de la Scarlett Solo a su entrada de línea (con monitoreo directo en OFF).
3. Ejecutar `POST /api/native/calibrate` (o el calibrador loopback) y registrar el valor real de `measured_ms` y `peak_ratio >= 6.5`.
4. Completar las pruebas continuas de estabilidad de `30` y `60` minutos monitoreando `xrunCount` y evaluación auditiva humana cantando en vivo.
