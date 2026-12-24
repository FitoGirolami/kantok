# ROCK & VOZ — Investigación del Motor de Audio (Fase 0)

> **Documento técnico de investigación y validación DSP**  
> **Alcance:** Evaluación de bibliotecas compatibles con navegadores modernos, licencias, algoritmos de pitch detection y pitch shifting con preservación de formantes, arquitectura de baja latencia y restricciones por sistema operativo.

---

## 1. Resumen Ejecutivo

El objetivo central de **ROCK & VOZ** es ejecutar detección de frecuencia fundamental ($f_0$) y futura corrección tonal en tiempo real **100% en el navegador del usuario**, sin servidores de pago y con despliegue estático en **GitHub Pages**.

Las conclusiones técnicas principales de la Fase 0 son:

1. **Detección de $f_0$ (Fase I):** Una implementación propia y sin asignaciones dinámicas (*zero-allocation*) de **YIN** y **McLeod Pitch Method (MPM)** dentro de un `AudioWorkletProcessor` logra precisión `< 3 cents` en señales periódicas y vocales sintéticas, sin dependencias de licencias virales (GPL) y con latencia de análisis desacoplada de la ruta de monitorización.
2. **Corrección tonal con preservación de formantes (Fase II):**
   - **Opción A recomendada para voz en vivo (mínima latencia):** Motor monofónico **TD-PSOLA** (*Time-Domain Pitch-Synchronous Overlap-Add*) compilado desde **Rust/C++ a WebAssembly** dentro de `AudioWorklet`. Preserva formantes de forma natural en corrimientos de hasta ±3 a ±4 semitonos con una latencia algorítmica de solo **~12 a 20 ms** (1 a 2 períodos de pitch).
   - **Opción B recomendada para transposición de pistas y modo estudio vocal:** **`signalsmith-stretch`** (C++ / WASM / AudioWorklet oficial, licencia **MIT**). Soporta `formantCompensation: true` y transposición polifónica de alta calidad, con la contrapartida de una latencia algorítmica espectral mayor (~45–90 ms según preset STFT), ideal para transponer pistas instrumentales o corrección de voz con compensación en mezcla diferida.
   - **Descartadas para núcleo permisivo:** **Rubber Band Library** (`GPL-2.0+`, exige licencia comercial paga o liberar toda la app bajo GPL), **AubioJS** (`GPL-3.0`), y **Superpowered Web Audio SDK** (propietaria comercial, sin tier gratuito para producción pública).
3. **Restricción crítica de GitHub Pages (`SharedArrayBuffer` / COOP-COEP):** GitHub Pages no permite definir cabeceras HTTP `Cross-Origin-Opener-Policy` ni `Cross-Origin-Embedder-Policy`. Por ello, el motor debe operar nativamente sobre `AudioWorklet` single-thread + `MessagePort` (sin depender de `SharedArrayBuffer` ni hilos WASM), dejando `coi-serviceworker` únicamente como mejora opcional evaluada con precaución.

---

## 2. Matriz Comparativa de Bibliotecas Evaluadas

| Biblioteca / Tecnología | Función Principal | Licencia Verificada | WASM / AudioWorklet | Preservación de Formantes | Mantenimiento y Madurez | Veredicto ROCK & VOZ |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **DSP Propio YIN + MPM** *(implementado en Fase I)* | Detección de $f_0$ monofónica | **MIT** (código propio) | `AudioWorklet` nativo (JS/WASM) | N/A (solo análisis) | Control total | **ADOPTADO (Fase I)** |
| **Pitchy** (`pitchy`) | Detección de $f_0$ (MPM/autocorr.) | **MIT** | JS puro (requiere wrapper Worklet) | N/A | Estable, liviano | Referencia válida; superado por Worklet propio con YIN+MPM |
| **Signalsmith Stretch** (`signalsmith-stretch`) | Pitch shifting & time stretching polifónico | **MIT** | **Sí**, oficial WASM + AudioWorklet | **Sí** (`formantCompensation` + `formantSemitones`) | Activo (Signalsmith Audio) | **ADOPTADO PARA FASE II** (transposición de pistas y modo estudio) |
| **TD-PSOLA propio (Rust/C++ → WASM)** | Pitch shifting monofónico de voz en vivo | **MIT / Apache-2.0** | `AudioWorklet` + WASM single-thread | **Sí (inherente)** en corrimientos vocales moderados | Control total | **ADOPTADO PARA FASE II** (motor en vivo baja latencia) |
| **SoundTouchJS** (`@soundtouchjs/audio-worklet`) | Pitch shifting & tempo (WSOLA) | **MPL-2.0** (v0.4+) | Sí, AudioWorklet | **No** (efecto *chipmunk* en voz) | Mantenimiento moderado | Descartado para voz; aceptable solo para tempo básico |
| **Rubber Band Library** (`rubberband-wasm`) | Pitch/time-stretch de calidad profesional (R2/R3) | **GPL-2.0+** (o comercial paga) | Ports comunitarios WASM | **Sí** (excelente en motor R3) | Muy maduro (Breakfast Quay) | **Descartado** por incompatibilidad de licencia GPL con stack permisivo y costo comercial |
| **AubioJS** (`aubiojs`) | Pitch, onset, tempo | **GPL-3.0** | Emscripten WASM | No | Mantenimiento bajo en port JS | **Descartado** por licencia GPL-3.0 |
| **Faust WASM** (`faustwasm`) | Compilador DSP funcional a WASM | **FOSS** (LGPL/MIT según arch) | Sí, `AudioWorklet` | Manual (requiere diseñar algoritmo) | Activo (GRAME) | Opcional para efectos (EQ, compresor, reverb) |
| **WORLD Vocoder** (C++ → WASM) | Análisis/síntesis vocal ($f_0$, envolvente espectral, aperiodicidad) | **BSD-3-Clause** | Requiere port C++→WASM | **Excelente** (control total) | Académico maduro | Excelente calidad offline; latencia y CPU altos para móvil en vivo |
| **Superpowered Web Audio SDK** | Suite DSP comercial | **Propietaria comercial** | Sí, WASM + AudioWorklet | Parcial | Comercial activo | **Descartado**: contradice requisito open source y sin costos |

