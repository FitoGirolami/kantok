import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLabEngine } from './audio/AudioLabEngine';
import {
  fetchNativeCompanionTapChunk,
  fetchNativeStatus,
  loadSongInNativeEngine,
  probeNativeEngineHealth,
  sendNativeParams,
  sendNativeTransport,
  setNativeCompanionTapEnabled,
  type AudioEngineMode,
} from './audio/nativeEngineClient';
import { BackingTrackPlayer } from './components/BackingTrackPlayer';
import { CalibrationLab } from './components/CalibrationLab';
import { CatalogPreview } from './components/CatalogPreview';
import { Header } from './components/Header';
import {
  KantokKaraokeStage,
  type SimpleVoicePreset,
} from './components/KantokKaraokeStage';
import { KantokLogo } from './components/KantokLogo';
import { KantokVoicePanel } from './components/KantokVoicePanel';
import { KeyScaleSelector } from './components/KeyScaleSelector';
import { LatencyDiagnostics } from './components/LatencyDiagnostics';
import { MixerDeck } from './components/MixerDeck';
import { MobileCompanionView } from './components/MobileCompanionView';
import { PitchTunerPanel } from './components/PitchTunerPanel';
import type { PitchHistoryPoint } from './components/PitchTraceCanvas';
import { RemoteMonitorModal } from './components/RemoteMonitorModal';
import { RockvoxKaraokePanel } from './components/RockvoxKaraokePanel';
import { SharedKaraokeModal } from './components/SharedKaraokeModal';
import type { PreparationStage } from './components/SongPickerModal';
import {
  fetchHostKaraokeState,
  hostQueueAction,
  hostRevokeGuest,
  syncHostNowPlaying,
  type SharedGuestDevice,
  type SharedQueueItem,
} from './companion/sharedSessionClient';
import {
  computeLatencyBreakdown,
  type CompanionBridgeSession,
  type CompanionHeadphoneMode,
  type CompanionPendingClient,
} from './companion/types';
import {
  checkCompanionBridgeHealth,
  createCompanionBridgeSession,
  KantokCompanionHost,
} from './companion/webrtcCompanion';
import {
  analyzePitch,
  formatTransposedKeyLabel,
  transposeChordSymbol,
  transposeKey,
} from './dsp/musicTheory';
import {
  recommendSongTransposition,
  type VocalRangeProfile,
} from './dsp/vocalCalibration';
import { createDefaultRockVocalMatchProfile } from './dsp/vocalMatchAnalyzer';
import {
  detectBrowserLocale,
  TRANSLATIONS,
  type KantokLocale,
} from './i18n/translations';
import { findActiveChord, findActiveMelodyNote } from './rockvox/melodyComparator';
import {
  loadStoredSongTranspose,
  loadStoredVocalRange,
  loadStoredVoicePreferences,
  saveStoredSongTranspose,
  saveStoredVocalRange,
  saveStoredVoicePreferences,
} from './utils/voicePreferences';
import {
  buildSyntheticDemoRockvoxPackage,
  loadRockvoxFromFileList,
  loadRockvoxFromLocalDevServer,
} from './rockvox/rockvoxLoader';
import type {
  CalibrationConfig,
  LatencyMetrics,
  MeterLevels,
  MusicalKey,
  MusicalScaleId,
  PitchAlgorithm,
  PitchDetectionFrame,
  SafetyStatus,
  TrackState,
} from './types/audio';
import type { CatalogManifest, CatalogTrack, SyntheticPresetId } from './types/catalog';
import {
  KANTOK_VOICE_PRESETS,
  KANTOK_VOICE_PROFILE_IDS,
  type KantokPitchConfig,
  type KantokPitchTelemetry,
  type KantokPresetId,
  type KantokVoiceFxConfig,
  type VocalMatchProfile,
  type VoiceProfileId,
} from './types/kantokVoice';
import type {
  LoadedRockvoxPackage,
  RockvoxLyricsLine,
  RockvoxStemMode,
} from './types/rockvox';

const INITIAL_LATENCY: LatencyMetrics = {
  sampleRate: 48000,
  renderQuantumFrames: 128,
  renderQuantumMs: 2.67,
  analysisWindowFrames: 2048,
  analysisWindowMs: 42.7,
  hopSizeFrames: 512,
  hopSizeMs: 10.7,
  baseLatencyMs: null,
  outputLatencyMs: null,
  estimatedOutputChainMs: 18,
  estimatedRoundTripMs: null,
  measuredRoundTripMs: null,
  measuredPeakRatio: null,
  measuredAtIso: null,
  crossOriginIsolated: typeof window !== 'undefined' ? Boolean(window.crossOriginIsolated) : false,
  platformSummary: 'Inicializando motor Web Audio...',
  browserAudioWorkletSupported:
    typeof window !== 'undefined' && typeof AudioWorkletNode !== 'undefined',
};

const INITIAL_SAFETY: SafetyStatus = {
  monitoringEnabled: false,
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  clippingMic: false,
  clippingMaster: false,
  feedbackRiskDetected: false,
  feedbackFrequencyHz: null,
  feedbackAutoMuteCount: 0,
  limiterReductionDb: 0,
  noiseGateDb: -48,
  highPassHz: 80,
};

const INITIAL_TRACK: TrackState = {
  loaded: false,
  title: 'Sin pista cargada',
  subtitle: 'Carga un archivo local (WAV/MP3/OGG/FLAC) o genera una base sintética',
  sourceType: 'none',
  isPlaying: false,
  currentTimeSec: 0,
  durationSec: 0,
  sampleRate: null,
  channels: null,
};

const INITIAL_METERS: MeterLevels = {
  micRmsDb: -96,
  micPeakDb: -96,
  trackRmsDb: -96,
  trackPeakDb: -96,
  masterRmsDb: -96,
  masterPeakDb: -96,
};

export default function App() {
  if (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('companion') === '1'
  ) {
    return <MobileCompanionView />;
  }
  return <KantokStudioApp />;
}

