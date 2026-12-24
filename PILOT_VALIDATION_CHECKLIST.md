# ROCK & VOZ — Checklist de Validación Humana del Piloto Real (Fase I-B)

> **Regla estricta:** Ningún ítem de esta lista se declara aprobado hasta que el fundador escuche, cante y confirme personalmente en su hardware real.

---

## Datos de la Sesión Interactiva Preparada

- **Paquete ROCKVOX piloto generado:** `C:\Users\nosve\.gemini\antigravity\scratch\rock-y-voz\corpus\procesados\14-ciudad-baig-n.rockvox\`
- **Integridad verificada:** `13/13` archivos SHA-256 OK (`manifest.json` + `checksums.sha256`), original MP3 sin modificar.
- **URL local con autocarga del piloto (solo servidor dev local):** `http://localhost:5173/?pilot=1`
- **Alternativa manual en cualquier build:** Botón **"Abrir carpeta *.rockvox local"** seleccionando `corpus\procesados\14-ciudad-baig-n.rockvox`.
- **Requisito previo:** Conectar **auriculares cableados** antes de activar monitorización vocal o medir latencia RTL.

---

## Lista de Validación Humana (Fundador)

### A. Calidad de Separación Musical (`Demucs v4 htdemucs`)
- [ ] **A1 — Instrumental (`Solo Instrumental`):** Escuchar introducción, estrofas y estribillo evaluando nivel de residuo vocal y calidad de guitarras/batería. *(Pendiente de validación humana)*
- [ ] **A2 — Voz aislada (`Solo Voz aislada`):** Evaluar claridad de la voz principal y si hay filtraciones molestas de guitarra o platillos. *(Pendiente de validación humana)*
- [ ] **A3 — Stems individuales (`Solo Batería`, `Solo Bajo`, `Solo Otros`):** Comprobar separación, limpieza y ausencia de distorsión o cortes al alternar stems. *(Pendiente de validación humana)*

### B. Letras y Sincronización (`faster-whisper medium`)
- [ ] **B1 — Precisión de letras (`31` líneas, `21` marcadas baja confianza):** Revisar exactitud del texto transcrito frente a la canción real. *(Pendiente de validación humana)*
- [ ] **B2 — Sincronización y estabilidad temporal:** Probar reproducción continua, pausa, reanudación y *seek* en varios minutos (`1:00`, `2:30`, `4:00`) confirmando ausencia de desincronización acumulativa. *(Pendiente de validación humana)*
- [ ] **B3 — Corrección manual de letras y sincronización:** Abrir **"Corregir letra / sync"**, editar al menos una línea o ajustar `±250 ms` y verificar exportación local a `.lrc` / `.json` / `.txt`. *(Pendiente de validación humana)*

### C. Melodía, Armonía y Experiencia de Karaoke
- [ ] **C1 — Mapa melódico (`MelodyRollCanvas`):** Activar temporalmente la **Voz guía ON** y verificar si las 121 notas extraídas (`pYIN`, `voicedRatio 7.9%`) son suficientes o requieren reemplazar `pYIN` por `torchcrepe`. *(Pendiente de validación humana)*
- [ ] **C2 — Tonalidad (`E minor`), BPM (`117.5`) y acorde activo:** Verificar al oído si la armonía mostrada acompaña correctamente la canción. *(Pendiente de validación humana)*
- [ ] **C3 — Control independiente de volúmenes y voz guía:** Confirmar que la voz guía inicia silenciada, se activa voluntariamente y que pista, voz guía y micrófono se regulan de forma independiente. *(Pendiente de validación humana)*

### D. Micrófono, Afinador YIN/MPM y Latencia Real
- [ ] **D1 — Captura de micrófono y comparación melódica:** Activar micrófono, cantar una estrofa y validar la lectura de nota, cents y comparación contra `melody.json`. *(Pendiente de validación humana)*
- [ ] **D2 — Latencia perceptible y medición RTL:** Ejecutar **"Medir latencia real (pulso acústico)"**, exportar el informe JSON y evaluar la comodidad de canto con y sin monitorización directa. *(Pendiente de validación humana)*
- [ ] **D3 — Decisión de cierre de Fase I-B:** Aprobar cierre de Fase I-B o solicitar iteración puntual (ej. `torchcrepe` para mejorar densidad melódica / `htdemucs_ft` para mayor separación). *(Pendiente de validación humana)*

---

## Registro de Confirmación Humana
- **Evaluador:** Fundador (Validación parcial registrada 2026-12-24)
- **Aspectos confirmados personalmente:**
  - Carga correcta del primer paquete musical real (`14-ciudad-baig-n.rockvox` — *Ciudad Baigón*).
  - Reproducción efectiva de la pista instrumental separada.
  - Confirmación de ausencia de corrección automática de afinación y de adaptación sonora al cantar (coherente con el alcance de Fase I-B; pasa a implementarse en Fase II).
- **Aspectos todavía NO evaluados ni aprobados:** Calidad detallada de stems individuales (`drums`, `bass`, `other`, `vocals`), revisión completa de letras/sincronización, editor manual, densidad melódica percibida, medición RTL acústica y experiencia vocal procesada (Fase II).
- **Resultado global:** `VALIDACIÓN HUMANA PARCIAL — RESTO DE ÍTEMS PENDIENTES`