---

## 3. Evaluación Real de Pitch Shifting con Preservación de Formantes

Cuando se desplaza la frecuencia fundamental de una voz humana sin compensar la envolvente espectral (las resonancias del tracto vocal: formantes $F_1, F_2, F_3$), subir el tono produce el efecto *"ardilla"* (*chipmunk*) y bajarlo produce voz cavernosa artificial. Para karaoke de rock latinoamericano (donde es habitual corregir ±1 a ±2 semitonos o transportar la pista ±3 semitonos), la preservación de formantes es obligatoria.

### Alternativa 1: TD-PSOLA (Time-Domain Pitch-Synchronous Overlap-Add)
- **Principio:** Segmenta la señal vocal en ventanas centradas en los instantes de cierre glotal (*pitch marks*) separadas por $T_0 = 1/f_0$. Al resintetizar las mismas ventanas con nueva separación $T_1 = 1/f_{\text{target}}$, el contenido espectral de cada ventana no se escala en frecuencia; por lo tanto, **los formantes se preservan de manera natural**.
- **Latencia algorítmica:** ~1.5 a 2 períodos de $f_0$. Para una voz grave en `E2` (82 Hz, $T_0 \approx 12.2\text{ ms}$), el retardo mínimo es **~18–24 ms**; para registros de rock en `E3–A4` (165–440 Hz), cae a **~8–14 ms**.
- **Fortalezas:** Costo de CPU muy bajo (viable incluso en Android de gama media), transitorios naturales, preservación de formantes sin FFT pesada.
- **Limitaciones:** Requiere seguimiento de $f_0$ muy limpio (sensible a ruido ambiente y sangrado de parlantes) y degrada si el desplazamiento supera ±5–6 semitonos.

### Alternativa 2: Phase Vocoder con Envolvente Cepstral / Espectral (`signalsmith-stretch`)
- **Principio:** STFT con bloqueo de fase (*phase-locking*) y estimación de envolvente espectral de formantes (`formantCompensation: true`), permitiendo reescalar los armónicos manteniendo fijas las resonancias del tracto vocal.
- **Latencia algorítmica:** Depende del tamaño de bloque STFT (`blockSamples` e `intervalSamples`). En configuración liviana (`presetCheaper`), la latencia algorítmica total (`inputLatency + outputLatency`) suele situarse entre **40 y 85 ms**.
- **Fortalezas:** Licencia **MIT**, funciona sobre señal polifónica (ideal para **transportar la tonalidad de la pista instrumental** en Fase III) y excelente calidad tonal en voz si el usuario no exige monitoreo instantáneo de latencia ultrabaja.
- **Limitaciones:** Sumar 50–80 ms de latencia algorítmica a 30–60 ms de hardware en Windows/Android hace incómodo cantar con monitorización en vivo (*efecto eco de cabina*).

### Alternativa 3: Vocoder Paramétrico WORLD (BSD-3)
- **Principio:** Descompone en $f_0$, envolvente espectral (CheapTrick) y aperiodicidad (D4C).
- **Veredicto:** Calidad sobresaliente para renderizado diferido (*post-toma* o afinación al revisar la grabación), pero demasiado costoso en CPU/latencia para monitoreo en tiempo real en navegadores móviles.

