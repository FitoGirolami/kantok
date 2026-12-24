import { midiToFrequency, midiToNoteParts } from '../dsp/musicTheory';
import { renderSyntheticBackingTrack } from '../dsp/syntheticSignals';
import type { VocalMatchProfile } from '../types/kantokVoice';
import type {
  LoadedRockvoxPackage,
  LocalLibraryResponse,
  RockvoxBeatsData,
  RockvoxChordsData,
  RockvoxLyricsData,
  RockvoxManifest,
  RockvoxMelodyData,
  RockvoxMelodyNote,
} from '../types/rockvox';
import { getLocalEngineUrl, getStoredEngineToken } from './localEngineClient';
import { parseLrc } from './lrcParser';

/**
 * Consulta la biblioteca local de paquetes .rockvox servida en modo desarrollo (/corpus/procesados/).
 * Devuelve null en despliegues estáticos públicos (GitHub Pages / kantok.app).
 */
export async function fetchLocalDevLibrary(
  signal?: AbortSignal
): Promise<LocalLibraryResponse | null> {
  try {
    const res = await fetch('/__local_pilot__/library', { signal, cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as LocalLibraryResponse;
    if (!data || !Array.isArray(data.songs)) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Envía un archivo de audio (MP3, WAV, FLAC, OGG, M4A) a la cola local de procesamiento
 * del entorno de desarrollo (/corpus/originales/). Nunca opera en la web pública.
 */
export async function uploadAudioToLocalQueue(
  file: File
): Promise<{ ok: boolean; filename?: string; alreadyExists?: boolean; error?: string }> {
  try {
    const res = await fetch('/__local_pilot__/upload', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = (await res.json()) as {
      ok?: boolean;
      filename?: string;
      alreadyExists?: boolean;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      filename: data.filename,
      alreadyExists: data.alreadyExists,
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo enviar la canción a la cola local.',
    };
  }
}

export interface ParsedRockvoxDirectory {
  pkg: LoadedRockvoxPackage;
  instrumentalFile: File;
  vocalsFile: File | null;
  extraStemFiles: Partial<Record<'drums' | 'bass' | 'other', File>>;
}

async function computeBufferSha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function computeFileSha256Hex(file: File): Promise<string> {
  return computeBufferSha256Hex(await file.arrayBuffer());
}

/**
 * Carga un paquete ROCKVOX servido localmente por KANTOK Local Engine (127.0.0.1:47891, autorizado
 * mediante Bearer Token desde https://kantok.app) o por el middleware de desarrollo Vite (/__local_pilot__/).
 */
export async function loadRockvoxFromLocalDevServer(
  packageFolderName?: string,
  signal?: AbortSignal,
  preferRemoteLocalEngine?: boolean
): Promise<ParsedRockvoxDirectory> {
  const token = getStoredEngineToken();
  const useLocalEngine = Boolean(
    token && (preferRemoteLocalEngine ?? !import.meta.env.DEV)
  );
  const engineUrl = getLocalEngineUrl();
  const headers: Record<string, string> = useLocalEngine && token ? { Authorization: `Bearer ${token}` } : {};
  const fetchInit = (extra?: RequestInit): RequestInit => ({
    ...(useLocalEngine ? { mode: 'cors' as const } : {}),
    headers,
    signal,
    ...extra,
  });

  let folder = packageFolderName;
  if (!folder) {
    const listEndpoint = useLocalEngine ? `${engineUrl}/api/list` : '/__local_pilot__/list';
    const listRes = await fetch(listEndpoint, fetchInit());
    if (!listRes.ok) {
      throw new Error('No se encontró el servidor local de paquetes KANTOK.');
    }
    const listJson = (await listRes.json()) as { packages: string[] };
    if (!listJson.packages || listJson.packages.length === 0) {
      throw new Error('No hay paquetes *.rockvox procesados en corpus/procesados/.');
    }
    folder = listJson.packages[0];
  }

  const base = useLocalEngine
    ? `${engineUrl}/api/packages/${encodeURIComponent(folder)}`
    : `/__local_pilot__/${encodeURIComponent(folder)}`;

  const fetchFile = async (relPath: string): Promise<File> => {
    const res = await fetch(`${base}/${relPath}`, fetchInit());
    if (!res.ok) {
      throw new Error(`No se pudo cargar activo local: ${relPath}`);
    }
    const blob = await res.blob();
    const name = relPath.split('/').pop() || relPath;
    return new File([blob], name, { type: blob.type });
  };

  const manifestRes = await fetch(`${base}/manifest.json`, fetchInit());
  if (!manifestRes.ok) throw new Error('No se encontró manifest.json en el paquete local.');
  const manifest = validateRockvoxManifest(await manifestRes.json());

  const [instrumentalFile, vocalsFile] = await Promise.all([
    fetchFile(manifest.assets.instrumental),
    manifest.assets.vocals ? fetchFile(manifest.assets.vocals) : Promise.resolve(null),
  ]);

  const extraStemFiles: Partial<Record<'drums' | 'bass' | 'other', File>> = {};
  const availableExtraStems: ('drums' | 'bass' | 'other')[] = [];
  if (manifest.assets.extraStems) {
    await Promise.all(
      (['drums', 'bass', 'other'] as const).map(async (k) => {
        const rel = manifest.assets.extraStems?.[k];
        if (!rel) return;
        try {
          extraStemFiles[k] = await fetchFile(rel);
          availableExtraStems.push(k);
        } catch (err) {
          if (signal?.aborted) throw err;
        }
      })
    );
  }

  const lyricsRes = manifest.assets.lyricsJson
    ? await fetch(`${base}/${manifest.assets.lyricsJson}`, fetchInit())
    : null;
  const lyrics: RockvoxLyricsData =
    lyricsRes && lyricsRes.ok
      ? ((await lyricsRes.json()) as RockvoxLyricsData)
      : { engine: 'none', averageConfidence: 0, lineCount: 0, lines: [] };

  const melRes = manifest.assets.melodyJson
    ? await fetch(`${base}/${manifest.assets.melodyJson}`, fetchInit())
    : null;
  const melody: RockvoxMelodyData =
    melRes && melRes.ok
      ? ((await melRes.json()) as RockvoxMelodyData)
      : {
          engine: 'none',
          durationSec: manifest.source.durationSec,
          voicedRatio: 0,
          averageConfidence: 0,
          noteCount: 0,
          vocalRange: manifest.metadata.vocalRange,
          notes: [],
          f0Contour: [],
        };

  const chRes = manifest.assets.chordsJson
    ? await fetch(`${base}/${manifest.assets.chordsJson}`, fetchInit())
    : null;
  const chords: RockvoxChordsData | null =
    chRes && chRes.ok ? ((await chRes.json()) as RockvoxChordsData) : null;

  const beatsPath = (manifest.assets as Record<string, unknown>).beatsJson;
  const bRes =
    typeof beatsPath === 'string' ? await fetch(`${base}/${beatsPath}`, fetchInit()) : null;
  const beats: RockvoxBeatsData | null =
    bRes && bRes.ok ? ((await bRes.json()) as RockvoxBeatsData) : null;

  const vmPath = manifest.assets.vocalMatchJson ?? 'vocal_match.json';
  let vocalMatch: VocalMatchProfile | null = null;
  try {
    const vmRes = await fetch(`${base}/${vmPath}`, fetchInit());
    if (vmRes.ok) {
      vocalMatch = (await vmRes.json()) as VocalMatchProfile;
    }
  } catch {
    // Paquete sin vocal_match.json precalculado: se analizará al cargar
  }

  // Verificar hashes SHA-256 sobre archivos cargados
  let integrityStatus: 'unverified' | 'verified' | 'mismatch' = 'unverified';
  const assetHashes = (manifest as unknown as { assetHashes?: Record<string, string> }).assetHashes;
  if (assetHashes && typeof crypto !== 'undefined' && crypto.subtle) {
    const checkTargets: [string, File | null][] = [
      [manifest.assets.instrumental, instrumentalFile],
      [manifest.assets.vocals, vocalsFile],
    ];
    let allOk = true;
    let checked = 0;
    for (const [rel, f] of checkTargets) {
      if (!rel || !f || !assetHashes[rel]) continue;
      const actual = await computeFileSha256Hex(f);
      checked++;
      if (actual.toLowerCase() !== assetHashes[rel].toLowerCase()) {
        allOk = false;
        break;
      }
    }
    if (checked > 0) integrityStatus = allOk ? 'verified' : 'mismatch';
  }

  return {
    pkg: {
      manifest,
      lyrics,
      melody,
      chords,
      beats,
      vocalMatch,
      hasVocalsStem: vocalsFile !== null,
      availableExtraStems,
      integrityStatus,
      isSyntheticDemo: false,
    },
    instrumentalFile,
    vocalsFile,
    extraStemFiles,
  };
}

export function validateRockvoxManifest(raw: unknown): RockvoxManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('manifest.json inválido: se esperaba un objeto JSON.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== 'ROCKVOX') {
    throw new Error('El paquete seleccionado no corresponde al formato ROCKVOX.');
  }
  if (!obj.assets || typeof obj.assets !== 'object') {
    throw new Error('manifest.json incompleto: falta la sección assets.');
  }
  const assets = obj.assets as Record<string, unknown>;
  if (typeof assets.instrumental !== 'string') {
    throw new Error('manifest.json incompleto: falta la pista instrumental.');
  }
  return raw as RockvoxManifest;
}

/**
 * Carga localmente una carpeta .rockvox generada por music-engine
 * desde FileList (input webkitdirectory), 100% en el navegador.
 */
export async function loadRockvoxFromFileList(files: FileList): Promise<ParsedRockvoxDirectory> {
  const normalizedEntries: { path: string; file: File }[] = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const relRaw = (f.webkitRelativePath || f.name).replace(/\\/g, '/').replace(/^\/+/, '');
    normalizedEntries.push({ path: relRaw, file: f });
  }

  // Detectar manifest.json a cualquier profundidad (soporta seleccionar la carpeta .rockvox o una carpeta contenedora)
  const manifestEntry = normalizedEntries.find(
    (e) => e.path.toLowerCase() === 'manifest.json' || e.path.toLowerCase().endsWith('/manifest.json')
  );

  if (!manifestEntry) {
    throw new Error(
      'No se encontró manifest.json dentro de la carpeta seleccionada. Selecciona una carpeta *.rockvox generada por music-engine.'
    );
  }

  const prefix = manifestEntry.path.slice(0, manifestEntry.path.length - 'manifest.json'.length);
  const byRelPath = new Map<string, File>();

  for (const e of normalizedEntries) {
    if (prefix && !e.path.startsWith(prefix)) continue;
    const rel = e.path.slice(prefix.length).replace(/^\/+/, '');
    byRelPath.set(rel.toLowerCase(), e.file);
  }

  const manifestFile = byRelPath.get('manifest.json')!;

  const manifest = validateRockvoxManifest(JSON.parse(await manifestFile.text()));

  const instFile = byRelPath.get(manifest.assets.instrumental.toLowerCase());
  if (!instFile) {
    throw new Error(`No se encontró la pista instrumental: ${manifest.assets.instrumental}`);
  }

  const vocalsFile = manifest.assets.vocals
    ? byRelPath.get(manifest.assets.vocals.toLowerCase()) ?? null
    : null;

  let lyrics: RockvoxLyricsData = {
    engine: 'none',
    averageConfidence: 0,
    lineCount: 0,
    lines: [],
  };

  if (manifest.assets.lyricsJson) {
    const lyrJsonFile = byRelPath.get(manifest.assets.lyricsJson.toLowerCase());
    if (lyrJsonFile) {
      lyrics = JSON.parse(await lyrJsonFile.text()) as RockvoxLyricsData;
    }
  } else if (manifest.assets.lyricsLrc) {
    const lyrLrcFile = byRelPath.get(manifest.assets.lyricsLrc.toLowerCase());
    if (lyrLrcFile) {
      const parsed = parseLrc(await lyrLrcFile.text());
      lyrics = {
        engine: 'lrc',
        averageConfidence: 1,
        lineCount: parsed.length,
        lines: parsed,
      };
    }
  }

  let melody: RockvoxMelodyData = {
    engine: 'none',
    durationSec: manifest.source.durationSec,
    voicedRatio: 0,
    averageConfidence: 0,
    noteCount: 0,
    vocalRange: manifest.metadata.vocalRange,
    notes: [],
    f0Contour: [],
  };

  if (manifest.assets.melodyJson) {
    const melFile = byRelPath.get(manifest.assets.melodyJson.toLowerCase());
    if (melFile) {
      melody = JSON.parse(await melFile.text()) as RockvoxMelodyData;
    }
  }

  let chords: RockvoxChordsData | null = null;
  if (manifest.assets.chordsJson) {
    const chFile = byRelPath.get(manifest.assets.chordsJson.toLowerCase());
    if (chFile) {
      chords = JSON.parse(await chFile.text()) as RockvoxChordsData;
    }
  }

  let beats: RockvoxBeatsData | null = null;
  const beatsPath = (manifest.assets as Record<string, unknown>).beatsJson;
  if (typeof beatsPath === 'string') {
    const bFile = byRelPath.get(beatsPath.toLowerCase());
    if (bFile) {
      beats = JSON.parse(await bFile.text()) as RockvoxBeatsData;
    }
  }

  let vocalMatch: VocalMatchProfile | null = null;
  const vmRelPath = (manifest.assets.vocalMatchJson ?? 'vocal_match.json').toLowerCase();
  const vmFile = byRelPath.get(vmRelPath);
  if (vmFile) {
    try {
      vocalMatch = JSON.parse(await vmFile.text()) as VocalMatchProfile;
    } catch {
      vocalMatch = null;
    }
  }

  const extraStemFiles: Partial<Record<'drums' | 'bass' | 'other', File>> = {};
  const availableExtraStems: ('drums' | 'bass' | 'other')[] = [];
  if (manifest.assets.extraStems) {
    for (const stemKey of ['drums', 'bass', 'other'] as const) {
      const rel = manifest.assets.extraStems[stemKey];
      if (rel) {
        const f = byRelPath.get(rel.toLowerCase());
        if (f) {
          extraStemFiles[stemKey] = f;
          availableExtraStems.push(stemKey);
        }
      }
    }
  }

  // Verificar integridad SHA-256 de los activos declarados si el manifiesto contiene assetHashes
  let integrityStatus: 'unverified' | 'verified' | 'mismatch' = 'unverified';
  const assetHashes = (manifest as unknown as { assetHashes?: Record<string, string> }).assetHashes;
  if (assetHashes && typeof crypto !== 'undefined' && crypto.subtle) {
    let allMatch = true;
    let checked = 0;
    for (const [relPath, expectedHash] of Object.entries(assetHashes)) {
      const f = byRelPath.get(relPath.toLowerCase());
      if (!f) {
        allMatch = false;
        break;
      }
      const actual = await computeFileSha256Hex(f);
      checked++;
      if (actual.toLowerCase() !== expectedHash.toLowerCase()) {
        allMatch = false;
        break;
      }
    }
    if (checked > 0) {
      integrityStatus = allMatch ? 'verified' : 'mismatch';
    }
  }

  return {
    pkg: {
      manifest,
      lyrics,
      melody,
      chords,
      beats,
      vocalMatch,
      hasVocalsStem: vocalsFile !== null,
      availableExtraStems,
      integrityStatus,
      isSyntheticDemo: manifest.privacy.sourceOrigin === 'synthetic_cc0',
    },
    instrumentalFile: instFile,
    vocalsFile,
    extraStemFiles,
  };
}

/**
 * Construye un paquete ROCKVOX de demostración 100% sintético y original (CC0)
 * para probar el reproductor multipista, letras sincronizadas y comparador melódico
 * sin utilizar ninguna canción protegida.
 */
export async function buildSyntheticDemoRockvoxPackage(sampleRate = 48000): Promise<{
  pkg: LoadedRockvoxPackage;
  instrumentalBuffer: AudioBuffer;
  vocalsBuffer: AudioBuffer;
}> {
  const rendered = await renderSyntheticBackingTrack('rock-em-116', sampleRate);
  const instrumentalBuffer = rendered.buffer;
  const durationSec = instrumentalBuffer.duration;
  const beatSec = 60 / 116;

  // Melodía vocal sintética original en Mi menor (E4, G4, A4, G4, F#4, E4, D4, E4)
  const melodyBlueprint: { startBeat: number; durBeats: number; midi: number }[] = [
    { startBeat: 4, durBeats: 2, midi: 64 }, // E4
    { startBeat: 6, durBeats: 2, midi: 67 }, // G4
    { startBeat: 8, durBeats: 3, midi: 69 }, // A4
    { startBeat: 12, durBeats: 2, midi: 67 }, // G4
    { startBeat: 14, durBeats: 2, midi: 66 }, // F#4
    { startBeat: 16, durBeats: 3, midi: 64 }, // E4
    { startBeat: 20, durBeats: 2, midi: 62 }, // D4
    { startBeat: 22, durBeats: 2, midi: 64 }, // E4
    { startBeat: 24, durBeats: 3, midi: 67 }, // G4
    { startBeat: 28, durBeats: 3, midi: 64 }, // E4
    { startBeat: 36, durBeats: 2, midi: 64 }, // E4
    { startBeat: 38, durBeats: 2, midi: 67 }, // G4
    { startBeat: 40, durBeats: 3, midi: 71 }, // B4
    { startBeat: 44, durBeats: 2, midi: 69 }, // A4
    { startBeat: 46, durBeats: 2, midi: 67 }, // G4
    { startBeat: 48, durBeats: 4, midi: 64 }, // E4
  ];

  const notes: RockvoxMelodyNote[] = melodyBlueprint.map((item) => {
    const startSec = Number((item.startBeat * beatSec).toFixed(3));
    const duration = Number((item.durBeats * beatSec).toFixed(3));
    const parts = midiToNoteParts(item.midi);
    return {
      startSec,
      durationSec: duration,
      endSec: Number((startSec + duration).toFixed(3)),
      midiNote: item.midi,
      noteNameEn: `${parts.noteNameEn}${parts.octave}`,
      noteNameEs: `${parts.noteNameEs} ${parts.octave}`,
      medianHz: Number(midiToFrequency(item.midi).toFixed(2)),
      confidence: 0.99,
    };
  });

  // Sintetizar pista guía vocal (formantes /a/ suaves) sincronizada exactamente al mismo reloj
  const offline = new OfflineAudioContext(1, instrumentalBuffer.length, sampleRate);
  for (const n of notes) {
    const osc = offline.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(n.medianHz, n.startSec);

    const bp = offline.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 820;
    bp.Q.value = 3.5;

    const gain = offline.createGain();
    gain.gain.setValueAtTime(0.0001, n.startSec);
    gain.gain.linearRampToValueAtTime(0.32, n.startSec + 0.04);
    gain.gain.setValueAtTime(0.28, Math.max(n.startSec + 0.05, n.endSec - 0.06));
    gain.gain.exponentialRampToValueAtTime(0.0001, n.endSec);

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(offline.destination);
    osc.start(n.startSec);
    osc.stop(n.endSec + 0.02);
  }
  const vocalsBuffer = await offline.startRendering();

  const barSec = beatSec * 4;
  const lyrics: RockvoxLyricsData = {
    engine: 'synthetic-cc0',
    detectedLanguage: 'es',
    averageConfidence: 1.0,
    lineCount: 6,
    uncertainLineCount: 0,
    lines: [
      {
        id: 1,
        startSec: 0,
        endSec: Number(barSec.toFixed(2)),
        text: '[Intro instrumental — Prepará la voz en Mi menor]',
        confidence: 1.0,
      },
      {
        id: 2,
        startSec: Number(barSec.toFixed(2)),
        endSec: Number((barSec * 3).toFixed(2)),
        text: 'Prueba de escenario en Mi, Sol y La (referencia sintética)',
        confidence: 1.0,
      },
      {
        id: 3,
        startSec: Number((barSec * 3).toFixed(2)),
        endSec: Number((barSec * 5).toFixed(2)),
        text: 'Bajando hacia Sol, Fa sostenido y Mi en el compás',
        confidence: 1.0,
      },
      {
        id: 4,
        startSec: Number((barSec * 5).toFixed(2)),
        endSec: Number((barSec * 8).toFixed(2)),
        text: 'Respiración corta, pulso firme de rock rioplatense',
        confidence: 1.0,
      },
      {
        id: 5,
        startSec: Number((barSec * 9).toFixed(2)),
        endSec: Number((barSec * 12).toFixed(2)),
        text: 'Subida final hacia Si cuatro y resolución en Mi',
        confidence: 1.0,
      },
      {
        id: 6,
        startSec: Number((barSec * 12).toFixed(2)),
        endSec: Number(durationSec.toFixed(2)),
        text: '[Cierre instrumental — Fin del paquete de prueba CC0]',
        confidence: 1.0,
      },
    ],
  };

  const chordCycle = ['Em', 'C', 'G', 'D'];
  const chords: RockvoxChordsData = {
    engine: 'synthetic-cc0',
    bpm: 116,
    key: 'E',
    scale: 'minor',
    keyConfidence: 1.0,
    keyUncertain: false,
    chords: Array.from({ length: 16 }, (_, bar) => ({
      startSec: Number((bar * barSec).toFixed(2)),
      endSec: Number(((bar + 1) * barSec).toFixed(2)),
      chord: chordCycle[bar % 4],
      confidence: 1.0,
      uncertain: false,
    })),
  };

  const melody: RockvoxMelodyData = {
    engine: 'synthetic-cc0',
    durationSec,
    voicedRatio: 0.48,
    averageConfidence: 0.99,
    noteCount: notes.length,
    vocalRange: { minMidi: 62, maxMidi: 71, minNote: 'D4', maxNote: 'B4' },
    notes,
    f0Contour: [],
  };

  const manifest: RockvoxManifest = {
    schemaVersion: '1.0.0',
    format: 'ROCKVOX',
    songId: 'demo-rioplatense-em-cc0',
    createdAt: new Date().toISOString(),
    privacy: {
      localOnly: true,
      redistributionAllowed: true,
      sourceOrigin: 'synthetic_cc0',
    },
    source: {
      originalFilename: 'synthetic_demo_em_116.wav',
      sha256: 'synthetic-cc0-local',
      durationSec,
      sampleRate,
      channels: 2,
    },
    metadata: {
      title: 'Ensayo Rioplatense — Paquete ROCKVOX de Prueba (CC0)',
      artist: 'ROCK & VOZ Studio Lab',
      language: 'es',
      key: 'E',
      scale: 'minor',
      bpm: 116,
      vocalRange: melody.vocalRange,
    },
    assets: {
      instrumental: 'stems/instrumental.wav',
      vocals: 'stems/vocals.wav',
      lyricsJson: 'lyrics.json',
      melodyJson: 'melody.json',
      chordsJson: 'chords.json',
    },
    confidence: {
      lyricsAverage: 1.0,
      melodyAverage: 0.99,
      keyConfidence: 1.0,
      chordsCertainRatio: 1.0,
    },
  };

  return {
    pkg: {
      manifest,
      lyrics,
      melody,
      chords,
      beats: {
        engine: 'synthetic-cc0',
        durationSec,
        bpm: 116,
        beatCount: 64,
        tempoStabilityConfidence: 1.0,
        beatsSec: Array.from({ length: 64 }, (_, i) => Number((i * beatSec).toFixed(3))),
      },
      hasVocalsStem: true,
      availableExtraStems: [],
      integrityStatus: 'verified',
      isSyntheticDemo: true,
    },
    instrumentalBuffer,
    vocalsBuffer,
  };
}
