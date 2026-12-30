//! Estado compartido lock-free entre el puente HTTP local (127.0.0.1:47893) y el callback RT.
//!
//! Cero mutex en el hilo de audio: parámetros, telemetría, calibración loopback y el tap
//! hacia Remote Companion se intercambian mediante operaciones atómicas lock-free.

use std::cell::UnsafeCell;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use crate::dsp::feedback_guard::FeedbackGuard;
use crate::dsp::loopback::{LoopbackCalibrator, LoopbackMeasurement, CAPTURE_LEN};
use crate::dsp::playback::{LockFreeSongMailbox, SongAudioData};
use crate::dsp::psola::{KantokPsolaEngine, PitchConfig, PitchMode, ScaleId};
use crate::dsp::transpose::StereoMusicTransposer;
use crate::dsp::vocal_match::{VocalMatchConfig, VocalMatchDsp};

const COMPANION_RING_CAP: usize = 32768; // ~341 ms estéreo intercalado (voz_proc, inst_mono)
const COMPANION_RING_MASK: usize = COMPANION_RING_CAP - 1;

/// Ring buffer SPSC lock-free preasignado para enviar el audio procesado por el motor Native
/// (canal L = voz procesada post-PSOLA/VocalMatch/FeedbackGuard, canal R = instrumental + guía)
/// hacia el puente WebRTC de KANTOK Remote Companion sin sumar 0.00 ms a la salida ASIO/hardware.
pub struct CompanionTapRing {
    buf: [UnsafeCell<f32>; COMPANION_RING_CAP],
    write_idx: AtomicUsize,
    read_idx: AtomicUsize,
}

unsafe impl Sync for CompanionTapRing {}
unsafe impl Send for CompanionTapRing {}

impl CompanionTapRing {
    pub fn new() -> Self {
        Self {
            buf: std::array::from_fn(|_| UnsafeCell::new(0.0)),
            write_idx: AtomicUsize::new(0),
            read_idx: AtomicUsize::new(0),
        }
    }

    /// Llamado SOLO desde el callback RT (cero asignaciones, cero bloqueos).
    #[inline]
    pub fn push_pair_rt(&self, voice_proc: f32, music_mono: f32) {
        let w = self.write_idx.load(Ordering::Relaxed);
        let r = self.read_idx.load(Ordering::Acquire);
        if w.wrapping_sub(r) >= COMPANION_RING_CAP - 2 {
            self.read_idx.store(r.wrapping_add(2), Ordering::Release);
        }
        unsafe {
            *self.buf[w & COMPANION_RING_MASK].get() = voice_proc;
            *self.buf[(w.wrapping_add(1)) & COMPANION_RING_MASK].get() = music_mono;
        }
        self.write_idx.store(w.wrapping_add(2), Ordering::Release);
    }

    /// Llamado SOLO desde el hilo HTTP/Companion (fuera de RT): extrae hasta `max_pairs` pares (L=voz, R=música).
    pub fn drain_interleaved(&self, max_pairs: usize) -> Vec<f32> {
        let mut r = self.read_idx.load(Ordering::Relaxed);
        let w = self.write_idx.load(Ordering::Acquire);
        let avail_floats = w.wrapping_sub(r) & !1usize; // siempre par
        let take_floats = avail_floats.min(max_pairs * 2);
        let mut out = Vec::with_capacity(take_floats);
        for _ in 0..take_floats {
            let v = unsafe { *self.buf[r & COMPANION_RING_MASK].get() };
            out.push(v);
            r = r.wrapping_add(1);
        }
        self.read_idx.store(r, Ordering::Release);
        out
    }

    pub fn clear(&self) {
        let w = self.write_idx.load(Ordering::Acquire);
        self.read_idx.store(w, Ordering::Release);
    }
}

/// Snapshot lock-free del buffer de captura loopback (copiado 1 vez al terminar el chirp de 500 ms).
pub struct LoopbackCaptureBox {
    pub data: [UnsafeCell<f32>; CAPTURE_LEN],
}
unsafe impl Sync for LoopbackCaptureBox {}
unsafe impl Send for LoopbackCaptureBox {}

