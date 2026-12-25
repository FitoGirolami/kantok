//! KANTOK Native Audio Engine 1.0 (Experimental)
//!
//! Prioriza estrictamente el backend COM `IASIO` v2 (`Focusrite USB ASIO`) para captura y
//! reproducción en un único reloj de hardware. Si ASIO no está disponible, registra de forma
//! transparente el motivo exacto (`asioFallbackReason`) antes de caer a WASAPI (o falla con
//! código de salida distinto de 0 si se especifica `--require-asio`).

mod audio;
mod benchmark;
mod dsp;
mod server;
mod state;

use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use audio::asio::{start_live_asio_session, ActiveAsioSession};
use audio::discover_all_audio_devices;
use audio::wasapi_exclusive::{start_live_audio_session, ActiveAudioStreams};
use benchmark::{run_auto_diagnostics, run_full_benchmark_report};
use server::{run_control_server, run_safe_loopback_measurement};
use state::SharedEngineState;

enum LiveAudioBackend {
    Asio(ActiveAsioSession),
    Wasapi(ActiveAudioStreams),
    None,
}

fn default_corpus_dir() -> PathBuf {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let direct = cwd.join("corpus").join("procesados");
    if direct.is_dir() {
        return direct;
    }
    let parent = cwd.join("..").join("corpus").join("procesados");
    if parent.is_dir() {
        return parent;
    }
    direct
}

fn start_audio_asio_first(
    state: Arc<SharedEngineState>,
    buffer_size: u32,
    require_asio: bool,
    asio_driver_filter: Option<&str>,
) -> Result<LiveAudioBackend, String> {
    // 1. Intentar SIEMPRE backend real COM IASIO v2 (priorizando Focusrite USB ASIO)
    match start_live_asio_session(Arc::clone(&state), 48000, buffer_size, asio_driver_filter) {
        Ok(asio_sess) => {
            println!(
                "[KANTOK Native Engine] BACKEND ASIO REAL ACTIVO: '{}' | {} Hz | buffer={} smp | formato={} | latencia_driver={} in + {} out ({:.2} ms RTL driver)",
                asio_sess.driver_name,
                asio_sess.sample_rate,
                asio_sess.buffer_size,
                asio_sess.sample_type_name,
                asio_sess.input_latency_frames,
                asio_sess.output_latency_frames,
                asio_sess.reported_rtl_ms
            );
            return Ok(LiveAudioBackend::Asio(asio_sess));
        }
        Err(asio_err) => {
            eprintln!("[KANTOK Native Engine] ASIO no disponible: {asio_err}");
            if let Ok(mut meta) = state.meta.lock() {
                meta.asio_fallback_reason = Some(asio_err.clone());
            }
            if require_asio {
                return Err(format!(
                    "Modo --require-asio activo y no se pudo inicializar ASIO: {asio_err}"
                ));
            }
        }
    }

    // 2. Respaldo transparente a WASAPI (reportando explícitamente asioActive=false)
    match start_live_audio_session(Arc::clone(&state), buffer_size) {
        Ok(wasapi_sess) => {
            println!(
                "[KANTOK Native Engine] Respaldo transparente WASAPI (NO ASIO): {} | salida='{}' | entrada='{}' | {} Hz | buffer={} smp | periodo_hw={:.2} ms",
                wasapi_sess.driver_mode,
                wasapi_sess.output_name,
                wasapi_sess.input_name,
                wasapi_sess.sample_rate,
                wasapi_sess.buffer_size,
                wasapi_sess.reported_driver_latency_ms
            );
            Ok(LiveAudioBackend::Wasapi(wasapi_sess))
        }
        Err(e) => {
            eprintln!("[KANTOK Native Engine] Advertencia al abrir respaldo WASAPI: {e}");
            Ok(LiveAudioBackend::None)
        }
    }
}

