# KANTOK — Informe de Compatibilidad de Navegadores (`BROWSER_COMPATIBILITY_REPORT.md`)

**URL objetivo:** `https://kantok.app` (HTTPS obligatorio vía GitHub Pages para `getUserMedia`, `AudioWorklet` y `crypto.subtle`).

---

## 1. Matriz de Compatibilidad Técnica

| Navegador / Plataforma | `AudioWorklet` (TD-PSOLA + YIN) | `getUserMedia` (Mic) | Importar Carpeta `.rockvox` (`webkitdirectory`) | Fullscreen API | Estado / Notas Reales |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Chrome / Chromium (Windows, macOS, Linux)** | Soportado | Soportado (HTTPS) | Soportado | Soportado | **Verificado en vivo** (0 errores de consola en pruebas locales) |
| **Microsoft Edge (Windows)** | Soportado | Soportado (HTTPS) | Soportado | Soportado | Motor Chromium equivalente; soporte completo |
| **Firefox (Desktop)** | Soportado | Soportado (HTTPS) | Soportado | Soportado | Requiere HTTPS para micrófono y SHA-256; sin necesidad de COOP/COEP |
| **Safari (macOS 15+)** | Soportado | Soportado (HTTPS) | Soportado | Soportado | Excelente latencia CoreAudio; gesto de usuario obligatorio antes de `AudioContext.resume()` (ya gestionado) |
| **Safari / WebKit (iOS / iPadOS)** | Soportado | Soportado (HTTPS) | **Limitado** (iOS restringe `webkitdirectory`) | Limitado en iPhone | Canción demo y MP3 directo funcionan; para paquetes `.rockvox` en móvil se planifica contenedor único `.rockvox.zip` |
| **Chrome (Android)** | Soportado | Soportado (HTTPS) | **Variable según OEM** | Soportado | Latencia hardware alta/variable (50–150+ ms); aviso discreto de auriculares cableados |

---

## 2. Verificaciones Específicas Realizadas

1. **Rutas de `AudioWorklet` en dominio raíz (`base: '/'`):**
   - `/worklets/pitch-detector.worklet.js` y `/worklets/kantok-pitch-corrector.worklet.js` se copian automáticamente a `dist/worklets/` y se cargan como módulos ES estándar sin depender de `SharedArrayBuffer` ni cabeceras HTTP `COOP/COEP`.
2. **Política Autoplay de Navegadores:**
   - Resuelta mediante `ensureContext(false)` durante decodificación y `ensureContext(true)` únicamente ante gesto de usuario (`Reproducir` o `Activar micrófono`).
3. **Diseño Responsive:**
   - Probado layout fluido en desktop (`1280×860`), dock adaptable en tablet/móvil (`@media max-width: 900px` y `600px`) y soporte `safe-area-inset-bottom` para pantallas móviles modernas.
4. **Pendiente de verificación en hardware físico externo:**
   - Pruebas reales en dispositivos físicos iPhone/Safari y Android con micrófono externo/auricular cableado sobre `https://kantok.app`.