impl LoopbackCaptureBox {
    pub fn new() -> Self {
        Self {
            data: std::array::from_fn(|_| UnsafeCell::new(0.0)),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativePreset {
    Natural = 0,
    Studio = 1,
    Live = 2,
    HardTune = 3,
    SmartVoice = 4,
    Rock = 5,
    DeepVoice = 6,
    BrightVoice = 7,
}

impl NativePreset {
    pub fn from_str(s: &str) -> Self {
        match s.to_lowercase().as_str() {
            "natural" => Self::Natural,
            "studio" | "rock_studio" => Self::Studio,
            "live" => Self::Live,
            "hard_tune" | "hardtune" | "intensa" | "intense" => Self::HardTune,
            "rock" => Self::Rock,
            "deep_voice" | "deepvoice" | "deep" => Self::DeepVoice,
            "bright_voice" | "brightvoice" | "bright" => Self::BrightVoice,
            "smart_voice" | "smartvoice" | "smart" => Self::SmartVoice,
            _ => Self::SmartVoice,
        }
    }

    pub fn from_u32(v: u32) -> Self {
        match v {
            0 => Self::Natural,
            1 => Self::Studio,
            2 => Self::Live,
            3 => Self::HardTune,
            5 => Self::Rock,
            6 => Self::DeepVoice,
            7 => Self::BrightVoice,
            _ => Self::SmartVoice,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Natural => "natural",
            Self::Studio => "studio",
            Self::Live => "live",
            Self::HardTune => "hard_tune",
            Self::SmartVoice => "smart_voice",
            Self::Rock => "rock",
            Self::DeepVoice => "deep_voice",
            Self::BrightVoice => "bright_voice",
        }
    }

    pub fn pitch_config(&self, key_semitone: i32, is_major: bool) -> PitchConfig {
        let scale = if is_major {
            ScaleId::Major
        } else {
            ScaleId::Minor
        };
        match self {
            Self::SmartVoice => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 78.0,
                retune_speed_ms: 32.0,
                naturalness: 44.0,
                octave_adapt: true,
                formant_preserve: true,
                voice_pitch_shift_semitones: 0.0,
                formant_shift_semitones: 0.0,
                noise_gate_db: -50.0,
                live_mode: true,
            },
            Self::Natural => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 48.0,
                retune_speed_ms: 95.0,
                naturalness: 78.0,
                octave_adapt: true,
                formant_preserve: true,
                voice_pitch_shift_semitones: 0.0,
                formant_shift_semitones: 0.0,
                noise_gate_db: -50.0,
                live_mode: true,
            },
            Self::Rock => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 74.0,
                retune_speed_ms: 38.0,
                naturalness: 48.0,
                octave_adapt: true,
                formant_preserve: true,
                voice_pitch_shift_semitones: 0.0,
                formant_shift_semitones: -0.5,
                noise_gate_db: -50.0,
                live_mode: true,
            },
            Self::DeepVoice => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 76.0,
                retune_speed_ms: 36.0,
                naturalness: 46.0,
                octave_adapt: true,
                formant_preserve: true,
                voice_pitch_shift_semitones: 0.0,
                formant_shift_semitones: -3.2,
                noise_gate_db: -50.0,
                live_mode: true,
            },
            Self::BrightVoice => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 78.0,
                retune_speed_ms: 30.0,
                naturalness: 42.0,
                octave_adapt: true,
                formant_preserve: true,
                voice_pitch_shift_semitones: 0.0,
                formant_shift_semitones: 2.4,
                noise_gate_db: -50.0,
                live_mode: true,
            },
            Self::Studio => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 82.0,
                retune_speed_ms: 40.0,
                naturalness: 50.0,
                octave_adapt: true,
                formant_preserve: true,
                voice_pitch_shift_semitones: 0.0,
                formant_shift_semitones: 0.0,
                noise_gate_db: -50.0,
                live_mode: true,
            },
            Self::HardTune => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 100.0,
                retune_speed_ms: 12.0,
                naturalness: 6.0,
                octave_adapt: true,
                formant_preserve: true,
                voice_pitch_shift_semitones: 0.0,
                formant_shift_semitones: 0.0,
                noise_gate_db: -50.0,
                live_mode: true,
            },
            Self::Live => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 70.0,
                retune_speed_ms: 34.0,
                naturalness: 55.0,
                octave_adapt: true,
                formant_preserve: true,
                voice_pitch_shift_semitones: 0.0,
                formant_shift_semitones: 0.0,
                noise_gate_db: -50.0,
                live_mode: true,
            },
        }
    }

    pub fn vocal_match_config(&self) -> VocalMatchConfig {
        match self {
            Self::SmartVoice => VocalMatchConfig {
                enabled: true,
                intensity: 80.0,
                compression_amount: 55.0,
                reverb_amount: 24.0,
                saturation_amount: 18.0,
                doubler_amount: 12.0,
                depth: 5.0,
                brightness: 10.0,
                live_mode: true,
            },
            Self::Natural => VocalMatchConfig {
                enabled: true,
                intensity: 45.0,
                compression_amount: 30.0,
                reverb_amount: 16.0,
                saturation_amount: 0.0,
                doubler_amount: 0.0,
                depth: 0.0,
                brightness: 5.0,
                live_mode: true,
            },
            Self::Rock => VocalMatchConfig {
                enabled: true,
                intensity: 85.0,
                compression_amount: 72.0,
                reverb_amount: 26.0,
                saturation_amount: 48.0,
                doubler_amount: 28.0,
                depth: 22.0,
                brightness: 30.0,
                live_mode: true,
            },
            Self::DeepVoice => VocalMatchConfig {
                enabled: true,
                intensity: 65.0,
                compression_amount: 62.0,
                reverb_amount: 22.0,
                saturation_amount: 28.0,
                doubler_amount: 18.0,
                depth: 65.0,
                brightness: -20.0,
                live_mode: true,
            },
            Self::BrightVoice => VocalMatchConfig {
                enabled: true,
                intensity: 70.0,
                compression_amount: 58.0,
                reverb_amount: 28.0,
                saturation_amount: 15.0,
                doubler_amount: 24.0,
                depth: -22.0,
                brightness: 68.0,
                live_mode: true,
            },
            Self::Studio => VocalMatchConfig {
                enabled: true,
                intensity: 88.0,
                compression_amount: 68.0,
                reverb_amount: 32.0,
                saturation_amount: 24.0,
                doubler_amount: 32.0,
                depth: 12.0,
                brightness: 22.0,
                live_mode: true,
            },
            Self::HardTune => VocalMatchConfig {
                enabled: true,
                intensity: 75.0,
                compression_amount: 78.0,
                reverb_amount: 26.0,
                saturation_amount: 22.0,
                doubler_amount: 38.0,
                depth: 10.0,
                brightness: 35.0,
                live_mode: true,
            },
            Self::Live => VocalMatchConfig {
                enabled: true,
                intensity: 65.0,
                compression_amount: 48.0,
                reverb_amount: 8.0,
                saturation_amount: 12.0,
                doubler_amount: 0.0,
                depth: 8.0,
                brightness: 18.0,
                live_mode: true,
            },
        }
    }
}

