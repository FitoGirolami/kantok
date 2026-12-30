//! Suite científica de benchmarking y diagnóstico de hardware del Motor Nativo KANTOK.
//!
//! Distingue explícitamente:
//! - Mediciones reales ejecutadas en el hardware actual (inventario ASIO/WASAPI, periodos reales
//!   reportados por IAudioClient, tiempos reales de callback DSP en µs, precisión de afinación
//!   en ±25/±50/±100 cents y xruns reales en prueba de estrés).
//! - Validaciones físicas pendientes de hardware externo (loopback eléctrico con Focusrite
//!   Scarlett Solo + ASIO y pruebas soak de 30/60 minutos).

use std::f32::consts::PI;
use std::time::Instant;

use serde::Serialize;

use crate::audio::{discover_all_audio_devices, DetectedAudioInventory};
use crate::dsp::feedback_guard::FeedbackGuard;
use crate::dsp::psola::{KantokPsolaEngine, PitchConfig, PitchMode};
use crate::dsp::yin::{detect_pitch_yin, YinConfig};
use crate::state::{NativePreset, RealtimeAudioProcessor, SharedEngineState};

#[derive(Debug, Serialize)]
pub struct BufferBenchResult {
    pub buffer_frames: usize,
    pub sample_rate: u32,
    pub block_budget_us: f64,
    pub callbacks_executed: usize,
    pub simulated_audio_seconds: f64,
    pub mean_callback_us: f64,
    pub p95_callback_us: f64,
    pub max_callback_us: f64,
    pub mean_cpu_percent: f64,
    pub max_cpu_percent: f64,
    pub xruns_over_budget: usize,
}

#[derive(Debug, Serialize)]
pub struct PitchAccuracyCase {
    pub test_name: String,
    pub input_offset_cents: f32,
    pub target_hz: f32,
    pub measured_output_hz: f32,
    pub residual_error_cents: f32,
    pub passed: bool,
}

#[derive(Debug, Serialize)]
pub struct NativeBenchmarkReport {
    pub schema_version: String,
    pub engine_version: String,
    pub generated_at_unix_s: u64,
    pub architecture: String,
    pub sample_rate_hz: u32,
    pub algorithmic_latency_live_samples: usize,
    pub algorithmic_latency_live_ms: f64,
    pub algorithmic_latency_studio_samples: usize,
    pub algorithmic_latency_studio_ms: f64,
    pub hardware_inventory: DetectedAudioInventory,
    pub dsp_buffer_benchmarks: Vec<BufferBenchResult>,
    pub pitch_accuracy_tests: Vec<PitchAccuracyCase>,
    pub feedback_guard_verified: bool,
    pub zero_intensity_bypass_verified: bool,
    pub physical_loopback_validation: PhysicalLoopbackStatus,
    pub soak_stability_validation: SoakValidationStatus,
    pub live_stage_ready: bool,
    pub honesty_disclaimer: String,
}

#[derive(Debug, Serialize)]
pub struct PhysicalLoopbackStatus {
    pub status: String,
    pub focusrite_scarlett_solo_connected: bool,
    pub measured_physical_roundtrip_ms: Option<f64>,
    pub projected_focusrite_asio_64_ms_note: String,
}

#[derive(Debug, Serialize)]
pub struct SoakValidationStatus {
    pub short_stress_run_seconds_per_buffer: f64,
    pub soak_30_min_status: String,
    pub soak_60_min_status: String,
}

fn synth_vocal_signal(sr: f32, freq: f32, len: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; len];
    for i in 0..len {
        let t = i as f32 / sr;
        let v = 0.55 * (2.0 * PI * freq * t).sin()
            + 0.26 * (2.0 * PI * freq * 2.0 * t).sin()
            + 0.13 * (2.0 * PI * freq * 3.0 * t).sin()
            + 0.06 * (2.0 * PI * freq * 4.0 * t).sin();
        out[i] = v * 0.42;
    }
    out
}

