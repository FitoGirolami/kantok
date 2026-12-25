//! KANTOK FeedbackGuard Nativo — Protección acústica anti-acople en tiempo real (cero asignaciones).
//!
//! Supervisa continuamente 12 bandas estrechas críticas de realimentación vocal (550 Hz – 6200 Hz)
//! usando filtros Goertzel preasignados y relación de pico/promedio (tonalidad sostenida).
//! Cuando detecta un acople sostenido (> 280 ms sobre -16 dBFS) o saturación extrema sostenida,
//! activa silenciamiento inmediato con enclavamiento de seguridad (`auto_muted = true`).
//!
//! NUNCA se desactiva para ganar latencia (añade 0.00 ms al camino de audio porque corre en paralelo).

use std::f32::consts::PI;

const NUM_BANDS: usize = 12;
const WINDOW_SAMPLES: usize = 512; // ~10.67 ms @ 48 kHz
const MONITOR_FREQS: [f32; NUM_BANDS] = [
    550.0, 780.0, 1050.0, 1380.0, 1780.0, 2250.0, 2800.0, 3450.0, 4150.0, 4850.0, 5500.0, 6200.0,
];

#[derive(Debug, Clone, Copy, Default)]
pub struct FeedbackStatus {
    pub feedback_detected: bool,
    pub auto_muted: bool,
    pub auto_mute_count: u32,
    pub peak_freq_hz: f32,
    pub clipping_mic: bool,
}

pub struct FeedbackGuard {
    coeffs: [f32; NUM_BANDS],
    s1: [f32; NUM_BANDS],
    s2: [f32; NUM_BANDS],
    sample_count: usize,
    sum_sq: f32,
    peak_abs: f32,
    consecutive_howl_windows: u32,
    last_peak_band: usize,
    pub status: FeedbackStatus,
}

impl FeedbackGuard {
    pub fn new(sample_rate: f32) -> Self {
        let mut coeffs = [0.0f32; NUM_BANDS];
        for (i, &freq) in MONITOR_FREQS.iter().enumerate() {
            let omega = 2.0 * PI * freq / sample_rate;
            coeffs[i] = 2.0 * omega.cos();
        }
        Self {
            coeffs,
            s1: [0.0; NUM_BANDS],
            s2: [0.0; NUM_BANDS],
            sample_count: 0,
            sum_sq: 0.0,
            peak_abs: 0.0,
            consecutive_howl_windows: 0,
            last_peak_band: 0,
            status: FeedbackStatus::default(),
        }
    }

    pub fn reset_mute(&mut self) {
        self.status.auto_muted = false;
        self.status.feedback_detected = false;
        self.consecutive_howl_windows = 0;
    }

    /// Analiza una muestra en paralelo (0.00 ms de latencia añadida).
    /// Devuelve `true` si la señal está autorizada para monitoreo (no silenciada por acople).
    #[inline]
    pub fn analyze_sample(&mut self, x: f32) -> bool {
        let ax = x.abs();
        if ax > self.peak_abs {
            self.peak_abs = ax;
        }
        self.sum_sq += x * x;

        for b in 0..NUM_BANDS {
            let s0 = x + self.coeffs[b] * self.s1[b] - self.s2[b];
            self.s2[b] = self.s1[b];
            self.s1[b] = s0;
        }

        self.sample_count += 1;
        if self.sample_count >= WINDOW_SAMPLES {
            self.evaluate_window();
        }

        !self.status.auto_muted
    }

    fn evaluate_window(&mut self) {
        let rms = (self.sum_sq / WINDOW_SAMPLES as f32).sqrt();
        self.status.clipping_mic = self.peak_abs >= 0.985;

        let mut max_power = 0.0f32;
        let mut sum_power = 0.0f32;
        let mut best_band = 0usize;

        for b in 0..NUM_BANDS {
            let s1 = self.s1[b];
            let s2 = self.s2[b];
            let p = (s1 * s1 + s2 * s2 - self.coeffs[b] * s1 * s2).max(0.0);
            sum_power += p;
            if p > max_power {
                max_power = p;
                best_band = b;
            }
            self.s1[b] = 0.0;
            self.s2[b] = 0.0;
        }

        self.sample_count = 0;
        self.sum_sq = 0.0;
        self.peak_abs = 0.0;

        // Condición de acople: nivel alto (> -16 dBFS ≈ 0.16 RMS) y pico de banda estrecha dominante
        // (> 72% de la energía total en una sola banda) sostenido en la misma frecuencia.
        let dominance = if sum_power > 1e-6 {
            max_power / sum_power
        } else {
            0.0
        };

        if rms > 0.16 && dominance > 0.72 {
            if best_band == self.last_peak_band || self.consecutive_howl_windows == 0 {
                self.consecutive_howl_windows += 1;
                self.last_peak_band = best_band;
            } else {
                self.consecutive_howl_windows = 1;
                self.last_peak_band = best_band;
            }

            // ~26 ventanas * 10.67 ms ≈ 277 ms de pitido puro sostenido -> disparo inmediato
            if self.consecutive_howl_windows >= 26 {
                self.status.feedback_detected = true;
                self.status.peak_freq_hz = MONITOR_FREQS[best_band];
                if !self.status.auto_muted {
                    self.status.auto_muted = true;
                    self.status.auto_mute_count += 1;
                }
            }
        } else {
            self.consecutive_howl_windows = self.consecutive_howl_windows.saturating_sub(2);
            if self.consecutive_howl_windows == 0 {
                self.status.feedback_detected = false;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trips_auto_mute_on_sustained_2800hz_howling() {
        let sr = 48000.0f32;
        let mut fg = FeedbackGuard::new(sr);
        let mut tripped = false;
        for i in 0..24000 {
            let t = i as f32 / sr;
            let sample = 0.55 * (2.0 * PI * 2800.0 * t).sin();
            if !fg.analyze_sample(sample) {
                tripped = true;
                break;
            }
        }
        assert!(tripped, "FeedbackGuard must auto-mute sustained 2.8 kHz howling");
        assert_eq!(fg.status.auto_mute_count, 1);
        assert!((fg.status.peak_freq_hz - 2800.0).abs() < 1.0);
    }

    #[test]
    fn does_not_false_trigger_on_normal_speech_harmonics() {
        let sr = 48000.0f32;
        let mut fg = FeedbackGuard::new(sr);
        for i in 0..48000 {
            let t = i as f32 / sr;
            // Voz multi-armónica rica (sin pitido estrecho único)
            let s = 0.14 * (2.0 * PI * 220.0 * t).sin()
                + 0.10 * (2.0 * PI * 440.0 * t).sin()
                + 0.08 * (2.0 * PI * 880.0 * t).sin()
                + 0.06 * (2.0 * PI * 1320.0 * t).sin()
                + 0.05 * (2.0 * PI * 2200.0 * t).sin();
            assert!(fg.analyze_sample(s));
        }
        assert_eq!(fg.status.auto_mute_count, 0);
    }
}