#[inline]
pub fn pack_f32(v: f32) -> u32 {
    v.to_bits()
}
#[inline]
pub fn unpack_f32(v: u32) -> f32 {
    f32::from_bits(v)
}

pub struct SharedEngineState {
    // Controles atómicos
    pub playing: AtomicBool,
    pub mic_enabled: AtomicBool,
    pub guide_vocal_enabled: AtomicBool,
    pub panic_mute: AtomicBool,
    pub reset_feedback_mute: AtomicBool,
    pub companion_tap_enabled: AtomicBool,
    pub preset_id: AtomicU32,
    pub mic_volume_bits: AtomicU32,
    pub music_volume_bits: AtomicU32,
    pub guide_volume_bits: AtomicU32,
    pub song_transpose_semitones: AtomicI32,
    pub voice_pitch_shift_bits: AtomicU32,
    pub formant_shift_bits: AtomicU32,
    pub pitch_intensity_bits: AtomicU32,
    pub retune_speed_ms_bits: AtomicU32,
    pub naturalness_bits: AtomicU32,
    pub depth_bits: AtomicU32,
    pub brightness_bits: AtomicU32,
    pub reverb_amount_bits: AtomicU32,
    pub compression_amount_bits: AtomicU32,
    pub saturation_amount_bits: AtomicU32,
    pub doubler_amount_bits: AtomicU32,
    pub voice_params_dirty: AtomicBool,
    pub seek_pending: AtomicBool,
    pub seek_target_frame: AtomicU64,
    pub calibrate_request: AtomicBool,
    pub loopback_completed: AtomicBool,

    // Configuración activa del driver (ASIO vs WASAPI — transparencia total)
    pub sample_rate: AtomicU32,
    pub buffer_size: AtomicU32,
    pub asio_active: AtomicBool,
    pub device_disconnected: AtomicBool,
    pub stream_running: AtomicBool,

    // Telemetría atómica RT
    pub playhead_frame: AtomicU64,
    pub total_frames: AtomicU64,
    pub callback_cpu_pct_x100: AtomicU32,
    pub callback_time_us: AtomicU32,
    pub max_callback_us: AtomicU32,
    pub xrun_count: AtomicU64,
    pub callbacks_total: AtomicU64,
    pub feedback_detected: AtomicBool,
    pub feedback_auto_muted: AtomicBool,
    pub feedback_auto_mute_count: AtomicU32,
    pub feedback_peak_hz_bits: AtomicU32,
    pub clipping_mic: AtomicBool,
    pub limiter_reduction_db_bits: AtomicU32,
    pub algo_latency_ms_bits: AtomicU32,
    pub voiced: AtomicBool,
    pub input_freq_hz_bits: AtomicU32,
    pub applied_cents_bits: AtomicU32,

