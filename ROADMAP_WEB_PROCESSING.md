# KANTOK — Roadmap de Procesamiento Web Autónomo (`ROADMAP_WEB_PROCESSING.md`)

## 1. Situación Actual (Alpha en `https://kantok.app`)

GitHub Pages aloja contenido estático puro y no puede ejecutar el pipeline Python (`Demucs` + `faster-whisper` + `Librosa`). Por ello, en la versión Alpha actual:

- **Web pública (`https://kantok.app`):** Reproduce e importa localmente paquetes `.rockvox` previamente procesados y la canción demo libre, ejecutando en el navegador el motor vocal en tiempo real (TD-PSOLA + Vocal Match) sin subir audio a ningún servidor.
- **Procesamiento de MP3 nuevos:** Se ejecuta 100% localmente mediante `music-engine/` en Python con aceleración CUDA/CPU, produciendo paquetes `.rockvox` reutilizables.

---

## 2. Alternativas Técnicas Para Procesamiento Autónomo Desde `kantok.app` (Sin Costos Recurrentes No Autorizados)

### Opción A — Procesamiento 100% En el Navegador vía WebGPU / ONNX Runtime Web / WASM *(Prioridad de Investigación)*
- **Separación de pistas en navegador:** `onnxruntime-web` con backend **WebGPU** ejecutando un modelo ligero cuantizado (`MDX-Net` / `HTDemucs` exportado a ONNX FP16/INT8).
  - *Ventaja:* Costo de servidor **$0**, privacidad total (el MP3 nunca sale del navegador), compatible con GitHub Pages.
  - *Desafíos reales:* Descarga inicial de modelos (~80–250 MB cacheados en `IndexedDB`/`Cache API`), consumo elevado de RAM en pestañas móviles, soporte WebGPU aún parcial en Safari/Firefox antiguos (requiere respaldo WASM SIMD más lento).
- **Transcripción en navegador:** `whisper.cpp` (WASM) o `@huggingface/transformers` (`transformers.js`, Apache-2.0) ejecutando `whisper-tiny` / `whisper-small` cuantizado en WebGPU/WASM.
- **Extracción melódica y armónica en navegador:** Portar nuestro extractor `pYIN` / `CQT` a TypeScript/Rust-WASM corriendo en un `Web Worker` en segundo plano (sin bloquear la UI).

### Opción B — Paquete Contenedor Único `.rockvox.zip` + Compresión Opus/FLAC *(Corto Plazo — Alto Impacto Móvil)*
- Empaquetar las carpetas `.rockvox/` en un solo archivo `.rockvox` (ZIP estándar sin compresión o con stems en Opus/FLAC, reduciendo `277 MB` → `~18–35 MB` por canción).
- Desbloquea importación instantánea en **iOS Safari y Android** donde `webkitdirectory` está restringido.

### Opción C — Worker Remoto Efímero / Auto-hospedado Opcional *(Solo Si el Usuario Lo Autoriza en el Futuro)*
- Un conector opcional *Bring Your Own Engine* (BYOE) donde el usuario conecta su propia instancia local de `music-engine/` (por ejemplo `http://localhost:8765`) o un nodo GPU propio, manteniendo `kantok.app` libre de costos fijos y respetando derechos de autor al no almacenar ni distribuir contenido de terceros.

---

## 3. Secuencia Recomendada (Post-Alpha)

1. **Hito III-B:** Empaquetado `.rockvox` en archivo único con stems comprimidos (Opus/FLAC) + mejora melódica `torchcrepe` (MIT) para voces rock rasgadas.
2. **Hito IV:** Prototipo experimental de separación + transcripción in-browser con **WebGPU + ONNX Runtime Web / `transformers.js`** en Web Worker, validando tiempos y consumo de RAM en escritorio antes de habilitarlo por defecto.
3. **Hito V:** Port del motor TD-PSOLA a **Rust → WebAssembly** para reducir latencia algorítmica de `~28 ms` hacia `~16–20 ms` y eliminar cualquier jitter de GC en móviles.