fn measure_f0_hz(samples: &[f32], sr: f32) -> Option<f32> {
    if samples.len() < 1024 {
        return None;
    }
    let mut down = [0.0f32; 512];
    let mut scratch = [0.0f32; 512];
    for i in 0..512 {
        down[i] = 0.5 * (samples[i * 2] + samples[i * 2 + 1]);
    }
    detect_pitch_yin(
        &down,
        YinConfig {
            sample_rate: sr * 0.5,
            threshold: 0.14,
            min_freq: 95.0,
            max_freq: 950.0,
            min_rms: 0.004,
        },
        &mut scratch,
    )
    .frequency
}

fn run_buffer_benchmark(sr: u32, buffer_frames: usize, sim_seconds: f64) -> BufferBenchResult {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Threading::AvSetMmThreadCharacteristicsW;
        let task: Vec<u16> = "Pro Audio".encode_utf16().chain(std::iter::once(0)).collect();
        let mut idx: u32 = 0;
        let _ = AvSetMmThreadCharacteristicsW(task.as_ptr(), &mut idx);
    }

    let state = SharedEngineState::new(sr, buffer_frames as u32);
    state
        .mic_enabled
        .store(true, std::sync::atomic::Ordering::Relaxed);
    state
        .preset_id
        .store(NativePreset::Live as u32, std::sync::atomic::Ordering::Relaxed);

    let mut proc = RealtimeAudioProcessor::new(state, sr);
    let total_samples = (sr as f64 * sim_seconds) as usize;
    let callbacks = total_samples / buffer_frames;
    // Señal vocal continua de 1 segundo completo (sin discontinuidades de fase entre bloques)
    let sig = synth_vocal_signal(sr as f32, 226.4, sr as usize);
    let mut out_l = vec![0.0f32; buffer_frames];
    let mut out_r = vec![0.0f32; buffer_frames];

    // Calentamiento previo de cachés y estado YIN/PSOLA (32 bloques continuos)
    for w in 0..32 {
        let off = (w * buffer_frames) % (sr as usize - buffer_frames);
        proc.process_rt(&sig[off..off + buffer_frames], &mut out_l, &mut out_r);
    }

    let budget_us = (buffer_frames as f64 / sr as f64) * 1_000_000.0;
    let mut times_us = Vec::with_capacity(callbacks);
    let mut xruns = 0usize;

    for c in 0..callbacks {
        let off = (c * buffer_frames) % (sr as usize - buffer_frames);
        let t0 = Instant::now();
        proc.process_rt(&sig[off..off + buffer_frames], &mut out_l, &mut out_r);
        let us = t0.elapsed().as_secs_f64() * 1_000_000.0;
        if us > budget_us {
            xruns += 1;
        }
        times_us.push(us);
    }

    times_us.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mean_us = times_us.iter().sum::<f64>() / times_us.len().max(1) as f64;
    let p95_idx = ((times_us.len() as f64) * 0.95) as usize;
    let p95_us = times_us[p95_idx.min(times_us.len().saturating_sub(1))];
    let max_us = *times_us.last().unwrap_or(&0.0);

    BufferBenchResult {
        buffer_frames,
        sample_rate: sr,
        block_budget_us: (budget_us * 100.0).round() / 100.0,
        callbacks_executed: callbacks,
        simulated_audio_seconds: sim_seconds,
        mean_callback_us: (mean_us * 100.0).round() / 100.0,
        p95_callback_us: (p95_us * 100.0).round() / 100.0,
        max_callback_us: (max_us * 100.0).round() / 100.0,
        mean_cpu_percent: ((mean_us / budget_us) * 10000.0).round() / 100.0,
        max_cpu_percent: ((max_us / budget_us) * 10000.0).round() / 100.0,
        xruns_over_budget: xruns,
    }
}

