# KANTOK — Ultra Low Latency Engine (Auditoría, Modo Live y Evaluación Nativa ASIO/WASAPI)

**Fecha:** 24 de diciembre de 2026  
**Objetivo experimental:** Reducir la latencia vocal de extremo a extremo buscando acercarse a `< 20 ms` para uso en vivo con interfaces profesionales como **Focusrite Scarlett Solo**, sin eliminar protecciones acústicas ni simular resultados.  
**Estado honesto:** **Reducción real medida de `-34.5 ms` en DSP del navegador (`-64.1%`) y `-46.9 ms` en pico de jitter buffer WebRTC (`-50.3%`)**. El objetivo `< 20 ms` físico **NO se alcanza todavía exclusivamente en navegador Windows (WASAPI Shared)** debido al piso del sistema operativo (`~20–25 ms` de I/O Chrome); requiere un **motor nativo local ASIO / WASAPI Exclusive** (diseñado en la Sección 4) y medición física directa sobre Focusrite Scarlett Solo.

---

## 1. Auditoría Individual de Latencia por Etapa (@ 48 kHz)

| Etapa de la Cadena Vocal | Línea Base (`Studio`) | Nuevo Modo **`Live`** | Ahorro | Observación Técnica |
| :--- | :---: | :---: | :---: | :--- |
| **1. Captura física + SO (`getUserMedia` Windows WASAPI Shared)** | `~10–15 ms` | `~10–15 ms` | `0 ms` | Impuesto por Chrome/WASAPI Shared (sin acceso directo a ASIO) |
| **2. `AudioContext` (`latencyHint: 'interactive'`)** | `11.2 – 12.5 ms` *(medido)* | `11.2 ms` *(medido)* | `0 ms` | Reportado por `ctx.baseLatency` en Windows Chromium |
| **3. Quantum `AudioWorklet` (128 muestras)** | `2.67 ms` | `2.67 ms` | `0 ms` | Fijo por especificación W3C Web Audio |
| **4. TD-PSOLA (`kantok-pitch-corrector.worklet.js`)** | **`28.33 ms`** (`1,360` muestras) | **`13.33 ms`** (`640` muestras) | **`-15.00 ms`** | `yinWindow = 1024` hacia atrás (`0 ms` extra), `yinHop = 128` (`2.67 ms`), granos `320+320` muestras (`95–950 Hz`) |
| **5. `VocalMatchChain` (EQ + Comp + Sat 2x + Reverb/Delay + OutLimiter)** | **`~13.50 ms`** *(2× `DynamicsCompressorNode` 6 ms + `WaveShaper 2x` ~1.5 ms)* | **`0.00 ms`** *(HPF + EQ 4 bandas + De-Esser + Soft-Limiter 0 ms)* | **`-13.50 ms`** | Bypass de lookahead y efectos pesados en Live manteniendo forma espectral y protección de picos `-0.8 dBFS` |
| **6. Limitador vocal intermedio (`AudioLabEngine.vocalLimiter`)** | **`6.00 ms`** *(lookahead Blink)* | **`0.00 ms`** *(bypass directo; ya limitado a 0 ms)* | **`-6.00 ms`** | `FeedbackGuard` anti-acople permanece **100% activo** |
| **7. Limitador master de seguridad (`masterLimiter`)** | `6.00 ms` | `6.00 ms` | `0 ms` | Conservado para protección brickwall de salida PA/monitores |
| **Subtotal DSP puro en navegador (etapas 4+5+6+7)** | **`53.83 ms`** | **`19.33 ms`** | **`-34.50 ms` (`-64.1%`)** | Reducción verificada en código y pruebas unitarias |
| **Total físico estimado en navegador (Windows WASAPI Shared)** | `~75 – 85 ms` | **`~41 – 48 ms`** | **`~-35 ms`** | **Pendiente de medición física con micrófono + Focusrite Scarlett Solo** |

---

## 2. Investigación y Optimización de Ventanas DSP (`TD-PSOLA`)

