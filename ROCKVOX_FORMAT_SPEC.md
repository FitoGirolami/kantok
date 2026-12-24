# Especificación del Formato ROCKVOX (v1.0.0)

## 1. Propósito

El formato **ROCKVOX** define un paquete local, autocontenido, legible y reutilizable que almacena todos los artefactos derivados del procesamiento de una canción (pistas separadas, letras sincronizadas, mapa melódico vocal, acordes, metadatos y métricas de confianza).

Su objetivo es permitir que una canción procesada **una sola vez** por `music-engine` pueda cargarse y reproducirse repetidamente en el frontend web de **ROCK & VOZ** sin volver a ejecutar separación de pistas ni transcripción.

---

## 2. Estructura del Paquete (`.rockvox/` o contenedor ZIP `.rockvox`)

En Fase I-B el formato canónico es un **directorio local `<song-id>.rockvox/`** (compatible directamente con `<input type="file" webkitdirectory>` en navegadores modernos sin servidor, y empaquetable opcionalmente como ZIP sin compresión de audio para intercambio privado).

```text
<song-id>.rockvox/
├── manifest.json            # Metadatos, índice de activos, hashes y niveles de confianza
├── stems/
│   ├── instrumental.wav     # Pista instrumental lista para karaoke (PCM 16-bit, 44.1/48 kHz)
│   ├── vocals.wav           # Voz original aislada (conservada silenciada por defecto como guía)
│   ├── drums.wav            # (Opcional) Pista de batería aislada
│   ├── bass.wav             # (Opcional) Pista de bajo aislado
│   └── other.wav            # (Opcional) Guitarras, teclados y otros instrumentos
├── lyrics.lrc               # Letra sincronizada estándar LRC ([mm:ss.xx])
├── lyrics.json              # Letra estructurada con timestamps por palabra, confianza y bandera uncertain
├── melody.json              # Contorno temporal f0 + notas vocales discretas + rango vocal
├── chords.json              # BPM, tonalidad estimada y progresión de acordes con confianza
└── processing_report.json   # Auditoría técnica (hardware, modelos, tiempos por etapa)
```

---

## 3. Esquema de `manifest.json` (v1.0.0)

```json
{
  "schemaVersion": "1.0.0",
  "format": "ROCKVOX",
  "songId": "ejemplo-cancion-piloto",
  "createdAt": "2026-12-24T18:00:00+00:00",
  "privacy": {
    "localOnly": true,
    "redistributionAllowed": false,
    "sourceOrigin": "user_local_file"
  },
  "source": {
    "originalFilename": "mi_cancion.mp3",
    "sha256": "<hash-sha256-del-mp3-original>",
    "durationSec": 214.52,
    "sampleRate": 44100,
    "channels": 2
  },
  "metadata": {
    "title": "Título de la canción",
    "artist": "Artista",
    "album": "Álbum",
    "year": "1990",
    "language": "es",
    "key": "E",
    "scale": "minor",
    "keyUncertain": false,
    "bpm": 116.0,
    "vocalRange": {
      "minMidi": 52,
      "maxMidi": 71,
      "minNote": "E3",
      "maxNote": "B4"
    }
  },
  "assets": {
    "instrumental": "stems/instrumental.wav",
    "vocals": "stems/vocals.wav",
    "extraStems": {
      "drums": "stems/drums.wav",
      "bass": "stems/bass.wav",
      "other": "stems/other.wav"
    },
    "lyricsLrc": "lyrics.lrc",
    "lyricsJson": "lyrics.json",
    "melodyJson": "melody.json",
    "chordsJson": "chords.json",
    "processingReportJson": "processing_report.json"
  },
  "confidence": {
    "lyricsAverage": 0.86,
    "lyricsUncertainLines": 2,
    "melodyAverage": 0.82,
    "melodyVoicedRatio": 0.44,
    "keyConfidence": 0.89,
    "chordsCertainRatio": 0.78
  }
}
```

---

## 4. Esquemas de Datos Musicales

### 4.1 `lyrics.json`
- Contiene `lines[]` con `id`, `startSec`, `endSec`, `text`, `confidence` (`0..1`), `noSpeechProb`, `uncertain` (`boolean`) y `words[]` (`word`, `startSec`, `endSec`, `confidence`).
- **Política de honestidad:** Si `uncertain === true`, la interfaz muestra una advertencia visual en lugar de presentar la línea como verificada.

### 4.2 `melody.json`
- `notes[]`: Secuencia ordenada de notas vocales discretas (`startSec`, `durationSec`, `endSec`, `midiNote`, `noteNameEn`, `noteNameEs`, `medianHz`, `confidence`) utilizada directamente por `melodyComparator.ts` en Fase I-B y por el futuro motor de corrección vocal dirigido por melodía en Fase II.
- `f0Contour[]`: Muestras temporales de frecuencia fundamental (`timeSec`, `frequencyHz | null`, `midiFloat | null`, `confidence`) para análisis fino de vibrato y portamento.

### 4.3 `chords.json`
- `bpm`, `key`, `scale`, `keyConfidence`, `keyUncertain`.
- `chords[]`: Ventanas temporales (`startSec`, `endSec`, `chord: string | null`, `candidateChord`, `confidence`, `uncertain`). Cuando la confianza cae debajo del umbral (`0.58`), `chord` es explícitamente `null`.

---

## 5. Reglas de Reproducción y Privacidad

1. **Voz guía silenciada por defecto:** Al abrir un paquete ROCKVOX, `stems/vocals.wav` se decodifica y sincroniza en paralelo con `stems/instrumental.wav`, pero inicia con ganancia `0.0` hasta que el usuario la habilite manualmente.
2. **Privacidad estricta:** Si `privacy.localOnly === true`, el frontend no debe intentar subir ni compartir ningún recurso del paquete.
3. **Compatibilidad futura:** La especificación v1.0.0 permite añadir en v1.1 campos opcionales como `midiPath` (`.mid`), `pitchCorrectionProfile` o `audioCodec: "opus/ogg"` para reducir el peso en disco sin romper compatibilidad hacia atrás.