    // Canales lock-free
    pub song_mailbox: LockFreeSongMailbox,
    pub companion_tap: CompanionTapRing,
    pub loopback_box: LoopbackCaptureBox,

    // Metadatos no-RT (NUNCA bloqueados desde el callback de audio)
    pub meta: Mutex<ControlMetadata>,
}

#[derive(Debug, Clone)]
pub struct ControlMetadata {
    pub backend_type: String, // "asio" | "wasapi_shared" | "initializing"
    pub driver_mode: String,
    pub output_device: String,
    pub input_device: String,
    pub asio_driver_name: Option<String>,
    pub asio_fallback_reason: Option<String>,
    pub asio_input_latency_frames: Option<i32>,
    pub asio_output_latency_frames: Option<i32>,
    pub active_song_id: Option<String>,
    pub active_package_folder: Option<String>,
    pub last_loopback: Option<LoopbackMeasurement>,
    pub reported_driver_latency_ms: f64,
    pub recommended_stable_buffer: u32,
}

impl SharedEngineState {
    pub fn new(sample_rate: u32, buffer_size: u32) -> Arc<Self> {
        Arc::new(Self {
            playing: AtomicBool::new(false),
            mic_enabled: AtomicBool::new(false),
            guide_vocal_enabled: AtomicBool::new(false),
            panic_mute: AtomicBool::new(false),
            reset_feedback_mute: AtomicBool::new(false),
            companion_tap_enabled: AtomicBool::new(false),
            preset_id: AtomicU32::new(NativePreset::SmartVoice as u32),
            mic_volume_bits: AtomicU32::new(pack_f32(0.85)),
            music_volume_bits: AtomicU32::new(pack_f32(0.65)),
            guide_volume_bits: AtomicU32::new(pack_f32(0.60)),
            song_transpose_semitones: AtomicI32::new(0),
            voice_pitch_shift_bits: AtomicU32::new(pack_f32(0.0)),
            formant_shift_bits: AtomicU32::new(pack_f32(0.0)),
            pitch_intensity_bits: AtomicU32::new(pack_f32(78.0)),
            retune_speed_ms_bits: AtomicU32::new(pack_f32(32.0)),
            naturalness_bits: AtomicU32::new(pack_f32(44.0)),
            depth_bits: AtomicU32::new(pack_f32(5.0)),
            brightness_bits: AtomicU32::new(pack_f32(10.0)),
            reverb_amount_bits: AtomicU32::new(pack_f32(24.0)),
            compression_amount_bits: AtomicU32::new(pack_f32(55.0)),
            saturation_amount_bits: AtomicU32::new(pack_f32(18.0)),
            doubler_amount_bits: AtomicU32::new(pack_f32(12.0)),
            voice_params_dirty: AtomicBool::new(false),
            seek_pending: AtomicBool::new(false),
            seek_target_frame: AtomicU64::new(0),
            calibrate_request: AtomicBool::new(false),
            loopback_completed: AtomicBool::new(false),
            sample_rate: AtomicU32::new(sample_rate),
            buffer_size: AtomicU32::new(buffer_size),
            asio_active: AtomicBool::new(false),
            device_disconnected: AtomicBool::new(false),
            stream_running: AtomicBool::new(false),
            playhead_frame: AtomicU64::new(0),
            total_frames: AtomicU64::new(0),
            callback_cpu_pct_x100: AtomicU32::new(0),
            callback_time_us: AtomicU32::new(0),
            max_callback_us: AtomicU32::new(0),
            xrun_count: AtomicU64::new(0),
            callbacks_total: AtomicU64::new(0),
            feedback_detected: AtomicBool::new(false),
            feedback_auto_muted: AtomicBool::new(false),
            feedback_auto_mute_count: AtomicU32::new(0),
            feedback_peak_hz_bits: AtomicU32::new(pack_f32(0.0)),
            clipping_mic: AtomicBool::new(false),
            limiter_reduction_db_bits: AtomicU32::new(pack_f32(0.0)),
            algo_latency_ms_bits: AtomicU32::new(pack_f32(13.33)),
            voiced: AtomicBool::new(false),
            input_freq_hz_bits: AtomicU32::new(pack_f32(0.0)),
            applied_cents_bits: AtomicU32::new(pack_f32(0.0)),
            song_mailbox: LockFreeSongMailbox::new(),
            companion_tap: CompanionTapRing::new(),
            loopback_box: LoopbackCaptureBox::new(),
            meta: Mutex::new(ControlMetadata {
                backend_type: "initializing".into(),
                driver_mode: "initializing".into(),
                output_device: "none".into(),
                input_device: "none".into(),
                asio_driver_name: None,
                asio_fallback_reason: None,
                asio_input_latency_frames: None,
                asio_output_latency_frames: None,
                active_song_id: None,
                active_package_folder: None,
                last_loopback: None,
                reported_driver_latency_ms: 0.0,
                recommended_stable_buffer: 64,
            }),
        })
    }
}

