# KANTOK Native Audio Engine 1.0 — Arquitectura Técnica

**Versión:** `1.0.0-exp.1` (Experimental · Windows x86_64)  
**Interfaz principal:** `https://kantok.app` (integración híbrida loopback segura `127.0.0.1:47893`)  
**Binario compilado:** `native-engine/dist/kantok-native-engine.exe` (~`871 KB`, sin dependencias DLL externas)

---

## 1. Evaluación Comparativa: Rust/CPAL vs C++/PortAudio

| Criterio técnico | Rust + `cpal` + Win32 WASAPI/MMCSS + COM `IASIO` v2 *(Seleccionada)* | C++ + PortAudio + Steinberg ASIO SDK |
|---|---|---|
| **Seguridad de memoria y concurrencia RT** | Garantizada en tiempo de compilación (`Send`/`Sync`, atómicos lock-free, cero data races). | Manual; riesgo de UB, use-after-free o mutex accidentales en callback RT. |
| **Licenciamiento open-source** | **100% OSI (MIT / Apache-2.0)** en todas las dependencias y en el puente COM `IASIO` v2 clean-room. | **Bloqueo legal de redistribución:** el Steinberg ASIO SDK (`ASIOSDK2.3`) no es OSI y prohíbe redistribuir sus headers en repositorios open-source. |
| **Huella de compilación en Windows** | Toolchain mínimo `stable-x86_64-pc-windows-gnu` (~`450 MB`), binario autónomo de `< 1 MB`. | Visual Studio Build Tools (`4–7 GB` en `C:`) + compilación manual de PortAudio + SDK propietario. |
| **Soporte de drivers Windows** | Descubrimiento directo `HKLM\SOFTWARE\ASIO` (priorizando `Focusrite USB ASIO` rango 0) + `IMMDeviceEnumerator`/`IAudioClient` (periodos reales y Exclusive probe) + `cpal` WASAPI elevado con MMCSS `Pro Audio`. | PortAudio abstrae ASIO/WASAPI, pero oculta metadatos de registro y complica recuperación ante desconexión. |
| **Mantenibilidad e integración con KANTOK** | `cargo test --release` integrado con pruebas deterministas DSP + servidor HTTP loopback (`tiny_http`) sin runtime pesado. | Requiere CMake + librerías HTTP externas + manejo manual de ABI/CRT. |

**Decisión de ingeniería:** se selecciona **Rust (`x86_64-pc-windows-gnu`) + `cpal` + Win32 COM/WASAPI/MMCSS** por ofrecer seguridad de memoria en tiempo real, compatibilidad estricta con licencias OSI (MIT/Apache-2.0) sin redistribuir SDK propietarios y rendimiento nativo probado de `~4.7%` CPU a `32–256` muestras.

---

## 2. Arquitectura del Grafo de Audio en Tiempo Real (Cero Asignaciones)

```mermaid
flowchart LR
    MIC["Micrófono Hardware<br/>(Focusrite Scarlett Solo / ASIO / WASAPI)"] --> RING["Ring Buffer SPSC Lock-Free<br/>(8192 f32 preasignado)"]
    RING --> DC["DC Blocker<br/>(1er orden R=0.995)"]
    DC --> FG["FeedbackGuard Paralelo<br/>(12 bandas Goertzel 550-6200 Hz<br/>0.00 ms latencia)"]
    DC --> PSOLA["TD-PSOLA Live / Studio + YIN 2x<br/>(640 smp = 13.33 ms @ 48 kHz)"]
    SONG["Mailbox Lock-Free .rockvox<br/>(stems/instrumental.wav + melody.json<br/>+ vocal_match.json)"] --> CLK["Reloj Único de Muestras<br/>(playhead_frame)"]
    CLK --> PSOLA
    CLK --> MIX["Mezclador Estéreo<br/>(Rampas 10 ms anti-clic)"]
    PSOLA --> VM["Vocal Match IIR 0-Lookahead<br/>(HPF + EQ 4b + De-Esser 6.8 kHz<br/>+ Soft-Limiter -0.8 dBFS)"]
    FG -.->|"Auto-Mute inmediato"| VM
    VM --> MIX
    MIX --> LIM["Limitador Maestro de Seguridad<br/>(-0.8 dBFS + clamp ±0.95)"]
    LIM --> OUT["Salida Hardware<br/>(Focusrite / WASAPI Pro Audio)"]
```