fn run_pitch_accuracy_suite(sr: u32) -> Vec<PitchAccuracyCase> {
    let target_hz = 220.0f32; // A3
    let offsets = [-100.0f32, -50.0, -25.0, 25.0, 50.0, 100.0];
    let mut results = Vec::new();

    for offset in offsets {
        let in_hz = target_hz * 2.0f32.powf(offset / 1200.0);
        let mut cfg = PitchConfig::default();
        cfg.enabled = true;
        cfg.mode = PitchMode::Melody;
        cfg.intensity = 100.0;
        cfg.retune_speed_ms = 18.0;
        cfg.naturalness = 0.0;
        cfg.live_mode = true;

        let mut eng = KantokPsolaEngine::new(sr as f32, cfg);
        eng.set_melody_hint(Some(57.0), 1.0); // Referencia melódica A3 = 220.0 Hz
        let input = synth_vocal_signal(sr as f32, in_hz, sr as usize);
        let mut output = vec![0.0f32; sr as usize];
        for c in (0..sr as usize).step_by(64) {
            eng.process_block(&input[c..c + 64], &mut output[c..c + 64]);
        }

        let effective_target = target_hz;

        let out_hz = measure_f0_hz(&output[36000..38048], sr as f32).unwrap_or(0.0);
        let err_cents = if out_hz > 1.0 {
            1200.0 * (out_hz / effective_target).log2()
        } else {
            999.0
        };

        results.push(PitchAccuracyCase {
            test_name: format!("A3 {:+.0} cents (TD-PSOLA Live 640 smp)", offset),
            input_offset_cents: offset,
            target_hz: effective_target,
            measured_output_hz: (out_hz * 100.0).round() / 100.0,
            residual_error_cents: (err_cents * 100.0).round() / 100.0,
            passed: err_cents.abs() < 12.0,
        });
    }
    results
}

#[derive(Debug, Serialize)]
pub struct AutoDiagnosticsReport {
    pub focusrite_asio_registered: bool,
    pub focusrite_wasapi_detected: bool,
    pub recommended_backend: String,
    pub recommended_stable_buffer_frames: u32,
    pub buffer_evaluations: Vec<BufferBenchResult>,
    pub diagnostic_notes: Vec<String>,
    pub hardware_inventory: DetectedAudioInventory,
}

/// Diagnóstico automático de dispositivos + selección del buffer estable de menor latencia
/// (evalúa 32, 64, 128 y 256 muestras @ 48 kHz bajo MMCSS Pro Audio y elige el menor con 0 xruns y < 75% CPU pico).
pub fn run_auto_diagnostics() -> AutoDiagnosticsReport {
    let sr = 48000u32;
    let inv = discover_all_audio_devices(true);
    let focusrite_asio_registered = inv.asio_drivers.iter().any(|d| d.is_focusrite);
    let focusrite_wasapi_detected = inv.wasapi_outputs.iter().any(|d| d.is_focusrite)
        || inv.wasapi_inputs.iter().any(|d| d.is_focusrite);

    let evals: Vec<BufferBenchResult> = [32usize, 64, 128, 256]
        .iter()
        .map(|&b| run_buffer_benchmark(sr, b, 1.0))
        .collect();

    // Seleccionar el buffer más pequeño que mantenga 0 xruns y pico CPU < 75% (con mínimo 64 si Focusrite ASIO pide >= 64)
    let min_asio_allowed = inv
        .asio_drivers
        .iter()
        .find(|d| d.is_focusrite)
        .and_then(|d| d.min_buffer_frames)
        .unwrap_or(32)
        .max(32) as usize;

    let recommended_stable = evals
        .iter()
        .find(|b| {
            b.buffer_frames >= min_asio_allowed
                && b.xruns_over_budget == 0
                && b.max_cpu_percent < 75.0
                && b.mean_cpu_percent < 25.0
        })
        .map(|b| b.buffer_frames as u32)
        .unwrap_or(128);

    let mut notes = Vec::new();
    if focusrite_asio_registered {
        notes.push("Focusrite USB ASIO detectado en el registro de Windows: listo para backend dúplex ASIO.".into());
    } else if focusrite_wasapi_detected {
        notes.push("Scarlett Solo USB detectada en WASAPI, pero Focusrite USB ASIO NO está instalado en HKLM\\SOFTWARE\\ASIO (Windows usa Audio USB 2.0 genérico).".into());
    } else {
        notes.push("No se detectó interfaz Focusrite Scarlett conectada.".into());
    }
    notes.push(format!(
        "Menor buffer estable seleccionado automáticamente: {} muestras @ 48 kHz.",
        recommended_stable
    ));

    let recommended_backend = if focusrite_asio_registered {
        "asio".into()
    } else {
        "wasapi_shared".into()
    };

    AutoDiagnosticsReport {
        focusrite_asio_registered,
        focusrite_wasapi_detected,
        recommended_backend,
        recommended_stable_buffer_frames: recommended_stable,
        buffer_evaluations: evals,
        diagnostic_notes: notes,
        hardware_inventory: inv,
    }
}

