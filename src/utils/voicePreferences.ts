/**
 * Persistencia 100% local (localStorage) de las preferencias personales de voz,
 * calibración de registro vocal y transposición preferida por canción.
 */

import type { VocalRangeProfile } from '../dsp/vocalCalibration';
import type { VoiceProfileId } from '../types/kantokVoice';

const VOICE_PREFS_KEY = 'kantok_voice_preferences_v1';
const VOCAL_RANGE_KEY = 'kantok_vocal_range_profile_v1';
const SONG_TRANSPOSE_KEY = 'kantok_song_transpose_map_v1';

export interface StoredVoicePreferences {
  profileId: VoiceProfileId;
  intensity: number;
  retuneSpeedMs: number;
  naturalness: number;
  voicePitchShiftSemitones: number;
  formantShiftSemitones: number;
  depth: number;
  brightness: number;
  reverbAmount: number;
  compressionAmount: number;
  saturationAmount: number;
  doublerAmount: number;
  vocalMatchIntensity: number;
}

export function loadStoredVoicePreferences(): StoredVoicePreferences | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(VOICE_PREFS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredVoicePreferences>;
    if (!parsed || typeof parsed.profileId !== 'string') return null;
    return {
      profileId: parsed.profileId as VoiceProfileId,
      intensity: Number.isFinite(parsed.intensity) ? parsed.intensity! : 78,
      retuneSpeedMs: Number.isFinite(parsed.retuneSpeedMs) ? parsed.retuneSpeedMs! : 32,
      naturalness: Number.isFinite(parsed.naturalness) ? parsed.naturalness! : 44,
      voicePitchShiftSemitones: Number.isFinite(parsed.voicePitchShiftSemitones)
        ? parsed.voicePitchShiftSemitones!
        : 0,
      formantShiftSemitones: Number.isFinite(parsed.formantShiftSemitones)
        ? parsed.formantShiftSemitones!
        : 0,
      depth: Number.isFinite(parsed.depth) ? parsed.depth! : 5,
      brightness: Number.isFinite(parsed.brightness) ? parsed.brightness! : 10,
      reverbAmount: Number.isFinite(parsed.reverbAmount) ? parsed.reverbAmount! : 24,
      compressionAmount: Number.isFinite(parsed.compressionAmount) ? parsed.compressionAmount! : 55,
      saturationAmount: Number.isFinite(parsed.saturationAmount) ? parsed.saturationAmount! : 18,
      doublerAmount: Number.isFinite(parsed.doublerAmount) ? parsed.doublerAmount! : 12,
      vocalMatchIntensity: Number.isFinite(parsed.vocalMatchIntensity)
        ? parsed.vocalMatchIntensity!
        : 80,
    };
  } catch {
    return null;
  }
}

export function saveStoredVoicePreferences(prefs: StoredVoicePreferences): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignorar en modos privados restringidos
  }
}

export function loadStoredVocalRange(): VocalRangeProfile | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(VOCAL_RANGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VocalRangeProfile;
    if (
      !parsed ||
      !Number.isFinite(parsed.minMidi) ||
      !Number.isFinite(parsed.maxMidi) ||
      !Number.isFinite(parsed.comfortCenterMidi)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveStoredVocalRange(profile: VocalRangeProfile | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!profile) {
      window.localStorage.removeItem(VOCAL_RANGE_KEY);
    } else {
      window.localStorage.setItem(VOCAL_RANGE_KEY, JSON.stringify(profile));
    }
  } catch {
    // ignorar
  }
}

export function loadStoredSongTranspose(songId: string | null | undefined): number {
  if (!songId) return 0;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 0;
    const raw = window.localStorage.getItem(SONG_TRANSPOSE_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    const v = map[songId];
    return typeof v === 'number' && Number.isFinite(v)
      ? Math.max(-12, Math.min(12, Math.round(v)))
      : 0;
  } catch {
    return 0;
  }
}

export function saveStoredSongTranspose(songId: string | null | undefined, semitones: number): void {
  if (!songId) return;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(SONG_TRANSPOSE_KEY);
    const map: Record<string, number> = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
    if (clamped === 0) {
      delete map[songId];
    } else {
      map[songId] = clamped;
    }
    window.localStorage.setItem(SONG_TRANSPOSE_KEY, JSON.stringify(map));
  } catch {
    // ignorar
  }
}
