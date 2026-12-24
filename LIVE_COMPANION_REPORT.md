# KANTOK — Remote Monitor & Live Companion (Informe Experimental y Latencia Real)

**Estado:** `MÓDULO EXPERIMENTAL FUNCIONAL — NO DECLARADO APTO PARA MONITOREO VOCAL EN VIVO TODAVÍA`  
**Fecha:** 24 de diciembre de 2026  
**Tipo:** Módulo independiente y opt-in (oculto bajo `⚙ Configuración → Configuración avanzada → Monitor remoto inalámbrico (Experimental)`).  
**Preservación:** Fases 0–III, los 27 paquetes privados de la biblioteca y la salida principal Focusrite Scarlett Solo / PA permanecen intactos.

---

## 1. Arquitectura Implementada

1. **PC como motor principal (`AudioLabEngine.ts`):**
   - Toda la detección $f_0$, corrección vocal TD-PSOLA y adaptación **Vocal Match** se ejecutan íntegramente en la computadora.
   - La salida principal hacia **Focusrite Scarlett Solo / monitores externos** mantiene intacto su bus master y su protección adaptativa anti-acople (`FeedbackGuard`).
   - Se agregó `getRemoteMonitorStreams()` con dos derivaciones `MediaStreamAudioDestinationNode` paralelas e independientes:
     - **Pista 1 (`voiceStream`):** voz procesada post-limitador vocal (independiente del nivel de monitorización hacia parlantes externos).
     - **Pista 2 (`musicStream`):** pista instrumental (+ voz guía si está activa).
2. **Puente de señalización WebRTC LAN aislado (`music-engine/rockvox_engine/companion_signaling.py` · `run_live_companion_bridge.py`, puerto `47892`):**
   - **Aislamiento de red:** Rechaza estrictamente cualquier IP cliente fuera de RFC-1918 / loopback (`403 Forbidden`).
   - **Separación de roles:** Los endpoints administrativos del host PC (`/signal/session/*`, `/signal/host/*`) aceptan exclusivamente `127.0.0.1` (con CORS estricto + `Access-Control-Allow-Private-Network: true` para `https://kantok.app` y `localhost`).
   - **Cero exposición de música privada:** Sirve únicamente los archivos estáticos públicos de `dist/` para evitar bloqueos de contenido mixto `HTTPS → HTTP` en Android Chrome e iOS Safari; **nunca** accede a `corpus/`, `models/` ni `.engine_token`.
   - **Emparejamiento temporal y autorización explícita:** Genera un QR temporal válido por **5 minutos** (`http://<LAN-IP>:47892/?companion=1&sid=<id>&pin=<pin>`). Cuando un teléfono solicita unirse, la PC exige pulsar explícitamente **Autorizar** o **Rechazar** antes de negociar WebRTC.
3. **Transporte WebRTC 100% P2P LAN (`src/companion/webrtcCompanion.ts`):**
   - `iceServers: []` (cero STUN/TURN externos; ningún audio sale de la red Wi-Fi local).
   - Ajuste SDP de baja latencia Opus (`minptime=10;ptime=10;useinbandfec=0;cbr=1;maxaveragebitrate=128000`).
   - `RTCDataChannel` (`kantok-companion`) para letras sincronizadas, controles remotos (`play`, `pause`, `restart`, `seek`), telemetría y Ping/Pong RTT.
   - Reconexión automática ante cortes breves de Wi-Fi (`/signal/client/reconnect` con incremento de generación sin re-escanear QR).
4. **Companion Móvil (`src/components/MobileCompanionView.tsx`):**
   - Compatible con navegadores Android e iOS en el mismo Wi-Fi (`?companion=1`).
   - **Micrófono del teléfono desactivado por diseño** (jamás solicita `getUserMedia`).
   - Mezclador personal independiente (**Voz** y **Música** vía `GainNode` por pista WebRTC), letras sincronizadas, controles remotos de reproducción, indicador de conexión/latencia y conmutador de referencia **Cableado vs Bluetooth**.

---

## 2. Mediciones Reales Obtenidas (Prueba E2E WebRTC P2P LAN)

Se ejecutó una prueba real extremo a extremo entre el anfitrión PC (`http://localhost:5173/`) y el Companion (`http://192.168.1.31:47892/?companion=1`, viewport móvil `430×860`), con QR temporal, autorización explícita en PC, recepción de audio P2P, sincronización de letras y control remoto `Reproducir / Pausar`:

| Componente de Latencia | Valor Medido / Estimado | Naturaleza del Dato |
| :--- | :---: | :--- |
| **Procesamiento DSP PC (`TD-PSOLA` 28.3 ms + `AudioContext.baseLatency`)** | **`40.8 ms`** | Medido en navegador |
| **WebRTC LAN RTT (ida y vuelta P2P)** | **`1.0 – 5.2 ms`** (`~0.5 – 2.6 ms` 1-way) | Medido en vivo (`getStats` + Ping/Pong) |
| **WebRTC Jitter Buffer (Chromium receptor)** | **`30.4 ms`** (inicial) → **`93.3 ms`** (pico en reproducción) | Medido en vivo (`jitterBufferDelay`) |
| **Pérdida de paquetes** | **`0 paquetes`** | Medido en vivo |
| **Etapa de salida móvil — Auriculares Cableados** | `~12 ms` *(rango típico 5–20 ms)* | Referencia estimada (pendiente medición acústica real en teléfono) |
| **Etapa de salida móvil — Bluetooth A2DP (SBC/AAC)** | `~180 ms` *(rango típico 120–250 ms)* | Referencia estimada (pendiente medición acústica real en teléfono) |
| **Total Extremo a Extremo — Cableado (estimado con medición WebRTC real)** | **`~85.8 – 146.6 ms`** | Compuesto (medido PC+WebRTC + estimado salida móvil) |
| **Total Extremo a Extremo — Bluetooth (estimado con medición WebRTC real)** | **`~250 – 390 ms`** | Compuesto (medido PC+WebRTC + estimado salida BT) |

### Evidencia funcional verificada
- **Errores de consola (PC + Companion):** `0`.
- **Solicitudes HTTP `>= 400`:** `0`.
- **Sincronización de letras y control remoto:** Al pulsar *Reproducir* y *Pausar* desde el Companion, la PC respondió de inmediato y ambas vistas quedaron sincronizadas en el mismo segundo (`0:13`, línea activa resaltada en ámbar `#FFB343`).
- **Micrófono del teléfono:** Confirmado desactivado (`0` solicitudes `getUserMedia`).

---

## 3. Comparativa Honesta: Auriculares Cableados vs. Bluetooth y Veredicto para Vivo

| Escenario | Latencia Estimada Total | Valoración Honesta |
| :--- | :---: | :--- |
| **Monitorización vocal en vivo por Bluetooth** | `~250 – 390 ms` | **NO APTO PARA VIVO.** El retardo Bluetooth provoca eco severo al cantar y desfase rítmico inmediato. |
| **Monitorización vocal en vivo por WebRTC + Cableado** | `~86 – 147 ms` | **NO APTO TODAVÍA PARA IEM VOCAL EN ESCENARIO** (un IEM profesional requiere `< 15–20 ms` para evitar efecto comb-filtering óseo). El principal cuello de botella medido fue el *jitter buffer* adaptativo de Chromium (`30–93 ms`) sumado a `40.8 ms` de DSP PC. |
| **Live Companion (letras sincronizadas + control remoto + referencia en ensayos con cableado)** | `~86 – 147 ms` audio · `< 5 ms` control/letras | **FUNCIONAL EN LABORATORIO — PENDIENTE VALIDACIÓN EN TELÉFONO FÍSICO ANDROID/iOS.** |

### Próximos pasos técnicos necesarios antes de considerar monitoreo IEM en escenario
1. Validar físicamente en un teléfono real Android (Chrome) e iPhone (Safari) sobre Wi-Fi 5 GHz midiendo latencia acústica real con pulso de calibración (cableado vs Bluetooth).
2. Experimentar con `RTCRtpReceiver.playoutDelayHint = 0.01` (Chrome/Android) y búfer ASIO/Focusrite directo para reducir el *jitter buffer* de `30–93 ms` a `< 15 ms`.
3. Mantener para actuaciones reales inmediatas la monitorización directa por hardware en **Focusrite Scarlett Solo** o receptor inalámbrico RF/UHF dedicado, utilizando **KANTOK Live Companion** como teleprompter sincronizado y control remoto inalámbrico.

---

## 4. Auditoría de Licencias Añadidas

- `qrcode` (npm): licencia **MIT** — generación 100% local de códigos QR en el navegador sin llamadas a APIs externas.
