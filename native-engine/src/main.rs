//! KANTOK Native Audio Engine 1.0 (Experimental)
//!
//! Motor nativo local de procesamiento vocal ultrabaja latencia para Windows (ASIO / WASAPI),
//! manteniendo `https://kantok.app` como interfaz única mediante puente loopback seguro (`127.0.0.1:47893`).

mod audio;
mod benchmark;
mod dsp;
mod server;
mod state;

use std::path::PathBuf;

use audio::discover_all_audio_devices;
use audio::wasapi_exclusive::start_live_audio_session;
use benchmark::run_full_benchmark_report;
use server::run_control_server;
use state::SharedEngineState;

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

fn main() {
    let args: Vec<String> = std::env::args().collect();

    let mut port: u16 = 47893;
    let mut buffer_size: u32 = 64;
    let mut corpus_dir = default_corpus_dir();
    let mut probe_only = false;
    let mut benchmark_out: Option<PathBuf> = None;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--probe-hardware" => probe_only = true,
            "--benchmark-json" => {
                if let Some(p) = args.get(i + 1) {
                    benchmark_out = Some(PathBuf::from(p));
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
                    buffer_size = b;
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
                       kantok-native-engine [--port 47893] [--buffer 32|64|128|256] [--corpus-dir PATH]\n\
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
        let inv = discover_all_audio_devices(false);
        println!(
            "{}",
            serde_json::to_string_pretty(&inv).unwrap_or_else(|_| "{}".into())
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
        println!(
            "FOCUSRITE_DETECTED={} ASIO_DRIVERS={} WASAPI_OUT={} WASAPI_IN={}",
            report.hardware_inventory.focusrite_detected,
            report.hardware_inventory.asio_drivers.len(),
            report.hardware_inventory.wasapi_outputs.len(),
            report.hardware_inventory.wasapi_inputs.len()
        );
        for b in &report.dsp_buffer_benchmarks {
            println!(
                "BUF={} smp | budget={:.1} us | mean={:.1} us ({:.2}% CPU) | p95={:.1} us | max={:.1} us | xruns={}",
                b.buffer_frames,
                b.block_budget_us,
                b.mean_callback_us,
                b.mean_cpu_percent,
                b.p95_callback_us,
                b.max_callback_us,
                b.xruns_over_budget
            );
        }
        for p in &report.pitch_accuracy_tests {
            println!(
                "PITCH {} | out={:.2} Hz | err={:+.2} cents | pass={}",
                p.test_name, p.measured_output_hz, p.residual_error_cents, p.passed
            );
        }
        return;
    }

    println!(
        "=== KANTOK Native Audio Engine {} (Experimental) ===",
        env!("CARGO_PKG_VERSION")
    );
    let state = SharedEngineState::new(48000, buffer_size);

    let _session = match start_live_audio_session(state.clone(), buffer_size) {
        Ok(sess) => {
            println!(
                "[KANTOK Native Engine] Audio iniciado: {} | salida='{}' | entrada='{}' | {} Hz | buffer={} smp | periodo_hw={:.2} ms",
                sess.driver_mode,
                sess.output_name,
                sess.input_name,
                sess.sample_rate,
                sess.buffer_size,
                sess.reported_driver_latency_ms
            );
            Some(sess)
        }
        Err(err) => {
            eprintln!("[KANTOK Native Engine] Advertencia al abrir audio en vivo: {err}");
            None
        }
    };

    if let Err(err) = run_control_server(port, corpus_dir, state) {
        eprintln!("[KANTOK Native Engine] Error fatal servidor de control: {err}");
        std::process::exit(1);
    }
}
