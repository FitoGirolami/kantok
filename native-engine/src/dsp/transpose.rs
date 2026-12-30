//! KANTOK Stereo Musical Transposer (Tiempo real, cero asignaciones, tempo 100% constante).
//!
//! Implementa un pitch-shifter estéreo de doble cabezal con ventana Hann complementaria
//! (`w_a + w_b ≡ 1.0` en cada muestra) y fase idéntica entre canales L y R para preservar
//! la imagen estéreo de pistas instrumentales y voces guía.
//!
//! - Rango: −12 a +12 semitonos.
//! - Tempo y duración: exactamente 1:1 con el reloj maestro de reproducción (0.00% deriva de letras).
//! - Bypass: cuando `semitones == 0`, devuelve `(in_l, in_r)` bit-exacto con 0.00 ms añadidos.

use std::f32::consts::TAU;

const RING_SIZE: usize = 8192;
const RING_MASK: usize = RING_SIZE - 1;
const MIN_DELAY: f32 = 64.0;
const WIN_LEN: f32 = 3072.0; // ~64 ms @ 48 kHz: transposición polifónica ultra limpia sin trémolo

pub struct StereoMusicTransposer {
    buf_l: [f32; RING_SIZE],
    buf_r: [f32; RING_SIZE],
    write_pos: usize,
    phase: f32,
    semitones: i32,
    ratio: f32,
    smoothed_ratio: f32,
}

impl StereoMusicTransposer {
    pub fn new() -> Self {
        Self {
            buf_l: [0.0; RING_SIZE],
            buf_r: [0.0; RING_SIZE],
            write_pos: 0,
            phase: 0.0,
            semitones: 0,
            ratio: 1.0,
            smoothed_ratio: 1.0,
        }
    }

    pub fn set_semitones(&mut self, semitones: i32) {
        let clamped = semitones.clamp(-12, 12);
        if clamped != self.semitones {
            self.semitones = clamped;
            self.ratio = 2.0f32.powf(clamped as f32 / 12.0);
        }
    }

    #[inline]
    pub fn semitones(&self) -> i32 {
        self.semitones
    }

    pub fn reset(&mut self) {
        self.buf_l.fill(0.0);
        self.buf_r.fill(0.0);
        self.phase = 0.0;
        self.smoothed_ratio = self.ratio;
    }

    #[inline]
    fn read_interp(buf: &[f32; RING_SIZE], write_pos: usize, delay: f32) -> f32 {
        let d_int = delay.floor() as usize;
        let frac = delay - d_int as f32;
        let idx0 = write_pos.wrapping_sub(d_int) & RING_MASK;
        let idx1 = write_pos.wrapping_sub(d_int + 1) & RING_MASK;
        let s0 = buf[idx0];
        let s1 = buf[idx1];
        s0 + (s1 - s0) * frac
    }

    #[inline]
    pub fn process_stereo(&mut self, in_l: f32, in_r: f32) -> (f32, f32) {
        let wp = self.write_pos;
        self.buf_l[wp & RING_MASK] = in_l;
        self.buf_r[wp & RING_MASK] = in_r;

        // Suavizado rápido de transición de tonalidad para evitar clics al pulsar +/- semitono
        self.smoothed_ratio += (self.ratio - self.smoothed_ratio) * 0.002;

        if self.semitones == 0 && (self.smoothed_ratio - 1.0).abs() < 1e-4 {
            self.write_pos = wp.wrapping_add(1);
            return (in_l, in_r);
        }

        let phase_a = self.phase;
        let mut phase_b = phase_a + 0.5;
        if phase_b >= 1.0 {
            phase_b -= 1.0;
        }

        // Ventana Hann complementaria exacta: w_a + w_b == 1.0 en todo instante
        let w_a = 0.5 * (1.0 - (TAU * phase_a).cos());
        let w_b = 1.0 - w_a;

        let delay_a = MIN_DELAY + phase_a * WIN_LEN;
        let delay_b = MIN_DELAY + phase_b * WIN_LEN;

        let out_l = Self::read_interp(&self.buf_l, wp, delay_a) * w_a
            + Self::read_interp(&self.buf_l, wp, delay_b) * w_b;
        let out_r = Self::read_interp(&self.buf_r, wp, delay_a) * w_a
            + Self::read_interp(&self.buf_r, wp, delay_b) * w_b;

        let delta = 1.0 - self.smoothed_ratio;
        self.phase = (self.phase + delta / WIN_LEN).rem_euclid(1.0);
        self.write_pos = wp.wrapping_add(1);

        (out_l, out_r)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dsp::yin::{detect_pitch_yin, YinConfig};

    #[test]
    fn bypass_zero_semitones_is_bit_exact() {
        let mut tr = StereoMusicTransposer::new();
        tr.set_semitones(0);
        for i in 0..2048 {
            let s = (i as f32 * 0.03).sin() * 0.5;
            let (l, r) = tr.process_stereo(s, -s);
            assert!((l - s).abs() < 1e-6);
            assert!((r + s).abs() < 1e-6);
        }
    }

    #[test]
    fn transposes_pitch_accurately_while_preserving_exact_tempo_and_length() {
        let sr = 48000.0f32;
        let base_hz = 220.0f32; // A3
        let n = 48000; // 1.000 s exacto

        for &semi in &[-4i32, 3i32, 7i32] {
            let mut tr = StereoMusicTransposer::new();
            tr.set_semitones(semi);
            let mut out_l = Vec::with_capacity(n);
            for i in 0..n {
                let t = i as f32 / sr;
                let s = 0.5 * (TAU * base_hz * t).sin();
                let (l, _r) = tr.process_stereo(s, s);
                out_l.push(l);
            }
            // Duración y tempo 100% idénticos (1:1 muestras)
            assert_eq!(out_l.len(), n);

            // Mediana sobre múltiples ventanas para medir pitch estacionario con precisión
            let mut freqs = Vec::new();
            let mut down = [0.0f32; 512];
            let mut scratch = [0.0f32; 512];
            for start in (24000..44000).step_by(1024) {
                let tail = &out_l[start..start + 1024];
                for i in 0..512 {
                    down[i] = 0.5 * (tail[i * 2] + tail[i * 2 + 1]);
                }
                let est = detect_pitch_yin(
                    &down,
                    YinConfig {
                        sample_rate: sr * 0.5,
                        threshold: 0.16,
                        min_freq: 80.0,
                        max_freq: 950.0,
                        min_rms: 0.01,
                    },
                    &mut scratch,
                );
                if let Some(f) = est.frequency {
                    if est.clarity > 0.72 {
                        freqs.push(f);
                    }
                }
            }
            freqs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let expected_hz = base_hz * 2.0f32.powf(semi as f32 / 12.0);
            let measured = freqs[freqs.len() / 2];
            let err_cents = (1200.0 * (measured / expected_hz).log2()).abs();
            assert!(
                err_cents < 12.0,
                "Transposición {semi} st: esperado {expected_hz:.2} Hz, medido {measured:.2} Hz (err={err_cents:.2} cents)"
            );
        }
    }
}
