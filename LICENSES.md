# ROCK & VOZ — Licencias de Software y Gestión Legal de Contenidos Musicales

## 1. Licencias del Componente Tecnológico (Open Source)

ROCK & VOZ está diseñado para mantenerse completamente **open source y permisivo** (licencia recomendada para el proyecto: **MIT**), evitando dependencias virales (GPL) o SDKs comerciales con restricciones de distribución.

### 1.1 Dependencias Actuales (Fase I)

| Paquete | Rol | Licencia | Uso Comercial / Open Source |
| :--- | :--- | :--- | :--- |
| `react`, `react-dom` | Interfaz de usuario | MIT | Permitido sin restricciones |
| `lucide-react` | Iconografía vectorial | ISC | Permitido sin restricciones |
| `vite`, `@vitejs/plugin-react` | Empaquetador y servidor local | MIT | Permitido sin restricciones |
| `typescript` | Tipado estático | Apache-2.0 | Permitido sin restricciones |
| `vitest` | Pruebas unitarias automatizadas | MIT | Permitido sin restricciones |
| DSP propio (`yin.ts`, `mpm.ts`, `pitch-detector.worklet.js`) | Detección de pitch en tiempo real | MIT (autoría propia) | Control total |

### 1.2 Dependencias Evaluadas para Fase II–III

| Candidato | Licencia | Compatibilidad con MIT | Decisión |
| :--- | :--- | :--- | :--- |
| `signalsmith-stretch` (WASM) | **MIT** | Totalmente compatible | **Aprobado** para transposición y modo estudio |
| Motor TD-PSOLA propio (Rust/C++ → WASM) | **MIT / Apache-2.0** | Totalmente compatible | **Aprobado** para corrección en vivo baja latencia |
| `@soundtouchjs/audio-worklet` | MPL-2.0 | Compatible (copyleft por archivo) | Respaldo solo para tempo sin formantes |
| `rubberband-wasm` (Rubber Band Library) | **GPL-2.0+** / Comercial paga | Incompatibilidad si se busca MIT | **Excluido** |
| `aubiojs` | **GPL-3.0** | Incompatibilidad si se busca MIT | **Excluido** |
| Superpowered Web Audio SDK | **Propietaria comercial** | Incompatibilidad (tope 1.000 instalaciones, pago anual) | **Excluido** |

---

## 2. Gestión Legal de Pistas Instrumentales, Letras y Grabaciones en Latinoamérica

> *Aviso: Esta sección documenta el marco técnico-legal de cumplimiento del proyecto y no sustituye asesoría jurídica profesional en caso de explotación comercial.*

Un karaoke musical involucra **tres capas independientes de derechos de propiedad intelectual**:

1. **Derechos de Autor (Obra Musical y Letra):** Compositores y letristas (derecho de reproducción, comunicación pública y adaptación).
2. **Derechos Conexos (Fonograma e Intérpretes):** Productores discográficos y músicos ejecutantes sobre la grabación instrumental (aunque no contenga voz principal).
3. **Derechos de Sincronización / Reproducción Gráfica de Letras:** Mostrar la letra sincronizada en pantalla (`.lrc`, subtítulos) junto con la música requiere autorización expresa de las editoriales musicales (*music publishers*).

### 2.1 Entidades de Gestión Colectiva Relevantes en el Ámbito del Proyecto

| País / Región | Derechos de Autor (Obra / Letra) | Derechos Conexos (Intérpretes / Fonogramas) | Marco Principal |
| :--- | :--- | :--- | :--- |
| **Argentina** | **SADAIC** (Sociedad Argentina de Autores y Compositores) | **AADI** (Intérpretes) y **CAPIF** (Productores de fonogramas) | Ley 11.723 de Propiedad Intelectual y decretos reglamentarios |
| **Chile** | **SCD** (Sociedad Chilena de Autores e Intérpretes Musicales) | **SCD** (Intérpretes) y **PROFOVI** (Productores fonográficos) | Ley N° 17.336 sobre Propiedad Intelectual |
| **Colombia** | **SAYCO** | **ACINPRO** | Ley 23 de 1982 y Decisión Andina 351 |
| **México** | **SACM** | **SOMEXFON** / **ANDI** | Ley Federal del Derecho de Autor (LFDA) |
| **Uruguay / Perú** | **AGADU** / **APDAYC** | **SUDEI–CUD** / **UNIMPRO** | Leyes nacionales y Convenio de Berna |

### 2.2 Política de Cumplimiento de ROCK & VOZ (Sin Servidores de Pago)

Para garantizar operación **100% legal, ética y sostenible** en GitHub Pages sin infracción de copyright:

1. **Cero obras protegidas en el repositorio:** ROCK & VOZ **no aloja ni distribuye** pistas comerciales, *stems* extraídos de grabaciones discográficas, archivos MIDI derivados de obras protegidas ni letras con copyright (ej. repertorio comercial de rock argentino o chileno sin licencia).
2. **Modelo BYOA (*Bring Your Own Audio* / Uso Privado Local):** El usuario carga sus propios archivos locales (`WAV`, `MP3`, `OGG`, `FLAC`, futuros `.lrc` / `.mid`) desde su dispositivo mediante la API local del navegador. El archivo nunca se sube, almacena ni redistribuye en ningún servidor.
3. **Catálogo base demostrativo libre de derechos:** Las bases incluidas en `public/catalog/demo-catalog.json` son **síntesis procedurales originales bajo CC0-1.0** generadas localmente con `OfflineAudioContext` para pruebas técnicas y calibración.
4. **Escalado futuro con repertorio autorizado (Fase IV+):** Si el proyecto incorporara catálogo oficial de rock latinoamericano en el futuro, deberá hacerlo mediante:
   - Acuerdos directos con bandas independientes bajo licencias **Creative Commons (CC-BY / CC-BY-SA)** o cesión expresa no exclusiva, y/o
   - Licencias formales con editoriales (letras/sincronización) y sociedades de gestión (**SADAIC**, **SCD**, etc.) + grabación de pistas instrumentales originales (*re-records* con licencia mecánica).

---

## 3. Privacidad de Grabaciones y Datos Biométricos de la Voz

- La voz humana constituye un dato personal (y en múltiples jurisdicciones latinoamericanas, un dato biométrico sensible).
- En ROCK & VOZ:
  - El acceso al micrófono requiere consentimiento explícito del usuario (`getUserMedia`).
  - Todo el procesamiento ocurre en RAM dentro del navegador; **cero paquetes de audio salen por la red**.
  - Las futuras grabaciones locales (Fase IV) permanecerán exclusivamente en el dispositivo del usuario (descarga local o almacenamiento `IndexedDB` bajo su control).
