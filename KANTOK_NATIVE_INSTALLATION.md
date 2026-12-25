# KANTOK Native Audio Engine 1.0 — Guía de Instalación Local (Windows)

**Versión:** `1.0.0-exp.1` (Experimental · Windows 10/11 x64)  
**Interfaz principal:** `https://kantok.app`  
**Privacidad:** 100% local (`127.0.0.1:47893`), sin servicios de pago ni puertos expuestos a Internet.

---

## 1. Requisitos

- Windows 10 u 11 (64 bits).
- **KANTOK Local Engine** vinculado en `https://kantok.app` (para compartir el token local en `corpus/procesados/.engine_token` y acceder a tu biblioteca privada de canciones `.rockvox`).
- Interfaz de audio USB (recomendado: **Focusrite Scarlett Solo** con auriculares cableados).

---

## 2. Configurar Focusrite Scarlett Solo para Baja Latencia (`< 20 ms` objetivo)

1. Descarga e instala **Focusrite Control / Focusrite USB ASIO** desde el sitio oficial de Focusrite para tu generación de Scarlett Solo.
2. En **Focusrite Device Settings**:
   - **Sample Rate:** `48000 Hz` (`48 kHz`)
   - **Buffer Size:** `64` muestras (o `32` muestras si tu equipo mantiene `0` xruns; `128` como opción más conservadora).
3. En la interfaz física Scarlett Solo:
   - Desactiva el botón **Direct Monitor** cuando quieras escuchar únicamente tu voz procesada por KANTOK (evita escuchar dos voces superpuestas).
   - Conecta **auriculares cableados** a la salida de auriculares de la Scarlett Solo.

---

## 3. Ejecutar el Motor Nativo Local

El ejecutable compilado se encuentra en:
```powershell
native-engine\dist\kantok-native-engine.exe
```

Para iniciarlo en tu equipo local:
```powershell
.\native-engine\dist\kantok-native-engine.exe --port 47893 --buffer 64 --corpus-dir ".\corpus\procesados"
```

Opciones disponibles:
- `--buffer 32 | 64 | 128 | 256` — tamaño de buffer deseado (predeterminado: `64` muestras).
- `--port 47893` — puerto loopback exclusivo (`127.0.0.1`).
- `--corpus-dir <ruta>` — carpeta donde residen los paquetes `.rockvox` locales.
- `--probe-hardware` — lista en JSON todos los drivers ASIO registrados y dispositivos WASAPI detectados.
- `--benchmark-json <archivo.json>` — ejecuta pruebas DSP y guarda el reporte reproducible.

---

## 4. Usar el Motor Nativo desde `https://kantok.app`

1. Abre **`https://kantok.app`** en Chrome o Edge.
2. Verifica que tu biblioteca privada esté conectada a **KANTOK Local Engine**.
3. En la barra superior aparecerá el selector minimalista **`Motor de audio: Web | Native`**.
4. Cuando `kantok-native-engine.exe` esté activo, el botón **`Native`** se habilitará automáticamente:
   - Al pulsar **`Native`**, `kantok.app` silencia el motor Web (evitando audio duplicado) y transfiere la reproducción instrumental, el micrófono y los presets (`Natural / Studio / Live / Intensa`) al motor nativo.
   - Si desconectas la interfaz USB o cierras `kantok-native-engine.exe`, KANTOK corta la salida de forma segura y regresa automáticamente a **`Web`**.

---

## 5. Recompilar desde Código Fuente (Opcional)

Requiere únicamente Rust (`stable-x86_64-pc-windows-gnu`, ~`450 MB`):
```powershell
cd native-engine
cargo test --release
cargo build --release
copy target\release\kantok-native-engine.exe dist\kantok-native-engine.exe
```

---

## 6. Seguridad Acústica y Buenas Prácticas

- El motor arranca siempre con volúmenes moderados (`Voz 55%`, `Música 65%`).
- `FeedbackGuard` y el limitador de salida (`-0.8 dBFS`) permanecen activos en todos los modos, incluido `Live`.
- Usa auriculares cableados para evitar acoples entre micrófono y monitores.