impl SharedEngineState {
    pub fn apply_preset_atomics(&self, preset: NativePreset) {
        let pc = preset.pitch_config(4, false);
        let vc = preset.vocal_match_config();
        self.preset_id.store(preset as u32, Ordering::Release);
        self.voice_pitch_shift_bits
            .store(pack_f32(pc.voice_pitch_shift_semitones), Ordering::Relaxed);
        self.formant_shift_bits
            .store(pack_f32(pc.formant_shift_semitones), Ordering::Relaxed);
        self.pitch_intensity_bits
            .store(pack_f32(pc.intensity), Ordering::Relaxed);
        self.retune_speed_ms_bits
            .store(pack_f32(pc.retune_speed_ms), Ordering::Relaxed);
        self.naturalness_bits
            .store(pack_f32(pc.naturalness), Ordering::Relaxed);
        self.depth_bits.store(pack_f32(vc.depth), Ordering::Relaxed);
        self.brightness_bits
            .store(pack_f32(vc.brightness), Ordering::Relaxed);
        self.reverb_amount_bits
            .store(pack_f32(vc.reverb_amount), Ordering::Relaxed);
        self.compression_amount_bits
            .store(pack_f32(vc.compression_amount), Ordering::Relaxed);
        self.saturation_amount_bits
            .store(pack_f32(vc.saturation_amount), Ordering::Relaxed);
        self.doubler_amount_bits
            .store(pack_f32(vc.doubler_amount), Ordering::Relaxed);
        self.voice_params_dirty.store(true, Ordering::Release);
    }
}

pub struct RealtimeAudioProcessor {
    state: Arc<SharedEngineState>,
    sample_rate: u32,
    psola: KantokPsolaEngine,
    vocal_match: VocalMatchDsp,
    music_transposer: StereoMusicTransposer,
    feedback_guard: FeedbackGuard,
    loopback: LoopbackCalibrator,

    current_song: *mut SongAudioData,
    playhead: u64,
    active_preset: NativePreset,
    active_transpose: i32,
    key_semitone: i32,
    is_major: bool,

    mic_mono_buf: [f32; 2048],
    psola_out_buf: [f32; 2048],

    smooth_mic_gain: f32,
    smooth_music_gain: f32,
    smooth_guide_gain: f32,
    dc_prev_in: f32,
    dc_prev_out: f32,
}

unsafe impl Send for RealtimeAudioProcessor {}

impl RealtimeAudioProcessor {
    pub fn new(state: Arc<SharedEngineState>, sample_rate: u32) -> Self {
        let sr_f = sample_rate as f32;
        let preset = NativePreset::from_u32(state.preset_id.load(Ordering::Relaxed));
        let psola = KantokPsolaEngine::new(sr_f, preset.pitch_config(4, false));
        let mut vocal_match = VocalMatchDsp::new(sr_f);
        vocal_match.update_config(preset.vocal_match_config());

        Self {
            state,
            sample_rate,
            psola,
            vocal_match,
            music_transposer: StereoMusicTransposer::new(),
            feedback_guard: FeedbackGuard::new(sr_f),
            loopback: LoopbackCalibrator::new(sr_f),
            current_song: std::ptr::null_mut(),
            playhead: 0,
            active_preset: preset,
            active_transpose: 0,
            key_semitone: 4,
            is_major: false,
            mic_mono_buf: [0.0; 2048],
            psola_out_buf: [0.0; 2048],
            smooth_mic_gain: 0.0,
            smooth_music_gain: 0.65,
            smooth_guide_gain: 0.0,
            dc_prev_in: 0.0,
            dc_prev_out: 0.0,
        }
    }

    pub fn analyze_loopback_offline(&self) -> LoopbackMeasurement {
        self.loopback.analyze(self.sample_rate)
    }