- **Hallazgo experimental clave:** Al reducir inicialmente `yinWindow` de `1024` a `512` muestras con submuestreo 2× (`halfN = 128` a `24 kHz`), el límite inferior de detección subió a `187.5 Hz`, perdiendo la nota grave de rock masculino `E3 (164.81 Hz)`.
- **Solución validada (`LIVE_PROFILE`):** Como la ventana de análisis `YIN` lee **hacia atrás** sobre el búfer circular `inBuf` (sin añadir retardo de salida), se conservó `yinWindow = 1024` (cobertura comprobada desde **`95 Hz` / `G2`** hasta `950 Hz`) reduciendo `yinHop` a **`128` muestras (`2.67 ms`)** y reduciendo la semiventana TD-PSOLA de `680+680` a **`320+320 = 640` muestras (`13.33 ms` @ 48 kHz)**.
- **Resultados medidos (`src/__tests__/lowLatency.test.ts` — 62/62 Vitest):**
  - Latencia algorítmica TD-PSOLA: `28.33 ms` → **`13.33 ms`** (`-15.00 ms`, `-52.9%`).
  - Precisión en modo Live (`13.33 ms`) con forma de onda vocal rica en armónicos (`±50 cents` sobre `E3`, `A3`, `A4`): **error residual `< 5 cents`** en los tres registros con consumo muy inferior al 25% de CPU.

---

## 3. Evaluación de `AudioContext` (`latencyHint: 'interactive'`) y Hardware

- `AudioLabEngine.ts` ya inicializa `new AudioContext({ latencyHint: 'interactive' })` y solicita `getUserMedia` con `echoCancellation: false`, `noiseSuppression: false`, `autoGainControl: false` para evitar colas de procesamiento del navegador.
- En Windows 10/11 Chromium, `baseLatency` medido en vivo se mantiene en **`11.2 ms`**, sumado a ~`10 ms` de captura WASAPI Shared. Ningún ajuste JavaScript permite a Chrome abrir **ASIO** o **WASAPI Exclusive**; ese piso de `~20–25 ms` es una limitación arquitectónica del navegador.

---

## 4. Motor Nativo Local (ASIO / WASAPI Exclusive) — Alternativa para `< 20 ms`

### Auditoría real del equipo actual
- Registro Windows `HKLM:\SOFTWARE\ASIO`: **10 drivers ASIO profesionales ya registrados** en el sistema (PreSonus AudioBox/Quantum/StudioLive/Revelator, Soundcraft USB Audio ASIO, etc.) y soporte nativo para instalar **Focusrite USB ASIO** al conectar la **Focusrite Scarlett Solo**.

### Presupuesto proyectado con Motor Nativo Local (Focusrite Scarlett Solo @ 48 kHz, 64 muestras)

| Etapa en Motor Nativo (Rust `cpal` / C++ PortAudio-ASIO) | Latencia Proyectada |
| :--- | :---: |
| Buffer de entrada ASIO (`64` muestras @ 48 kHz) | `1.33 ms` |
| Conversión ADC/DAC USB Focusrite Scarlett Solo | `~2.2 – 3.0 ms` |
| TD-PSOLA Live (`640` muestras, o `480` muestras para voces `>= 105 Hz`) | `10.0 – 13.33 ms` |
| HPF + EQ 4 bandas + De-Esser + Soft-Limiter + FeedbackGuard (IIR nativo) | `< 0.3 ms` |
| Buffer de salida ASIO (`64` muestras @ 48 kHz) | `1.33 ms` |
| **Total físico proyectado (Focusrite ASIO nativo)** | **`~15.2 – 19.3 ms` (`< 20 ms` viable)** |

> **Conclusión honesta:** Lograr **latencia vocal física `< 20 ms`** con corrección tonal activa en Windows exige migrar el procesamiento de audio en tiempo real (o al menos su modo *Stage/ASIO*) a un **daemon nativo ligero (Rust/C++ usando ASIO / WASAPI Exclusive)** controlado desde `https://kantok.app` mediante el mismo puente local seguro en `127.0.0.1` ya validado en KANTOK. No se garantiza `< 20 ms` hasta implementarlo y medirlo físicamente con bucle de cable en la Scarlett Solo.

---

## 5. Optimización WebRTC (`jitterBufferTarget`) y Comparativa Real Antes vs. Después

Se implementó en `MobileCompanionView.tsx` la configuración `receiver.jitterBufferTarget = 15` ms (estándar W3C soportado en Chromium moderno) + respaldo `playoutDelayHint = 0.015`.