pub fn run_full_benchmark_report() -> NativeBenchmarkReport {
    let sr = 48000u32;
    let inventory = discover_all_audio_devices(false);

    let sim_seconds = 5.0;
    let buffer_results: Vec<BufferBenchResult> = [32usize, 64, 128, 256]
        .iter()
        .map(|&b| run_buffer_benchmark(sr, b, sim_seconds))
        .collect();

    let pitch_tests = run_pitch_accuracy_suite(sr);

    // Verificar FeedbackGuard adaptativo real con acople sostenido a 2800 Hz (debe desplegar notch y suprimir)
    let mut fg = FeedbackGuard::new(sr as f32);
    for i in 0..28800 {
        let t = i as f32 / sr as f32;
        let _ = fg.process_sample(0.45 * (2.0 * PI * 2800.0 * t).sin());
    }
    let fg_tripped = fg.status.active_notch_count >= 1;

    // Verificar bypass real a intensidad 0%
    let mut cfg0 = PitchConfig::default();
    cfg0.intensity = 0.0;
    let mut eng0 = KantokPsolaEngine::new(sr as f32, cfg0);
    let inp = synth_vocal_signal(sr as f32, 220.0, 1024);
    let mut outp = vec![0.0f32; 1024];
    eng0.process_block(&inp, &mut outp);
    let bypass_ok = inp
        .iter()
        .zip(outp.iter())
        .all(|(a, b)| (a - b).abs() < 1e-6);

    let now_s = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    NativeBenchmarkReport {
        schema_version: "1.0.0".into(),
        engine_version: env!("CARGO_PKG_VERSION").into(),
        generated_at_unix_s: now_s,
        architecture: "Rust (cpal + Win32 WASAPI/MMCSS Pro Audio + COM IASIO v2 discovery)".into(),
        sample_rate_hz: sr,
        algorithmic_latency_live_samples: 640,
        algorithmic_latency_live_ms: 13.33,
        algorithmic_latency_studio_samples: 1360,
        algorithmic_latency_studio_ms: 28.33,
        hardware_inventory: inventory.clone(),
        dsp_buffer_benchmarks: buffer_results,
        pitch_accuracy_tests: pitch_tests,
        feedback_guard_verified: fg_tripped,
        zero_intensity_bypass_verified: bypass_ok,
        physical_loopback_validation: PhysicalLoopbackStatus {
            status: "pending_physical_hardware".into(),
            focusrite_scarlett_solo_connected: inventory.focusrite_detected,
            measured_physical_roundtrip_ms: None,
            projected_focusrite_asio_64_ms_note: "Proyección analítica (NO medición física): Focusrite Scarlett Solo ASIO @ 48 kHz / 64 smp (~4.5–5.5 ms RTL HW) + 13.33 ms TD-PSOLA Live = ~17.8–18.8 ms estimado. Requiere validación obligatoria con cable loopback físico.".into(),
        },
        soak_stability_validation: SoakValidationStatus {
            short_stress_run_seconds_per_buffer: sim_seconds,
            soak_30_min_status: "pending_manual_soak_execution".into(),
            soak_60_min_status: "pending_manual_soak_execution".into(),
        },
        live_stage_ready: false,
        honesty_disclaimer: "Motor EXPERIMENTAL. Las métricas DSP y de CPU son mediciones reales en este equipo; la latencia física loopback con Focusrite Scarlett Solo y las pruebas de estabilidad de 30 y 60 minutos permanecen pendientes hasta conectar físicamente la interfaz.".into(),
    }
}
