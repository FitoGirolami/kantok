# ROCK & VOZ — Limitaciones Conocidas (Actualizado Tras Piloto Real Fase I-B)

Este documento registra con transparencia técnica las limitaciones reales verificadas en hardware, navegador, modelos de IA y ejecución sobre música real (`14.Ciudad Baigón.mp3`).

---

## 1. Limitaciones de Hardware Local (Verificadas en Ejecución Real)

1. **RAM libre ajustada (`1.70 GB` pre-piloto / `3.07 GB` post-piloto sobre `15.86 GB`):** Requiere ejecutar etapas estrictamente secuenciales (nunca Demucs + Whisper en paralelo) y cerrar apps pesadas antes de procesar canciones largas.
2. **GPU NVIDIA GTX 1060 — Pascal (`sm_61`, 6 GB VRAM):**
   - `CTranslate2` no soporta `float16` en `sm_61` (solo `float32`, `int8_float32`, `int8`). En la corrida real, `faster-whisper medium` operó correctamente en GPU con **`int8_float32`** en `49.96 s`.
   - Modelos de separación más pesados (`BS-RoFormer`) permanecen cerca del límite de 6 GB de VRAM.
3. **Peso en disco de paquetes ROCKVOX PCM16 (`277.11 MB` por canción de 5:27):** Cinco pistas WAV estéreo 44.1 kHz ocupan `55.07 MB` cada una. Con `21.49 GB` libres en `C:`, conviene planificar almacenamiento en `F:` (`1360.28 GB` libres) o soporte opcional Opus/FLAC en ROCKVOX v1.1.
4. **Symlinks deshabilitados en Windows (Modo Desarrollador apagado):** `huggingface_hub` emite advertencia y duplica archivos en caché de `models/huggingface/`, consumiendo algo más de espacio en disco (funciona normalmente sin privilegios de administrador).

---

## 2. Limitaciones Reales Observadas en el Piloto Musical (`14-ciudad-baig-n.rockvox`)

1. **Cobertura melódica reducida con `librosa.pyin` en voces rock rasgadas (`voicedRatio = 7.9%`):** En voces con fuerte componente rasgado/aperiódico y reverberación, `pYIN` conservador descarta muchos tramos en vez de inventar notas (121 notas sobre 5:27) y puede registrar picos armónicos aislados (`F5`). **Mejora técnica recomendada antes de Fase II:** evaluar `torchcrepe` (PyTorch MIT) + filtro mediano de octava.
2. **Incertidumbre en ASR sobre canto rock (`21/31` líneas marcadas `uncertain`, confianza media `0.748`):** Confirmado experimentalmente que Whisper sobre canto rock requiere revisión humana para karaoke de calidad profesional; mitigado mediante el editor manual de letras y sincronización integrado en la UI.
3. **Incompatibilidad de `PyAV 19.1.0` con `faster_whisper.audio.decode_audio()`:** Detectada y resuelta en `transcriber.py` entregando el arreglo PCM `16 kHz` decodificado vía `librosa/soundfile` directamente a `model.transcribe()`.
4. **Normalización automática de `instrumental.wav`:** La suma de `drums + bass + other` alcanzó pico `1.07623` (requiriendo atenuación automática a `0.98` / `-0.18 dBFS` para garantizar 0 clipping).
5. **Estimación de acordes básica:** Las plantillas de tríadas mayores/menores por ventanas de 2 s logran `96.3%` de cobertura (`158/164`) pero no distinguen acordes con séptima, suspendidos ni inversiones complejas.

---

## 3. Limitaciones del Entorno Web / Navegador

1. **Sin corrección vocal en tiempo real todavía:** La Fase II no se ha iniciado ni simulado.
2. **Latencia de drivers en navegadores (Windows WASAPI / Android AAudio / Bluetooth):** Sin acceso a ASIO; Bluetooth (150–350 ms) sigue siendo inviable para monitorización en vivo.
3. **GitHub Pages sin `COOP/COEP`:** Sin `SharedArrayBuffer`, operando sobre `AudioWorklet` single-thread + `MessagePort`.
4. **Autocarga local `/?pilot=1` exclusiva de desarrollo:** El middleware `/__local_pilot__/` solo existe en el servidor local `vite` (`apply: 'serve'`) y nunca entra en `dist/` para proteger la privacidad y evitar distribución de audio protegido.
5. **Pendiente de validación auditiva y vocal humana:** Todas las métricas de escucha y canto con micrófono físico esperan confirmación del fundador.
