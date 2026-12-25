//! KANTOK Vocal Match Nativo — Cadena IIR cero-lookahead y cero asignaciones.
//!
//! Input -> HPF (85 Hz) -> EQ 4 bandas (240 / 550 / 3200 / 10000 Hz)
//!       -> De-Esser dinámico (6800 Hz sidechain)
//!       -> Compresor vocal 0-lookahead (desactivado en modo Live para mínima latencia/coloración)
//!       -> Saturación armónica suave (opcional)
//!       -> Soft-knee brickwall limiter (-0.8 dBFS, 0.00 ms lookahead) -> Output

use std::f32::consts::PI;

#[derive(Debug, Clone, Copy)]
pub struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    pub const fn identity() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    pub fn set_highpass(&mut self, sr: f32, freq: f32, q: f32) {
        let w0 = 2.0 * PI * (freq.clamp(20.0, sr * 0.45) / sr);
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let a0 = 1.0 + alpha;
        self.b0 = ((1.0 + cos_w0) * 0.5) / a0;
        self.b1 = -(1.0 + cos_w0) / a0;
        self.b2 = ((1.0 + cos_w0) * 0.5) / a0;
        self.a1 = (-2.0 * cos_w0) / a0;
        self.a2 = (1.0 - alpha) / a0;
    }

    pub fn set_bandpass(&mut self, sr: f32, freq: f32, q: f32) {
        let w0 = 2.0 * PI * (freq.clamp(40.0, sr * 0.45) / sr);
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let a0 = 1.0 + alpha;
        self.b0 = alpha / a0;
        self.b1 = 0.0;
        self.b2 = -alpha / a0;
        self.a1 = (-2.0 * cos_w0) / a0;
        self.a2 = (1.0 - alpha) / a0;
    }

    pub fn set_peaking(&mut self, sr: f32, freq: f32, q: f32, gain_db: f32) {
        let a = 10.0f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * (freq.clamp(30.0, sr * 0.45) / sr);
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));
        let a0 = 1.0 + alpha / a;
        self.b0 = (1.0 + alpha * a) / a0;
        self.b1 = (-2.0 * cos_w0) / a0;
        self.b2 = (1.0 - alpha * a) / a0;
        self.a1 = (-2.0 * cos_w0) / a0;
        self.a2 = (1.0 - alpha / a) / a0;
    }

    pub fn set_highshelf(&mut self, sr: f32, freq: f32, gain_db: f32) {
        let a = 10.0f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * (freq.clamp(100.0, sr * 0.45) / sr);
        let cos_w0 = w0.cos();
        let sin_w0 = w0.sin();
        let sqrt_a = a.sqrt();
        let alpha = sin_w0 * 0.5 * ((a + 1.0 / a) * (1.0 / 0.707 - 1.0) + 2.0).max(0.01).sqrt();
        let a0 = (a + 1.0) - (a - 1.0) * cos_w0 + 2.0 * sqrt_a * alpha;
        self.b0 = (a * ((a + 1.0) + (a - 1.0) * cos_w0 + 2.0 * sqrt_a * alpha)) / a0;
        self.b1 = (-2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w0)) / a0;
        self.b2 = (a * ((a + 1.0) + (a - 1.0) * cos_w0 - 2.0 * sqrt_a * alpha)) / a0;
        self.a1 = (2.0 * ((a - 1.0) - (a + 1.0) * cos_w0)) / a0;
        self.a2 = ((a + 1.0) - (a - 1.0) * cos_w0 - 2.0 * sqrt_a * alpha) / a0;
    }

    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        // Direct Form II Transposed (estabilidad numérica excelente en float32)
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

#[derive(Debug, Clone, Copy)]
pub struct VocalMatchTargets {
    pub high_pass_hz: f32,
    pub warmth_gain_db: f32,
    pub low_mid_gain_db: f32,
    pub presence_gain_db: f32,
    pub air_gain_db: f32,
    pub de_esser_max_cut_db: f32,
    pub saturation_drive: f32,
}

impl Default for VocalMatchTargets {
    fn default() -> Self {
        Self {
            high_pass_hz: 85.0,
            warmth_gain_db: 1.4,
            low_mid_gain_db: -1.2,
            presence_gain_db: 2.6,
            air_gain_db: 1.5,
            de_esser_max_cut_db: 5.5,
            saturation_drive: 0.14,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct VocalMatchConfig {
    pub enabled: bool,
    pub intensity: f32,          // 0..100
    pub compression_amount: f32, // 0..100
    pub live_mode: bool,
}

impl Default for VocalMatchConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            intensity: 60.0,
            compression_amount: 0.0,
            live_mode: true,
        }
    }
}

pub struct VocalMatchDsp {
    sample_rate: f32,
    targets: VocalMatchTargets,
    config: VocalMatchConfig,

    hpf: Biquad,
    eq_warmth: Biquad,
    eq_low_mid: Biquad,
    eq_presence: Biquad,
    eq_air: Biquad,

    // De-Esser dinámico sin FFT (bandpass 6.8 kHz + detector de envolvente)
    sibilance_bp: Biquad,
    sibilance_env: f32,
    body_env: f32,

    // Compresor vocal 0-lookahead (envolvente RMS rápida)
    comp_env: f32,
    limiter_reduction_db: f32,
}

impl VocalMatchDsp {
    pub fn new(sample_rate: f32) -> Self {
        let mut dsp = Self {
            sample_rate,
            targets: VocalMatchTargets::default(),
            config: VocalMatchConfig::default(),
            hpf: Biquad::identity(),
            eq_warmth: Biquad::identity(),
            eq_low_mid: Biquad::identity(),
            eq_presence: Biquad::identity(),
            eq_air: Biquad::identity(),
            sibilance_bp: Biquad::identity(),
            sibilance_env: 0.0,
            body_env: 0.0,
            comp_env: 0.0,
            limiter_reduction_db: 0.0,
        };
        dsp.sibilance_bp.set_bandpass(sample_rate, 6800.0, 2.2);
        dsp.recompute_filters();
        dsp
    }