fn run_live_soak_test(
    state: Arc<SharedEngineState>,
    duration_secs: u64,
    out_path: Option<PathBuf>,
) {
    println!(
        "[KANTOK Native Soak] Iniciando prueba real de estabilidad en vivo durante {} s (asioActive={})...",
        duration_secs,
        state.asio_active.load(Ordering::Relaxed)
    );
    state.mic_enabled.store(true, Ordering::Release);
    state.mic_volume_bits.store(state::pack_f32(0.0), Ordering::Relaxed); // Silencioso para evitar acople durante soak desatendido

    let start = std::time::Instant::now();
    let mut checkpoints = Vec::new();
    let step_secs = if duration_secs >= 600 { 60 } else { 15 };

    while start.elapsed().as_secs() < duration_secs {
        let remaining = duration_secs.saturating_sub(start.elapsed().as_secs());
        let sleep_s = remaining.min(step_secs);
        std::thread::sleep(std::time::Duration::from_secs(sleep_s));
        let elapsed = start.elapsed().as_secs();
        let cb = state.callbacks_total.load(Ordering::Relaxed);
        let xruns = state.xrun_count.load(Ordering::Relaxed);
        let cpu = (state.callback_cpu_pct_x100.load(Ordering::Relaxed) as f64) / 100.0;
        let max_us = state.max_callback_us.load(Ordering::Relaxed);
        let disc = state.device_disconnected.load(Ordering::Relaxed);
        let fg_mutes = state.feedback_auto_mute_count.load(Ordering::Relaxed);

        println!(
            "[SOAK t={}s/{}s] callbacks={} xruns={} cpu={:.2}% max_cb={}us disc={} fg_mutes={}",
            elapsed, duration_secs, cb, xruns, cpu, max_us, disc, fg_mutes
        );
        checkpoints.push(serde_json::json!({
            "elapsedSec": elapsed,
            "callbacksTotal": cb,
            "xrunCount": xruns,
            "callbackCpuPct": cpu,
            "maxCallbackUs": max_us,
            "deviceDisconnected": disc,
            "feedbackAutoMuteCount": fg_mutes,
        }));
    }

    let meta = state.meta.lock().ok().map(|m| m.clone());
    let summary = serde_json::json!({
        "durationRequestedSec": duration_secs,
        "durationActualSec": start.elapsed().as_secs(),
        "asioActive": state.asio_active.load(Ordering::Relaxed),
        "backendType": meta.as_ref().map(|m| m.backend_type.as_str()).unwrap_or("unknown"),
        "outputDevice": meta.as_ref().map(|m| m.output_device.as_str()).unwrap_or("unknown"),
        "sampleRate": state.sample_rate.load(Ordering::Relaxed),
        "bufferSize": state.buffer_size.load(Ordering::Relaxed),
        "totalCallbacks": state.callbacks_total.load(Ordering::Relaxed),
        "totalXruns": state.xrun_count.load(Ordering::Relaxed),
        "maxCallbackUs": state.max_callback_us.load(Ordering::Relaxed),
        "deviceDisconnected": state.device_disconnected.load(Ordering::Relaxed),
        "checkpoints": checkpoints,
    });

    if let Some(p) = out_path {
        let _ = std::fs::write(
            &p,
            serde_json::to_string_pretty(&summary).unwrap_or_else(|_| "{}".into()),
        );
        println!("[KANTOK Native Soak] Reporte guardado en {}", p.display());
    } else {
        println!(
            "{}",
            serde_json::to_string_pretty(&summary).unwrap_or_else(|_| "{}".into())
        );
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();

    let mut port: u16 = 47893;
    let mut buffer_size: Option<u32> = None;
    let mut corpus_dir = default_corpus_dir();
    let mut probe_only = false;
    let mut diagnose_only = false;
    let mut loopback_only = false;
    let mut require_asio = false;
    let mut asio_driver_filter: Option<String> = None;
    let mut benchmark_out: Option<PathBuf> = None;
    let mut soak_seconds: Option<u64> = None;
    let mut soak_out: Option<PathBuf> = None;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--probe-hardware" => probe_only = true,
            "--diagnose" => diagnose_only = true,
            "--loopback-test" => loopback_only = true,
            "--require-asio" => require_asio = true,
            "--asio-driver" => {
                if let Some(d) = args.get(i + 1) {
                    asio_driver_filter = Some(d.clone());
                    i += 1;
                }
            }
            "--benchmark-json" => {
                if let Some(p) = args.get(i + 1) {
                    benchmark_out = Some(PathBuf::from(p));
                    i += 1;
                }
            }
            "--soak-seconds" => {
                if let Some(s) = args.get(i + 1).and_then(|v| v.parse().ok()) {
                    soak_seconds = Some(s);
                    i += 1;
                }
            }
            "--soak-minutes" => {
                if let Some(m) = args.get(i + 1).and_then(|v| v.parse::<u64>().ok()) {
                    soak_seconds = Some(m * 60);
                    i += 1;
                }
            }
            "--soak-out" => {
                if let Some(p) = args.get(i + 1) {
                    soak_out = Some(PathBuf::from(p));
                    i += 1;
                }
            }
            "--port" => {
                if let Some(p) = args.get(i + 1).and_then(|s| s.parse().ok()) {
                    port = p;
                    i += 1;
                }
            }
            "--buffer" => {
                if let Some(b) = args.get(i + 1).and_then(|s| s.parse().ok()) {
                    buffer_size = Some(b);
                    i += 1;
                }
            }
            "--corpus-dir" => {
                if let Some(p) = args.get(i + 1) {
                    corpus_dir = PathBuf::from(p);
                    i += 1;
                }
            }
            "--help" | "-h" => {
                println!(
                    "KANTOK Native Audio Engine {} (Experimental)\n\
                     Uso:\n\
                       kantok-native-engine [--port 47893] [--buffer 32|64|128|256] [--require-asio] [--corpus-dir PATH]\n\
                       kantok-native-engine --diagnose\n\
                       kantok-native-engine --loopback-test [--require-asio]\n\
                       kantok-native-engine --soak-minutes 30 --soak-out soak_30m.json [--require-asio]\n\
                       kantok-native-engine --probe-hardware\n\
                       kantok-native-engine --benchmark-json ASIO_HARDWARE_BENCHMARK.json",
                    env!("CARGO_PKG_VERSION")
                );
                return;
            }
            _ => {}
        }
        i += 1;
    }

    if probe_only {
        let inv = discover_all_audio_devices(true);
        println!(
            "{}",
            serde_json::to_string_pretty(&inv).unwrap_or_else(|_| "{}".into())
        );
        return;
    }

    if diagnose_only {
        let diag = run_auto_diagnostics();
        println!(
            "{}",
            serde_json::to_string_pretty(&diag).unwrap_or_else(|_| "{}".into())
        );
        return;
    }

    if let Some(out_path) = benchmark_out {
        let report = run_full_benchmark_report();
        let json = serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".into());
        if let Err(e) = std::fs::write(&out_path, &json) {
            eprintln!("Error escribiendo benchmark en {}: {e}", out_path.display());
            std::process::exit(1);
        }
        println!("BENCHMARK_WRITTEN {}", out_path.display());
        return;
    }

    // Diagnóstico automático rápido para seleccionar el menor buffer estable cuando el usuario no pasa --buffer
    let chosen_buffer = match buffer_size {
        Some(b) => b,
        None => {
            let diag = run_auto_diagnostics();
            println!(
                "[KANTOK Native Engine] Diagnóstico automático -> buffer estable más bajo seleccionado: {} muestras @ 48 kHz (Focusrite ASIO registrado: {})",
                diag.recommended_stable_buffer_frames,
                diag.focusrite_asio_registered
            );
            diag.recommended_stable_buffer_frames
        }
    };

    println!(
        "=== KANTOK Native Audio Engine {} (Experimental) ===",
        env!("CARGO_PKG_VERSION")
    );
    let state = SharedEngineState::new(48000, chosen_buffer);
    if let Ok(mut meta) = state.meta.lock() {
        meta.recommended_stable_buffer = chosen_buffer;
    }

    let _backend = match start_audio_asio_first(
        Arc::clone(&state),
        chosen_buffer,
        require_asio,
        asio_driver_filter.as_deref(),
    ) {
        Ok(b) => b,
        Err(err) => {
            eprintln!("[KANTOK Native Engine] ERROR FATAL: {err}");
            std::process::exit(2);
        }
    };

    if loopback_only {
        std::thread::sleep(std::time::Duration::from_millis(250));
        let meas = run_safe_loopback_measurement(&state);
        let payload = serde_json::json!({
            "asioActive": state.asio_active.load(Ordering::Relaxed),
            "sampleRate": state.sample_rate.load(Ordering::Relaxed),
            "bufferSize": state.buffer_size.load(Ordering::Relaxed),
            "measurement": meas,
        });
        println!(
            "{}",
            serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".into())
        );
        return;
    }

    if let Some(secs) = soak_seconds {
        run_live_soak_test(Arc::clone(&state), secs, soak_out);
        return;
    }

    if let Err(err) = run_control_server(port, corpus_dir, state) {
        eprintln!("[KANTOK Native Engine] Error fatal servidor de control: {err}");
        std::process::exit(1);
    }
}
