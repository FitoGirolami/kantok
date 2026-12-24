# KANTOK — Especificación de Experiencia de Usuario (`KANTOK_UX_SPEC.md`)

**Principio rector:** *Complejidad tecnológica interna. Simplicidad absoluta para el usuario.*  
**Objetivo de comprensión:** Cualquier persona sin conocimientos técnicos o musicales comprende cómo cantar en **menos de 10 segundos**.

---

## 1. Arquitectura de Pantalla Única

La interfaz principal (`src/components/KantokKaraokeStage.tsx`) elimina toda telemetría técnica (sin gráficas de frecuencia, piano-roll, notas MIDI, cents, ecualizadores ni latencias) y concentra la atención en **tres zonas claras**:

1. **Barra Superior Minimalista (`64px`):**
   - Izquierda: Isotipo `K` + `KANTOK` + insignia `Alpha` + píldora de canción activa.
   - Derecha: `Abrir canción`, selector de idioma (`ES | EN | PT`) y acceso discreto `Lab` hacia el laboratorio técnico interno de diagnóstico.
2. **Escenario Central de Letras (`55%–70%` del viewport — verificado en `64%`):**
   - Sin canción cargada: Pantalla de bienvenida directa (*"Any song. Your voice."*, flujo visual de 3 pasos, botón primario `Abrir canción` y botón secundario `Probar canción demo libre`).
   - Con canción cargada: Desplazamiento automático suave (`scrollIntoView`), línea anterior atenuada, **línea actual destacada en ámbar `#FFB343`**, líneas próximas legibles y opción de saltar a cualquier verso haciendo clic sobre la línea.
   - Barra superior discreta del escenario: selector de estilo vocal simplificado (`Natural` · `Studio` [predeterminado] · `Intensa`) y conmutador opcional `Voz guía` (silenciada por defecto).
3. **Dock Inferior Unificado (`#1C1D20`):**
   - Barra de progreso táctil con tiempo transcurrido y duración total.
   - Controles esenciales únicamente: `Abrir canción`, `Reiniciar`, `Reproducir / Pausar`, `Activar / Desactivar micrófono`, `Música` (volumen), `Voz` (volumen) y `Pantalla completa`.

---

## 2. Flujo de Canciones en 3 Pasos (`SongPickerModal.tsx`)

1. **1. Elegir canción** → 2. **Preparar canción** (estados reales: *verificando archivos → preparando pista y perfil vocal → ajustando asistencia vocal*, nunca porcentajes ficticios) → 3. **Cantar**.
2. **Distinción honesta de fuentes:**
   - **Paquete previamente procesado (`.rockvox`):** Importación local de carpeta con instrumental, voz guía, letras sincronizadas y melodía.
   - **Canción demo libre (CC0) — Lista para cantar:** Disponible de inmediato para cualquier visitante en `https://kantok.app`.
   - **Archivo MP3 local — Pendiente de procesamiento:** Se reproduce localmente sin simular separación en servidores; explica que la separación completa requiere el motor Python local.

---

## 3. Automatización Vocal y Seguridad

- Al cargar un paquete `.rockvox`, KANTOK prepara automáticamente instrumental, letra sincronizada, melodía de referencia, perfil **Vocal Match** (desde `vocals.wav`), corrección guiada y compensación temporal.
- El micrófono **nunca** se activa sin interacción explícita del usuario. Al activarlo, habilita automáticamente la asistencia vocal con el preset **Studio** y monitorización protegida contra acoples (`FeedbackGuard` + doble limitador), mostrando una nota discreta sobre auriculares cableados vs Bluetooth.
- **Internacionalización completa:** Detección automática del idioma del navegador con conmutación en vivo entre **Español (`es`)**, **Inglés (`en`)** y **Portugués (`pt`)**.