    pub fn set_targets(&mut self, targets: VocalMatchTargets) {
        self.targets = targets;
        self.recompute_filters();
    }

    pub fn update_config(&mut self, config: VocalMatchConfig) {
        self.config = config;
        self.recompute_filters();
    }

    fn recompute_filters(&mut self) {
        let scale = if self.config.enabled {
            (self.config.intensity / 100.0).clamp(0.0, 1.0)
        } else {
            0.0
        };
        self.hpf
            .set_highpass(self.sample_rate, self.targets.high_pass_hz.clamp(60.0, 140.0), 0.707);
        self.eq_warmth.set_peaking(
            self.sample_rate,
            240.0,
            1.1,
            self.targets.warmth_gain_db.clamp(-4.0, 4.0) * scale,
        );
        self.eq_low_mid.set_peaking(
            self.sample_rate,
            550.0,
            1.2,
            self.targets.low_mid_gain_db.clamp(-3.5, 3.5) * scale,
        );
        self.eq_presence.set_peaking(
            self.sample_rate,
            3200.0,
            1.0,
            self.targets.presence_gain_db.clamp(-4.5, 4.5) * scale,
        );
        self.eq_air.set_highshelf(
            self.sample_rate,
            10000.0,
            self.targets.air_gain_db.clamp(-4.0, 4.0) * scale,
        );
    }

    #[inline]
    pub fn limiter_reduction_db(&self) -> f32 {
        self.limiter_reduction_db
    }

    /// Limitador soft-knee brickwall a -0.8 dBFS (0.00 ms lookahead, 0 asignaciones).
    #[inline]
    pub fn soft_limit(x: f32) -> f32 {
        const CEILING: f32 = 0.912; // -0.8 dBFS
        const KNEE_START: f32 = 0.65;
        let ax = x.abs();
        if ax <= KNEE_START {
            x
        } else {
            let excess = (ax - KNEE_START) / (1.0 - KNEE_START);
            let shaped = KNEE_START + (CEILING - KNEE_START) * (excess * 1.85).tanh();
            x.signum() * shaped.min(CEILING)
        }
    }

    #[inline]
    pub fn process_sample(&mut self, input: f32) -> f32 {
        // Siempre aplicar HPF de seguridad (limpia rumble DC/viento)
        let mut x = self.hpf.process(input);

        if self.config.enabled && self.config.intensity > 0.001 {
            x = self.eq_warmth.process(x);
            x = self.eq_low_mid.process(x);
            x = self.eq_presence.process(x);
            x = self.eq_air.process(x);

            // De-Esser reactivo (resta proporcional de banda 6.8 kHz cuando sibilancia supera umbral)
            let sib = self.sibilance_bp.process(x);
            let sib_abs = sib.abs();
            let body_abs = x.abs();
            self.sibilance_env = self.sibilance_env * 0.985 + sib_abs * 0.015;
            self.body_env = self.body_env * 0.992 + body_abs * 0.008;

            if self.sibilance_env > 0.025 && self.sibilance_env > self.body_env * 0.32 {
                let excess = ((self.sibilance_env / (self.body_env + 1e-4)) - 0.32).clamp(0.0, 1.0);
                let max_cut = (self.targets.de_esser_max_cut_db / 12.0).clamp(0.0, 0.65);
                let atten = excess * max_cut * (self.config.intensity / 100.0);
                x -= sib * atten;
            }

            // En modos Studio/Natural/Intensa: compresión suave 0-lookahead + saturación armónica sutil
            if !self.config.live_mode && self.config.compression_amount > 1.0 {
                let comp_f = (self.config.compression_amount / 100.0).clamp(0.0, 1.0);
                let ax = x.abs();
                let atk = 0.012;
                let rel = 0.0004;
                if ax > self.comp_env {
                    self.comp_env += (ax - self.comp_env) * atk;
                } else {
                    self.comp_env += (ax - self.comp_env) * rel;
                }
                let thresh = 0.25 - comp_f * 0.12;
                if self.comp_env > thresh {
                    let ratio = 1.0 + comp_f * 3.5;
                    let over = self.comp_env / thresh;
                    let gain = over.powf((1.0 / ratio) - 1.0);
                    x *= gain * (1.0 + comp_f * 0.25);
                }

                // Saturación armónica moderada paralela
                let drive = (self.targets.saturation_drive * (self.config.intensity / 100.0))
                    .clamp(0.0, 0.30);
                if drive > 0.005 {
                    let k = 1.0 + drive * 4.5;
                    let sat = (k * x).tanh() / k.tanh();
                    x = x * (1.0 - drive * 0.4) + sat * (drive * 0.4);
                }
            }
        }

        let limited = Self::soft_limit(x);
        if x.abs() > 1e-5 && limited.abs() < x.abs() {
            let gr = 20.0 * (limited.abs() / x.abs()).log10();
            self.limiter_reduction_db = self.limiter_reduction_db * 0.9 + gr * 0.1;
        } else {
            self.limiter_reduction_db *= 0.95;
        }
        limited
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn soft_limiter_never_exceeds_ceiling() {
        for level in [0.2f32, 0.7, 1.0, 2.5, -3.0] {
            let y = VocalMatchDsp::soft_limit(level);
            assert!(y.abs() <= 0.913, "limiter exceeded ceiling: {y}");
        }
    }
}