### Garantías estrictas dentro del callback de audio (`RealtimeAudioProcessor::process_rt`)
1. **Cero asignaciones de memoria (`malloc`/`Vec::push`):** todos los buffers (`in_buf`, `out_buf`, `norm_buf`, `yin_frame_down`, `yin_scratch`, `mic_mono_buf`, `psola_out_buf`, `LoopbackCalibrator`) son arreglos de tamaño fijo preasignados antes de iniciar el stream.
2. **Cero liberaciones (`drop`) en el hilo RT:** el cambio de canción utiliza `LockFreeSongMailbox` (`AtomicPtr<SongAudioData>`): el callback RT toma el puntero entrante y deposita el puntero saliente en `retire`, que es liberado únicamente por el hilo de control HTTP.
3. **Cero bloqueos (`Mutex`):** toda la sincronización entre la API HTTP y el callback RT se realiza mediante atómicos (`AtomicBool`, `AtomicU32`, `AtomicU64`).
4. **Cero operaciones de disco:** la decodificación de `stems/instrumental.wav`, `stems/vocals.wav`, `melody.json` y `vocal_match.json` (incluido remuestreo lineal cuando el dispositivo está a `44.1 kHz`) ocurre completamente fuera del hilo de audio.
5. **Prioridad real de sistema operativo:** tanto el hilo de captura como el de salida solicitan elevación MMCSS `AvSetMmThreadCharacteristicsW("Pro Audio")`.

---

## 3. Seguridad Acústica (Siempre Activa)

Las protecciones acústicas **nunca** se desactivan para buscar menor latencia:
- **`FeedbackGuard` paralelo (`0.00 ms` de retardo añadido):** analiza 12 frecuencias críticas (`550–6200 Hz`) cada `512` muestras; ante pitido tonal sostenido (`> 277 ms`, dominancia `> 72%`, nivel `> -16 dBFS`) enclava `auto_muted = true` y corta instantáneamente la voz procesada.
- **Limitador de salida doble (`-0.8 dBFS` soft-knee + clamp absoluto `±0.95`):** cero lookahead (`0.00 ms`), impidiendo clipping digital o picos peligrosos en auriculares/monitores.
- **Volumen moderado de arranque:** `micVolume = 0.55`, `musicVolume = 0.65`, voz guía silenciada por defecto (`guideVocalEnabled = false`).
- **Silenciamiento inmediato (`panicMute`):** corta salida de voz y música en el mismo bloque de audio.
- **Protección frente a desconexión de hardware:** ante error de stream (`DeviceNotAvailable` / `AUDCLNT_E_DEVICE_INVALIDATED`), activa inmediatamente `device_disconnected = true`, `panic_mute = true` y `playing = false`, y `kantok.app` conmuta de forma segura al motor Web.

---

## 4. Integración Segura con `https://kantok.app`

- **Puerto local exclusivo loopback:** `http://127.0.0.1:47893` (nunca `0.0.0.0`, nunca expuesto a la LAN ni a Internet).
- **Validación estricta de `Origin`:** solo `https://kantok.app`, `https://www.kantok.app`, `http://localhost:*` y `http://127.0.0.1:*`. Cualquier otro origen recibe `HTTP 403`.
- **Chrome Private Network Access (PNA):** incluye `Access-Control-Allow-Private-Network: true` para comunicación HTTPS → `127.0.0.1`.
- **Autenticación explícita:** todos los endpoints `/api/native/*` exigen cabecera `Authorization: Bearer <token>`, compartiendo el token local ya vinculado en `corpus/procesados/.engine_token`. Solicitudes sin token reciben `HTTP 401`.
- **Prevención de rutas de audio duplicadas:** al pasar a modo `Native`, `kantok.app` pausa y silencia completamente `AudioLabEngine` (Web Audio y `getUserMedia`); al volver a `Web`, pausa y silencia el motor Nativo antes de devolver el control al navegador.

---

## 5. Auditoría de Licencias de Dependencias del Motor Nativo

| Crate / Componente | Versión | Licencia | Compatible Open-Source |
|---|---:|---|---|
| `cpal` | `0.15.3` | Apache-2.0 | Sí |
| `windows-sys` | `0.59.0` | MIT OR Apache-2.0 | Sí |
| `hound` | `3.5.1` | Apache-2.0 | Sí |
| `serde` / `serde_json` | `1.0` | MIT OR Apache-2.0 | Sí |
| `tiny_http` | `0.12.0` | MIT OR Apache-2.0 | Sí |
| Puente COM `IASIO` v2 (clean-room) | Interno | MIT | Sí (sin SDK propietario de Steinberg) |
| DSP KANTOK (`yin`, `psola`, `vocal_match`, `feedback_guard`) | Interno | MIT | Sí |

Todas las dependencias compiladas en `kantok-native-engine.exe` utilizan exclusivamente licencias **MIT / Apache-2.0**.
