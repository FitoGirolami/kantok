# ROCK & VOZ — Plan de Pruebas y Criterios de Aceptación (Fases 0 y I)

## 1. Criterios de Aceptación Cuantitativos (Fase I)

| ID | Área | Criterio de Aceptación | Método de Verificación |
| :--- | :--- | :--- | :--- |
| **CA-01** | Precisión YIN (senoide) | Error `< ±3 cents` en todo el rango vocal estándar (`E2 = 82.41 Hz` a `A5 = 880 Hz`). | Suite automatizada `vitest` (`yin.test.ts`) + Calibrador en navegador |
| **CA-02** | Precisión YIN y MPM (armónicos) | 0% errores de octava y error `< ±5 cents` sobre ondas vocales sintéticas con 5 armónicos. | Suite automatizada `vitest` (`yin.test.ts`, `mpm.test.ts`) |
| **CA-03** | Rechazo de ruido y silencio | Devolver `frequency = null` ante silencio digital y ruido blanco aperiódico. | Suite automatizada `vitest` |
| **CA-04** | Cuantización tonal y cents | Cálculo exacto de desviación en cents (±0.2 c) y detección correcta de pertenencia a escala (`Em`, `Am`, `G`, etc.). | Suite automatizada `musicTheory.test.ts` |
| **CA-05** | Protección anti-acople | Monitorización desactivada por defecto al iniciar; `FeedbackGuard` dispara auto-mute tras picos estrechos sostenidos (`>= 20 dB` prominencia) y no dispara falsos positivos con espectro ancho moderado. | `feedbackGuard.test.ts` + inspección del estado inicial en UI |
| **CA-06** | Integridad AudioWorklet | El procesador `rock-voz-pitch-processor` carga sin errores en Chrome/Edge, procesa señal sintética en tiempo real y actualiza la UI sin errores de consola. | Prueba en navegador real (Vite dev/preview) |
| **CA-07** | Pista instrumental y mezclador | Carga local de archivo o base sintética CC0; controles Reproducir / Pausar / Detener / Seek operativos; volúmenes de pista y micrófono independientes. | Prueba funcional en navegador real |
| **CA-08** | Medición y documentación de latencia | Visualización de `baseLatency`, `outputLatency`, quantum `AudioWorklet` (128 muestras), ventana de análisis y herramienta operativa de medición RTL por pulso acústico + exportación JSON. | Prueba funcional en navegador real |
| **CA-09** | Compatibilidad GitHub Pages | Compilación de producción (`npm run build`) exitosa con `base: './'`, rutas relativas a `worklets/` y `catalog/`, y 0 errores TypeScript (`tsc --noEmit`). | Ejecución real de `npm run typecheck` y `npm run build` |
| **CA-10** | Cumplimiento legal y honestidad técnica | Cero canciones/letras protegidas incluidas; cero simulación de pitch correction en Fase I. | Auditoría de archivos del repositorio |

---

## 2. Protocolo de Pruebas Reproducibles

### 2.1 Pruebas Automatizadas (CLI)
```bash
npm run typecheck   # Verificación estricta TypeScript (strict: true)
npm test            # Ejecución de suite Vitest (YIN, MPM, Teoría Musical, FeedbackGuard)
npm run build       # Compilación de producción compatible con GitHub Pages
```

### 2.2 Prueba Reproducible en Navegador Sin Micrófono (Calibración Sintética)
1. Ejecutar `npm run dev` y abrir la URL local en Chrome/Edge/Firefox.
2. En el panel **Generador de Calibración Sintética**, pulsar **Activar señal sintética**.
3. Seleccionar nota **A4 (440.0 Hz)**, forma **Vocal sintética /a/ (3 formantes)** y desafinación **0 c**:
   - **Resultado esperado:** El afinador muestra `A4` / `La 4`, `440.0 Hz` (±0.8 Hz), desviación dentro de `±3 cents`, aguja centrada en verde.
4. Ajustar el deslizador de desafinación a **+25 c** y luego **-25 c**:
   - **Resultado esperado:** La lectura de cents refleja `+25 ± 3 c` y `-25 ± 3 c` y el trazado en tiempo real dibuja el desplazamiento continuo.
5. Conmutar entre **YIN** y **McLeod (MPM)** en el encabezado del afinador:
   - **Resultado esperado:** Ambos algoritmos convergen a la misma nota sin saltos de octava.
6. Seleccionar tonalidad **Mi Menor (Em)** y cambiar la nota de calibración a `G#4` o probar notas dentro/fuera de escala (`A4` en escala verde vs `C#4` fuera de escala ámbar):
   - **Resultado esperado:** El indicador de estado tonal distingue correctamente notas dentro y fuera de la escala activa y muestra la nota objetivo más cercana.

### 2.3 Prueba Reproducible con Pista Instrumental y Micrófono Real
1. Conectar auriculares cableados.
2. En **Pista Instrumental**, pulsar **Rock Rioplatense (Em · 116 BPM)** o arrastrar un archivo local `.wav`/`.mp3`.
3. Pulsar **Reproducir**, comprobar avance del tiempo, medidor VU de pista, **Pausar**, mover la barra de tiempo y **Detener**.
4. Pulsar **Solicitar acceso al micrófono** y aceptar permisos:
   - Verificar que la **Monitorización vocal** permanece en **OFF** por seguridad.
   - Cantar una nota sostenida (`Mi 3` o `La 3`) y verificar respuesta del afinador, VU de entrada y trazado.
5. Ajustar independientemente **Volumen Pista** y **Volumen Mic**.
6. En **Medición y Diagnóstico de Latencia**, acercar el auricular al micrófono y pulsar **Medir latencia real (pulso acústico)**; verificar captura en milisegundos y exportar el informe JSON.
7. *(Prueba opcional de seguridad)* Activar **Monitorización vocal** con auriculares puestos y comprobar ausencia de saturación gracias al limitador vocal/master.
