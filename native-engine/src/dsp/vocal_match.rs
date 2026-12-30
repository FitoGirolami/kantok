//! KANTOK Vocal Match Nativo — Cadena IIR cero-lookahead + Reverberación algorítmica Schroeder
//! (100% preasignada, cero asignaciones en RT, 0.00 ms añadidos a la señal directa).
//!
//! Input -> HPF (per-song) -> EQ 4 bandas (Warmth / LowMid / Presence / Air)
//!       -> De-Esser dinámico (6.8 kHz)
//!       -> Compresor vocal 0-lookahead (umbral y ratio desde vocal_match.json)
//!       -> Saturación armónica cálida paralela
//!       -> Reverberación vocal paralela adaptada al tema (4 comb + 2 allpass, 0.00 ms dry latency)
//!       -> Limitador soft-knee brickwall (-0.8 dBFS) -> Output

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
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/// Reverberación vocal Schroeder/Freeverb preasignada (0 asignaciones, 0.00 ms latencia dry).
struct FixedComb<const N: usize> {
    buf: [f32; N],
    idx: usize,
    lp: f32,
}

impl<const N: usize> FixedComb<N> {
    fn new() -> Self {
        Self {
            buf: [0.0; N],
            idx: 0,
            lp: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32, feedback: f32, damp: f32) -> f32 {
        let out = self.buf[self.idx];
        self.lp = out * (1.0 - damp) + self.lp * damp;
        self.buf[self.idx] = x + self.lp * feedback;
        self.idx += 1;
        if self.idx >= N {
            self.idx = 0;
        }
        out
    }
}

struct FixedAllpass<const N: usize> {
    buf: [f32; N],
    idx: usize,
}

impl<const N: usize> FixedAllpass<N> {
    fn new() -> Self {
        Self {
            buf: [0.0; N],
            idx: 0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let buf_out = self.buf[self.idx];
        let y = -x + buf_out;
        self.buf[self.idx] = x + buf_out * 0.5;
        self.idx += 1;
        if self.idx >= N {
            self.idx = 0;
        }
        y
    }
}

struct VocalPlateReverb {
    c1: FixedComb<1237>,
    c2: FixedComb<1399>,
    c3: FixedComb<1559>,
    c4: FixedComb<1721>,
    ap1: FixedAllpass<263>,
    ap2: FixedAllpass<577>,
}

impl VocalPlateReverb {
    fn new() -> Self {
        Self {
            c1: FixedComb::new(),
            c2: FixedComb::new(),
            c3: FixedComb::new(),
            c4: FixedComb::new(),
            ap1: FixedAllpass::new(),
            ap2: FixedAllpass::new(),
        }
    }