function KantokStudioApp() {
  const engineRef = useRef<AudioLabEngine | null>(null);
  const companionHostRef = useRef<KantokCompanionHost | null>(null);

  // Fase III — Vista principal KANTOK vs Laboratorio técnico interno (?lab=1)
  const [viewMode, setViewMode] = useState<'kantok' | 'lab'>(() => {
    if (typeof window === 'undefined') return 'kantok';
    return new URLSearchParams(window.location.search).get('lab') === '1' ? 'lab' : 'kantok';
  });
  const [locale, setLocale] = useState<KantokLocale>(() => detectBrowserLocale());
  const [prepStage, setPrepStage] = useState<PreparationStage>('idle');
  const t = TRANSLATIONS[locale];

  const [selectedKey, setSelectedKey] = useState<MusicalKey>('E');
  const [selectedScale, setSelectedScale] = useState<MusicalScaleId>('minor');
  const [algorithm, setAlgorithm] = useState<PitchAlgorithm>('yin');

  const [micActive, setMicActive] = useState(false);
  const [micVolume, setMicVolume] = useState(0.85);
  const [trackVolume, setTrackVolume] = useState(0.7);
  const [loadingTrack, setLoadingTrack] = useState(false);

  const [pitchFrame, setPitchFrame] = useState<PitchDetectionFrame | null>(null);
  const [history, setHistory] = useState<PitchHistoryPoint[]>([]);
  const [meters, setMeters] = useState<MeterLevels>(INITIAL_METERS);
  const [safety, setSafety] = useState<SafetyStatus>(INITIAL_SAFETY);
  const [track, setTrack] = useState<TrackState>(INITIAL_TRACK);
  const [latency, setLatency] = useState<LatencyMetrics>(INITIAL_LATENCY);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [catalogTracks, setCatalogTracks] = useState<CatalogTrack[]>([]);
  const [rockvoxPkg, setRockvoxPkg] = useState<LoadedRockvoxPackage | null>(null);
  const [guideVocalEnabled, setGuideVocalEnabled] = useState(false);
  const [guideVocalVolume, setGuideVocalVolume] = useState(0.65);
  const [stemMode, setStemMode] = useState<RockvoxStemMode>('karaoke_mix');

  // KANTOK Native Audio Engine 1.0 (Experimental): Web / Native transparente sin rutas duplicadas
  const [audioEngineMode, setAudioEngineMode] = useState<AudioEngineMode>('web');
  const audioEngineModeRef = useRef<AudioEngineMode>('web');
  audioEngineModeRef.current = audioEngineMode;
  const [nativeEngineAvailable, setNativeEngineAvailable] = useState(false);
  const [activePackageFolder, setActivePackageFolder] = useState<string | null>(null);
  const nativeFailCountRef = useRef(0);
  const userManuallyChoseWebRef = useRef(false);
  const [sharedQueue, setSharedQueue] = useState<SharedQueueItem[]>([]);
  const [sharedGuests, setSharedGuests] = useState<SharedGuestDevice[]>([]);

  // Estado KANTOK Voice Designer + Transposición Musical (−12..+12 st) con persistencia local
  const storedVoiceInit = useMemo(() => loadStoredVoicePreferences(), []);
  const [songTransposeSemitones, setSongTransposeSemitones] = useState(0);
  const [vocalRange, setVocalRange] = useState<VocalRangeProfile | null>(() =>
    loadStoredVocalRange()
  );
  const [nativeInputFreqHz, setNativeInputFreqHz] = useState<number | null>(null);

  const [activeVoiceProfile, setActiveVoiceProfile] = useState<VoiceProfileId>(() =>
    storedVoiceInit && KANTOK_VOICE_PROFILE_IDS.includes(storedVoiceInit.profileId)
      ? storedVoiceInit.profileId
      : 'smart_voice'
  );
  const [activePreset, setActivePreset] = useState<KantokPresetId>(() =>
    storedVoiceInit && KANTOK_VOICE_PROFILE_IDS.includes(storedVoiceInit.profileId)
      ? storedVoiceInit.profileId
      : 'smart_voice'
  );
  const [kantokPitch, setKantokPitch] = useState<KantokPitchConfig>(() => ({
    enabled: (storedVoiceInit?.intensity ?? 78) > 0,
    mode: 'melody',
    key: 'E',
    scale: 'minor',
    intensity: storedVoiceInit?.intensity ?? 78,
    retuneSpeedMs: storedVoiceInit?.retuneSpeedMs ?? 32,
    naturalness: storedVoiceInit?.naturalness ?? 44,
    octaveAdapt: true,
    formantPreserve: true,
    voicePitchShiftSemitones: storedVoiceInit?.voicePitchShiftSemitones ?? 0,
    formantShiftSemitones: storedVoiceInit?.formantShiftSemitones ?? 0,
    noiseGateDb: -48,
    latencyCompensationMs: 14,
    liveMode: true,
  }));
  const [kantokFx, setKantokFx] = useState<KantokVoiceFxConfig>(() => ({
    vocalMatchEnabled: true,
    vocalMatchIntensity: storedVoiceInit?.vocalMatchIntensity ?? 80,
    reverbAmount: storedVoiceInit?.reverbAmount ?? 24,
    compressionAmount: storedVoiceInit?.compressionAmount ?? 55,
    saturationAmount: storedVoiceInit?.saturationAmount ?? 18,
    doublerAmount: storedVoiceInit?.doublerAmount ?? 12,
    depth: storedVoiceInit?.depth ?? 5,
    brightness: storedVoiceInit?.brightness ?? 10,
    abMode: 'processed',
    liveMode: true,
  }));
  const [kantokTelemetry, setKantokTelemetry] = useState<KantokPitchTelemetry>({
    inputFreqHz: null,
    targetFreqHz: null,
    appliedCents: 0,
    pitchRatio: 1,
    voiced: false,
    unvoicedBypass: true,
    bypassed: false,
    algorithmicLatencyMs: 28.33,
    referenceSource: 'none',
  });
  const [vocalMatchProfile, setVocalMatchProfile] = useState<VocalMatchProfile>(() =>
    createDefaultRockVocalMatchProfile()
  );

  const [calibration, setCalibration] = useState<CalibrationConfig>({
    enabled: false,
    waveform: 'vocal_formant',
    midiNote: 69,
    detuneCents: 0,
    gain: 0.35,
    audibleMonitor: false,
  });

  // Tonalidad efectiva transpuesta coherentemente para afinador, acordes y UI
  const effectiveKey = useMemo(
    () => transposeKey(selectedKey, songTransposeSemitones),
    [selectedKey, songTransposeSemitones]
  );
  const transposedKeyLabel = useMemo(
    () => formatTransposedKeyLabel(selectedKey, selectedScale, songTransposeSemitones),
    [selectedKey, selectedScale, songTransposeSemitones]
  );
  const activeTransposedChord = useMemo(() => {
    const chordList = rockvoxPkg?.chords?.chords ?? [];
    if (chordList.length === 0 || !track.isPlaying) return null;
    const seg = findActiveChord(chordList, track.currentTimeSec);
    if (!seg || !seg.chord || seg.chord === 'N') return null;
    return transposeChordSymbol(seg.chord, songTransposeSemitones);
  }, [rockvoxPkg, track.isPlaying, track.currentTimeSec, songTransposeSemitones]);

  const keyRecommendation = useMemo(() => {
    if (!vocalRange || !rockvoxPkg || rockvoxPkg.melody.notes.length < 5) return null;
    return recommendSongTransposition(rockvoxPkg.melody.notes, vocalRange);
  }, [vocalRange, rockvoxPkg]);

  // Mantener refs actualizadas para el callback de pitch sin recrear el motor
  const keyRef = useRef<MusicalKey>(effectiveKey);
  const scaleRef = useRef<MusicalScaleId>(selectedScale);
  keyRef.current = effectiveKey;
  scaleRef.current = selectedScale;

  useEffect(() => {
    const engine = new AudioLabEngine({
      onPitchFrame: (frame) => {
        setPitchFrame(frame);
        const now = performance.now();
        let midiFloat: number | null = null;
        let inScale = false;
        if (frame.voiced && frame.frequency !== null) {
          const parsed = analyzePitch(frame.frequency, keyRef.current, scaleRef.current);
          midiFloat = parsed.midiFloat;
          inScale = parsed.inScale;
        }
        setHistory((prev) => {
          const cutoff = now - 6500;
          const next = prev.filter((pt) => pt.timeMs >= cutoff);
          next.push({ timeMs: now, midiFloat, inScale });
          return next.length > 360 ? next.slice(next.length - 360) : next;
        });
      },
      onMeters: (m) => setMeters(m),
      onSafetyChange: (s) => setSafety(s),
      onTrackStateChange: (t) => setTrack(t),
      onLatencyChange: (l) => setLatency(l),
      onKantokTelemetry: (tel) => setKantokTelemetry(tel),
      onVocalMatchProfile: (prof) => setVocalMatchProfile(prof),
      onError: (msg) => setErrorBanner(msg),
    });

    engineRef.current = engine;
    setLatency(engine.getLatencyMetrics());

    return () => {
      void engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Cargar catálogo JSON local de demostración (solo bases sintéticas CC0)
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}catalog/demo-catalog.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((manifest: CatalogManifest | null) => {
        if (manifest?.tracks) {
          setCatalogTracks(manifest.tracks);
        }
      })
      .catch(() => {
        // Sin catálogo externo disponible
      });
  }, []);

  // Sincronizar tonalidad transpuesta / escala y preferencias persistidas con KANTOK Pitch Engine (Web)
  useEffect(() => {
    setKantokPitch((prev) => ({ ...prev, key: effectiveKey, scale: selectedScale }));
    engineRef.current?.setKantokPitchConfig({ key: effectiveKey, scale: selectedScale });
  }, [effectiveKey, selectedScale]);

  // Aplicar preferencias locales guardadas al inicializar Web Audio Engine
  useEffect(() => {
    engineRef.current?.setKantokPitchConfig(kantokPitch);
    engineRef.current?.setKantokFxConfig(kantokFx);
    // Solo al montar inicialmente
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persistir automáticamente preferencias personales del diseñador de voz
  useEffect(() => {
    saveStoredVoicePreferences({
      profileId: activeVoiceProfile,
      intensity: kantokPitch.intensity,
      retuneSpeedMs: kantokPitch.retuneSpeedMs,
      naturalness: kantokPitch.naturalness,
      voicePitchShiftSemitones: kantokPitch.voicePitchShiftSemitones ?? 0,
      formantShiftSemitones: kantokPitch.formantShiftSemitones ?? 0,
      depth: kantokFx.depth ?? 0,
      brightness: kantokFx.brightness ?? 0,
      reverbAmount: kantokFx.reverbAmount,
      compressionAmount: kantokFx.compressionAmount,
      saturationAmount: kantokFx.saturationAmount ?? 0,
      doublerAmount: kantokFx.doublerAmount ?? 0,
      vocalMatchIntensity: kantokFx.vocalMatchIntensity,
    });
  }, [activeVoiceProfile, kantokPitch, kantokFx]);

  // Alimentar continuamente la nota melódica de referencia transpuesta (melody.json + songTranspose)
  useEffect(() => {
    if (!rockvoxPkg || rockvoxPkg.melody.notes.length === 0) {
      engineRef.current?.setKantokMelodyHint(null, 0);
      return;
    }
    const compSec = (latency.outputLatencyMs ?? 15) / 1000 + (kantokPitch.liveMode ? 0.014 : 0.028);
    const lookupTime = Math.max(0, track.currentTimeSec - compSec);
    const activeNote = findActiveMelodyNote(rockvoxPkg.melody.notes, lookupTime);
    engineRef.current?.setKantokMelodyHint(
      activeNote ? activeNote.midiNote + songTransposeSemitones : null,
      activeNote ? activeNote.confidence : 0
    );
  }, [
    rockvoxPkg,
    track.currentTimeSec,
    latency.outputLatencyMs,
    kantokPitch.liveMode,
    songTransposeSemitones,
  ]);

  const buildNativeVoiceDesignerPayload = useCallback(
    (
      pitch: KantokPitchConfig,
      fx: KantokVoiceFxConfig,
      profile: VoiceProfileId,
      transpose: number
    ) => ({
      preset: profile,
      songTransposeSemitones: transpose,
      voicePitchShiftSemitones: pitch.voicePitchShiftSemitones ?? 0,
      formantShiftSemitones: pitch.formantShiftSemitones ?? 0,
      pitchIntensity: pitch.enabled ? pitch.intensity : 0,
      retuneSpeedMs: pitch.retuneSpeedMs,
      naturalness: pitch.naturalness,
      depth: fx.depth ?? 0,
      brightness: fx.brightness ?? 0,
      reverbAmount: fx.reverbAmount,
      compressionAmount: fx.compressionAmount,
      saturationAmount: fx.saturationAmount ?? 0,
      doublerAmount: fx.doublerAmount ?? 0,
    }),
    []
  );

  const handleSongTransposeChange = useCallback(
    (nextSemitones: number) => {
      const clamped = Math.max(-12, Math.min(12, Math.round(nextSemitones)));
      setSongTransposeSemitones(clamped);
      saveStoredSongTranspose(rockvoxPkg?.manifest.songId, clamped);
      engineRef.current?.setSongTransposeSemitones(clamped);
      if (audioEngineMode === 'native') {
        void sendNativeParams({ songTransposeSemitones: clamped });
      }
    },
    [audioEngineMode, rockvoxPkg?.manifest.songId]
  );

  const handleKantokPitchChange = useCallback(
    (patch: Partial<KantokPitchConfig>) => {
      setActivePreset('custom');
      setKantokPitch((prev) => {
        const next = { ...prev, ...patch };
        engineRef.current?.setKantokPitchConfig(next);
        if (audioEngineMode === 'native') {
          void sendNativeParams({
            voicePitchShiftSemitones: next.voicePitchShiftSemitones ?? 0,
            formantShiftSemitones: next.formantShiftSemitones ?? 0,
            pitchIntensity: next.enabled ? next.intensity : 0,
            retuneSpeedMs: next.retuneSpeedMs,
            naturalness: next.naturalness,
          });
        }
        return next;
      });
    },
    [audioEngineMode]
  );

  const handleKantokFxChange = useCallback(
    (patch: Partial<KantokVoiceFxConfig>) => {
      if (patch.abMode === undefined) {
        setActivePreset('custom');
      }
      setKantokFx((prev) => {
        const next = { ...prev, ...patch };
        engineRef.current?.setKantokFxConfig(next);
        if (audioEngineMode === 'native') {
          void sendNativeParams({
            depth: next.depth ?? 0,
            brightness: next.brightness ?? 0,
            reverbAmount: next.reverbAmount,
            compressionAmount: next.compressionAmount,
            saturationAmount: next.saturationAmount ?? 0,
            doublerAmount: next.doublerAmount ?? 0,
          });
        }
        return next;
      });
    },
    [audioEngineMode]
  );

  const handleSelectKantokPreset = useCallback(
    (presetId: Exclude<KantokPresetId, 'custom'>) => {
      const preset = KANTOK_VOICE_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      setActivePreset(preset.id);
      if (KANTOK_VOICE_PROFILE_IDS.includes(preset.id as VoiceProfileId)) {
        setActiveVoiceProfile(preset.id as VoiceProfileId);
      }
      setKantokPitch((prev) => {
        const next = { ...prev, ...preset.pitch };
        engineRef.current?.setKantokPitchConfig(next);
        return next;
      });
      setKantokFx((prev) => {
        const next = { ...prev, ...preset.fx };
        engineRef.current?.setKantokFxConfig(next);
        return next;
      });
      if (audioEngineMode === 'native') {
        const nativeProfile: VoiceProfileId = KANTOK_VOICE_PROFILE_IDS.includes(
          preset.id as VoiceProfileId
        )
          ? (preset.id as VoiceProfileId)
          : preset.id === 'intensa'
            ? 'hard_tune'
            : 'studio';
        void sendNativeParams({ preset: nativeProfile });
      }
    },
    [audioEngineMode]
  );

  const handleSelectVoiceProfile = useCallback(
    (profileId: VoiceProfileId) => {
      setActiveVoiceProfile(profileId);
      handleSelectKantokPreset(profileId);
    },
    [handleSelectKantokPreset]
  );

  const handleSaveVocalRange = useCallback((profile: VocalRangeProfile | null) => {
    setVocalRange(profile);
    saveStoredVocalRange(profile);
  }, []);

  // Mapeo simplificado de presets compatibles
  const simplePreset: SimpleVoicePreset = activeVoiceProfile;

  const handleSimplePresetChange = useCallback(
    (preset: SimpleVoicePreset) => {
      const mapped: VoiceProfileId = preset === 'intensa' ? 'hard_tune' : preset;
      handleSelectVoiceProfile(mapped);
    },
    [handleSelectVoiceProfile]
  );

  // Detección automática de KANTOK Native Audio Engine (127.0.0.1:47893):
  // selecciona Native automáticamente cuando esté disponible y usa Web como alternativa segura
  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      const h = await probeNativeEngineHealth(controller.signal);
      if (controller.signal.aborted) return;
      const isReady = Boolean(h.available && h.ready);
      setNativeEngineAvailable(isReady);
      if (isReady && audioEngineModeRef.current === 'web' && !userManuallyChoseWebRef.current) {
        // Silenciar Web si no está reproduciendo y pasar automáticamente a Native
        if (!track.isPlaying && !micActive) {
          setAudioEngineMode('native');
          nativeFailCountRef.current = 0;
          void sendNativeParams({
            ...buildNativeVoiceDesignerPayload(
              kantokPitch,
              kantokFx,
              activeVoiceProfile,
              songTransposeSemitones
            ),
            micEnabled: false,
            micVolume,
            musicVolume: trackVolume,
            guideVocalEnabled,
            panicMute: false,
          });
        }
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 5000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [track.isPlaying, micActive, simplePreset, micVolume, trackVolume, guideVocalEnabled]);

  // Conmutación segura Web <-> Native evitando rutas de audio duplicadas
  const handleAudioEngineModeChange = useCallback(
    async (nextMode: AudioEngineMode) => {
      if (nextMode === audioEngineMode) return;
      userManuallyChoseWebRef.current = nextMode === 'web';
      const webEngine = engineRef.current;

      if (nextMode === 'native') {
        const health = await probeNativeEngineHealth();
        if (!health.available || !health.ready) {
          setNativeEngineAvailable(false);
          setAudioEngineMode('web');
          return;
        }
        // Silenciar y pausar completamente el motor Web para evitar audio duplicado
        webEngine?.pauseTrack();
        webEngine?.disableMicrophone();
        webEngine?.setMonitoringEnabled(false);

        setAudioEngineMode('native');
        nativeFailCountRef.current = 0;

        await sendNativeParams({
          ...buildNativeVoiceDesignerPayload(
            kantokPitch,
            kantokFx,
            activeVoiceProfile,
            songTransposeSemitones
          ),
          micEnabled: false,
          micVolume,
          musicVolume: trackVolume,
          guideVocalEnabled,
          panicMute: false,
        });
        setMicActive(false);

        if (activePackageFolder) {
          const loaded = await loadSongInNativeEngine(activePackageFolder);
          if (loaded.ok && track.currentTimeSec > 0.2) {
            await sendNativeTransport('seek', track.currentTimeSec);
          }
        }
      } else {
        // Silenciar y pausar inmediatamente el motor Nativo antes de devolver el control a Web
        await sendNativeParams({ micEnabled: false });
        await sendNativeTransport('pause');
        setAudioEngineMode('web');
        setMicActive(false);
      }
    },
    [
      audioEngineMode,
      simplePreset,
      micVolume,
      trackVolume,
      guideVocalEnabled,
      activePackageFolder,
      track.currentTimeSec,
    ]
  );

  // Sincronización de reloj, letras y seguridad acústica cuando el motor Native está activo
  useEffect(() => {
    if (audioEngineMode !== 'native') return;
    let cancelled = false;
    const intervalMs = track.isPlaying || micActive ? 120 : 1200;

    const poll = async () => {
      const st = await fetchNativeStatus();
      if (cancelled) return;
      if (!st || st.deviceDisconnected || !st.streamRunning) {
        nativeFailCountRef.current += 1;
        if (nativeFailCountRef.current >= 3 || st?.deviceDisconnected) {
          setAudioEngineMode('web');
          setNativeEngineAvailable(false);
          setMicActive(false);
          setErrorBanner(t.audioEngineFallbackNotice);
        }
        return;
      }
      nativeFailCountRef.current = 0;
      setMicActive(st.micEnabled);
      setNativeInputFreqHz(
        st.voiced && typeof st.inputFreqHz === 'number' && st.inputFreqHz > 60
          ? st.inputFreqHz
          : null
      );
      setTrack((prev) => ({
        ...prev,
        isPlaying: st.playing,
        currentTimeSec: st.currentTimeSec,
        durationSec: st.durationSec > 0 ? st.durationSec : prev.durationSec,
      }));
      setSafety((prev) => ({
        ...prev,
        monitoringEnabled: st.micEnabled && !st.safety.feedbackAutoMuted,
        clippingMic: st.safety.clippingMic,
        feedbackRiskDetected: st.safety.feedbackDetected,
        feedbackFrequencyHz:
          st.safety.feedbackPeakHz > 0 ? st.safety.feedbackPeakHz : prev.feedbackFrequencyHz,
        feedbackAutoMuteCount: st.safety.feedbackAutoMuteCount,
        limiterReductionDb: st.safety.limiterReductionDb,
      }));
    };

    void poll();
    const id = window.setInterval(() => void poll(), intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [audioEngineMode, track.isPlaying, micActive, t.audioEngineFallbackNotice]);

  // En KANTOK principal, activar el micrófono habilita automáticamente asistencia vocal y monitorización segura
  const handleToggleMicAutoAssist = useCallback(async () => {
    setErrorBanner(null);

    if (audioEngineMode === 'native') {
      const nextMic = !micActive;
      const st = await sendNativeParams({
        ...buildNativeVoiceDesignerPayload(
          kantokPitch,
          kantokFx,
          activeVoiceProfile,
          songTransposeSemitones
        ),
        micEnabled: nextMic,
        micVolume,
        musicVolume: trackVolume,
        panicMute: false,
      });
      if (st) {
        setMicActive(st.micEnabled);
      } else {
        setAudioEngineMode('web');
        setNativeEngineAvailable(false);
        setMicActive(false);
        setErrorBanner(t.audioEngineFallbackNotice);
      }
      return;
    }

    const engine = engineRef.current;
    if (!engine) return;

    if (micActive) {
      engine.disableMicrophone();
      setMicActive(false);
    } else {
      if (calibration.enabled) {
        setCalibration((prev) => ({ ...prev, enabled: false }));
        await engine.updateCalibration({ enabled: false });
      }
      const ok = await engine.enableMicrophone();
      setMicActive(ok);
      if (ok) {
        engine.setKantokPitchConfig({ ...kantokPitch, enabled: true });
        engine.setKantokFxConfig({
          ...kantokFx,
          vocalMatchEnabled: true,
          abMode: 'processed',
        });
        setKantokPitch((prev) => ({ ...prev, enabled: true }));
        setKantokFx((prev) => ({ ...prev, vocalMatchEnabled: true, abMode: 'processed' }));
        engine.setMonitoringEnabled(true);
      }
    }
  }, [
    audioEngineMode,
    micActive,
    simplePreset,
    micVolume,
    trackVolume,
    calibration.enabled,
    kantokPitch,
    kantokFx,
    t.audioEngineFallbackNotice,
  ]);

  const noteAnalysis = useMemo(() => {
    if (!pitchFrame?.voiced || pitchFrame.frequency === null) return null;
    return analyzePitch(pitchFrame.frequency, effectiveKey, selectedScale);
  }, [pitchFrame, effectiveKey, selectedScale]);

  const handleToggleMic = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setErrorBanner(null);

    if (micActive) {
      engine.disableMicrophone();
      setMicActive(false);
    } else {
      // Apagar calibración si estaba activa
      if (calibration.enabled) {
        setCalibration((prev) => ({ ...prev, enabled: false }));
        await engine.updateCalibration({ enabled: false });
      }
      const ok = await engine.enableMicrophone();
      setMicActive(ok);
    }
  }, [micActive, calibration.enabled]);

  const handleToggleEchoCancellation = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const nextAec = !safety.echoCancellation;
    if (micActive) {
      const ok = await engine.enableMicrophone({ echoCancellation: nextAec });
      setMicActive(ok);
    } else {
      setSafety((prev) => ({ ...prev, echoCancellation: nextAec }));
    }
  }, [micActive, safety.echoCancellation]);

  const handleAlgorithmChange = useCallback((alg: PitchAlgorithm) => {
    setAlgorithm(alg);
    engineRef.current?.setPitchAlgorithm(alg);
  }, []);

  const handleCalibrationChange = useCallback(
    async (partial: Partial<CalibrationConfig>) => {
      const next = { ...calibration, ...partial };
      setCalibration(next);
      setErrorBanner(null);
      if (next.enabled && micActive) {
        engineRef.current?.disableMicrophone();
        setMicActive(false);
      }
      await engineRef.current?.updateCalibration(next);
    },
    [calibration, micActive]
  );

  const handleUploadFile = useCallback(async (file: File) => {
    const engine = engineRef.current;
    if (!engine) return;
    setErrorBanner(null);
    setLoadingTrack(true);
    setPrepStage('decoding');
    try {
      const ok = await engine.loadLocalAudioFile(file);
      if (ok) {
        setRockvoxPkg(null);
        setGuideVocalEnabled(false);
        setPrepStage('ready');
      } else {
        setPrepStage('idle');
      }
    } finally {
      setLoadingTrack(false);
    }
  }, []);

  const handleLoadSynthetic = useCallback(async (preset: SyntheticPresetId) => {
    const engine = engineRef.current;
    if (!engine) return;
    setErrorBanner(null);
    setLoadingTrack(true);
    try {
      await engine.loadSyntheticBackingTrack(preset);
    } finally {
      setLoadingTrack(false);
    }
  }, []);

  const handleSelectCatalogTrack = useCallback(
    async (item: CatalogTrack) => {
      setSelectedKey(item.key);
      setSelectedScale(item.scale);
      if (item.synthPreset) {
        await handleLoadSynthetic(item.synthPreset);
      }
    },
    [handleLoadSynthetic]
  );

  const handleSelectRockvoxDirectory = useCallback(async (files: FileList) => {
    const engine = engineRef.current;
    if (!engine) return;
    setErrorBanner(null);
    setLoadingTrack(true);
    setPrepStage('reading');
    try {
      const parsed = await loadRockvoxFromFileList(files);
      const savedTranspose = loadStoredSongTranspose(parsed.pkg.manifest.songId);
      setSongTransposeSemitones(savedTranspose);
      engine.setSongTransposeSemitones(savedTranspose);
      setRockvoxPkg(parsed.pkg);
      setGuideVocalEnabled(false);
      setStemMode('karaoke_mix');
      setSelectedKey(parsed.pkg.manifest.metadata.key);
      setSelectedScale(parsed.pkg.manifest.metadata.scale);
      setPrepStage('decoding');

      await engine.loadRockvoxAudioFiles(
        parsed.instrumentalFile,
        parsed.vocalsFile,
        parsed.pkg.manifest.metadata.title,
        `ROCKVOX v${parsed.pkg.manifest.schemaVersion} · ${parsed.pkg.manifest.metadata.artist}`,
        parsed.extraStemFiles,
        parsed.pkg.vocalMatch ?? null
      );
      setPrepStage('ready');
    } catch (err) {
      setPrepStage('idle');
      setErrorBanner(
        err instanceof Error ? err.message : 'No se pudo cargar el paquete ROCKVOX.'
      );
    } finally {
      setLoadingTrack(false);
    }
  }, []);

  const handleLoadSyntheticRockvox = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setErrorBanner(null);
    setLoadingTrack(true);
    setPrepStage('decoding');
    try {
      const ctx = await engine.ensureContext(false);
      const built = await buildSyntheticDemoRockvoxPackage(ctx.sampleRate);
      setPrepStage('analyzing');
      await engine.loadRockvoxBuffers(
        built.instrumentalBuffer,
        built.vocalsBuffer,
        built.pkg.manifest.metadata.title,
        'Paquete ROCKVOX sintético CC0 · Instrumental + Voz guía + Letras + Melodía'
      );
      const savedTranspose = loadStoredSongTranspose(built.pkg.manifest.songId);
      setSongTransposeSemitones(savedTranspose);
      engine.setSongTransposeSemitones(savedTranspose);
      setRockvoxPkg(built.pkg);
      setGuideVocalEnabled(false);
      setStemMode('karaoke_mix');
      setSelectedKey(built.pkg.manifest.metadata.key);
      setSelectedScale(built.pkg.manifest.metadata.scale);
      setPrepStage('ready');
    } catch (err) {
      setPrepStage('idle');
      setErrorBanner(
        err instanceof Error ? err.message : 'No se pudo generar el paquete ROCKVOX de prueba.'
      );
    } finally {
      setLoadingTrack(false);
    }
  }, []);

  const handleLoadLocalDevPilot = useCallback(
    async (
      packageFolder?: string,
      signal?: AbortSignal,
      preferRemoteLocalEngine?: boolean
    ) => {
      const engine = engineRef.current;
      if (!engine) return;
      setErrorBanner(null);
      setLoadingTrack(true);
      setPrepStage('reading');
      setActivePackageFolder(packageFolder ?? null);
      try {
        const parsed = await loadRockvoxFromLocalDevServer(
          packageFolder,
          signal,
          preferRemoteLocalEngine
        );
        if (signal?.aborted) return;

        // Mostrar de inmediato metadatos, letras, melodía, estado SHA-256 y transposición guardada
        const savedTranspose = loadStoredSongTranspose(parsed.pkg.manifest.songId);
        setSongTransposeSemitones(savedTranspose);
        engine.setSongTransposeSemitones(savedTranspose);
        setRockvoxPkg(parsed.pkg);
        setGuideVocalEnabled(false);
        setStemMode('karaoke_mix');
        setSelectedKey(parsed.pkg.manifest.metadata.key);
        setSelectedScale(parsed.pkg.manifest.metadata.scale);
        setPrepStage('decoding');

        if (audioEngineMode === 'native' && packageFolder) {
          const nativeRes = await loadSongInNativeEngine(packageFolder);
          if (nativeRes.ok) {
            void sendNativeParams({ songTransposeSemitones: savedTranspose });
            setTrack({
              loaded: true,
              title: parsed.pkg.manifest.metadata.title,
              subtitle: `KANTOK Native · ${parsed.pkg.manifest.metadata.artist}`,
              sourceType: 'local_file',
              isPlaying: false,
              currentTimeSec: 0,
              durationSec: nativeRes.durationSec ?? 0,
              sampleRate: 48000,
              channels: 2,
            });
            if (!signal?.aborted) setPrepStage('ready');
            return;
          }
          // Si falla la carga nativa, caer con seguridad al motor Web
          setAudioEngineMode('web');
        }

        const currentEngine = engineRef.current;
        if (!currentEngine || signal?.aborted) return;

        await currentEngine.loadRockvoxAudioFiles(
          parsed.instrumentalFile,
          parsed.vocalsFile,
          parsed.pkg.manifest.metadata.title,
          `Biblioteca Local KANTOK · ${parsed.pkg.manifest.metadata.artist}`,
          parsed.extraStemFiles,
          parsed.pkg.vocalMatch ?? null
        );
        if (!signal?.aborted) setPrepStage('ready');
      } catch (err) {
        if (signal?.aborted) return;
        setPrepStage('idle');
        setErrorBanner(
          err instanceof Error ? err.message : 'No se pudo cargar el paquete local.'
        );
      } finally {
        if (!signal?.aborted) {
          setLoadingTrack(false);
        }
      }
    },
    [audioEngineMode]
  );

  // Estado experimental KANTOK Remote Monitor & Live Companion (WebRTC LAN)
  const [remoteMonitorOpen, setRemoteMonitorOpen] = useState(false);
  const [bridgeAvailable, setBridgeAvailable] = useState(false);
  const [bridgeLanIp, setBridgeLanIp] = useState<string | null>(null);
  const [companionSession, setCompanionSession] = useState<CompanionBridgeSession | null>(null);
  const [companionStatus, setCompanionStatus] = useState('idle');
  const [companionRtcState, setCompanionRtcState] = useState('new');
  const [companionPendingClient, setCompanionPendingClient] =
    useState<CompanionPendingClient | null>(null);
  const [companionRttMs, setCompanionRttMs] = useState<number | null>(null);
  const [companionJitterMs, setCompanionJitterMs] = useState<number | null>(null);
  const [companionJbMs, setCompanionJbMs] = useState<number | null>(null);
  const [companionPacketsLost, setCompanionPacketsLost] = useState(0);
  const [companionHeadphoneMode, setCompanionHeadphoneMode] =
    useState<CompanionHeadphoneMode>('wired');
  const [companionError, setCompanionError] = useState<string | null>(null);

  const checkBridge = useCallback(async () => {
    const h = await checkCompanionBridgeHealth();
    setBridgeAvailable(h.ok);
    setBridgeLanIp(h.lanIp ?? null);
  }, []);

  useEffect(() => {
    if (remoteMonitorOpen) {
      void checkBridge();
    }
  }, [remoteMonitorOpen, checkBridge]);

  const handleStopCompanionSession = useCallback(async () => {
    if (companionHostRef.current) {
      await companionHostRef.current.dispose();
      companionHostRef.current = null;
    }
    setCompanionSession(null);
    setCompanionStatus('idle');
    setCompanionRtcState('new');
    setCompanionPendingClient(null);
    setCompanionRttMs(null);
    setCompanionJbMs(null);
    setCompanionJitterMs(null);
    setCompanionPacketsLost(0);
    setCompanionError(null);
  }, []);

  const handleStartCompanionSession = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setCompanionError(null);
    try {
      await handleStopCompanionSession();
      const session = await createCompanionBridgeSession();
      const { voiceStream, musicStream } = await engine.getRemoteMonitorStreams();
      const host = new KantokCompanionHost({
        session,
        voiceStream,
        musicStream,
        callbacks: {
          onStatusChange: (status, pending) => {
            setCompanionStatus(status);
            if (pending) setCompanionPendingClient(pending);
          },
          onRtcStateChange: (st) => setCompanionRtcState(st),
          onLatencySample: (rtt, jitter, lost) => {
            if (rtt !== null) setCompanionRttMs(rtt);
            if (jitter !== null) setCompanionJitterMs(jitter);
            setCompanionPacketsLost(lost);
          },
          onRemoteCommand: (action, sec) => {
            if (audioEngineModeRef.current === 'native') {
              if (action === 'play') void sendNativeTransport('play');
              else if (action === 'pause') void sendNativeTransport('pause');
              else if (action === 'restart') void sendNativeTransport('restart');
              else if (action === 'seek' && typeof sec === 'number')
                void sendNativeTransport('seek', sec);
              return;
            }
            const eng = engineRef.current;
            if (!eng) return;
            if (action === 'play') void eng.playTrack();
            else if (action === 'pause') eng.pauseTrack();
            else if (action === 'restart') eng.seekTrack(0);
            else if (action === 'seek' && typeof sec === 'number') eng.seekTrack(sec);
          },
          onClientTelemetry: (mode, jbMs, lost) => {
            setCompanionHeadphoneMode(mode);
            if (jbMs !== null) setCompanionJbMs(jbMs);
            setCompanionPacketsLost(lost);
          },
          onError: (msg) => setCompanionError(msg),
        },
      });
      companionHostRef.current = host;
      setCompanionSession(session);
      setCompanionStatus('waiting_for_phone');
      host.startPolling();
    } catch (err) {
      setCompanionError(
        err instanceof Error ? err.message : 'No se pudo iniciar la sesión de monitor remoto.'
      );
    }
  }, [handleStopCompanionSession]);

  // Enviar sincronización de letras y progreso al teléfono cuando esté conectado
  useEffect(() => {
    if (!companionSession || audioEngineMode !== 'native') {
      return;
    }
    let stopped = false;
    let inFlight = false;
    void setNativeCompanionTapEnabled(true);

    const timer = window.setInterval(() => {
      if (stopped || inFlight) return;
      inFlight = true;
      void fetchNativeCompanionTapChunk()
        .then((chunk) => {
          if (!stopped && chunk && chunk.frames > 0) {
            engineRef.current?.injectNativeCompanionAudio(
              chunk.voiceSamples,
              chunk.musicSamples,
              chunk.sampleRate
            );
          }
        })
        .finally(() => {
          inFlight = false;
        });
    }, 35);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      void setNativeCompanionTapEnabled(false);
    };
  }, [companionSession, audioEngineMode]);

  useEffect(() => {
    if (companionRtcState !== 'connected' || !companionHostRef.current) return;
    const pcDspMs =
      kantokTelemetry.algorithmicLatencyMs +
      (latency.baseLatencyMs ?? 10);
    companionHostRef.current.sendSyncState({
      type: 'sync_state',
      songTitle: rockvoxPkg?.manifest.metadata.title ?? track.title,
      artist: rockvoxPkg?.manifest.metadata.artist ?? '',
      isPlaying: track.isPlaying,
      currentTimeSec: track.currentTimeSec,
      durationSec: track.durationSec,
      activePreset: simplePreset,
      lines: (rockvoxPkg?.lyrics.lines ?? []).map((l) => ({
        id: l.id,
        startSec: l.startSec,
        endSec: l.endSec,
        text: l.text,
      })),
      pcDspMs: Number(pcDspMs.toFixed(1)),
      sentAtMs: Date.now(),
    });
  }, [
    companionRtcState,
    rockvoxPkg,
    track.title,
    track.isPlaying,
    track.currentTimeSec,
    track.durationSec,
    simplePreset,
    kantokTelemetry.algorithmicLatencyMs,
    latency.baseLatencyMs,
  ]);

  const companionLatencyBreakdown = useMemo(
    () =>
      computeLatencyBreakdown({
        pcDspMs: kantokTelemetry.algorithmicLatencyMs + (latency.baseLatencyMs ?? 10),
        webrtcRttMs: companionRttMs,
        jitterBufferMs: companionJbMs,
        jitterMs: companionJitterMs,
        packetsLost: companionPacketsLost,
        headphoneMode: companionHeadphoneMode,
      }),
    [
      kantokTelemetry.algorithmicLatencyMs,
      latency.baseLatencyMs,
      companionRttMs,
      companionJbMs,
      companionJitterMs,
      companionPacketsLost,
      companionHeadphoneMode,
    ]
  );

  // Sincronización de modo karaoke compartido (cola colaborativa, invitados y letras en vivo por QR único)
  useEffect(() => {
    if (!companionSession) {
      setSharedQueue([]);
      setSharedGuests([]);
      return;
    }
    let cancelled = false;
    const pollShared = async () => {
      const st = await fetchHostKaraokeState(
        companionSession.sessionId,
        companionSession.hostSecret
      );
      if (cancelled || !st || !st.sessionActive) return;
      setSharedQueue(st.queue || []);
      setSharedGuests(st.guests || []);

      // Si un invitado eligió "Cantar" estando la PC en pausa/espera, cargar automáticamente la canción
      if (st.pendingPlayRequest && !loadingTrack && !track.isPlaying) {
        const consumed = await hostQueueAction(
          companionSession.sessionId,
          companionSession.hostSecret,
          'consume_play_request'
        );
        const item = consumed?.item;
        if (item && item.packageFolder && !cancelled) {
          void handleLoadLocalDevPilot(item.packageFolder, undefined, true);
        }
      }
    };
    void pollShared();
    const id = window.setInterval(() => void pollShared(), 1500);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [companionSession, loadingTrack, track.isPlaying, handleLoadLocalDevPilot]);

  // Publicar canción activa y letras sincronizadas para todos los invitados conectados mediante QR
  useEffect(() => {
    if (!companionSession) return;
    void syncHostNowPlaying(companionSession.sessionId, companionSession.hostSecret, {
      songId: rockvoxPkg?.manifest.songId ?? null,
      title: rockvoxPkg?.manifest.metadata.title ?? (track.loaded ? track.title : ''),
      artist: rockvoxPkg?.manifest.metadata.artist ?? '',
      isPlaying: track.isPlaying,
      currentTimeSec: track.currentTimeSec,
      durationSec: track.durationSec,
      lines: (rockvoxPkg?.lyrics.lines ?? []).map((l) => ({
        id: l.id,
        startSec: l.startSec,
        endSec: l.endSec,
        text: l.text,
      })),
    });
  }, [
    companionSession,
    rockvoxPkg,
    track.loaded,
    track.title,
    track.isPlaying,
    track.currentTimeSec,
    track.durationSec,
  ]);

  const handlePlayNextSharedQueue = useCallback(async () => {
    if (!companionSession) return;
    const res = await hostQueueAction(
      companionSession.sessionId,
      companionSession.hostSecret,
      'pop'
    );
    if (res?.queue) setSharedQueue(res.queue);
    if (res?.item?.packageFolder) {
      await handleLoadLocalDevPilot(res.item.packageFolder, undefined, true);
    }
  }, [companionSession, handleLoadLocalDevPilot]);

  const handleRemoveSharedQueueItem = useCallback(
    async (queueItemId: string) => {
      if (!companionSession) return;
      const res = await hostQueueAction(
        companionSession.sessionId,
        companionSession.hostSecret,
        'remove',
        queueItemId
      );
      if (res?.queue) setSharedQueue(res.queue);
    },
    [companionSession]
  );

  const handleRevokeSharedGuest = useCallback(
    async (guestId?: string, all = false) => {
      if (!companionSession) return;
      await hostRevokeGuest(
        companionSession.sessionId,
        companionSession.hostSecret,
        guestId,
        all
      );
      const st = await fetchHostKaraokeState(
        companionSession.sessionId,
        companionSession.hostSecret
      );
      if (st?.guests) setSharedGuests(st.guests);
    },
    [companionSession]
  );

  // Autocarga opcional del paquete piloto local SOLO en servidor de desarrollo (?pilot=1)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('pilot') !== '1') return;

    const controller = new AbortController();
    void handleLoadLocalDevPilot(undefined, controller.signal);
    return () => {
      controller.abort();
    };
  }, [handleLoadLocalDevPilot]);

  if (viewMode === 'kantok') {
    return (
      <>
        <KantokKaraokeStage
          locale={locale}
          t={t}
          track={track}
          rockvoxPkg={rockvoxPkg}
          micActive={micActive}
          micVolume={micVolume}
          trackVolume={trackVolume}
          guideVocalEnabled={guideVocalEnabled}
          safety={safety}
          simplePreset={simplePreset}
          activeVoiceProfile={activeVoiceProfile}
          pitchConfig={kantokPitch}
          fxConfig={kantokFx}
          songTransposeSemitones={songTransposeSemitones}
          transposedKeyLabel={transposedKeyLabel}
          activeTransposedChord={activeTransposedChord}
          vocalRange={vocalRange}
          keyRecommendation={keyRecommendation}
          liveInputFreqHz={
            audioEngineMode === 'native'
              ? nativeInputFreqHz
              : pitchFrame?.voiced && pitchFrame.frequency
                ? pitchFrame.frequency
                : null
          }
          loading={loadingTrack}
          prepStage={prepStage}
          errorBanner={errorBanner}
          showLocalDevPilot={Boolean(import.meta.env.DEV)}
          onLocaleChange={setLocale}
          onOpenLab={() => setViewMode('lab')}
          onOpenRemoteMonitor={() => setRemoteMonitorOpen(true)}
          remoteMonitorActive={Boolean(companionSession)}
          sharedQueueCount={sharedQueue.length}
          audioEngineMode={audioEngineMode}
          nativeEngineAvailable={nativeEngineAvailable}
          onAudioEngineModeChange={(mode) => void handleAudioEngineModeChange(mode)}
          onPlay={() => {
            if (audioEngineMode === 'native') {
              void sendNativeTransport('play');
              setTrack((prev) => ({ ...prev, isPlaying: true }));
            } else {
              void engineRef.current?.playTrack();
            }
          }}
          onPause={() => {
            if (audioEngineMode === 'native') {
              void sendNativeTransport('pause');
              setTrack((prev) => ({ ...prev, isPlaying: false }));
            } else {
              engineRef.current?.pauseTrack();
            }
          }}
          onRestart={() => {
            if (audioEngineMode === 'native') {
              void sendNativeTransport('restart');
              setTrack((prev) => ({ ...prev, currentTimeSec: 0 }));
            } else {
              engineRef.current?.seekTrack(0);
            }
          }}
          onSeek={(sec) => {
            if (audioEngineMode === 'native') {
              void sendNativeTransport('seek', sec);
              setTrack((prev) => ({ ...prev, currentTimeSec: sec }));
            } else {
              engineRef.current?.seekTrack(sec);
            }
          }}
          onToggleMicWithAutoAssist={() => void handleToggleMicAutoAssist()}
          onMicVolumeChange={(v) => {
            setMicVolume(v);
            if (audioEngineMode === 'native') {
              void sendNativeParams({ micVolume: v });
            } else {
              engineRef.current?.setMicVolume(v);
            }
          }}
          onTrackVolumeChange={(v) => {
            setTrackVolume(v);
            if (audioEngineMode === 'native') {
              void sendNativeParams({ musicVolume: v });
            } else {
              engineRef.current?.setTrackVolume(v);
            }
          }}
          onSimplePresetChange={handleSimplePresetChange}
          onSelectVoiceProfile={handleSelectVoiceProfile}
          onChangeVoicePitch={handleKantokPitchChange}
          onChangeVoiceFx={handleKantokFxChange}
          onSongTransposeChange={handleSongTransposeChange}
          onSaveVocalRange={handleSaveVocalRange}
          onResetVoiceProfile={() => handleSelectVoiceProfile(activeVoiceProfile)}
          onEnableMicForCalibration={async () => {
            if (!micActive) await handleToggleMicAutoAssist();
          }}
          onToggleGuideVocal={() => {
            const next = !guideVocalEnabled;
            setGuideVocalEnabled(next);
            if (audioEngineMode === 'native') {
              void sendNativeParams({ guideVocalEnabled: next });
            } else {
              engineRef.current?.setGuideVocalEnabled(next);
            }
          }}
          onSelectRockvoxFolder={(files) => {
            if (audioEngineMode === 'native') void handleAudioEngineModeChange('web');
            setActivePackageFolder(null);
            void handleSelectRockvoxDirectory(files);
          }}
          onSelectDemoSong={() => {
            if (audioEngineMode === 'native') void handleAudioEngineModeChange('web');
            setActivePackageFolder(null);
            void handleLoadSyntheticRockvox();
          }}
          onSelectAudioFile={(file) => {
            if (audioEngineMode === 'native') void handleAudioEngineModeChange('web');
            setActivePackageFolder(null);
            void handleUploadFile(file);
          }}
          onSelectLocalDevPilot={(folder, preferRemoteEngine) =>
            void handleLoadLocalDevPilot(folder, undefined, preferRemoteEngine)
          }
          onDismissError={() => setErrorBanner(null)}
        />
        <SharedKaraokeModal
          open={remoteMonitorOpen}
          bridgeAvailable={bridgeAvailable}
          bridgeLanIp={bridgeLanIp}
          session={companionSession}
          rtcState={companionRtcState}
          queue={sharedQueue}
          guests={sharedGuests}
          errorMsg={companionError}
          onClose={() => setRemoteMonitorOpen(false)}
          onCheckBridge={() => void checkBridge()}
          onStartSession={() => void handleStartCompanionSession()}
          onStopSession={() => void handleStopCompanionSession()}
          onPlayNextInQueue={() => void handlePlayNextSharedQueue()}
          onRemoveQueueItem={(id) => void handleRemoveSharedQueueItem(id)}
          onRevokeGuest={(gid, all) => void handleRevokeSharedGuest(gid, all)}
        />
        {false && (
          <RemoteMonitorModal
            open={false}
            bridgeAvailable={bridgeAvailable}
            bridgeLanIp={bridgeLanIp}
            session={companionSession}
            sessionStatus={companionStatus}
            rtcState={companionRtcState}
            pendingClient={companionPendingClient}
            latencyBreakdown={companionLatencyBreakdown}
            errorMsg={companionError}
            onClose={() => setRemoteMonitorOpen(false)}
            onCheckBridge={() => void checkBridge()}
            onStartSession={() => void handleStartCompanionSession()}
            onStopSession={() => void handleStopCompanionSession()}
            onAuthorizeClient={(allow) =>
              void companionHostRef.current?.authorizeClient(allow)
            }
          />
        )}
      </>
    );
  }

  return (
    <div>
      <div className="kantok-lab-banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <KantokLogo size={26} />
          <strong style={{ fontSize: '0.85rem', letterSpacing: '0.06em' }}>
            KANTOK · MODO LABORATORIO TÉCNICO DE DIAGNÓSTICO
          </strong>
        </div>
        <button
          type="button"
          className="k-btn k-btn-amber"
          style={{ padding: '6px 14px', fontSize: '0.8rem' }}
          onClick={() => setViewMode('kantok')}
        >
          {t.backToKantok}
        </button>
      </div>
      <div className="studio-shell">
      <Header
        micActive={micActive}
        calibrationActive={calibration.enabled}
        latency={latency}
        safety={safety}
      />

      {errorBanner && (
        <div className="alert-box alert-danger" role="alert">
          <div style={{ flex: 1 }}>{errorBanner}</div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setErrorBanner(null)}
          >
            Cerrar
          </button>
        </div>
      )}

      <main className="studio-grid">
        {/* Columna izquierda: Afinador + Mezclador + Calibración */}
        <div className="studio-col">
          <PitchTunerPanel
            frame={pitchFrame}
            analysis={noteAnalysis}
            history={history}
            selectedKey={selectedKey}
            selectedScale={selectedScale}
            algorithm={algorithm}
            onAlgorithmChange={handleAlgorithmChange}
          />

          <KantokVoicePanel
            pitchConfig={kantokPitch}
            fxConfig={kantokFx}
            activePreset={activePreset}
            telemetry={kantokTelemetry}
            vocalMatchProfile={vocalMatchProfile}
            monitoringEnabled={safety.monitoringEnabled}
            micActive={micActive}
            micVolume={micVolume}
            trackVolume={trackVolume}
            hasRockvoxMelody={Boolean(rockvoxPkg && rockvoxPkg.melody.notes.length > 0)}
            onSelectPreset={handleSelectKantokPreset}
            onPitchChange={handleKantokPitchChange}
            onFxChange={handleKantokFxChange}
            onMicVolumeChange={(v) => {
              setMicVolume(v);
              engineRef.current?.setMicVolume(v);
            }}
            onTrackVolumeChange={(v) => {
              setTrackVolume(v);
              engineRef.current?.setTrackVolume(v);
            }}
            onEnableMonitoringQuick={() => engineRef.current?.setMonitoringEnabled(true)}
          />

          <MixerDeck
            micActive={micActive}
            micVolume={micVolume}
            trackVolume={trackVolume}
            meters={meters}
            safety={safety}
            onToggleMic={handleToggleMic}
            onMicVolumeChange={(v) => {
              setMicVolume(v);
              engineRef.current?.setMicVolume(v);
            }}
            onTrackVolumeChange={(v) => {
              setTrackVolume(v);
              engineRef.current?.setTrackVolume(v);
            }}
            onToggleMonitoring={() =>
              engineRef.current?.setMonitoringEnabled(!safety.monitoringEnabled)
            }
            onToggleEchoCancellation={handleToggleEchoCancellation}
            onNoiseGateChange={(db) => engineRef.current?.setNoiseGateDb(db)}
            onHighPassChange={(hz) => engineRef.current?.setHighPassHz(hz)}
          />

          <CalibrationLab config={calibration} onChange={handleCalibrationChange} />
        </div>

        {/* Columna derecha: Paquete ROCKVOX + Reproductor + Tonalidad + Latencia + Catálogo */}
        <div className="studio-col">
          <RockvoxKaraokePanel
            pkg={rockvoxPkg}
            currentTimeSec={track.currentTimeSec}
            guideVocalEnabled={guideVocalEnabled}
            guideVocalVolume={guideVocalVolume}
            stemMode={stemMode}
            userNoteAnalysis={noteAnalysis}
            loading={loadingTrack}
            onSelectDirectory={(files) => void handleSelectRockvoxDirectory(files)}
            onLoadSyntheticPackage={() => void handleLoadSyntheticRockvox()}
            onLoadLocalPilot={import.meta.env.DEV ? () => void handleLoadLocalDevPilot() : undefined}
            onToggleGuideVocal={() => {
              const next = !guideVocalEnabled;
              setGuideVocalEnabled(next);
              engineRef.current?.setGuideVocalEnabled(next);
            }}
            onGuideVocalVolumeChange={(v) => {
              setGuideVocalVolume(v);
              engineRef.current?.setGuideVocalVolume(v);
            }}
            onStemModeChange={(mode) => {
              setStemMode(mode);
              void engineRef.current?.setRockvoxStemMode(mode);
            }}
            onLyricsUpdate={(lines: RockvoxLyricsLine[]) => {
              setRockvoxPkg((prev) =>
                prev
                  ? {
                      ...prev,
                      lyrics: { ...prev.lyrics, lines, lineCount: lines.length },
                    }
                  : prev
              );
            }}
          />

          <BackingTrackPlayer
            track={track}
            loadingTrack={loadingTrack}
            onUploadFile={handleUploadFile}
            onLoadSynthetic={handleLoadSynthetic}
            onPlay={() => void engineRef.current?.playTrack()}
            onPause={() => engineRef.current?.pauseTrack()}
            onStop={() => engineRef.current?.stopTrack()}
            onSeek={(t) => engineRef.current?.seekTrack(t)}
          />

          <KeyScaleSelector
            selectedKey={selectedKey}
            selectedScale={selectedScale}
            onKeyChange={setSelectedKey}
            onScaleChange={setSelectedScale}
          />

          <LatencyDiagnostics
            metrics={latency}
            micActive={micActive}
            onMeasureRoundTrip={() => engineRef.current!.measureRoundTripLatency()}
            onRefreshMetrics={() => {
              if (engineRef.current) setLatency(engineRef.current.getLatencyMetrics());
            }}
          />

          {catalogTracks.length > 0 && (
            <CatalogPreview
              tracks={catalogTracks}
              onSelectTrack={(t) => void handleSelectCatalogTrack(t)}
            />
          )}
        </div>
      </main>

      <footer className="footer-note">
        KANTOK · Laboratorio Técnico Interno (Motores DSP Fases I–II preservados) · Procesamiento
        100% local en navegador · https://kantok.app
      </footer>
      </div>
    </div>
  );
}