    fn sync_dsp_from_atomics(&mut self) {
        let tr = self
            .state
            .song_transpose_semitones
            .load(Ordering::Relaxed)
            .clamp(-12, 12);
        if tr != self.active_transpose {
            self.active_transpose = tr;
            self.music_transposer.set_semitones(tr);
        }
        let eff_key = (self.key_semitone + tr).rem_euclid(12);
        let mut pc = self.active_preset.pitch_config(eff_key, self.is_major);
        pc.voice_pitch_shift_semitones =
            unpack_f32(self.state.voice_pitch_shift_bits.load(Ordering::Relaxed)).clamp(-12.0, 12.0);
        pc.formant_shift_semitones =
            unpack_f32(self.state.formant_shift_bits.load(Ordering::Relaxed)).clamp(-6.0, 6.0);
        pc.intensity =
            unpack_f32(self.state.pitch_intensity_bits.load(Ordering::Relaxed)).clamp(0.0, 100.0);
        pc.retune_speed_ms =
            unpack_f32(self.state.retune_speed_ms_bits.load(Ordering::Relaxed)).clamp(10.0, 200.0);
        pc.naturalness =
            unpack_f32(self.state.naturalness_bits.load(Ordering::Relaxed)).clamp(0.0, 100.0);
        self.psola.update_config(pc);

        let mut vc = self.active_preset.vocal_match_config();
        vc.depth = unpack_f32(self.state.depth_bits.load(Ordering::Relaxed)).clamp(-100.0, 100.0);
        vc.brightness =
            unpack_f32(self.state.brightness_bits.load(Ordering::Relaxed)).clamp(-100.0, 100.0);
        vc.reverb_amount =
            unpack_f32(self.state.reverb_amount_bits.load(Ordering::Relaxed)).clamp(0.0, 100.0);
        vc.compression_amount = unpack_f32(
            self.state.compression_amount_bits.load(Ordering::Relaxed),
        )
        .clamp(0.0, 100.0);
        vc.saturation_amount = unpack_f32(
            self.state.saturation_amount_bits.load(Ordering::Relaxed),
        )
        .clamp(0.0, 100.0);
        vc.doubler_amount =
            unpack_f32(self.state.doubler_amount_bits.load(Ordering::Relaxed)).clamp(0.0, 100.0);
        self.vocal_match.update_config(vc);
    }

