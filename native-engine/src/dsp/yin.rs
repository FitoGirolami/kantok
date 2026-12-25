//! Implementación pura en tiempo real (cero asignaciones) del algoritmo YIN
//! (de Cheveigné & Kawahara, 2002) para detección de f0 vocal.

#[derive(Debug, Clone, Copy)]
pub struct YinConfig {
    pub sample_rate: f32,
    pub threshold: f32,
    pub min_freq: f32,
    pub max_freq: f32,
    pub min_rms: f32,
}

#[derive(Debug, Clone, Copy)]
pub struct PitchEstimate {
    pub frequency: Option<f32>,
    pub clarity: f32,
    pub rms: f32,
}

/// Detecta f0 sobre `buffer` usando únicamente `scratch` preasignado (sin heap allocations).
pub fn detect_pitch_yin(buffer: &[f32], cfg: YinConfig, scratch: &mut [f32]) -> PitchEstimate {
    let n = buffer.len();
    if n < 8 {
        return PitchEstimate {
            frequency: None,
            clarity: 0.0,
            rms: 0.0,
        };
    }

    let mut sum_sq = 0.0f32;
    for &s in buffer {
        sum_sq += s * s;
    }
    let rms = (sum_sq / n as f32).sqrt();
    if rms < cfg.min_rms {
        return PitchEstimate {
            frequency: None,
            clarity: 0.0,
            rms,
        };
    }

    let half_n = n / 2;
    let min_lag = ((cfg.sample_rate / cfg.max_freq).floor() as usize).max(2);
    let max_lag = ((cfg.sample_rate / cfg.min_freq).ceil() as usize)
        .min(half_n.saturating_sub(1))
        .min(scratch.len().saturating_sub(1));

    if max_lag <= min_lag {
        return PitchEstimate {
            frequency: None,
            clarity: 0.0,
            rms,
        };
    }

    scratch[0] = 1.0;

    let mut running_sum = 0.0f32;
    for tau in 1..=max_lag {
        let mut diff_sum = 0.0f32;
        for j in 0..half_n {
            let delta = buffer[j] - buffer[j + tau];
            diff_sum += delta * delta;
        }
        running_sum += diff_sum;
        scratch[tau] = if running_sum > 0.0 {
            (diff_sum * tau as f32) / running_sum
        } else {
            1.0
        };
    }

    let mut tau_estimate: Option<usize> = None;
    let mut tau = min_lag;
    while tau <= max_lag {
        if scratch[tau] < cfg.threshold {
            while tau + 1 <= max_lag && scratch[tau + 1] < scratch[tau] {
                tau += 1;
            }
            tau_estimate = Some(tau);
            break;
        }
        tau += 1;
    }

    let tau_est = match tau_estimate {
        Some(t) => t,
        None => {
            let mut min_val = 1.0f32;
            let mut best_tau: Option<usize> = None;
            for t in min_lag..=max_lag {
                if scratch[t] < min_val {
                    min_val = scratch[t];
                    best_tau = Some(t);
                }
            }
            if let Some(bt) = best_tau {
                if min_val < 0.32 {
                    bt
                } else {
                    return PitchEstimate {
                        frequency: None,
                        clarity: (1.0 - min_val).max(0.0),
                        rms,
                    };
                }
            } else {
                return PitchEstimate {
                    frequency: None,
                    clarity: 0.0,
                    rms,
                };
            }
        }
    };

    let mut better_tau = tau_est as f32;
    if tau_est > min_lag && tau_est < max_lag {
        let s0 = scratch[tau_est - 1];
        let s1 = scratch[tau_est];
        let s2 = scratch[tau_est + 1];
        let denom = 2.0 * (2.0 * s1 - s2 - s0);
        if denom.abs() > 1e-12 {
            let shift = (s2 - s0) / denom;
            if shift.abs() <= 1.0 {
                better_tau = tau_est as f32 + shift;
            }
        }
    }

    let frequency = cfg.sample_rate / better_tau;
    let clarity = (1.0 - scratch[tau_est]).clamp(0.0, 1.0);

    if !frequency.is_finite() || frequency < cfg.min_freq || frequency > cfg.max_freq {
        return PitchEstimate {
            frequency: None,
            clarity: 0.0,
            rms,
        };
    }

    PitchEstimate {
        frequency: Some(frequency),
        clarity,
        rms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_440hz_sine_accurately() {
        let sr = 24000.0f32;
        let mut buf = [0.0f32; 512];
        let mut scratch = [0.0f32; 512];
        for i in 0..buf.len() {
            let t = i as f32 / sr;
            buf[i] = 0.5 * (2.0 * std::f32::consts::PI * 440.0 * t).sin();
        }
        let est = detect_pitch_yin(
            &buf,
            YinConfig {
                sample_rate: sr,
                threshold: 0.14,
                min_freq: 95.0,
                max_freq: 950.0,
                min_rms: 0.005,
            },
            &mut scratch,
        );
        let f = est.frequency.expect("must detect 440 Hz");
        assert!((f - 440.0).abs() < 1.0, "expected ~440 Hz, got {f}");
        assert!(est.clarity > 0.95);
    }
}
