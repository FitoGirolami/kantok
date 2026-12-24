import type { MusicalKey, MusicalScaleId } from './audio';

export interface LrcLine {
  timeSec: number;
  text: string;
  endTimeSec?: number;
}

export interface MidiMelodyNote {
  startSec: number;
  durationSec: number;
  midiNote: number;
  velocity?: number;
  lyricSyllable?: string;
}

export type SyntheticPresetId = 'rock-em-116' | 'postpunk-am-128' | 'ballad-g-92';

export interface CatalogTrack {
  id: string;
  title: string;
  artist: string;
  region: string;
  license: string;
  key: MusicalKey;
  scale: MusicalScaleId;
  bpm: number;
  durationSec: number;
  sourceType: 'synthetic' | 'local_template';
  synthPreset?: SyntheticPresetId;
  vocalRange: {
    minNote: string;
    maxNote: string;
  };
  lrcPath: string | null;
  midiMelodyPath: string | null;
  notes: string;
}

export interface CatalogManifest {
  schemaVersion: string;
  description: string;
  tracks: CatalogTrack[];
}