    /// Callback de tiempo real puro: CERO heap allocations, CERO mutex, CERO I/O de disco.
    pub fn process_rt(&mut self, mic_in: &[f32], out_l: &mut [f32], out_r: &mut [f32]) {
        let t_start = std::time::Instant::now();
        let frames = out_l.len().min(out_r.len()).min(2048);
        if frames == 0 {
            return;
        }

        let mut need_sync = false;
        if self.state.song_mailbox.take_pending_rt(&mut self.current_song) {
            self.playhead = 0;
            self.music_transposer.reset();
            if !self.current_song.is_null() {
                let song = unsafe { &*self.current_song };
                self.key_semitone = song.key_semitone;
                self.is_major = song.is_major;
                self.vocal_match.set_targets(song.vocal_match_targets);
                self.state
                    .total_frames
                    .store(song.total_frames, Ordering::Relaxed);
                need_sync = true;
            } else {
                self.state.total_frames.store(0, Ordering::Relaxed);
            }
        }

        let req_preset = NativePreset::from_u32(self.state.preset_id.load(Ordering::Relaxed));
        if req_preset != self.active_preset {
            self.active_preset = req_preset;
            need_sync = true;
        }

        let req_tr = self
            .state
            .song_transpose_semitones
            .load(Ordering::Relaxed)
            .clamp(-12, 12);
        if req_tr != self.active_transpose || self.state.voice_params_dirty.swap(false, Ordering::AcqRel) {
            need_sync = true;
        }
        if need_sync {
            self.sync_dsp_from_atomics();
        }

        if self.state.reset_feedback_mute.swap(false, Ordering::AcqRel) {
            self.feedback_guard.reset_mute();
        }

        if self.state.seek_pending.swap(false, Ordering::AcqRel) {
            let target = self.state.seek_target_frame.load(Ordering::Relaxed);
            let max_f = self.state.total_frames.load(Ordering::Relaxed);
            self.playhead = target.min(max_f);
        }

        if self.state.calibrate_request.swap(false, Ordering::AcqRel) {
            self.loopback.trigger();
            self.state.loopback_completed.store(false, Ordering::Release);
        }

        // Modo calibración física segura de loopback (aísla pulso chirp -12 dBFS sin monitoreo de voz)
        if self.loopback.is_active() {
            for i in 0..frames {
                let m = mic_in.get(i).copied().unwrap_or(0.0);
                let chirp_out = self.loopback.step_rt(m);
                out_l[i] = chirp_out;
                out_r[i] = chirp_out;
            }
            if self.loopback.is_done() {
                // Copiar captura preasignada hacia caja lock-free para análisis en hilo HTTP
                let cap = self.loopback.capture_slice();
                for (i, &v) in cap.iter().enumerate() {
                    unsafe {
                        *self.state.loopback_box.data[i].get() = v;
                    }
                }
                self.state.loopback_completed.store(true, Ordering::Release);
            }
            return;
        }

        let panic_muted = self.state.panic_mute.load(Ordering::Relaxed);
        let mic_on = self.state.mic_enabled.load(Ordering::Relaxed) && !panic_muted;
        let playing = self.state.playing.load(Ordering::Relaxed) && !panic_muted;
        let guide_on = self.state.guide_vocal_enabled.load(Ordering::Relaxed) && playing;
        let tap_companion = self.state.companion_tap_enabled.load(Ordering::Relaxed);

        let target_mic_gain = if mic_on {
            unpack_f32(self.state.mic_volume_bits.load(Ordering::Relaxed)).clamp(0.0, 1.35)
        } else {
            0.0
        };
        let target_music_gain = if playing {
            unpack_f32(self.state.music_volume_bits.load(Ordering::Relaxed)).clamp(0.0, 1.35)
        } else {
            0.0
        };
        let target_guide_gain = if guide_on {
            unpack_f32(self.state.guide_volume_bits.load(Ordering::Relaxed)).clamp(0.0, 1.2)
        } else {
            0.0
        };

        if !self.current_song.is_null() && playing {
            let song = unsafe { &*self.current_song };
            if let Some((midi, conf)) = song.find_melody_at(self.playhead) {
                // Transponer la melodía de referencia coherentemente con la tonalidad de la canción
                self.psola
                    .set_melody_hint(Some(midi + self.active_transpose as f32), conf);
            } else {
                self.psola.set_melody_hint(None, 0.0);
            }
        } else {
            self.psola.set_melody_hint(None, 0.0);
        }

        // 5. Bloqueo DC + FeedbackGuard adaptativo en línea (notches dinámicos + ducking suave + autorrecuperación)
        // NUNCA silencia persistentemente notas vocales sostenidas
        for i in 0..frames {
            let raw = if mic_on {
                mic_in.get(i).copied().unwrap_or(0.0)
            } else {
                0.0
            };
            let dc_clean = raw - self.dc_prev_in + 0.995 * self.dc_prev_out;
            self.dc_prev_in = raw;
            self.dc_prev_out = dc_clean;
            self.mic_mono_buf[i] = if mic_on {
                self.feedback_guard.process_sample(dc_clean)
            } else {
                0.0
            };
        }

        if mic_on {
            self.psola
                .process_block(&self.mic_mono_buf[..frames], &mut self.psola_out_buf[..frames]);
        } else {
            for i in 0..frames {
                self.psola_out_buf[i] = 0.0;
            }
        }

        let ramp = 1.0 / (self.sample_rate as f32 * 0.010);
        for i in 0..frames {
            self.smooth_mic_gain += (target_mic_gain - self.smooth_mic_gain) * ramp * 8.0;
            self.smooth_music_gain += (target_music_gain - self.smooth_music_gain) * ramp * 8.0;
            self.smooth_guide_gain += (target_guide_gain - self.smooth_guide_gain) * ramp * 8.0;

            let voice_proc = if self.smooth_mic_gain > 1e-4 {
                self.vocal_match.process_sample(self.psola_out_buf[i]) * self.smooth_mic_gain
            } else {
                0.0
            };

            let (mut inst_l, mut inst_r) = (0.0f32, 0.0f32);
            if !self.current_song.is_null() && playing {
                let song = unsafe { &*self.current_song };
                let f_idx = self.playhead as usize;
                if f_idx < song.total_frames as usize {
                    let s_idx = f_idx * 2;
                    inst_l = song.instrumental_stereo[s_idx] * self.smooth_music_gain;
                    inst_r = song.instrumental_stereo[s_idx + 1] * self.smooth_music_gain;

                    if self.smooth_guide_gain > 1e-4 {
                        if let Some(ref guide) = song.guide_vocal_stereo {
                            if s_idx + 1 < guide.len() {
                                inst_l += guide[s_idx] * self.smooth_guide_gain;
                                inst_r += guide[s_idx + 1] * self.smooth_guide_gain;
                            }
                        }
                    }
                    // Transposición musical en tiempo real manteniendo tempo, duración y letras 1:1
                    let (tr_l, tr_r) = self.music_transposer.process_stereo(inst_l, inst_r);
                    inst_l = tr_l;
                    inst_r = tr_r;
                    self.playhead += 1;
                } else {
                    self.state.playing.store(false, Ordering::Relaxed);
                }
            }

            if tap_companion && !panic_muted {
                let inst_mono = 0.5 * (inst_l + inst_r);
                self.state
                    .companion_tap
                    .push_pair_rt(voice_proc.clamp(-0.95, 0.95), inst_mono.clamp(-0.95, 0.95));
            }

            if panic_muted {
                out_l[i] = 0.0;
                out_r[i] = 0.0;
            } else {
                out_l[i] = VocalMatchDsp::soft_limit(inst_l + voice_proc).clamp(-0.95, 0.95);
                out_r[i] = VocalMatchDsp::soft_limit(inst_r + voice_proc).clamp(-0.95, 0.95);
            }
        }

        self.state.playhead_frame.store(self.playhead, Ordering::Relaxed);
        let tel = self.psola.telemetry();
        self.state.voiced.store(tel.voiced, Ordering::Relaxed);
        self.state
            .input_freq_hz_bits
            .store(pack_f32(tel.input_freq_hz), Ordering::Relaxed);
        self.state
            .applied_cents_bits
            .store(pack_f32(tel.applied_cents), Ordering::Relaxed);
        self.state
            .algo_latency_ms_bits
            .store(pack_f32(tel.algorithmic_latency_ms), Ordering::Relaxed);
        self.state.limiter_reduction_db_bits.store(
            pack_f32(self.vocal_match.limiter_reduction_db()),
            Ordering::Relaxed,
        );

        let fg = self.feedback_guard.status;
        self.state
            .feedback_detected
            .store(fg.feedback_detected, Ordering::Relaxed);
        self.state
            .feedback_auto_muted
            .store(fg.auto_muted, Ordering::Relaxed);
        self.state
            .feedback_auto_mute_count
            .store(fg.auto_mute_count, Ordering::Relaxed);
        self.state
            .feedback_peak_hz_bits
            .store(pack_f32(fg.peak_freq_hz), Ordering::Relaxed);
        self.state
            .clipping_mic
            .store(fg.clipping_mic, Ordering::Relaxed);

        let elapsed_us = t_start.elapsed().as_micros() as u32;
        let budget_us = ((frames as f64 / self.sample_rate as f64) * 1_000_000.0).max(1.0);
        let cpu_pct = ((elapsed_us as f64 / budget_us) * 100.0).min(999.0);
        self.state.callback_time_us.store(elapsed_us, Ordering::Relaxed);
        let prev_max = self.state.max_callback_us.load(Ordering::Relaxed);
        if elapsed_us > prev_max {
            self.state.max_callback_us.store(elapsed_us, Ordering::Relaxed);
        }
        self.state
            .callback_cpu_pct_x100
            .store((cpu_pct * 100.0) as u32, Ordering::Relaxed);
        self.state.callbacks_total.fetch_add(1, Ordering::Relaxed);
        if (elapsed_us as f64) > budget_us {
            self.state.xrun_count.fetch_add(1, Ordering::Relaxed);
        }
    }
}

