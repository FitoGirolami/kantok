//! Estado compartido lock-free entre el puente HTTP local (127.0.0.1:47893) y el callback RT.
//!
//! Cero mutex en el hilo de audio: todos los parámetros y telemetría se intercambian mediante
//! operaciones atómicas `Relaxed`/`Acquire`/`Release`.

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use crate::dsp::feedback_guard::FeedbackGuard;
use crate::dsp::loopback::{LoopbackCalibrator, LoopbackMeasurement};
use crate::dsp::playback::{LockFreeSongMailbox, SongAudioData};
use crate::dsp::psola::{KantokPsolaEngine, PitchConfig, PitchMode, ScaleId};
use crate::dsp::vocal_match::{VocalMatchConfig, VocalMatchDsp};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativePreset {
    Natural = 0,
    Studio = 1,
    Live = 2,
    Intensa = 3,
}

impl NativePreset {
    pub fn from_str(s: &str) -> Self {
        match s.to_lowercase().as_str() {
            "natural" => Self::Natural,
            "studio" | "rock_studio" => Self::Studio,
            "intensa" | "intense" => Self::Intensa,
            _ => Self::Live,
        }
    }

    pub fn from_u32(v: u32) -> Self {
        match v {
            0 => Self::Natural,
            1 => Self::Studio,
            3 => Self::Intensa,
            _ => Self::Live,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Natural => "natural",
            Self::Studio => "studio",
            Self::Live => "live",
            Self::Intensa => "intensa",
        }
    }