### Decisión Arquitectónica (Híbrida para Fase II y III)
1. **Monitorización en vivo con corrección tonal (Fase II):** Motor **TD-PSOLA en Rust/WASM** dentro de `AudioWorklet`, alimentado por nuestro detector YIN/MPM + cuantizador de escala.
2. **Transposición de pistas instrumentales y modo "Calidad Estudio / Post-proceso" (Fase II–III):** **`signalsmith-stretch` (MIT)** en `AudioWorklet`.

---

## 4. Limitaciones Reales de Latencia por Plataforma

La latencia total de ida y vuelta (*Round-Trip Latency*, RTL) percibida al cantar con monitorización activa es:

$$\text{RTL} = L_{\text{ADC/Mic}} + L_{\text{Driver Entrada}} + L_{\text{Browser Input}} + L_{\text{Quantum Worklet (2.67 ms)}} + L_{\text{DSP Algorítmico}} + L_{\text{Driver Salida/DAC}}$$

> **Umbral psicoacústico de canto:** Por debajo de **15–20 ms**, el cantante percibe inmediatez natural. Entre **20 y 40 ms**, es utilizable con leve efecto *slapback/comb filtering* en auriculares cerrados. Por encima de **50–60 ms**, el cerebro humano sufre el efecto de retroalimentación auditiva retardada (DAF), dificultando mantener el ritmo.

| Plataforma | Subsistema de Audio | RTL Típica en Navegador (Cableado) | Principales Limitaciones y Riesgos | Estrategia de Mitigación en ROCK & VOZ |
| :--- | :--- | :--- | :--- | :--- |
| **macOS** | CoreAudio | **15 – 30 ms** | Excelente estabilidad; Bluetooth introduce +120–250 ms. | `latencyHint: 'interactive'`, aviso de usar auriculares cableados. |
| **iOS (Safari / WebKit)** | CoreAudio (AVAudioSession) | **20 – 38 ms** | Activar `getUserMedia` puede forzar modo *VoiceChat* (baja calidad, mono, ruteo al auricular telefónico) si no se configuran constraints; interrupciones al bloquear pantalla. | Desactivar AEC/NS/AGC por defecto; requerir gesto de usuario para `AudioContext.resume()`. |
| **Windows** | WASAPI (Shared / Low-Latency) | **30 – 70 ms** | **Los navegadores no pueden usar drivers ASIO propietarios.** Realtek genérico y efectos "Audio Enhancements" de Windows añaden 20–50 ms extra. | Indicar desactivar mejoras de audio de Windows, priorizar interfaz USB/auricular cableado, medir RTL con pulso acústico integrado. |
| **Android** | AAudio / OpenSL ES | **50 – 150+ ms** | Fuerte fragmentación por fabricante (OEM). Muchos equipos salen de la ruta *fast-path* al abrir `getUserMedia` + salida simultánea. Underruns en gama baja con bloques de 128 muestras. | Monitorización **apagada por defecto**; permitir modo "Afinador visual + Pista" sin monitoreo directo cuando RTL > 45 ms. |
| **Bluetooth (Cualquier SO)** | A2DP / HFP-SCO | **150 – 350 ms** | Inviable para monitorización vocal en tiempo real; además HFP degrada el micrófono a 8–16 kHz. | Advertencia explícita en UI y detección empírica mediante calibrador de impulso. |

---

## 5. Diseño de Flujo de Audio y Mecanismos de Sincronización

1. **Desacoplamiento de la ventana de pitch (Fase I):** La ventana de análisis YIN/MPM necesita `2048 muestras` (~42.7 ms a 48 kHz) para resolver notas graves (`E2 = 82.4 Hz`, período ~582 muestras, requiriendo $\ge 2$ períodos). En ROCK & VOZ, el `AudioWorkletNode` opera en una **rama paralela** del grafo de audio; nunca inserta esos 42.7 ms en el bus de monitorización vocal.
2. **Reloj maestro (`AudioContext.currentTime`):** Toda reproducción de pista (`AudioBufferSourceNode`), búsqueda (*seek*) y futura sincronización de letras `.lrc` y mapas melódicos MIDI se ancla exclusivamente a `AudioContext.currentTime` (reloj de hardware del DAC), nunca a `setInterval` ni `Date.now()`, evitando deriva temporal (*clock drift*) en canciones de 4–6 minutos.
3. **Compensación de latencia para grabación/sincronía futura:** Al grabar una toma vocal sobre una pista, el offset de alineación se calcula usando `measuredRoundTripMs` (del calibrador acústico de Fase I) o `baseLatency + outputLatency`, desplazando los timestamps de voz para que encajen exactamente en el pulso de la base instrumental.
