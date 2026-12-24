# KANTOK — Informe de Validación de Fase II (`PHASE_II_VALIDATION.md`)

**Fecha:** 2026-12-24  
**Estado:** `VALIDACIÓN DSP AUTOMATIZADA APROBADA · VALIDACIÓN HUMANA PARCIAL REGISTRADA (BLUETOOTH AUDIBLE)`

---

## 0. Validación Humana Parcial Recibida (2026-12-24)

- **Evaluador:** Fito Girolami (Fundador).
- **Confirmación registrada:** El motor vocal de Fase II funciona de manera audible utilizando auriculares Bluetooth.
- **No aprobado todavía (pendiente de medición/evaluación completa):** Latencia total cuantitativa en hardware cableado/móvil, precisión objetiva sobre voz humana sostenida en distintos registros y evaluación completa de todos los parámetros de calidad y presets.

---

## 1. Validación Experimental Automatizada (Señales Sintéticas Reproducibles)

Todas las mediciones provienen de la ejecución real de `src/__tests__/kantokPitchEngine.test.ts` y `src/__tests__/vocalMatch.test.ts` registradas en [PITCH_CORRECTION_BENCHMARK.json](./PITCH_CORRECTION_BENCHMARK.json) (`48 kHz`, quantum `128` muestras, onda vocal sintética de 5 armónicos sobre `A4 = 440.0 Hz`):

### 1.1 Desviaciones Controladas (±25, ±50 y ±100 cents)

| Desviación Inyectada | Error Antes (cents) | Frecuencia Salida (Hz) | Error Después (cents) | Claridad Salida | CPU Promedio (µs / 128 m) | % Presupuesto 48 kHz |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`-100 c`** (`415.30 Hz`) | `-99.98 c` | `440.03 Hz` | **`+0.11 c`** | `1.000` | `240.5 µs` | `9.02%` |
| **`-50 c`** (`427.47 Hz`) | `-49.94 c` | `440.02 Hz` | **`+0.10 c`** | `1.000` | `165.1 µs` | `6.19%` |
| **`-25 c`** (`433.69 Hz`) | `-24.96 c` | `440.03 Hz` | **`+0.10 c`** | `1.000` | `225.0 µs` | `8.44%` |
| **`+25 c`** (`446.40 Hz`) | `+25.03 c` | `440.02 Hz` | **`+0.09 c`** | `1.000` | `409.1 µs` | `15.34%` |
| **`+50 c`** (`452.89 Hz`) | `+50.08 c` | `440.02 Hz` | **`+0.08 c`** | `1.000` | `218.1 µs` | `8.18%` |
| **`+100 c`** (`466.16 Hz`) | `+100.08 c` | `440.02 Hz` | **`+0.07 c`** | `1.000` | `167.5 µs` | `6.28%` |

### 1.2 Pruebas Funcionales DSP Adicionales

| Prueba Experimental | Resultado Medido | Veredicto |
| :--- | :--- | :---: |
| **Corrección Moderada (50%, 65 ms, nat. 60%) vs Intensa (100%, 14 ms, nat. 10%) en `+50 c`** | Error residual moderado **`+27.62 c`** (`clarity 0.999`) vs intenso **`+0.90 c`** (`clarity 1.000`) | **APROBADO** |
| **Integridad del Bypass (`enabled=false` e `intensity=0%`)** | Diferencia máxima `< 1e-6` muestra a muestra (**bit-exacto**), latencia añadida `0` muestras | **APROBADO** |
| **Preservación de Vibrato (`5.5 Hz`, `±35 c`)** | `naturalness=85%` preserva desviación estándar de pitch `> 1.35x` mayor que `naturalness=0%` | **APROBADO** |
| **Adaptación de Octava (`E3` cantante vs `E4` en `melody.json`)** | Corrige hacia `E3 (164.8 Hz)` sin arrastrar al cantante una octava arriba | **APROBADO** |
| **Bypass Diferencial en Consonantes / Ruido Blanco** | Error relativo `< 0.02` respecto a dry alineado; `unvoicedBypass = true` | **APROBADO** |
| **Transición de Nota `E4 → G4`** | Sin `NaN`/`Inf`, pico máximo `0.5000` (sin clipping), error final `-1.58 c` (`391.64 Hz`) | **APROBADO** |
| **KANTOK Vocal Match Analyzer** | Diferencia centroide, presencia, sibilancia y cola de reverb; EQ estrictamente acotada; separa medidos de estimados | **APROBADO** |

---

## 2. Criterios de Aceptación Humana (Pendientes de Confirmación del Fundador)

> **Importante:** Ninguno de los criterios siguientes se declara aprobado hasta que el fundador pruebe el prototipo en `http://localhost:5173/?pilot=1` con auriculares cableados y micrófono real.

- [ ] **1.** Reproducir el instrumental de `Ciudad Baigón` (`14-ciudad-baig-n.rockvox`). *(Pendiente de confirmación en Fase II)*
- [ ] **2.** Activar el micrófono y la monitorización vocal (**«Escuchar voz procesada»**). *(Pendiente)*
- [ ] **3.** Escuchar efectivamente la propia voz procesada en tiempo real (no solo la señal dry). *(Pendiente)*
- [ ] **4.** Percibir una diferencia real al conmutar **Corrección de afinación ON/OFF** y **Comparación A/B (Original vs Procesada)** (se sugiere probar también el preset **Corrección intensa** para notar claramente el bloqueo tonal). *(Pendiente)*
- [ ] **5.** Regular **Intensidad de corrección (0–100%)**, **Velocidad**, **Naturalidad**, **Reverberación** y **Compresión** verificando efecto audible real. *(Pendiente)*
- [ ] **6.** Activar/desactivar **Adaptación sonora (Vocal Match)** y revisar los parámetros medidos vs estimados extraídos de `Ciudad Baigón · vocals.wav`. *(Pendiente)*
- [ ] **7.** Evaluar si la latencia total percibida (`baseLatency + 28.3 ms TD-PSOLA`) permite cantar cómodamente en tu equipo Windows. *(Pendiente)*