impl Drop for RealtimeAudioProcessor {
    fn drop(&mut self) {
        if !self.current_song.is_null() {
            unsafe {
                drop(Box::from_raw(self.current_song));
            }
            self.current_song = std::ptr::null_mut();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn companion_tap_receives_processed_voice_and_music_lock_free() {
        let state = SharedEngineState::new(48000, 64);
        state.mic_enabled.store(true, Ordering::Relaxed);
        state.companion_tap_enabled.store(true, Ordering::Relaxed);
        state.mic_volume_bits.store(pack_f32(0.8), Ordering::Relaxed);

        let mut proc = RealtimeAudioProcessor::new(Arc::clone(&state), 48000);
        let mut mic = [0.0f32; 64];
        let mut out_l = [0.0f32; 64];
        let mut out_r = [0.0f32; 64];
        for block in 0..40 {
            for i in 0..64 {
                let t = ((block * 64 + i) as f32) / 48000.0;
                mic[i] = 0.35 * (2.0 * std::f32::consts::PI * 220.0 * t).sin();
            }
            proc.process_rt(&mic, &mut out_l, &mut out_r);
        }
        let drained = state.companion_tap.drain_interleaved(4096);
        assert!(drained.len() >= 128, "Companion tap must deliver audio pairs");
        let max_voice = drained
            .iter()
            .step_by(2)
            .map(|v| v.abs())
            .fold(0.0f32, f32::max);
        assert!(
            max_voice > 0.05,
            "Companion tap voice channel must contain real processed signal (max={max_voice})"
        );
    }
}
