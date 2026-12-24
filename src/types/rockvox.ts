import type { MusicalKey, MusicalScaleId } from './audio';
import type { VocalMatchProfile } from './kantokVoice';

export interface RockvoxWord {
  word: string;
  startSec: number;
  endSec: number;
  confidence: number;
}

export interface RockvoxLyricsLine {
  id: number;
  startSec: number;
  endSec: number;
  text: string;
  confidence: number;
  noSpeechProb?: number;
  uncertain?: boolean;
  words?: RockvoxWord[];
}

export interface RockvoxLyricsData {
  engine: string;
  detectedLanguage?: string;
  averageConfidence: number;
  lineCount: number;
  uncertainLineCount?: number;
  lines: RockvoxLyricsLine[];
}

export interface RockvoxMelodyNote {
  startSec: number;
  durationSec: number;
  endSec: number;
  midiNote: number;
  noteNameEn: string;
  noteNameEs: string;
  medianHz: number;
  confidence: number;
}

export interface RockvoxF0Point {
  timeSec: number;
  frequencyHz: number | null;
  midiFloat: number | null;
  confidence: number;
}

export interface RockvoxMelodyData {
  engine: string;
  durationSec: number;
  voicedRatio: number;
  averageConfidence: number;
  noteCount: number;
  vocalRange: {
    minMidi: number;
    maxMidi: number;
    minNote: string;
    maxNote: string;
  } | null;
  notes: RockvoxMelodyNote[];
  f0Contour: RockvoxF0Point[];
}

export interface RockvoxChordSegment {
  startSec: number;
  endSec: number;
  chord: string | null;
  candidateChord?: string | null;
  confidence: number;
  uncertain: boolean;
}

export interface RockvoxChordsData {
  engine: string;
  bpm: number | null;
  key: MusicalKey;
  scale: MusicalScaleId;
  keyConfidence: number;
  keyUncertain: boolean;
  chords: RockvoxChordSegment[];
}

export interface RockvoxManifest {
  schemaVersion: string;
  format: 'ROCKVOX';
  songId: string;
  createdAt: string;
  privacy: {
    localOnly: boolean;
    redistributionAllowed: boolean;
    sourceOrigin: 'user_local_file' | 'synthetic_cc0';
  };
  source: {
    originalFilename: string;
    sha256: string;
    durationSec: number;
    sampleRate: number | null;
    channels: number | null;
  };
  metadata: {
    title: string;
    artist: string;
    album?: string | null;
    year?: string | null;
    language: string;
    key: MusicalKey;
    scale: MusicalScaleId;
    keyUncertain?: boolean;
    bpm: number | null;
    vocalRange: {
      minMidi: number;
      maxMidi: number;
      minNote: string;
      maxNote: string;
    } | null;
  };
  assets: {
    instrumental: string;
    vocals: string;
    extraStems?: Record<string, string>;
    lyricsLrc?: string;
    lyricsJson?: string;
    melodyJson?: string;
    chordsJson?: string;
    vocalMatchJson?: string;
    processingReportJson?: string;
  };
  confidence: {
    lyricsAverage: number;
    lyricsUncertainLines?: number;
    melodyAverage: number;
    melodyVoicedRatio?: number;
    keyConfidence: number;
    chordsCertainRatio?: number;
  };
}

export interface RockvoxBeatsData {
  engine: string;
  durationSec: number;
  bpm: number | null;
  beatCount: number;
  tempoStabilityConfidence: number;
  beatsSec: number[];
}

export type RockvoxStemMode = 'karaoke_mix' | 'instrumental' | 'vocals' | 'drums' | 'bass' | 'other';

export interface LoadedRockvoxPackage {
  manifest: RockvoxManifest;
  lyrics: RockvoxLyricsData;
  melody: RockvoxMelodyData;
  chords: RockvoxChordsData | null;
  beats: RockvoxBeatsData | null;
  vocalMatch?: VocalMatchProfile | null;
  hasVocalsStem: boolean;
  availableExtraStems: ('drums' | 'bass' | 'other')[];
  integrityStatus: 'unverified' | 'verified' | 'mismatch';
  isSyntheticDemo: boolean;
}

export type LocalLibrarySongStatus = 'ready' | 'preparing' | 'pending' | 'error';

export interface LocalLibrarySong {
  songId: string;
  packageFolder: string | null;
  filename?: string | null;
  title: string;
  artist: string;
  album?: string | null;
  durationSec: number;
  key: MusicalKey;
  scale: MusicalScaleId;
  bpm: number | null;
  language: string;
  status: LocalLibrarySongStatus;
  vocalMatchReady: boolean;
  integrityVerified: boolean;
  packageSizeMb: number;
  completedAt: string | null;
}

export interface LocalLibraryQueueSummary {
  status: string;
  totalDetected: number;
  completed: number;
  pending: number;
  inProgress: number;
  failed: number;
  duplicatesSkipped: number;
  activeSongTitle: string | null;
  updatedAt: string;
}

export interface LocalLibraryResponse {
  schemaVersion: string;
  updatedAt: string;
  localUploadSupported?: boolean;
  queue: LocalLibraryQueueSummary;
  songs: LocalLibrarySong[];
}
