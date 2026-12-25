# KANTOK Native Audio Engine 1.0 — Validación Técnica y Científica

**Fecha:** 24 de diciembre de 2026  
**Versión evaluada:** `kantok-native-engine 1.0.0-exp.1` (Windows x86_64)  
**Estado general:** **Experimental — Verificado en pruebas automatizadas, DSP real e integración híbrida; pendiente de validación física con Focusrite USB ASIO y evaluación humana.**

---

## 1. Resumen de Suites Automatizadas (0 Regresiones)

| Suite | Resultado | Alcance |
|---|---|---|
| **Rust `cargo test --release`** | **`7 / 7` aprobadas** (`0.06 s`) | YIN f0, TD-PSOLA Live `±50 cents`, bypass bit-exacto a intensidad `0%`, Vocal Match soft-limiter, FeedbackGuard (disparo ante `2800 Hz` y rechazo de falsos positivos en voz armónica), calibrador de loopback. |
| **Frontend `Vitest`** | **`66 / 66` aprobadas** (`11 / 11` archivos) | Motores Fase I/II/III, Ultra Low Latency, Companion WebRTC y nueva suite `src/audio/__tests__/nativeEngineClient.test.ts` (detección `/health`, fallback silencioso, Bearer token obligatorio y control transporte/parámetros). |
| **TypeScript `tsc --noEmit`** | **`0` errores** | Integración tipada `Web / Native` en `App.tsx`, `KantokKaraokeStage.tsx` y `translations.ts` (ES/EN/PT). |
| **Python `pytest`** | **`11 / 11` aprobadas** | Pipeline ROCKVOX, cola de 27 canciones, servidor local `47891` y señalización Companion `47892`. |
| **Auditoría de publicación `dist/`** | **`DIST_LEAKED_COUNT = 0`** | Sin archivos `.mp3`, `.wav`, `.flac`, `.rockvox`, `.exe`, `.pdb`, tokens ni reportes privados en `dist/`. |

**Total pruebas automatizadas aprobadas:** **`84 / 84`** (`7` Rust + `66` Vitest + `11` Pytest).

---

## 2. Precisión Real de Afinación Nativa (TD-PSOLA Live `640` muestras @ `48 kHz`)

Medido por `kantok-native-engine.exe --benchmark-json ASIO_HARDWARE_BENCHMARK.json` sobre señal vocal sintética armónica hacia objetivo `A3 = 220.00 Hz`:

| Desviación de entrada | Frecuencia objetivo | Frecuencia medida salida | Error residual | Estado |
|---:|---:|---:|---:|---|
| `-100 cents` | `220.00 Hz` | `220.01 Hz` | `+0.10 cents` | Aprobado |
| `-50 cents` | `220.00 Hz` | `220.02 Hz` | `+0.15 cents` | Aprobado |
| `-25 cents` | `220.00 Hz` | `220.02 Hz` | `+0.19 cents` | Aprobado |
| `+25 cents` | `220.00 Hz` | `220.01 Hz` | `+0.11 cents` | Aprobado |
| `+50 cents` | `220.00 Hz` | `220.01 Hz` | `+0.05 cents` | Aprobado |
| `+100 cents` | `220.00 Hz` | `220.00 Hz` | `+0.03 cents` | Aprobado |

- **Integridad de bypass (`intensity = 0%`):** verificada bit-exacta (`|in - out| < 1e-6`).
- **Protección `FeedbackGuard`:** verificada en tiempo real (auto-mute activado en `< 300 ms` ante pitido puro `2800 Hz`, `0` falsos disparos ante voz armónica normal).

---

## 3. Validación Real del Servicio Nativo en Vivo (`127.0.0.1:47893`)

- **Dispositivos activos en vivo:** `Speakers (Scarlett Solo USB)` y `Microphone (Scarlett Solo USB)` (`WASAPI cpal Pro Audio`, `44,100 Hz`, periodo HW `10.00 ms`).
- **Estabilidad observada en stream en vivo:** `5,859+` callbacks ejecutados sin interrupción, **`xrunCount = 0`**, tiempo de callback en reposo `35 µs` (`0.35% CPU`).
- **Seguridad HTTP verificada experimentalmente:**
  - `GET /health` con `Origin: https://kantok.app` → `HTTP 200`, `Access-Control-Allow-Origin: https://kantok.app`, `Access-Control-Allow-Private-Network: true`.
  - `GET /api/native/status` sin cabecera `Authorization: Bearer` → bloqueado con **`HTTP 401`**.
  - `GET /health` con `Origin: https://evil.example` → bloqueado con **`HTTP 403`**.
- **Corrección detectada y aplicada durante pruebas reales:** el primer intento de carga de `14-ciudad-baig-n.rockvox` detectó que los stems en `ROCKVOX v1.0.0` residen en `stems/instrumental.wav` y `stems/vocals.wav`. Se actualizó `native-engine/src/dsp/playback.rs` para resolver `stems/`, `audio/` y raíz, y se validó la carga real y reproducción sincronizada.

---

## 4. Validaciones Pendientes (No Declaradas Como Completadas)

| Prueba pendiente | Motivo / Requisito | Estado |
|---|---|---|
| **Driver oficial `Focusrite USB ASIO` (`48 kHz`)** | No se encuentra registrado todavía en `HKLM\SOFTWARE\ASIO` en este equipo (Scarlett Solo usa driver USB Audio 2.0 genérico). | Pendiente instalación de driver oficial |
| **Latencia física loopback (`< 20 ms`)** | Requiere cable físico salida→entrada en Scarlett Solo con `Focusrite USB ASIO` activo. | Pendiente hardware/cable |
| **Estabilidad continua `30 min` y `60 min` (soak test)** | No se simulan ni aceleran pruebas de duración real; se validó solo estrés corto de `5 s` por buffer (`0` xruns) + operación continua de sesión. | Pendiente ejecución prolongada real |
| **Calidad vocal con interpretaciones humanas reales en Native** | Requiere prueba auditiva directa del fundador cantando con micrófono en la Scarlett Solo. | Pendiente validación humana |

**Dictamen:** el motor es funcional, medible, seguro y listo para pruebas experimentales del fundador, pero **NO se declara apto para actuaciones profesionales en vivo** hasta aprobar las 4 validaciones pendientes anteriores.
