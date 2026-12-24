# ROCK & VOZ — Informe de Resultados Reales (Fases 0 y I)

**Fecha:** 2026-12-24  
**Alcance ejecutado:** Exclusivamente Fase 0 (Investigación y Validación) y Fase I (Prototipo Funcional — Laboratorio de Audio).  
**Ruta local del proyecto:** `C:\Users\nosve\.gemini\antigravity\scratch\rock-y-voz`

---

## 1. Resumen de Entregables Completados

| Entregable | Estado | Descripción |
| :--- | :--- | :--- |
| `AUDIO_ENGINE_RESEARCH.md` | Completado | Matriz de librerías Web Audio/WASM, licencias, preservación de formantes (TD-PSOLA vs Signalsmith Stretch vs WORLD vs Rubber Band) y latencia por SO. |
| `ARCHITECTURE.md` | Completado | Topología del grafo Web Audio, `AudioWorklet` *zero-allocation*, sincronización por reloj hardware, protección anti-acople y compatibilidad GitHub Pages. |
| `LICENSES.md` | Completado | Licencias open source permisivas (MIT/Apache/ISC) y marco legal musical en LATAM (SADAIC, AADI-CAPIF, SCD, PROFOVI, modelo BYOA y privacidad biométrica). |
| `ROADMAP.md` | Completado | Hoja de ruta técnica hacia Fase II (corrección tonal WASM), Fase III (LRC/MIDI/transposición) y Fase IV (PWA/grabación). |
| `TEST_PLAN.md` | Completado | Criterios de aceptación cuantitativos (`CA-01` a `CA-10`) y protocolos reproducibles CLI + navegador. |
| `README.md` | Completado | Guía de instalación, ejecución local, pruebas y arquitectura del prototipo. |
| Código fuente modular (`src/` + `public/`) | Completado | React 18 + TypeScript estricto + Vite 6 + `AudioWorkletProcessor` (YIN y MPM) + bases sintéticas CC0 + calibrador de latencia acústica. |

---

## 2. Resultados Reales de Compilación y Pruebas Automatizadas

### 2.1 Verificación de Tipos (`npm run typecheck` / `tsc --noEmit`)
- **Resultado:** **APROBADO (0 errores, 0 advertencias)** bajo `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`.

### 2.2 Pruebas Unitarias DSP (`npm test` / Vitest v2.1.9)
- **Resultado:** **4 archivos de prueba aprobados · 36/36 tests aprobados** (duración total: `1.12 s`).
- **Desglose verificado:**
  - `src/__tests__/yin.test.ts` (**16/16**): Precisión `< ±3 cents` en senoides puras desde `E2 (82.41 Hz)` hasta `A5 (880 Hz)`; precisión `< ±4 cents` y **0% errores de octava** en ondas vocales sintéticas con 5 armónicos (`110 Hz` a `587.33 Hz`); rechazo correcto de silencio y ruido blanco aperiódico.
  - `src/__tests__/mpm.test.ts` (**13/13**): Precisión `< ±4 cents` en senoides puras (`110 Hz` a `659.25 Hz`); precisión `< ±5 cents` sin saltos de octava en señales vocales armónicas; rechazo correcto de silencio y ruido blanco.
  - `src/__tests__/musicTheory.test.ts` (**4/4**): Conversión exacta `A4 = 440 Hz ↔ MIDI 69`, cálculo de `+25 cents`, detección de notas fuera de escala y cálculo de objetivo más cercano en escalas de rock (`Mi menor`, `La menor`).
  - `src/__tests__/feedbackGuard.test.ts` (**3/3**): Inactividad con monitorización apagada, detección y auto-mute ante *howling* estrecho sostenido (`~1875 Hz`), y ausencia de falsos positivos ante espectro vocal ancho moderado.

### 2.3 Compilación de Producción Compatible con GitHub Pages (`npm run build`)
- **Resultado:** **APROBADO** (`vite v6.4.6`, 1591 módulos transformados en `4.52 s`, configurado con `base: './'`).
- **Artefactos generados:**
  - `dist/index.html`: `1.21 kB` (`0.62 kB` gzip)
  - `dist/assets/index-*.css`: `12.40 kB` (`3.16 kB` gzip)
  - `dist/assets/index-*.js`: `214.80 kB` (`66.63 kB` gzip)
  - Recursos estáticos copiados con rutas relativas: `dist/worklets/pitch-detector.worklet.js`, `dist/catalog/demo-catalog.json`, `dist/manifest.webmanifest`, `dist/sw.js`.

### 2.4 Ejecución Local y Verificación en Navegador
- Servidor local de vista previa de producción iniciado correctamente en `http://localhost:4173/`.
- La verificación automatizada en el navegador se detuvo al ceder el control de la pestaña al usuario sobre `http://localhost:4173/`. El usuario puede completar o repetir manualmente las pruebas interactivas descritas en `TEST_PLAN.md` (calibración sintética, pista CC0, micrófono real y medición RTL por impulso).

---

## 3. Limitaciones Reales Identificadas

1. **Sin motor de corrección tonal todavía (por diseño de alcance):** Fase I implementa detección $f_0$, cuantización tonal de referencia y monitorización directa protegida; no aplica ni simula pitch shifting en vivo.
2. **Restricción de drivers en navegadores (Windows y Android):** Ningún navegador accede a drivers ASIO en Windows; la latencia real con monitorización dependerá de WASAPI (30–70 ms típicos) y de la fragmentación OEM en Android (50–150+ ms).
3. **Auriculares Bluetooth incompatibles con monitorización en vivo:** A2DP/HFP añade 150–350 ms; para monitoreo en vivo se recomiendan auriculares cableados.
4. **GitHub Pages y `SharedArrayBuffer`:** Al no permitir cabeceras HTTP `COOP/COEP` nativas, la arquitectura actual opera sobre `AudioWorklet` + `MessagePort` sin `SharedArrayBuffer`, garantizando despliegue estático inmediato.
5. **Calibración acústica de latencia (RTL):** La medición por impulso de `1.85 kHz` requiere acercar el auricular al micrófono en un entorno sin ruido fuerte o usar un loopback físico para obtener lecturas repetibles.

---

## 4. Recomendaciones Antes de Avanzar a Fase II (Motor de Corrección Vocal)

1. **Validar empíricamente la latencia en tu hardware objetivo:** Abrir el prototipo en Windows, móvil Android e iOS con auriculares cableados y exportar los informes JSON de latencia del panel *Medición y Diagnóstico de Latencia*.
2. **Elegir arquitectura WASM de Fase II según presupuesto de latencia:**
   - **Opción recomendada principal:** Compilar un núcleo **TD-PSOLA en Rust → WebAssembly (single-thread)** para lograr corrección vocal en tiempo real con preservación natural de formantes y solo **~12–20 ms** de latencia algorítmica.
   - **Opción complementaria:** Integrar **`signalsmith-stretch` (MIT, WASM)** para transposición de pistas instrumentales (±6 semitonos) y modo de corrección espectral de estudio.
3. **Mantener política legal estricta (BYOA + CC0/CC-BY):** No incorporar archivos comerciales ni letras protegidas en el repositorio mientras no existan licencias editoriales/SADAIC/SCD.
4. **Configurar el proyecto como workspace activo** en Antigravity antes de iniciar Fase II para facilitar compilación de Rust/WASM y pruebas continuas.
