# KANTOK Native Audio Engine 1.0 — Informe de Latencia Física, Telemetría y Validación Focusrite ASIO

**Estado de validación del objetivo `< 20 ms`:** **NO ALCANZADO / PENDIENTE DE INSTALACIÓN EFECTIVA DE `Focusrite USB ASIO`**  
**Dictamen de uso en vivo:** **EXPERIMENTAL — NO APTO TODAVÍA PARA ACTUACIONES PROFESIONALES EN VIVO** hasta confirmar `asioActive = true` sobre `Focusrite USB ASIO`, medir físicamente `< 20 ms` por loopback y completar los soak tests reales de `30` y `60` minutos.

> Este documento separa de forma estricta e inequívoca:
> 1. **Mediciones físicas reales** (señal acústica/eléctrica medida de salida física a entrada física).
> 2. **Telemetría real del sistema y DSP** (lecturas directas del registro de Windows, `pnputil`, `IAudioClient`, callbacks RT y pruebas unitarias).
> 3. **Proyecciones analíticas** (cálculos previos que aún NO constituyen medición física).

---

## 1. Telemetría Real de Hardware y Estado del Controlador Focusrite

Inspección directa en Windows (`Win32_SoundDevice`, `HKLM\SOFTWARE\ASIO`, `HKLM\SOFTWARE\WOW6432Node\ASIO`, `pnputil /enum-drivers`, `Program Files`, `System32\drivers`):

| Parámetro inspeccionado | Valor real observado en este equipo |
|---|---|
| **Interfaz USB conectada** | **`USB\VID_1235&PID_8211`** (**Focusrite Scarlett Solo 3.ª generación**) |
| **Controlador activo en Windows** | `Audio USB 2.0` (**Microsoft** — controlador genérico de clase USB Audio 2.0) |
| **Paquete Focusrite en Driver Store (`pnputil`)** | **Ninguno instalado** (`0` coincidencias para `Focusrite` / `Scarlett` / `VID_1235`) |
| **Entradas `Focusrite USB ASIO` en `HKLM\SOFTWARE\ASIO` y `WOW6432Node\ASIO`** | **`0` (no registrado todavía)** — solo existen `10` drivers previos de PreSonus y Soundcraft |
| **Prueba estricta `kantok-native-engine.exe --require-asio`** | **Rechazada explícitamente (`exit code = 2`)** con mensaje: `Focusrite USB ASIO no está registrado en HKLM\SOFTWARE\ASIO (driver oficial Focusrite no instalado en Windows)`. Confirmado: **cero sustitución silenciosa por WASAPI**. |
| **Dispositivos WASAPI actuales** | `Speakers (Scarlett Solo USB)` y `Microphone (Scarlett Solo USB)` @ **`44,100 Hz`** |
| **Periodos `IAudioClient::GetDevicePeriod`** | Predeterminado: **`10.00 ms`** · Mínimo hardware: **`3.00 ms`** |

---

## 2. Mediciones Físicas Reales (Loopback en Hardware Actual)

Ejecutado mediante `kantok-native-engine.exe --loopback-test` (pulso chirp logarítmico controlado a `-12 dBFS`, `500 Hz → 4,200 Hz`, monitoreo vocal silenciado durante la captura para seguridad acústica):

| Escenario físico medido | Backend real (`asioActive`) | Frecuencia | Latencia física medida (I/O sin TD-PSOLA) | Muestras | Relación pico/ruido (`peak_ratio`) | Latencia vocal total física (+ TD-PSOLA Live `640 smp`) | Cumple `< 20 ms` |
|---|---|---:|---:|---:|---:|---:|---|
| **Scarlett Solo USB con driver genérico Microsoft (`Audio USB 2.0`, WASAPI Shared)** | `wasapi_shared` (**`false`**) | `44,100 Hz` | **`68.89 ms`** *(medición física real)* | `3,038` | `41.35` *(correlación nítida)* | **`83.40 ms`** *(68.89 ms I/O medido + 14.51 ms TD-PSOLA determinista)* | **NO** |
| **Scarlett Solo USB con `Focusrite USB ASIO` (`48 kHz`, `64` / `32` smp)** | `asio` (`true`) | `48,000 Hz` | **PENDIENTE** *(driver Focusrite ASIO no instalado todavía)* | — | — | **PENDIENTE DE MEDICIÓN FÍSICA** | **NO VERIFICADO** |