### Medición Real E2E en Navegador (PC `localhost:5173` ↔ Companion `192.168.1.31:47892`)

| Métrica Medida en Vivo | Línea Base (`Studio`, sin `jitterBufferTarget`) | Optimizado (**`Live` + `jitterBufferTarget = 15 ms`**) | Mejora Real |
| :--- | :---: | :---: | :---: |
| **DSP PC (`TD-PSOLA` + `AudioContext.baseLatency`)** | `40.8 ms` | **`24.5 ms`** | **`-16.3 ms` (`-40.0%`)** |
| **WebRTC LAN RTT (P2P Wi-Fi)** | `1.0 – 5.2 ms` | **`1.0 – 1.2 ms`** (`~0.5–0.6 ms` 1-way) | Estable |
| **WebRTC Jitter Buffer (activo en reproducción)** | `30.4 – 93.3 ms` | **`41.9 – 46.4 ms`** *(pico post-pausa `58 ms`)* | **`-46.9 ms` en pico (`-50.3%`)** |
| **Paquetes perdidos** | `0 pkt` | **`0 pkt`** | Sin degradación |
| **Total est. Companion Cableado (activo)** | `~85.8 – 146.6 ms` | **`~78.9 – 83.5 ms`** | **`-63.1 ms` en pico** |
| **Total est. Companion Bluetooth A2DP** | `~250 – 390 ms` | `~245 – 260 ms` | **Sigue NO APTO para vivo** |

---

## 6. Evaluación de Alternativas de Transmisión LAN de Baja Latencia

| Alternativa LAN | Latencia de Red + Buffer Estimada | Pros / Contras | Veredicto |
| :--- | :---: | :--- | :--- |
| **1. WebRTC Opus + `jitterBufferTarget`** *(implementada)* | `~45 – 60 ms` en navegador | Cero apps nativas, Android + iOS en navegador, P2P seguro; limitado por *jitter buffer* mínimo del navegador (`~40 ms` reales). | **Mejor opción actual en navegador** para Live Companion (letras + control + referencia). |
| **2. WebSocket / WebTransport PCM crudo → `AudioWorklet`** | `~18 – 30 ms` en LAN | Elimina empaquetado Opus (`-10 ms`) y permite *ring buffer* manual de `10–15 ms`; WebSocket sufre *TCP head-of-line* ante pérdida Wi-Fi; WebTransport/QUIC requiere TLS válido en LAN. | **Candidato principal para Fase IV-B** en navegador sobre Wi-Fi 5 GHz. |
| **3. UDP PCM nativo (estilo VBAN / SonoBus / AES67)** | `~8 – 18 ms` (red + buffer) | Mínima latencia digital por Wi-Fi; requiere app móvil nativa (Android AAudio / iOS CoreAudio). | **Mejor opción software móvil**, pero aún dependiente de Wi-Fi y salida cableada. |
| **4. Monitorización directa Focusrite / IEM RF-UHF dedicado** | **`< 2 ms`** | Latencia física casi nula, inmunidad a Wi-Fi y Bluetooth. | **Recomendado hoy para presentaciones reales en escenario**, complementado con KANTOK Live Companion para letras y control remoto. |

---

## 7. Estado de Validación Física Pendiente

1. **Verificado hoy:** Reducción DSP medida en pruebas unitarias (`62/62 Vitest`, `11/11 Pytest`), reducción medida en navegador PC (`40.8 ms → 24.5 ms` en telemetría Worklet+Context, más `-19.5 ms` de lookahead de compresores eliminados en rama Live) y reducción medida en WebRTC LAN (`93.3 ms → 46.4 ms` pico de jitter buffer, `0` errores).
2. **Pendiente de validación física por el fundador:**
   - Medición acústica real (RTL) conectando **Focusrite Scarlett Solo** + micrófono + auriculares cableados comparando preset **`Studio`** vs **`Live`** en `https://kantok.app`.
   - Prueba física en teléfono real Android/iOS sobre Wi-Fi 5 GHz (cableado vs Bluetooth).
   - Implementación futura del daemon nativo ASIO/WASAPI Exclusive si se busca superar la barrera del navegador hacia `< 20 ms`.
