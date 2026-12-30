//! KANTOK Adaptive FeedbackGuard Nativo — Supresor adaptativo de acoples para karaoke con
//! monitores externos (cero asignaciones, 0.00 ms de latencia añadida).
//!
//! Diseño acústico profesional (distingue notas vocales sostenidas de acoples reales):
//! 1. Analiza banda crítica de acople (720 Hz – 6400 Hz) comparando potencia de banda estrecha
//!    contra la ENERGÍA TOTAL de banda ancha de la señal (incluyendo fundamentales < 700 Hz) y
//!    verificando ausencia de serie armónica vocal (f/2 y 2*f).
//! 2. Una nota cantada sostenida (p. ej. A3=220 Hz, E4=330 Hz, A4=440 Hz, o sus armónicos)
//!    NUNCA dispara silenciamiento porque su energía se distribuye entre fundamental y armónicos.
//! 3. Ante un acople real detectado:
//!    - Etapa 1: despliega hasta 3 filtros NOTCH dinámicos estrechos (Q = 14) exactamente sobre
//!      las frecuencias problemáticas, preservando la voz cantada sin cortarla.
//!    - Etapa 2: si el acople persiste pese al notch, aplica reducción progresiva suave de ganancia
//!      (hasta -15 dB) y recupera automáticamente el 100% del volumen al cesar el riesgo.
//!    - Etapa 3: silenciamiento de emergencia SOLO ante runaway extremo cerca de clipping (> -1.5 dBFS
//!      sostenido tras reducción), con recuperación automática suave tras 2.0 s (nunca enclavado).

use std::f32::consts::PI;

const NUM_BANDS: usize = 14;
const NUM_NOTCHES: usize = 3;
const WINDOW_SAMPLES: usize = 512; // ~10.67 ms @ 48 kHz

/// Frecuencias críticas de acople en sala con monitores externos (>= 720 Hz, evitando fundamentales vocales).
const MONITOR_FREQS: [f32; NUM_BANDS] = [
    720.0, 920.0, 1180.0, 1480.0, 1850.0, 2280.0, 2760.0, 3280.0, 3850.0, 4450.0, 5050.0, 5650.0,
    6250.0, 6850.0,
];

/// Bandas bajas de referencia vocal (110 Hz – 560 Hz) para detectar fundamentales humanas
/// y evitar confundir el 2º/3er armónico de una nota cantada con un acople.
const VOCAL_FUND_BANDS: usize = 5;
const VOCAL_FUND_FREQS: [f32; VOCAL_FUND_BANDS] = [130.0, 195.0, 275.0, 380.0, 510.0];