> **Conclusión física clave:** la medición física de **`68.89 ms`** en `WASAPI Shared` confirma experimentalmente por qué es indispensable instalar el driver oficial **Focusrite USB ASIO** para Scarlett Solo 3rd Gen (`VID_1235&PID_8211`) y operar el backend COM `IASIO` v2 real.

---

## 3. Telemetría Real del Motor DSP Nativo y Pruebas de Estabilidad

### A. Diagnóstico automático de buffers (`--diagnose` @ `48 kHz`, MMCSS `Pro Audio`)
Guardado en `benchmarks/auto_diagnostics_latest.json`:

| Buffer (muestras) | Presupuesto de bloque | CPU media medida | CPU pico medida | Xruns (`> presupuesto`) | Selección automática |
|---:|---:|---:|---:|---:|---|
| **`32`** | `666.67 µs` | **`3.74%`** | `32.45%` | **`0`** | **Menor buffer DSP estable seleccionado (`32 smp`)** |
| **`64`** | `1,333.33 µs` | **`3.73%`** | `17.64%` | **`0`** | Estable |
| **`128`** | `2,666.67 µs` | **`3.86%`** | `10.94%` | **`0`** | Estable |
| **`256`** | `5,333.33 µs` | **`3.96%`** | `9.82%` | **`0`** | Estable |

### B. Benchmark DSP extendido (`ASIO_HARDWARE_BENCHMARK.json`, `5 s` por buffer @ `48 kHz`)
- **Precisión de afinación nativa (`TD-PSOLA Live 640 smp = 13.33 ms`):** error residual **`+0.03` a `+0.19 cents`** en las 6 desviaciones controladas (`-100, -50, -25, +25, +50, +100 cents` hacia `A3 = 220 Hz`).
- **Xruns en `32 / 64 / 128 / 256` muestras:** **`0` xruns** en todos los casos (`4.66–4.72%` CPU media).
- **Seguridad acústica:** `FeedbackGuard` paralelo (`0.00 ms` latencia) verificado con disparo en `< 300 ms` a `2,800 Hz` y `0` falsos disparos; limitador soft-knee `-0.8 dBFS` (`0.00 ms`) verificado.

### C. Estabilidad en vivo (Soak Tests)

| Prueba de estabilidad | Backend real | Duración real ejecutada | Callbacks | Xruns | CPU / Pico callback | Desconexiones | Estado |
|---|---|---:|---:|---:|---:|---:|---|
| **Soak corto verificado (`benchmarks/live_soak_30s.json`)** | `wasapi_shared` (`Scarlett Solo USB`) | `30 s` reales | `3,001` | **`0`** | `6.13–8.57%` · máx `1,921 µs` | `false` | **Completado** |
| **Soak `30 minutos` sobre `Focusrite USB ASIO`** | `asio` (`Focusrite USB ASIO`) | `0 s` | — | — | — | — | **PENDIENTE** *(requiere driver Focusrite ASIO instalado y `30 min` reales)* |
| **Soak `60 minutos` sobre `Focusrite USB ASIO`** | `asio` (`Focusrite USB ASIO`) | `0 s` | — | — | — | — | **PENDIENTE** *(requiere driver Focusrite ASIO instalado y `60 min` reales)* |