    pub fn pitch_config(&self, key_semitone: i32, is_major: bool) -> PitchConfig {
        let scale = if is_major {
            ScaleId::Major
        } else {
            ScaleId::Minor
        };
        match self {
            Self::Natural => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 45.0,
                retune_speed_ms: 110.0,
                naturalness: 82.0,
                octave_adapt: true,
                formant_preserve: true,
                noise_gate_db: -48.0,
                live_mode: false,
            },
            Self::Studio => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 72.0,
                retune_speed_ms: 65.0,
                naturalness: 62.0,
                octave_adapt: true,
                formant_preserve: true,
                noise_gate_db: -48.0,
                live_mode: false,
            },
            Self::Live => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 68.0,
                retune_speed_ms: 40.0,
                naturalness: 65.0,
                octave_adapt: true,
                formant_preserve: true,
                noise_gate_db: -48.0,
                live_mode: true,
            },
            Self::Intensa => PitchConfig {
                enabled: true,
                mode: PitchMode::Melody,
                key_semitone,
                scale,
                intensity: 100.0,
                retune_speed_ms: 18.0,
                naturalness: 15.0,
                octave_adapt: true,
                formant_preserve: true,
                noise_gate_db: -48.0,
                live_mode: true,
            },
        }
    }

    pub fn vocal_match_config(&self) -> VocalMatchConfig {
        match self {
            Self::Natural => VocalMatchConfig {
                enabled: true,
                intensity: 45.0,
                compression_amount: 35.0,
                live_mode: false,
            },
            Self::Studio => VocalMatchConfig {
                enabled: true,
                intensity: 75.0,
                compression_amount: 62.0,
                live_mode: false,
            },
            Self::Live => VocalMatchConfig {
                enabled: true,
                intensity: 60.0,
                compression_amount: 0.0,
                live_mode: true,
            },
            Self::Intensa => VocalMatchConfig {
                enabled: true,
                intensity: 85.0,
                compression_amount: 50.0,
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
    // Controles atómicos (escritos por hilo HTTP, leídos por RT sin bloqueos)
    pub playing: AtomicBool,
    pub mic_enabled: AtomicBool,
    pub guide_vocal_enabled: AtomicBool,
    pub panic_mute: AtomicBool,
    pub reset_feedback_mute: AtomicBool,
    pub preset_id: AtomicU32,
    /// Volumen moderado de arranque por seguridad acústica (0.55 voz, 0.65 música)
    pub mic_volume_bits: AtomicU32,
    pub music_volume_bits: AtomicU32,
    pub guide_volume_bits: AtomicU32,
    pub seek_pending: AtomicBool,
    pub seek_target_frame: AtomicU64,
    pub calibrate_request: AtomicBool,

    // Configuración activa del driver
    pub sample_rate: AtomicU32,
    pub buffer_size: AtomicU32,
    pub device_disconnected: AtomicBool,
    pub stream_running: AtomicBool,

    // Telemetría atómica escrita por RT
    pub playhead_frame: AtomicU64,
    pub total_frames: AtomicU64,
    pub callback_cpu_pct_x100: AtomicU32,
    pub callback_time_us: AtomicU32,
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
    pub applied_cents_bits: AtomicU32,

    // Buzón lock-free para intercambio de canción sin bloqueos en RT
    pub song_mailbox: LockFreeSongMailbox,

    // Metadatos no-RT (leídos únicamente desde hilo HTTP, NUNCA desde callback de audio)
    pub meta: Mutex<ControlMetadata>,
}

#[derive(Debug, Clone)]
pub struct ControlMetadata {
    pub driver_mode: String,
    pub output_device: String,
    pub input_device: String,
    pub active_song_id: Option<String>,
    pub active_package_folder: Option<String>,
    pub last_loopback: Option<LoopbackMeasurement>,
    pub reported_driver_latency_ms: f64,
}

impl SharedEngineState {
    pub fn new(sample_rate: u32, buffer_size: u32) -> Arc<Self> {
        Arc::new(Self {
            playing: AtomicBool::new(false),
            mic_enabled: AtomicBool::new(false),
            guide_vocal_enabled: AtomicBool::new(false),
            panic_mute: AtomicBool::new(false),
            reset_feedback_mute: AtomicBool::new(false),
            preset_id: AtomicU32::new(NativePreset::Live as u32),
            mic_volume_bits: AtomicU32::new(pack_f32(0.55)),
            music_volume_bits: AtomicU32::new(pack_f32(0.65)),
            guide_volume_bits: AtomicU32::new(pack_f32(0.60)),
            seek_pending: AtomicBool::new(false),
            seek_target_frame: AtomicU64::new(0),
            calibrate_request: AtomicBool::new(false),
            sample_rate: AtomicU32::new(sample_rate),
            buffer_size: AtomicU32::new(buffer_size),
            device_disconnected: AtomicBool::new(false),
            stream_running: AtomicBool::new(false),
            playhead_frame: AtomicU64::new(0),
            total_frames: AtomicU64::new(0),
            callback_cpu_pct_x100: AtomicU32::new(0),
            callback_time_us: AtomicU32::new(0),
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
            applied_cents_bits: AtomicU32::new(pack_f32(0.0)),
            song_mailbox: LockFreeSongMailbox::new(),
            meta: Mutex::new(ControlMetadata {
                driver_mode: "initializing".into(),
                output_device: "none".into(),
                input_device: "none".into(),
                active_song_id: None,
                active_package_folder: None,
                last_loopback: None,
                reported_driver_latency_ms: 0.0,
            }),
        })
    }
}

/// Procesador de tiempo real propietario de toda la memoria DSP preasignada.
/// Vive exclusivamente dentro del hilo de callback de audio: 0 asignaciones, 0 mutex, 0 disco.
pub struct RealtimeAudioProcessor {
    state: Arc<SharedEngineState>,
    sample_rate: u32,
    psola: KantokPsolaEngine,
    vocal_match: VocalMatchDsp,
    feedback_guard: FeedbackGuard,
    loopback: LoopbackCalibrator,

    current_song: *mut SongAudioData,
    playhead: u64,
    active_preset: NativePreset,
    key_semitone: i32,
    is_major: bool,

    // Buffers scratch preasignados para bloques de hasta 2048 muestras
    mic_mono_buf: [f32; 2048],
    psola_out_buf: [f32; 2048],

    // Rampas suaves anti-clic (10 ms)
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
            feedback_guard: FeedbackGuard::new(sr_f),
            loopback: LoopbackCalibrator::new(sr_f),
            current_song: std::ptr::null_mut(),
            playhead: 0,
            active_preset: preset,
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

    /// Callback de tiempo real puro: recibe `mic_in` mono y llena `out_l` y `out_r` (estéreo).
    /// Garantías estrictas: CERO heap allocations, CERO mutex, CERO I/O de disco.
    pub fn process_rt(&mut self, mic_in: &[f32], out_l: &mut [f32], out_r: &mut [f32]) {
        let t_start = std::time::Instant::now();
        let frames = out_l.len().min(out_r.len()).min(2048);
        if frames == 0 {
            return;
        }

        // 1. Verificar cambio lock-free de canción
        if self.state.song_mailbox.take_pending_rt(&mut self.current_song) {
            self.playhead = 0;
            if !self.current_song.is_null() {
                let song = unsafe { &*self.current_song };
                self.key_semitone = song.key_semitone;
                self.is_major = song.is_major;
                self.vocal_match.set_targets(song.vocal_match_targets);
                self.psola
                    .update_config(self.active_preset.pitch_config(self.key_semitone, self.is_major));
                self.state
                    .total_frames
                    .store(song.total_frames, Ordering::Relaxed);
            } else {
                self.state.total_frames.store(0, Ordering::Relaxed);
            }
        }

        // 2. Actualizar preset si cambió (operación atómica sin bloqueos)
        let req_preset = NativePreset::from_u32(self.state.preset_id.load(Ordering::Relaxed));
        if req_preset != self.active_preset {
            self.active_preset = req_preset;
            self.psola
                .update_config(req_preset.pitch_config(self.key_semitone, self.is_major));
            self.vocal_match.update_config(req_preset.vocal_match_config());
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
        }

        // 3. Modo calibración física de loopback (aísla impulso limpio)
        if self.loopback.is_active() {
            for i in 0..frames {
                let m = mic_in.get(i).copied().unwrap_or(0.0);
                let chirp_out = self.loopback.step_rt(m);
                out_l[i] = chirp_out;
                out_r[i] = chirp_out;
            }
            return;
        }

        let panic_muted = self.state.panic_mute.load(Ordering::Relaxed);
        let mic_on = self.state.mic_enabled.load(Ordering::Relaxed) && !panic_muted;
        let playing = self.state.playing.load(Ordering::Relaxed) && !panic_muted;
        let guide_on = self.state.guide_vocal_enabled.load(Ordering::Relaxed) && playing;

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

        // 4. Sincronizar melodía de referencia en el mismo reloj de muestras
        if !self.current_song.is_null() && playing {
            let song = unsafe { &*self.current_song };
            if let Some((midi, conf)) = song.find_melody_at(self.playhead) {
                self.psola.set_melody_hint(Some(midi), conf);
            } else {
                self.psola.set_melody_hint(None, 0.0);
            }
        } else {
            self.psola.set_melody_hint(None, 0.0);
        }

        // 5. Bloqueo DC + análisis FeedbackGuard + TD-PSOLA sobre la voz
        let mut feedback_allowed = true;
        for i in 0..frames {
            let raw = if mic_on {
                mic_in.get(i).copied().unwrap_or(0.0)
            } else {
                0.0
            };
            // DC blocker 1er orden (R = 0.995)
            let dc_clean = raw - self.dc_prev_in + 0.995 * self.dc_prev_out;
            self.dc_prev_in = raw;
            self.dc_prev_out = dc_clean;
            self.mic_mono_buf[i] = dc_clean;

            if mic_on && !self.feedback_guard.analyze_sample(dc_clean) {
                feedback_allowed = false;
            }
        }

        if mic_on && feedback_allowed {
            self.psola
                .process_block(&self.mic_mono_buf[..frames], &mut self.psola_out_buf[..frames]);
        } else {
            for i in 0..frames {
                self.psola_out_buf[i] = 0.0;
            }
        }

        // 6. Vocal Match + mezcla instrumental sincronizada + limitador maestro de seguridad
        let ramp = 1.0 / (self.sample_rate as f32 * 0.010); // 10 ms anti-clic
        for i in 0..frames {
            // Rampas suaves de volumen
            let eff_mic_target = if feedback_allowed { target_mic_gain } else { 0.0 };
            self.smooth_mic_gain += (eff_mic_target - self.smooth_mic_gain) * ramp * 8.0;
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
                    self.playhead += 1;
                } else {
                    self.state.playing.store(false, Ordering::Relaxed);
                }
            }

            if panic_muted {
                out_l[i] = 0.0;
                out_r[i] = 0.0;
            } else {
                // Limitador final de salida de seguridad (-0.8 dBFS soft-knee + clamp absoluto)
                out_l[i] = VocalMatchDsp::soft_limit(inst_l + voice_proc).clamp(-0.95, 0.95);
                out_r[i] = VocalMatchDsp::soft_limit(inst_r + voice_proc).clamp(-0.95, 0.95);
            }
        }

        // 7. Publicar telemetría atómica (cero bloqueos)
        self.state.playhead_frame.store(self.playhead, Ordering::Relaxed);
        let tel = self.psola.telemetry();
        self.state.voiced.store(tel.voiced, Ordering::Relaxed);
        self.state
            .applied_cents_bits
            .store(pack_f32(tel.applied_cents), Ordering::Relaxed);
        self.state
            .algo_latency_ms_bits
            .store(pack_f32(tel.algorithmic_latency_ms), Ordering::Relaxed);
        self.state
            .limiter_reduction_db_bits
            .store(pack_f32(self.vocal_match.limiter_reduction_db()), Ordering::Relaxed);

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
        self.state
            .callback_cpu_pct_x100
            .store((cpu_pct * 100.0) as u32, Ordering::Relaxed);
        self.state.callbacks_total.fetch_add(1, Ordering::Relaxed);
        if (elapsed_us as f64) > budget_us {
            self.state.xrun_count.fetch_add(1, Ordering::Relaxed);
        }
    }

    pub fn take_completed_loopback(&mut self) -> Option<LoopbackMeasurement> {
        if self.loopback.is_done() {
            let res = self.loopback.analyze(self.sample_rate);
            // Reiniciar calibrador para no re-reportar
            self.loopback = LoopbackCalibrator::new(self.sample_rate as f32);
            Some(res)
        } else {
            None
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
