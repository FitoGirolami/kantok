//! Calibrador físico de latencia de extremo a extremo mediante loopback acústico/eléctrico.
//!
//! Emite un pulso chirp determinista de 8 ms (500 Hz -> 4200 Hz) sobre la salida física y captura
//! 500 ms de la entrada en un buffer preasignado sin asignaciones en el hilo RT.
//! La correlación cruzada se calcula fuera del hilo RT para reportar latencia real medida
//! (o indicar honestamente `detected = false` si no existe cable/retorno físico).

use std::f32::consts::PI;

pub const CHIRP_LEN: usize = 384; // 8 ms @ 48 kHz
pub const CAPTURE_LEN: usize = 24000; // 500 ms @ 48 kHz

#[derive(Debug, Clone, serde::Serialize)]
pub struct LoopbackMeasurement {
    pub detected: bool,
    pub sample_rate: u32,
    pub measured_samples: Option<usize>,
    pub measured_ms: Option<f64>,
    pub peak_ratio: f64,
    pub note: String,
}

pub struct LoopbackCalibrator {
    chirp: [f32; CHIRP_LEN],
    capture: [f32; CAPTURE_LEN],
    active: bool,
    pos: usize,
    done: bool,
}

impl LoopbackCalibrator {
    pub fn new(sample_rate: f32) -> Self {
        let mut chirp = [0.0f32; CHIRP_LEN];
        let dur = CHIRP_LEN as f32 / sample_rate;
        let f0 = 500.0f32;
        let f1 = 4200.0f32;
        let k = (f1 / f0).ln() / dur;

        for i in 0..CHIRP_LEN {
            let t = i as f32 / sample_rate;
            let win = 0.5 * (1.0 - (2.0 * PI * i as f32 / (CHIRP_LEN as f32 - 1.0)).cos());
            let phase = 2.0 * PI * f0 * ((k * t).exp() - 1.0) / k;
            chirp[i] = 0.42 * win * phase.sin();
        }

        Self {
            chirp,
            capture: [0.0; CAPTURE_LEN],
            active: false,
            pos: 0,
            done: false,
        }
    }

    pub fn trigger(&mut self) {
        self.capture.fill(0.0);
        self.pos = 0;
        self.done = false;
        self.active = true;
    }

    #[inline]
    pub fn is_active(&self) -> bool {
        self.active
    }

    #[inline]
    pub fn is_done(&self) -> bool {
        self.done
    }

    #[inline]
    pub fn capture_slice(&self) -> &[f32; CAPTURE_LEN] {
        &self.capture
    }

    /// Analiza un buffer capturado externo usando exactamente el mismo chirp de referencia.
    pub fn analyze_external(sample_rate: u32, capture: &[f32; CAPTURE_LEN]) -> LoopbackMeasurement {
        let mut ref_cal = Self::new(sample_rate as f32);
        ref_cal.capture.copy_from_slice(capture);
        ref_cal.analyze(sample_rate)
    }

    /// Llamado en cada muestra del callback RT (0 asignaciones).
    #[inline]
    pub fn step_rt(&mut self, mic_in: f32) -> f32 {
        if !self.active {
            return 0.0;
        }
        let out = if self.pos < CHIRP_LEN {
            self.chirp[self.pos]
        } else {
            0.0
        };
        if self.pos < CAPTURE_LEN {
            self.capture[self.pos] = mic_in;
        }
        self.pos += 1;
        if self.pos >= CAPTURE_LEN {
            self.active = false;
            self.done = true;
        }
        out
    }

    /// Analiza fuera del hilo RT la correlación cruzada entre `chirp` y `capture`.
    pub fn analyze(&self, sample_rate: u32) -> LoopbackMeasurement {
        let max_lag = CAPTURE_LEN.saturating_sub(CHIRP_LEN);
        let mut best_lag = 0usize;
        let mut best_corr = 0.0f64;
        let mut sum_abs = 0.0f64;
        let mut count = 0usize;

        // Ignorar lag < 16 muestras (< 0.33 ms) para descartar diafonía instantánea
        let min_lag = 16usize;
        for lag in min_lag..max_lag {
            let mut acc = 0.0f64;
            for j in 0..CHIRP_LEN {
                acc += (self.capture[lag + j] as f64) * (self.chirp[j] as f64);
            }
            let abs_acc = acc.abs();
            sum_abs += abs_acc;
            count += 1;
            if abs_acc > best_corr {
                best_corr = abs_acc;
                best_lag = lag;
            }
        }

        let mean_abs = if count > 0 {
            sum_abs / count as f64
        } else {
            1e-9
        };
        let peak_ratio = if mean_abs > 1e-9 {
            best_corr / mean_abs
        } else {
            0.0
        };

        // Requerir pico nítido (ratio >= 6.5 y amplitud de correlación mínima > 0.08)
        if peak_ratio >= 6.5 && best_corr > 0.08 {
            let ms = (best_lag as f64 / sample_rate as f64) * 1000.0;
            LoopbackMeasurement {
                detected: true,
                sample_rate,
                measured_samples: Some(best_lag),
                measured_ms: Some((ms * 100.0).round() / 100.0),
                peak_ratio: (peak_ratio * 100.0).round() / 100.0,
                note: "Medición física de loopback detectada con correlación nítida.".into(),
            }
        } else {
            LoopbackMeasurement {
                detected: false,
                sample_rate,
                measured_samples: None,
                measured_ms: None,
                peak_ratio: (peak_ratio * 100.0).round() / 100.0,
                note: "No se detectó retorno físico de loopback (conecte cable físico salida->entrada en Focusrite Scarlett Solo para medición real).".into(),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_exact_delay_on_simulated_loopback() {
        let sr = 48000u32;
        let mut cal = LoopbackCalibrator::new(sr as f32);
        cal.trigger();
        let true_delay = 384usize; // 8.00 ms @ 48 kHz
        let mut delay_line = vec![0.0f32; CAPTURE_LEN + true_delay];

        for i in 0..CAPTURE_LEN {
            let delayed_in = if i >= true_delay {
                delay_line[i - true_delay] * 0.75
            } else {
                0.0
            };
            let out = cal.step_rt(delayed_in);
            delay_line[i] = out;
        }
        assert!(cal.is_done());
        let res = cal.analyze(sr);
        assert!(res.detected, "must detect loopback signal");
        assert_eq!(res.measured_samples, Some(true_delay));
        assert!((res.measured_ms.unwrap() - 8.0).abs() < 0.05);
    }
}