### D. Sincronización y Tap hacia Remote Companion (Verificado)
- **Reloj único de muestras (`playhead_frame`):** instrumental (`stems/instrumental.wav`), voz guía opcional, referencia `melody.json` y letras sincronizadas comparten el mismo reloj del callback RT (`14-ciudad-baig-n.rockvox`: `327.34 s`, `121` notas melódicas, `0` xruns).
- **Puente Native → Remote Companion:** verificado en vivo en `GET /api/native/companion-tap` (`HTTP 200`, `4,096` frames estéreo `L=voz procesada, R=instrumental`, `32,768 bytes`) + prueba unitaria Rust (`companion_tap_receives_processed_voice_and_music_lock_free`) + prueba Vitest (`nativeEngineClient.test.ts`). Añade **`0.00 ms`** a la salida local y **no** conecta a `ctx.destination` del navegador (cero audio duplicado en el PC).

---

## 4. Proyecciones Analíticas (NO Mediciones Físicas)

Una vez instalado el controlador oficial **Focusrite Control / Focusrite USB ASIO** para Scarlett Solo 3.ª generación (`48 kHz`):

| Buffer ASIO (`48 kHz`) | RTL HW Focusrite proyectado *(no medido aún)* | DSP nativo *(medido hoy)* | TD-PSOLA Live *(exacto)* | Vocal Match + Limiter + FeedbackGuard | Total proyectado *(NO verificado físicamente)* |
|---:|---:|---:|---:|---:|---:|
| **`32 smp`** | `~3.2 – 4.0 ms` | `0.03 ms` | `13.33 ms` | `0.00 ms` | **`~16.6 – 17.4 ms`** *(proyección)* |
| **`64 smp`** | `~4.5 – 5.5 ms` | `0.06 ms` | `13.33 ms` | `0.00 ms` | **`~17.9 – 18.9 ms`** *(proyección)* |
| **`128 smp`** | `~7.2 – 8.5 ms` | `0.13 ms` | `13.33 ms` | `0.00 ms` | **`~20.7 – 22.0 ms`** *(proyección)* |
| **`256 smp`** | `~12.5 – 14.5 ms` | `0.25 ms` | `13.33 ms` | `0.00 ms` | **`~26.1 – 28.1 ms`** *(proyección)* |

---

## 5. Procedimiento Guiado y Seguro para Cerrar la Validación Física ASIO

1. **Instalar el driver oficial para Scarlett Solo 3.ª generación (`VID_1235&PID_8211`):**
   - Ejecutar el instalador oficial de **Focusrite Control (Windows)** con permisos de administrador y reiniciar Windows si lo solicita.
   - Comprobar en **Focusrite Device Settings**: `Sample Rate = 48000 Hz`, `Buffer Size = 64` (y luego probar `32`, `128`, `256`).
2. **Confirmar backend ASIO real (sin respaldo WASAPI):**
   ```powershell
   .\native-engine\dist\kantok-native-engine.exe --require-asio --diagnose
   ```
   Debe reportar `"focusrite_asio_registered": true` y abrir `ASIO (Focusrite USB ASIO)` sin error.
3. **Medición física segura por loopback:**
   - Bajar el volumen de monitores externos a `0` y desactivar **Direct Monitor** en la Scarlett Solo.
   - Conectar un cable físico TRS/TS desde una salida de línea trasera (o salida de auriculares a volumen moderado ~`40%`) hacia la entrada **Line (Inst OFF)** de la Scarlett Solo, con ganancia de entrada al `25–35%` (aro verde, nunca rojo).
   - Ejecutar:
     ```powershell
     .\native-engine\dist\kantok-native-engine.exe --require-asio --loopback-test
     ```
   - El motor silencia automáticamente el monitoreo vocal durante el pulso `-12 dBFS` y reporta `asioActive: true`, `measured_ms`, `measured_samples` y `peak_ratio`.
   - Desconectar el cable de loopback al finalizar y verificar `< 20 ms` sumando `measured_ms + 13.33 ms` (o midiendo en modo vocal activo).
4. **Ejecutar pruebas reales de estabilidad (`30 min` y `60 min`):**
   ```powershell
   .\native-engine\dist\kantok-native-engine.exe --require-asio --soak-minutes 30 --soak-out benchmarks\asio_soak_30m.json
   .\native-engine\dist\kantok-native-engine.exe --require-asio --soak-minutes 60 --soak-out benchmarks\asio_soak_60m.json
   ```