    #[inline]
    fn process(&mut self, x: f32, decay_sec: f32) -> f32 {
        let fb = (0.70 + (decay_sec.clamp(0.6, 2.4) - 0.6) * 0.085).clamp(0.68, 0.86);
        let damp = 0.34;
        let sum = self.c1.process(x, fb, damp)
            + self.c2.process(x, fb, damp)
            + self.c3.process(x, fb, damp)
            + self.c4.process(x, fb, damp);
        let d1 = self.ap1.process(sum * 0.25);
        self.ap2.process(d1)
    }
}

/// Doblador vocal paralelo preasignado (0 asignaciones RT, 0.00 ms añadidos a la voz directa).
/// Genera engrosamiento natural de estudio mediante micro-retardo modulado (~16–21 ms).
struct VocalDoubler {
    buf: [f32; 2048],
    write_idx: usize,
    lfo_phase: f32,
}

impl VocalDoubler {
    fn new() -> Self {
        Self {
            buf: [0.0; 2048],
            write_idx: 0,
            lfo_phase: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32, sr: f32) -> f32 {
        self.buf[self.write_idx & 2047] = x;
        self.lfo_phase += 0.85 / sr;
        if self.lfo_phase >= 1.0 {
            self.lfo_phase -= 1.0;
        }
        let mod_ms = 17.5 + 3.2 * (2.0 * PI * self.lfo_phase).sin();
        let delay = (mod_ms * 0.001 * sr).clamp(128.0, 1800.0);
        let d_int = delay.floor() as usize;
        let frac = delay - d_int as f32;
        let s0 = self.buf[self.write_idx.wrapping_sub(d_int) & 2047];
        let s1 = self.buf[self.write_idx.wrapping_sub(d_int + 1) & 2047];
        self.write_idx = self.write_idx.wrapping_add(1);
        s0 + (s1 - s0) * frac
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
    pub compressor_threshold_db: f32,
    pub compressor_ratio: f32,
    pub saturation_drive: f32,
    pub reverb_wet: f32,
    pub reverb_decay_sec: f32,
}

impl Default for VocalMatchTargets {
    fn default() -> Self {
        Self {
            high_pass_hz: 90.0,
            warmth_gain_db: 1.4,
            low_mid_gain_db: -1.0,
            presence_gain_db: 2.8,
            air_gain_db: 1.6,
            de_esser_max_cut_db: 5.0,
            compressor_threshold_db: -16.0,
            compressor_ratio: 3.2,
            saturation_drive: 0.14,
            reverb_wet: 0.24,
            reverb_decay_sec: 1.45,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct VocalMatchConfig {
    pub enabled: bool,
    pub intensity: f32,          // 0..100
    pub compression_amount: f32, // 0..100
    pub reverb_amount: f32,      // 0..100
    pub saturation_amount: f32,  // 0..100
    pub doubler_amount: f32,     // 0..100
    pub depth: f32,              // −100..+100 (cuerpo/graves vocales)
    pub brightness: f32,         // −100..+100 (presencia/brillo vocal)
    pub live_mode: bool,
}

impl Default for VocalMatchConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            intensity: 80.0,
            compression_amount: 55.0,
            reverb_amount: 24.0,
            saturation_amount: 18.0,
            doubler_amount: 12.0,
            depth: 5.0,
            brightness: 10.0,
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

    sibilance_bp: Biquad,
    sibilance_env: f32,
    body_env: f32,

    comp_env: f32,
    reverb: VocalPlateReverb,
    doubler: VocalDoubler,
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
            reverb: VocalPlateReverb::new(),
            doubler: VocalDoubler::new(),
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
        let depth_db = (self.config.depth.clamp(-100.0, 100.0) / 100.0) * 5.5;
        let bright_db = (self.config.brightness.clamp(-100.0, 100.0) / 100.0) * 5.0;

        self.hpf.set_highpass(
            self.sample_rate,
            self.targets.high_pass_hz.clamp(70.0, 140.0),
            0.707,
        );
        self.eq_warmth.set_peaking(
            self.sample_rate,
            220.0,
            1.0,
            (self.targets.warmth_gain_db.clamp(-4.0, 4.0) * scale + depth_db).clamp(-7.5, 8.0),
        );
        self.eq_low_mid.set_peaking(
            self.sample_rate,
            550.0,
            1.2,
            (self.targets.low_mid_gain_db.clamp(-3.5, 3.5) * scale + depth_db * 0.25)
                .clamp(-5.5, 5.5),
        );
        self.eq_presence.set_peaking(
            self.sample_rate,
            3300.0,
            1.0,
            (self.targets.presence_gain_db.clamp(-4.5, 4.5) * scale + bright_db * 0.85)
                .clamp(-6.5, 7.5),
        );
        self.eq_air.set_highshelf(
            self.sample_rate,
            9500.0,
            (self.targets.air_gain_db.clamp(-4.0, 4.0) * scale + bright_db * 0.9)
                .clamp(-6.5, 7.5),
        );
    }

    #[inline]
    pub fn limiter_reduction_db(&self) -> f32 {
        self.limiter_reduction_db
    }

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
        let mut x = self.hpf.process(input);

        if self.config.enabled && self.config.intensity > 0.001 {
            let int_f = (self.config.intensity / 100.0).clamp(0.0, 1.0);
            x = self.eq_warmth.process(x);
            x = self.eq_low_mid.process(x);
            x = self.eq_presence.process(x);
            x = self.eq_air.process(x);

            // De-Esser dinámico 6.8 kHz
            let sib = self.sibilance_bp.process(x);
            let sib_abs = sib.abs();
            let body_abs = x.abs();
            self.sibilance_env = self.sibilance_env * 0.985 + sib_abs * 0.015;
            self.body_env = self.body_env * 0.992 + body_abs * 0.008;

            if self.sibilance_env > 0.025 && self.sibilance_env > self.body_env * 0.32 {
                let excess = ((self.sibilance_env / (self.body_env + 1e-4)) - 0.32).clamp(0.0, 1.0);
                let max_cut = (self.targets.de_esser_max_cut_db / 12.0).clamp(0.0, 0.65);
                x -= sib * (excess * max_cut * int_f);
            }

            // Compresor vocal cero-lookahead (opera incluso en Smart Voice / Live con 0.00 ms de retardo)
            if self.config.compression_amount > 1.0 {
                let comp_f = (self.config.compression_amount / 100.0).clamp(0.0, 1.0);
                let ax = x.abs();
                let atk = 0.014;
                let rel = 0.0005;
                if ax > self.comp_env {
                    self.comp_env += (ax - self.comp_env) * atk;
                } else {
                    self.comp_env += (ax - self.comp_env) * rel;
                }
                let base_thresh = 10.0f32.powf(self.targets.compressor_threshold_db.clamp(-24.0, -8.0) / 20.0);
                let thresh = (base_thresh * (1.15 - comp_f * 0.35)).clamp(0.06, 0.38);
                if self.comp_env > thresh {
                    let ratio = 1.0 + (self.targets.compressor_ratio.clamp(1.5, 6.0) - 1.0) * comp_f;
                    let over = self.comp_env / thresh;
                    let gain = over.powf((1.0 / ratio) - 1.0);
                    // Make-up gain musical moderado para presencia clara en monitores
                    x *= gain * (1.0 + comp_f * 0.35);
                }

                // Saturación armónica moderada controlada por Voice Designer + Vocal Match
                let sat_ctrl = (self.config.saturation_amount / 100.0).clamp(0.0, 1.0);
                let drive = (self.targets.saturation_drive * int_f * 0.65 + sat_ctrl * 0.38)
                    .clamp(0.0, 0.42);
                if drive > 0.005 {
                    let k = 1.0 + drive * 5.2;
                    let sat = (k * x).tanh() / k.tanh();
                    x = x * (1.0 - drive * 0.45) + sat * (drive * 0.45);
                }
            } else if self.config.saturation_amount > 1.0 {
                let sat_ctrl = (self.config.saturation_amount / 100.0).clamp(0.0, 1.0);
                let drive = (sat_ctrl * 0.38).clamp(0.0, 0.42);
                let k = 1.0 + drive * 5.2;
                let sat = (k * x).tanh() / k.tanh();
                x = x * (1.0 - drive * 0.45) + sat * (drive * 0.45);
            }

            // Doblaje vocal paralelo de estudio (0.00 ms sobre la señal directa)
            if self.config.doubler_amount > 1.0 {
                let dbl_mix = ((self.config.doubler_amount / 100.0).clamp(0.0, 1.0)) * 0.36;
                let dbl = self.doubler.process(x, self.sample_rate);
                x = x * (1.0 - dbl_mix * 0.3) + dbl * dbl_mix;
            }

            // Reverberación paralela adaptada al tema (0.00 ms añadidos a la señal directa, segura para monitores)
            if self.config.reverb_amount > 1.0 {
                let rev_scale = (self.config.reverb_amount / 100.0).clamp(0.0, 1.0);
                let song_wet = self.targets.reverb_wet.clamp(0.08, 0.35);
                // Tope seguro de reverb (0.28) para dar espacio profesional sin excitar acoples en altavoces
                let eff_wet = (song_wet * rev_scale * 1.15).clamp(0.0, 0.28);
                let rev_tail = self.reverb.process(x, self.targets.reverb_decay_sec);
                x += rev_tail * eff_wet;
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

    #[test]
    fn vocal_reverb_produces_audible_tail_after_impulse() {
        let mut dsp = VocalMatchDsp::new(48000.0);
        dsp.update_config(VocalMatchConfig {
            enabled: true,
            intensity: 80.0,
            compression_amount: 55.0,
            reverb_amount: 30.0,
            saturation_amount: 20.0,
            doubler_amount: 25.0,
            depth: 10.0,
            brightness: 15.0,
            live_mode: true,
        });
        let _ = dsp.process_sample(0.6);
        let mut tail_energy = 0.0f32;
        for i in 1..6000 {
            let y = dsp.process_sample(0.0);
            if i > 1200 {
                tail_energy += y * y;
            }
        }
        assert!(
            tail_energy > 1e-4,
            "La reverberación adaptada debe generar cola audible (energy={tail_energy})"
        );
    }
}
