//! KANTOK Pitch Engine Nativo — TD-PSOLA en tiempo real (cero asignaciones en callback).
//!
//! Replica exactamente los perfiles validados en Web/Vitest:
//! - Live:     analysis_delay = 320, out_center = 320 -> 640 muestras (13.33 ms @ 48 kHz), 95–950 Hz
//! - Standard: analysis_delay = 680, out_center = 680 -> 1360 muestras (28.33 ms @ 48 kHz), 73–950 Hz

use super::yin::{detect_pitch_yin, YinConfig};

const BUF_SIZE: usize = 4096;
const BUF_MASK: usize = BUF_SIZE - 1;
const YIN_WINDOW: usize = 1024;
const YIN_HALF: usize = YIN_WINDOW / 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PitchMode {
    Melody = 0,
    Scale = 1,
    Chromatic = 2,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScaleId {
    Minor = 0,
    Major = 1,
    Chromatic = 2,
}

#[derive(Debug, Clone, Copy)]
pub struct PitchConfig {
    pub enabled: bool,
    pub mode: PitchMode,
    pub key_semitone: i32, // 0=C .. 11=B (4=E)
    pub scale: ScaleId,
    pub intensity: f32,                 // 0..100
    pub retune_speed_ms: f32,           // 10..200
    pub naturalness: f32,               // 0..100
    pub octave_adapt: bool,
    pub formant_preserve: bool,
    pub voice_pitch_shift_semitones: f32, // −12..+12 (post-afinación armónica)
    pub formant_shift_semitones: f32,     // −6..+6 (desplazamiento independiente de formantes)
    pub noise_gate_db: f32,
    pub live_mode: bool,
}

impl Default for PitchConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            mode: PitchMode::Melody,
            key_semitone: 4, // E minor
            scale: ScaleId::Minor,
            intensity: 68.0,
            retune_speed_ms: 40.0,
            naturalness: 65.0,
            octave_adapt: true,
            formant_preserve: true,
            voice_pitch_shift_semitones: 0.0,
            formant_shift_semitones: 0.0,
            noise_gate_db: -48.0,
            live_mode: true,
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct PitchTelemetry {
    pub input_freq_hz: f32,
    pub target_freq_hz: f32,
    pub applied_cents: f32,
    pub pitch_ratio: f32,
    pub voiced: bool,
    pub bypassed: bool,
    pub algorithmic_latency_ms: f32,
}

const MAJOR_INTERVALS: [i32; 7] = [0, 2, 4, 5, 7, 9, 11];
const MINOR_INTERVALS: [i32; 7] = [0, 2, 3, 5, 7, 8, 10];

#[inline]
pub fn freq_to_midi(freq: f32) -> f32 {
    69.0 + 12.0 * (freq / 440.0).log2()
}

#[inline]
pub fn midi_to_freq(midi: f32) -> f32 {
    440.0 * 2.0f32.powf((midi - 69.0) / 12.0)
}

fn find_nearest_scale_midi(midi_float: f32, key_semitone: i32, scale: ScaleId) -> f32 {
    if scale == ScaleId::Chromatic {
        return midi_float.round();
    }
    let intervals = match scale {
        ScaleId::Major => &MAJOR_INTERVALS,
        ScaleId::Minor => &MINOR_INTERVALS,
        ScaleId::Chromatic => return midi_float.round(),
    };

    let center_oct = (midi_float / 12.0).floor() as i32;
    let mut best_midi = midi_float.round();
    let mut best_dist = f32::INFINITY;

    for oct in (center_oct - 1)..=(center_oct + 1) {
        for &iv in intervals {
            let cand = (oct * 12 + key_semitone + iv) as f32;
            let dist = (cand - midi_float).abs();
            if dist < best_dist {
                best_dist = dist;
                best_midi = cand;
            }
        }
    }
    best_midi
}

/// Motor TD-PSOLA completamente preasignado (sin memoria dinámica durante `process_block`).
pub struct KantokPsolaEngine {
    sample_rate: f32,
    config: PitchConfig,

    in_buf: [f32; BUF_SIZE],
    out_buf: [f32; BUF_SIZE],
    norm_buf: [f32; BUF_SIZE],
    yin_frame_down: [f32; YIN_HALF],
    yin_scratch: [f32; YIN_HALF],

    yin_hop: usize,
    analysis_delay: usize,
    out_center: usize,
    max_half_w: usize,
    min_freq: f32,
    total_algo_delay: usize,

    write_pos: usize,
    samples_since_yin: usize,
    total_samples: u64,

    current_freq_hz: Option<f32>,
    smoothed_period: f32,
    baseline_midi: Option<f32>,
    smoothed_ratio: f32,
    target_freq_hz: Option<f32>,
    applied_cents: f32,

    synth_countdown: f32,
    last_epoch_pos: f32,
    wet_mix: f32,
    active_mix: f32,
    voiced_hold_hops: u32,

    melody_hint_midi: Option<f32>,
    melody_hint_conf: f32,
}

impl KantokPsolaEngine {
    pub fn new(sample_rate: f32, config: PitchConfig) -> Self {
        let mut engine = Self {
            sample_rate,
            config,
            in_buf: [0.0; BUF_SIZE],
            out_buf: [0.0; BUF_SIZE],
            norm_buf: [0.0; BUF_SIZE],
            yin_frame_down: [0.0; YIN_HALF],
            yin_scratch: [0.0; YIN_HALF],
            yin_hop: 128,
            analysis_delay: 320,
            out_center: 320,
            max_half_w: 308,
            min_freq: 95.0,
            total_algo_delay: 640,
            write_pos: 0,
            samples_since_yin: 0,
            total_samples: 0,
            current_freq_hz: None,
            smoothed_period: 220.0,
            baseline_midi: None,
            smoothed_ratio: 1.0,
            target_freq_hz: None,
            applied_cents: 0.0,
            synth_countdown: 0.0,
            last_epoch_pos: 0.0,
            wet_mix: 0.0,
            active_mix: 0.0,
            voiced_hold_hops: 0,
            melody_hint_midi: None,
            melody_hint_conf: 0.0,
        };
        engine.apply_latency_profile(config.live_mode);
        engine
    }

    pub fn apply_latency_profile(&mut self, live: bool) {
        if live {
            self.yin_hop = 128;
            self.analysis_delay = 320;
            self.out_center = 320;
            self.max_half_w = 308;
            self.min_freq = 95.0;
        } else {
            self.yin_hop = 256;
            self.analysis_delay = 680;
            self.out_center = 680;
            self.max_half_w = 660;
            self.min_freq = 73.0;
        }
        self.total_algo_delay = self.analysis_delay + self.out_center;
        self.out_buf.fill(0.0);
        self.norm_buf.fill(0.0);
        self.last_epoch_pos = 0.0;
        self.synth_countdown = 0.0;
        self.samples_since_yin = 0;
    }

    #[inline]
    pub fn update_config(&mut self, next: PitchConfig) {
        let prev_live = self.config.live_mode;
        self.config = next;
        if next.live_mode != prev_live {
            self.apply_latency_profile(next.live_mode);
        }
    }

    #[inline]
    pub fn set_melody_hint(&mut self, midi_note: Option<f32>, confidence: f32) {
        self.melody_hint_midi = midi_note;
        self.melody_hint_conf = confidence;
    }

    #[inline]
    pub fn algorithmic_latency_samples(&self) -> usize {
        self.total_algo_delay
    }

    #[inline]
    pub fn algorithmic_latency_ms(&self) -> f32 {
        (self.total_algo_delay as f32 / self.sample_rate) * 1000.0
    }

    #[inline]
    fn has_active_transform(&self) -> bool {
        (self.config.enabled && self.config.intensity > 0.001)
            || self.config.voice_pitch_shift_semitones.abs() > 0.05
            || self.config.formant_shift_semitones.abs() > 0.05
    }

    #[inline]
    pub fn telemetry(&self) -> PitchTelemetry {
        let bypassed = !self.has_active_transform();
        PitchTelemetry {
            input_freq_hz: self.current_freq_hz.unwrap_or(0.0),
            target_freq_hz: self.target_freq_hz.unwrap_or(0.0),
            applied_cents: self.applied_cents,
            pitch_ratio: self.smoothed_ratio,
            voiced: self.current_freq_hz.is_some(),
            bypassed,
            algorithmic_latency_ms: if bypassed {
                0.0
            } else {
                self.algorithmic_latency_ms()
            },
        }
    }

    #[inline]
    fn resolve_target_midi(&self, detected_midi: f32, baseline_midi: f32) -> f32 {
        if self.config.mode == PitchMode::Melody {
            if let Some(mut ref_midi) = self.melody_hint_midi {
                if self.melody_hint_conf >= 0.45 {
                    if self.config.octave_adapt {
                        while ref_midi - baseline_midi > 6.0 {
                            ref_midi -= 12.0;
                        }
                        while baseline_midi - ref_midi > 6.0 {
                            ref_midi += 12.0;
                        }
                    }
                    if (ref_midi - baseline_midi).abs() <= 5.0 {
                        return ref_midi;
                    }
                }
            }
        }

        if self.config.mode == PitchMode::Scale || self.config.mode == PitchMode::Melody {
            return find_nearest_scale_midi(
                baseline_midi,
                self.config.key_semitone,
                self.config.scale,
            );
        }

        detected_midi.round()
    }

    fn run_pitch_analysis(&mut self) {
        let start = self.write_pos.wrapping_sub(YIN_WINDOW);
        for i in 0..YIN_HALF {
            let a = self.in_buf[(start.wrapping_add(i * 2)) & BUF_MASK];
            let b = self.in_buf[(start.wrapping_add(i * 2 + 1)) & BUF_MASK];
            self.yin_frame_down[i] = (a + b) * 0.5;
        }

        let min_rms = 10.0f32.powf(self.config.noise_gate_db / 20.0);
        let est = detect_pitch_yin(
            &self.yin_frame_down,
            YinConfig {
                sample_rate: self.sample_rate * 0.5,
                threshold: 0.16,
                min_freq: self.min_freq,
                max_freq: 950.0,
                min_rms,
            },
            &mut self.yin_scratch,
        );

        let hop_sec = self.yin_hop as f32 / self.sample_rate;

        // Umbral calibrado para voz humana real con retorno de monitores (clarity >= 0.66),
        // manteniendo bypass limpio en consonantes fricativas/ruido blanco (clarity < 0.58)
        // y retención suave (histéresis ~50 ms) para evitar cortes mid-vocal.
        let voiced_ok = est.frequency.is_some() && est.clarity >= 0.66;
        if !voiced_ok {
            if self.voiced_hold_hops > 0 {
                self.voiced_hold_hops -= 1;
                // Mantener seguimiento actual brevemente durante micro-transitorios sin perder afinación
                return;
            }
            self.current_freq_hz = None;
            self.target_freq_hz = None;
            self.applied_cents = 0.0;
            self.smoothed_ratio += (1.0 - self.smoothed_ratio) * 0.20;
            return;
        }
        let mut freq = est.frequency.unwrap();
        self.voiced_hold_hops = ((0.050 / hop_sec).round() as u32).clamp(6, 22);

        if let Some(prev_f) = self.current_freq_hz {
            let ratio_to_prev = freq / prev_f;
            if ratio_to_prev > 1.85 && ratio_to_prev < 2.15 && est.clarity < 0.90 {
                freq *= 0.5;
            } else if ratio_to_prev > 0.45 && ratio_to_prev < 0.55 && est.clarity < 0.90 {
                freq *= 2.0;
            }
        }

        self.current_freq_hz = Some(freq);
        let raw_period = (self.sample_rate / freq).clamp(48.0, self.max_half_w as f32);
        self.smoothed_period = self.smoothed_period * 0.65 + raw_period * 0.35;

        let detected_midi = freq_to_midi(freq);
        let baseline = match self.baseline_midi {
            Some(prev) if (detected_midi - prev).abs() <= 0.75 => {
                let base_alpha = 1.0 - (-hop_sec / 0.22).exp();
                prev + (detected_midi - prev) * base_alpha
            }
            _ => detected_midi,
        };
        self.baseline_midi = Some(baseline);

        let target_midi = self.resolve_target_midi(detected_midi, baseline);

        let nat_factor = (self.config.naturalness / 100.0).clamp(0.0, 1.0);
        let vibrato_offset = (detected_midi - baseline).clamp(-0.6, 0.6);
        let preserved_vibrato = vibrato_offset * nat_factor;

        let error_semitones = target_midi + preserved_vibrato - detected_midi;
        // Zona muerta muy sutil (hasta ±3.5 cents con naturalness=100%) para corrección audible y musical
        let dead_zone = nat_factor * 0.035;
        let mut effective_delta = error_semitones;
        if effective_delta.abs() <= dead_zone {
            effective_delta = 0.0;
        } else if dead_zone > 0.0 {
            effective_delta -= effective_delta.signum() * dead_zone;
        }

        let intensity_factor = if self.config.enabled {
            (self.config.intensity / 100.0).clamp(0.0, 1.0)
        } else {
            0.0
        };
        // Primero afina a la melodía/escala transpuesta y LUEGO aplica el desplazamiento creativo de voz
        // para garantizar cero conflicto entre afinador y Voice Designer.
        let correction_shift = effective_delta * intensity_factor;
        let voice_shift = self.config.voice_pitch_shift_semitones.clamp(-12.0, 12.0);
        let total_shift = correction_shift + voice_shift;
        let desired_ratio = 2.0f32.powf(total_shift / 12.0).clamp(0.45, 2.25);

        let tau_sec = (self.config.retune_speed_ms / 1000.0).max(0.006);
        let speed_alpha = 1.0 - (-hop_sec / tau_sec).exp();
        self.smoothed_ratio += (desired_ratio - self.smoothed_ratio) * speed_alpha;

        self.target_freq_hz = Some(midi_to_freq(target_midi + voice_shift));
        self.applied_cents = 1200.0 * self.smoothed_ratio.log2();
    }

    fn place_psola_grain(&mut self, out_write_base: usize, frac_offset: f32) {
        let t0 = self.smoothed_period.clamp(48.0, self.max_half_w as f32);
        let half_w = (t0.round() as usize).min(self.max_half_w) as isize;
        let read_center = self.write_pos.wrapping_sub(self.analysis_delay) as f32;

        if self.last_epoch_pos == 0.0 || (read_center - self.last_epoch_pos).abs() > t0 * 3.0 {
            self.last_epoch_pos = read_center;
        } else {
            let steps = ((read_center - self.last_epoch_pos) / t0).round();
            self.last_epoch_pos += steps * t0;
        }

        let search_rad = ((t0 * 0.15).floor() as isize).max(4);
        let center_epoch = self.last_epoch_pos.round() as isize;
        let mut best_epoch = center_epoch;
        let mut best_val = f32::NEG_INFINITY;

        for off in -search_rad..=search_rad {
            let idx = (center_epoch + off) as usize & BUF_MASK;
            let v = self.in_buf[idx];
            if v > best_val {
                best_val = v;
                best_epoch = center_epoch + off;
            }
        }

        let ep_m1 = self.in_buf[(best_epoch - 1) as usize & BUF_MASK];
        let ep_0 = self.in_buf[best_epoch as usize & BUF_MASK];
        let ep_p1 = self.in_buf[(best_epoch + 1) as usize & BUF_MASK];
        let ep_den = 2.0 * (ep_m1 - 2.0 * ep_0 + ep_p1);
        let mut exact_epoch = best_epoch as f32;
        if ep_den.abs() > 1e-12 {
            let shift = (ep_m1 - ep_p1) / ep_den;
            if shift.abs() <= 0.5 {
                exact_epoch += shift;
            }
        }
        self.last_epoch_pos = exact_epoch;

        let out_center = (out_write_base + self.out_center) as isize;
        let inv_half_w = std::f32::consts::PI / (half_w.max(1) as f32);

        // Desplazamiento independiente de formantes dentro del grano TD-PSOLA:
        // formant_ratio = 1.0 preserva formantes; < 1.0 agranda tracto vocal (Deep); > 1.0 aclara (Bright)
        let read_step = if self.config.formant_preserve {
            2.0f32
                .powf(self.config.formant_shift_semitones.clamp(-6.0, 6.0) / 12.0)
                .clamp(0.68, 1.48)
        } else {
            self.smoothed_ratio
        };

        if (read_step - 1.0).abs() < 1e-4 {
            for k in -half_w..=half_w {
                let w = 0.5 * (1.0 + (inv_half_w * k as f32).cos());
                let src_pos = exact_epoch + k as f32 + frac_offset;
                let i0 = src_pos.floor() as isize;
                let f = src_pos - i0 as f32;
                let s0 = self.in_buf[i0 as usize & BUF_MASK];
                let s1 = self.in_buf[(i0 + 1) as usize & BUF_MASK];
                let sample = s0 + (s1 - s0) * f;
                let o_idx = (out_center + k) as usize & BUF_MASK;
                self.out_buf[o_idx] += sample * w;
                self.norm_buf[o_idx] += w;
            }
        } else {
            for k in -half_w..=half_w {
                let w = 0.5 * (1.0 + (inv_half_w * k as f32).cos());
                let src_pos = exact_epoch + (k as f32 + frac_offset) * read_step;
                let i0 = src_pos.floor() as isize;
                let f = src_pos - i0 as f32;
                let s0 = self.in_buf[i0 as usize & BUF_MASK];
                let s1 = self.in_buf[(i0 + 1) as usize & BUF_MASK];
                let sample = s0 + (s1 - s0) * f;
                let o_idx = (out_center + k) as usize & BUF_MASK;
                self.out_buf[o_idx] += sample * w;
                self.norm_buf[o_idx] += w;
            }
        }
    }

    /// Procesa un bloque de muestras mono in-place o entrada->salida (0 asignaciones, 0 bloqueos).
    pub fn process_block(&mut self, input: &[f32], output: &mut [f32]) {
        let len = input.len().min(output.len());
        let is_effect_active = self.has_active_transform();
        let target_active_mix = if is_effect_active { 1.0f32 } else { 0.0f32 };
        let ramp_step = 1.0 / (self.sample_rate * 0.008);

        for i in 0..len {
            let x = input[i];
            self.in_buf[self.write_pos & BUF_MASK] = x;

            self.samples_since_yin += 1;
            if self.total_samples >= YIN_WINDOW as u64 && self.samples_since_yin >= self.yin_hop {
                self.samples_since_yin = 0;
                self.run_pitch_analysis();
            }

            if self.total_samples >= self.total_algo_delay as u64 {
                if self.synth_countdown <= 0.0 {
                    let frac_offset = -self.synth_countdown;
                    self.place_psola_grain(self.write_pos, frac_offset);
                    let t0 = self.smoothed_period.clamp(48.0, self.max_half_w as f32);
                    let t1 = (t0 / self.smoothed_ratio).max(32.0);
                    self.synth_countdown += t1;
                }
                self.synth_countdown -= 1.0;
            }

            let out_idx = self.write_pos & BUF_MASK;
            let w_sum = self.norm_buf[out_idx];
            let psola_sample = if w_sum > 0.05 {
                self.out_buf[out_idx] / w_sum.max(0.5)
            } else {
                0.0
            };
            self.out_buf[out_idx] = 0.0;
            self.norm_buf[out_idx] = 0.0;

            let dry_aligned = self.in_buf[self.write_pos.wrapping_sub(self.total_algo_delay) & BUF_MASK];

            let want_psola = is_effect_active
                && self.current_freq_hz.is_some()
                && ((self.smoothed_ratio - 1.0).abs() > 0.001
                    || self.config.formant_shift_semitones.abs() > 0.05);
            let target_wet = if want_psola { 1.0 } else { 0.0 };
            if self.wet_mix < target_wet {
                self.wet_mix = (self.wet_mix + ramp_step).min(target_wet);
            } else if self.wet_mix > target_wet {
                self.wet_mix = (self.wet_mix - ramp_step).max(target_wet);
            }

            let processed = dry_aligned * (1.0 - self.wet_mix) + psola_sample * self.wet_mix;

            if self.active_mix < target_active_mix {
                self.active_mix = (self.active_mix + ramp_step).min(target_active_mix);
            } else if self.active_mix > target_active_mix {
                self.active_mix = (self.active_mix - ramp_step).max(target_active_mix);
            }

            output[i] = if self.active_mix <= 0.0001 {
                x
            } else if self.active_mix >= 0.9999 {
                processed
            } else {
                x * (1.0 - self.active_mix) + processed * self.active_mix
            };

            self.write_pos = self.write_pos.wrapping_add(1);
            self.total_samples += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synth_vocal(sr: f32, freq: f32, num_samples: usize) -> Vec<f32> {
        let mut out = vec![0.0f32; num_samples];
        for i in 0..num_samples {
            let t = i as f32 / sr;
            let f1 = (2.0 * std::f32::consts::PI * freq * t).sin() * 0.55;
            let f2 = (2.0 * std::f32::consts::PI * freq * 2.0 * t).sin() * 0.25;
            let f3 = (2.0 * std::f32::consts::PI * freq * 3.0 * t).sin() * 0.12;
            out[i] = (f1 + f2 + f3) * 0.45;
        }
        out
    }

    #[test]
    fn bypass_zero_intensity_is_bit_exact() {
        let sr = 48000.0;
        let mut cfg = PitchConfig::default();
        cfg.enabled = true;
        cfg.intensity = 0.0;
        let mut eng = KantokPsolaEngine::new(sr, cfg);
        let input = synth_vocal(sr, 220.0, 4096);
        let mut output = vec![0.0f32; 4096];
        eng.process_block(&input, &mut output);
        for (a, b) in input.iter().zip(output.iter()) {
            assert!((a - b).abs() < 1e-6);
        }
    }

    #[test]
    fn corrects_50_cents_detuned_vocal_in_live_mode() {
        let sr = 48000.0;
        let target_hz = 220.0; // A3 (MIDI 57, in E minor)
        let detuned_hz = target_hz * 2.0f32.powf(50.0 / 1200.0); // +50 cents sharp
        let mut cfg = PitchConfig::default();
        cfg.enabled = true;
        cfg.mode = PitchMode::Melody;
        cfg.intensity = 100.0;
        cfg.retune_speed_ms = 18.0;
        cfg.naturalness = 0.0;
        cfg.live_mode = true;

        let mut eng = KantokPsolaEngine::new(sr, cfg);
        eng.set_melody_hint(Some(57.0), 1.0); // A3 = 220.0 Hz exacto
        assert_eq!(eng.algorithmic_latency_samples(), 640);

        let input = synth_vocal(sr, detuned_hz, 48000);
        let mut output = vec![0.0f32; 48000];
        for chunk in (0..48000).step_by(64) {
            eng.process_block(&input[chunk..chunk + 64], &mut output[chunk..chunk + 64]);
        }

        // Medir f0 del último tramo procesado
        let tail = &output[36000..38048];
        let mut down = [0.0f32; 512];
        let mut scratch = [0.0f32; 512];
        for i in 0..512 {
            down[i] = 0.5 * (tail[i * 2] + tail[i * 2 + 1]);
        }
        let est = detect_pitch_yin(
            &down,
            YinConfig {
                sample_rate: sr * 0.5,
                threshold: 0.14,
                min_freq: 95.0,
                max_freq: 950.0,
                min_rms: 0.005,
            },
            &mut scratch,
        );
        let out_f = est.frequency.expect("output should have detectable f0");
        let residual_cents = 1200.0 * (out_f / target_hz).log2();
        assert!(
            residual_cents.abs() < 12.0,
            "expected <12 cents residual error, got {residual_cents:.2} cents (f={out_f:.2} Hz)"
        );
    }

    #[test]
    fn voice_pitch_shift_and_independent_formants_stay_harmonically_coherent() {
        let sr = 48000.0;
        let base_hz = 220.0; // A3 (MIDI 57)
        let detuned_hz = base_hz * 2.0f32.powf(-40.0 / 1200.0); // -40 cents flat
        let mut cfg = PitchConfig::default();
        cfg.enabled = true;
        cfg.mode = PitchMode::Melody;
        cfg.intensity = 100.0;
        cfg.retune_speed_ms = 16.0;
        cfg.naturalness = 0.0;
        cfg.voice_pitch_shift_semitones = 5.0; // +5 st (D4 = 293.66 Hz)
        cfg.formant_shift_semitones = -2.5;
        cfg.live_mode = true;

        let mut eng = KantokPsolaEngine::new(sr, cfg);
        eng.set_melody_hint(Some(57.0), 1.0); // Afina primero a A3 (57), luego desplaza +5 st -> 62 (D4)

        let input = synth_vocal(sr, detuned_hz, 48000);
        let mut output = vec![0.0f32; 48000];
        for chunk in (0..48000).step_by(64) {
            eng.process_block(&input[chunk..chunk + 64], &mut output[chunk..chunk + 64]);
        }

        let tail = &output[36000..38048];
        let mut down = [0.0f32; 512];
        let mut scratch = [0.0f32; 512];
        for i in 0..512 {
            down[i] = 0.5 * (tail[i * 2] + tail[i * 2 + 1]);
        }
        let est = detect_pitch_yin(
            &down,
            YinConfig {
                sample_rate: sr * 0.5,
                threshold: 0.16,
                min_freq: 95.0,
                max_freq: 950.0,
                min_rms: 0.005,
            },
            &mut scratch,
        );
        let expected_hz = midi_to_freq(62.0); // D4 = 293.66 Hz
        let out_f = est.frequency.expect("shifted voice must have clear f0");
        let err = (1200.0 * (out_f / expected_hz).log2()).abs();
        assert!(
            err < 16.0,
            "Voice shift +5 st con afinación debe llegar a D4 ({expected_hz:.2} Hz), medido {out_f:.2} Hz (err={err:.2} c)"
        );
    }
}