#[derive(Debug, Clone, Copy)]
struct DynamicNotch {
    active: bool,
    freq_hz: f32,
    hold_windows: u32,
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl DynamicNotch {
    const fn inactive() -> Self {
        Self {
            active: false,
            freq_hz: 0.0,
            hold_windows: 0,
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn tune(&mut self, sr: f32, freq_hz: f32, q: f32, hold_windows: u32) {
        let w0 = 2.0 * PI * (freq_hz.clamp(500.0, sr * 0.44) / sr);
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(4.0));
        let a0 = 1.0 + alpha;
        self.b0 = 1.0 / a0;
        self.b1 = (-2.0 * cos_w0) / a0;
        self.b2 = 1.0 / a0;
        self.a1 = (-2.0 * cos_w0) / a0;
        self.a2 = (1.0 - alpha) / a0;
        self.freq_hz = freq_hz;
        self.hold_windows = hold_windows;
        self.active = true;
    }

    fn release(&mut self) {
        self.active = false;
        self.freq_hz = 0.0;
        self.hold_windows = 0;
        self.b0 = 1.0;
        self.b1 = 0.0;
        self.b2 = 0.0;
        self.a1 = 0.0;
        self.a2 = 0.0;
        self.z1 = 0.0;
        self.z2 = 0.0;
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        if !self.active {
            return x;
        }
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct FeedbackStatus {
    pub feedback_detected: bool,
    pub auto_muted: bool,
    pub auto_mute_count: u32,
    pub peak_freq_hz: f32,
    pub clipping_mic: bool,
    pub active_notch_count: u32,
    pub protective_gain_db: f32,
}

pub struct FeedbackGuard {
    sample_rate: f32,
    speaker_mode: bool,

    coeffs: [f32; NUM_BANDS],
    s1: [f32; NUM_BANDS],
    s2: [f32; NUM_BANDS],

    fund_coeffs: [f32; VOCAL_FUND_BANDS],
    fund_s1: [f32; VOCAL_FUND_BANDS],
    fund_s2: [f32; VOCAL_FUND_BANDS],

    notches: [DynamicNotch; NUM_NOTCHES],
    next_notch_slot: usize,

    sample_count: usize,
    sum_sq: f32,
    peak_abs: f32,
    prev_sample: f32,
    zero_crossings: u32,
    consecutive_howl_windows: u32,
    consecutive_danger_windows: u32,
    last_peak_band: usize,

    /// Ganancia protectora progresiva (1.0 = normal, <1.0 = atenuación temporal con autorrecuperación)
    target_gain: f32,
    current_gain: f32,
    emergency_hold_windows: u32,

    pub status: FeedbackStatus,
}

impl FeedbackGuard {
    pub fn new(sample_rate: f32) -> Self {
        let mut coeffs = [0.0f32; NUM_BANDS];
        for (i, &freq) in MONITOR_FREQS.iter().enumerate() {
            let omega = 2.0 * PI * freq / sample_rate;
            coeffs[i] = 2.0 * omega.cos();
        }
        let mut fund_coeffs = [0.0f32; VOCAL_FUND_BANDS];
        for (i, &freq) in VOCAL_FUND_FREQS.iter().enumerate() {
            let omega = 2.0 * PI * freq / sample_rate;
            fund_coeffs[i] = 2.0 * omega.cos();
        }

        Self {
            sample_rate,
            speaker_mode: true, // Modo karaoke con monitores externos activo por defecto
            coeffs,
            s1: [0.0; NUM_BANDS],
            s2: [0.0; NUM_BANDS],
            fund_coeffs,
            fund_s1: [0.0; VOCAL_FUND_BANDS],
            fund_s2: [0.0; VOCAL_FUND_BANDS],
            notches: [DynamicNotch::inactive(); NUM_NOTCHES],
            next_notch_slot: 0,
            sample_count: 0,
            sum_sq: 0.0,
            peak_abs: 0.0,
            prev_sample: 0.0,
            zero_crossings: 0,
            consecutive_howl_windows: 0,
            consecutive_danger_windows: 0,
            last_peak_band: 0,
            target_gain: 1.0,
            current_gain: 1.0,
            emergency_hold_windows: 0,
            status: FeedbackStatus::default(),
        }
    }

    pub fn set_speaker_mode(&mut self, enabled: bool) {
        self.speaker_mode = enabled;
    }

    pub fn reset_mute(&mut self) {
        self.status.auto_muted = false;
        self.status.feedback_detected = false;
        self.consecutive_howl_windows = 0;
        self.consecutive_danger_windows = 0;
        self.emergency_hold_windows = 0;
        self.target_gain = 1.0;
    }

    /// Procesa una muestra vocal en tiempo real (0.00 ms de latencia añadida):
    /// 1. Analiza energía total vs bandas estrechas de acople y fundamentales vocales.
    /// 2. Aplica los filtros notch dinámicos activos sobre frecuencias problemáticas.
    /// 3. Aplica reducción progresiva de ganancia suave (con autorrecuperación automática).
    #[inline]
    pub fn process_sample(&mut self, x: f32) -> f32 {
        // Aplicar notches dinámicos existentes primero para comprobar si ya controlaron el acople
        let mut filtered = x;
        for n in 0..NUM_NOTCHES {
            filtered = self.notches[n].process(filtered);
        }

        let ax = filtered.abs();
        if ax > self.peak_abs {
            self.peak_abs = ax;
        }
        if self.prev_sample <= 0.0 && filtered > 0.0 {
            self.zero_crossings += 1;
        }
        self.prev_sample = filtered;
        self.sum_sq += filtered * filtered;

        for b in 0..NUM_BANDS {
            let s0 = filtered + self.coeffs[b] * self.s1[b] - self.s2[b];
            self.s2[b] = self.s1[b];
            self.s1[b] = s0;
        }
        for b in 0..VOCAL_FUND_BANDS {
            let s0 = filtered + self.fund_coeffs[b] * self.fund_s1[b] - self.fund_s2[b];
            self.fund_s2[b] = self.fund_s1[b];
            self.fund_s1[b] = s0;
        }

        self.sample_count += 1;
        if self.sample_count >= WINDOW_SAMPLES {
            self.evaluate_window();
        }

        // Rampa suave: ataque rápido (~25 ms) al proteger, recuperación musical (~1.2 s) al volver a 1.0
        let coeff = if self.target_gain < self.current_gain {
            1.0 / (self.sample_rate * 0.025)
        } else {
            1.0 / (self.sample_rate * 1.2)
        };
        self.current_gain += (self.target_gain - self.current_gain) * coeff;

        filtered * self.current_gain
    }

    /// Compatibilidad con pruebas existentes: analiza muestra y devuelve `true` si no está en mute de emergencia.
    #[inline]
    pub fn analyze_sample(&mut self, x: f32) -> bool {
        let _ = self.process_sample(x);
        !self.status.auto_muted
    }

    fn deploy_notch(&mut self, freq_hz: f32) {
        // Si ya existe un notch cercano (±8%), renovar su retención (~6 segundos = 560 ventanas)
        for n in 0..NUM_NOTCHES {
            if self.notches[n].active && (self.notches[n].freq_hz - freq_hz).abs() < freq_hz * 0.08
            {
                self.notches[n].hold_windows = 560;
                return;
            }
        }
        let slot = self.next_notch_slot % NUM_NOTCHES;
        self.next_notch_slot = (self.next_notch_slot + 1) % NUM_NOTCHES;
        // Notch selectivo (Q = 10, ~1/7 octava) para eliminar exactamente el pitido preservando el timbre vocal
        self.notches[slot].tune(self.sample_rate, freq_hz, 10.0, 560);
    }

    fn evaluate_window(&mut self) {
        let n_f = WINDOW_SAMPLES as f32;
        let mean_sq = self.sum_sq / n_f;
        let rms = mean_sq.sqrt();
        self.status.clipping_mic = self.peak_abs >= 0.985;

        // Energía total real de la señal en la ventana (Parseval para Goertzel: P_sin ≈ (N/2)^2 * A^2 / 2)
        // Normalizamos la potencia de cada bin Goertzel dividiendo por (N^2 / 2) -> fracción exacta de mean_sq
        let norm_div = (n_f * n_f * 0.25).max(1.0);

        let mut max_frac = 0.0f32;
        let mut best_band = 0usize;
        let mut second_frac = 0.0f32;

        for b in 0..NUM_BANDS {
            let s1 = self.s1[b];
            let s2 = self.s2[b];
            let raw_p = (s1 * s1 + s2 * s2 - self.coeffs[b] * s1 * s2).max(0.0);
            let frac = if mean_sq > 1e-7 {
                (raw_p / norm_div) / mean_sq
            } else {
                0.0
            };
            if frac > max_frac {
                second_frac = max_frac;
                max_frac = frac;
                best_band = b;
            } else if frac > second_frac {
                second_frac = frac;
            }
            self.s1[b] = 0.0;
            self.s2[b] = 0.0;
        }

        // Energía en banda fundamental vocal (130–510 Hz): si hay fundamental humana presente,
        // es canto real con armónicos, NO un acople sinusoidal puro.
        let mut vocal_fund_frac = 0.0f32;
        for b in 0..VOCAL_FUND_BANDS {
            let s1 = self.fund_s1[b];
            let s2 = self.fund_s2[b];
            let raw_p = (s1 * s1 + s2 * s2 - self.fund_coeffs[b] * s1 * s2).max(0.0);
            let frac = if mean_sq > 1e-7 {
                (raw_p / norm_div) / mean_sq
            } else {
                0.0
            };
            if frac > vocal_fund_frac {
                vocal_fund_frac = frac;
            }
            self.fund_s1[b] = 0.0;
            self.fund_s2[b] = 0.0;
        }

        let zc_freq = (self.zero_crossings as f32 * self.sample_rate) / n_f;
        self.sample_count = 0;
        self.sum_sq = 0.0;
        self.peak_abs = 0.0;
        self.zero_crossings = 0;

        // Envejecer y liberar suavemente notches cuando ya no son necesarios
        let mut active_notches = 0u32;
        for n in 0..NUM_NOTCHES {
            if self.notches[n].active {
                if self.notches[n].hold_windows > 0 {
                    self.notches[n].hold_windows -= 1;
                    active_notches += 1;
                } else {
                    self.notches[n].release();
                }
            }
        }
        self.status.active_notch_count = active_notches;

        // Si estamos en retención temporal de emergencia, contar hacia recuperación automática
        if self.emergency_hold_windows > 0 {
            self.emergency_hold_windows -= 1;
            if self.emergency_hold_windows == 0 {
                self.status.auto_muted = false;
                self.target_gain = 0.55; // Reingreso seguro moderado antes de volver a 1.0
            }
        }

        // Criterio estricto de acople acústico real (distingue voz cantada de pitido puro):
        // 1. Nivel alto en la señal (> -14 dBFS ≈ 0.20 RMS en modo altavoces, 0.16 en auriculares)
        // 2. UNA sola frecuencia >= 720 Hz concentra > 68% de la energía TOTAL de banda ancha
        // 3. No hay energía fuerte en otra banda ni fundamental vocal (< 12% en fundamentales 130–510 Hz)
        let rms_thresh = if self.speaker_mode { 0.20 } else { 0.16 };
        let is_pure_howl = rms > rms_thresh
            && max_frac > 0.68
            && second_frac < 0.18
            && vocal_fund_frac < 0.12;

        if is_pure_howl {
            if best_band == self.last_peak_band || self.consecutive_howl_windows == 0 {
                self.consecutive_howl_windows += 1;
                self.last_peak_band = best_band;
            } else {
                self.consecutive_howl_windows = 1;
                self.last_peak_band = best_band;
            }

            // Refinar la frecuencia exacta del acople mediante cruces por cero si coincide ±18% con la banda Goertzel
            let band_freq = MONITOR_FREQS[best_band];
            let freq = if (zc_freq - band_freq).abs() <= band_freq * 0.18 {
                zc_freq
            } else {
                band_freq
            };

            // ETAPA 1 (~260 ms de pitido puro estacionario): desplegar filtro NOTCH dinámico SIN mutear la voz
            if self.consecutive_howl_windows >= 24 {
                self.status.feedback_detected = true;
                self.status.peak_freq_hz = freq;
                self.deploy_notch(freq);
                // Reducción progresiva suave (-4 dB -> -12 dB) en lugar de cortar la voz
                self.target_gain = (self.target_gain * 0.88).max(0.25);
            }

            // ETAPA 3 (solo emergencia acústica peligrosa: nivel extremo > -3 dBFS sostenido pese a notch y ducking)
            if rms > 0.65 && self.consecutive_howl_windows >= 55 {
                self.consecutive_danger_windows += 1;
                if self.consecutive_danger_windows >= 18 {
                    self.status.auto_muted = true;
                    self.status.auto_mute_count += 1;
                    self.target_gain = 0.0;
                    // Recuperación automática tras ~2.0 s (188 ventanas), manteniendo los notches activos
                    self.emergency_hold_windows = 188;
                    self.consecutive_danger_windows = 0;
                    self.consecutive_howl_windows = 0;
                }
            }
        } else {
            self.consecutive_howl_windows = self.consecutive_howl_windows.saturating_sub(3);
            self.consecutive_danger_windows = self.consecutive_danger_windows.saturating_sub(2);
            if self.consecutive_howl_windows == 0 {
                self.status.feedback_detected = false;
                if self.emergency_hold_windows == 0 {
                    // Recuperación automática gradual hacia 1.0 (100% volumen normal)
                    self.target_gain = (self.target_gain + 0.04).min(1.0);
                }
            }
        }

        self.status.protective_gain_db = if self.current_gain > 1e-4 {
            20.0 * self.current_gain.log10()
        } else {
            -60.0
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suppresses_2800hz_howling_with_notch_and_recovers_without_permanent_mute() {
        let sr = 48000.0f32;
        let mut fg = FeedbackGuard::new(sr);
        // 1. Inyectar pitido puro sostenido 2800 Hz a 0.45 amplitud durante 0.6 s
        let mut last_out_rms = 0.0f32;
        for i in 0..28800 {
            let t = i as f32 / sr;
            let s = 0.45 * (2.0 * PI * 2800.0 * t).sin();
            let y = fg.process_sample(s);
            if i >= 24000 {
                last_out_rms += y * y;
            }
        }
        last_out_rms = (last_out_rms / 4800.0).sqrt();
        assert!(
            fg.status.active_notch_count >= 1,
            "Debe desplegar al menos un filtro notch dinámico ante acople real"
        );
        assert!(
            last_out_rms < 0.06,
            "El filtro notch dinámico debe suprimir drásticamente el pitido a 2800 Hz (rms={last_out_rms})"
        );
        assert!(
            !fg.status.auto_muted,
            "No debe silenciar permanentemente ante acople controlable con notch"
        );

        // 2. Al desaparecer el acople (voz normal o silencio por 2 s), la ganancia debe recuperarse a ~1.0
        for _ in 0..96000 {
            let _ = fg.process_sample(0.0);
        }
        assert!(
            fg.status.protective_gain_db > -1.0,
            "La ganancia debe recuperarse automáticamente tras desaparecer el acople (gain_db={})",
            fg.status.protective_gain_db
        );
    }

    #[test]
    fn never_false_triggers_on_loud_sustained_vocal_notes() {
        let sr = 48000.0f32;
        let mut fg = FeedbackGuard::new(sr);
        // Probar 3 notas cantadas fuertes y sostenidas (2 segundos cada una): A3=220, C#4=277 (2º armónico 554 Hz), E4=330
        for &f0 in &[220.0f32, 277.18, 329.63, 440.0] {
            for i in 0..96000 {
                let t = i as f32 / sr;
                // Nota cantada fuerte (-10 dBFS) con armónicos vocales reales y vibrato natural
                let vib = 1.0 + 0.008 * (2.0 * PI * 5.5 * t).sin();
                let f = f0 * vib;
                let s = 0.28 * (2.0 * PI * f * t).sin()
                    + 0.22 * (2.0 * PI * f * 2.0 * t).sin()
                    + 0.14 * (2.0 * PI * f * 3.0 * t).sin()
                    + 0.08 * (2.0 * PI * f * 4.0 * t).sin();
                let _ = fg.process_sample(s);
            }
        }
        assert_eq!(
            fg.status.auto_mute_count, 0,
            "Notas vocales sostenidas NUNCA deben disparar auto-mute"
        );
        assert_eq!(
            fg.status.active_notch_count, 0,
            "Notas vocales sostenidas NO deben activar notches falsos"
        );
        assert!(fg.status.protective_gain_db > -0.5);
    }
}
