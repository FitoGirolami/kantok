//! Puente HTTP local seguro en `127.0.0.1:47893` para integración transparente con `https://kantok.app`.
//!
//! Incluye:
//! - Telemetría explícita de backend (`backendType`: `asio` vs `wasapi_shared`, `asioActive`, `asioFallbackReason`)
//! - Diagnóstico automático de dispositivos y selección de buffer estable (`GET /api/native/diagnostics`)
//! - Procedimiento guiado y seguro de calibración loopback físico (`POST /api/native/calibrate`)
//! - Tap lock-free de audio procesado hacia KANTOK Remote Companion (`GET/POST /api/native/companion-tap`)

use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::audio::discover_all_audio_devices;
use crate::benchmark::run_auto_diagnostics;
use crate::dsp::loopback::{LoopbackCalibrator, LoopbackMeasurement, CAPTURE_LEN};
use crate::dsp::playback::load_rockvox_package_offline;
use crate::state::{pack_f32, unpack_f32, NativePreset, SharedEngineState};

#[derive(Deserialize)]
struct LoadSongBody {
    #[serde(alias = "packageFolder", alias = "package_folder")]
    package_folder: String,
}

#[derive(Deserialize)]
struct TransportBody {
    action: String,
    #[serde(alias = "positionSec", alias = "position_sec")]
    position_sec: Option<f64>,
}

#[derive(Deserialize)]
struct ParamsBody {
    preset: Option<String>,
    #[serde(alias = "micEnabled", alias = "mic_enabled")]
    mic_enabled: Option<bool>,
    #[serde(alias = "micVolume", alias = "mic_volume")]
    mic_volume: Option<f32>,
    #[serde(alias = "musicVolume", alias = "music_volume")]
    music_volume: Option<f32>,
    #[serde(alias = "guideVocalEnabled", alias = "guide_vocal_enabled")]
    guide_vocal_enabled: Option<bool>,
    #[serde(alias = "panicMute", alias = "panic_mute")]
    panic_mute: Option<bool>,
    #[serde(alias = "resetFeedbackMute", alias = "reset_feedback_mute")]
    reset_feedback_mute: Option<bool>,
    #[serde(alias = "companionTapEnabled", alias = "companion_tap_enabled")]
    companion_tap_enabled: Option<bool>,
    #[serde(alias = "songTransposeSemitones", alias = "song_transpose_semitones")]
    song_transpose_semitones: Option<i32>,
    #[serde(alias = "voicePitchShiftSemitones", alias = "voice_pitch_shift_semitones")]
    voice_pitch_shift_semitones: Option<f32>,
    #[serde(alias = "formantShiftSemitones", alias = "formant_shift_semitones")]
    formant_shift_semitones: Option<f32>,
    #[serde(alias = "pitchIntensity", alias = "pitch_intensity")]
    pitch_intensity: Option<f32>,
    #[serde(alias = "retuneSpeedMs", alias = "retune_speed_ms")]
    retune_speed_ms: Option<f32>,
    naturalness: Option<f32>,
    depth: Option<f32>,
    brightness: Option<f32>,
    #[serde(alias = "reverbAmount", alias = "reverb_amount")]
    reverb_amount: Option<f32>,
    #[serde(alias = "compressionAmount", alias = "compression_amount")]
    compression_amount: Option<f32>,
    #[serde(alias = "saturationAmount", alias = "saturation_amount")]
    saturation_amount: Option<f32>,
    #[serde(alias = "doublerAmount", alias = "doubler_amount")]
    doubler_amount: Option<f32>,
}

#[derive(Deserialize)]
struct CompanionTapToggleBody {
    enabled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeStatusResponse {
    service: &'static str,
    version: &'static str,
    ready: bool,
    stream_running: bool,
    device_disconnected: bool,
    backend_type: String,
    asio_active: bool,
    asio_driver_name: Option<String>,
    asio_fallback_reason: Option<String>,
    asio_input_latency_frames: Option<i32>,
    asio_output_latency_frames: Option<i32>,
    driver_mode: String,
    output_device: String,
    input_device: String,
    sample_rate: u32,
    buffer_size: u32,
    recommended_stable_buffer: u32,
    reported_driver_latency_ms: f64,
    algorithmic_latency_ms: f32,
    active_song_id: Option<String>,
    active_package_folder: Option<String>,
    playing: bool,
    current_time_sec: f64,
    duration_sec: f64,
    mic_enabled: bool,
    guide_vocal_enabled: bool,
    companion_tap_enabled: bool,
    panic_mute: bool,
    preset: &'static str,
    song_transpose_semitones: i32,
    voice_pitch_shift_semitones: f32,
    formant_shift_semitones: f32,
    mic_volume: f32,
    music_volume: f32,
    callback_cpu_pct: f64,
    callback_time_us: u32,
    max_callback_us: u32,
    xrun_count: u64,
    callbacks_total: u64,
    voiced: bool,
    input_freq_hz: f32,
    applied_cents: f32,
    last_loopback: Option<LoopbackMeasurement>,
    safety: NativeSafetyDto,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeSafetyDto {
    feedback_detected: bool,
    feedback_auto_muted: bool,
    feedback_auto_mute_count: u32,
    feedback_peak_hz: f32,
    clipping_mic: bool,
    limiter_reduction_db: f32,
}

fn is_allowed_origin(origin: &str) -> bool {
    if origin == "https://kantok.app" || origin == "https://www.kantok.app" {
        return true;
    }
    if let Some(rest) = origin.strip_prefix("http://localhost:") {
        return !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit());
    }
    if let Some(rest) = origin.strip_prefix("http://127.0.0.1:") {
        return !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit());
    }
    origin == "http://localhost" || origin == "http://127.0.0.1"
}

fn get_header<'a>(req: &'a Request, name: &'static str) -> Option<&'a str> {
    req.headers()
        .iter()
        .find(|h| h.field.equiv(name))
        .map(|h| h.value.as_str())
}

fn add_cors_headers(
    mut resp: Response<std::io::Cursor<Vec<u8>>>,
    origin: Option<&str>,
) -> Response<std::io::Cursor<Vec<u8>>> {
    if let Some(orig) = origin {
        if is_allowed_origin(orig) {
            if let Ok(h) = Header::from_bytes("Access-Control-Allow-Origin", orig) {
                resp = resp.with_header(h);
            }
            if let Ok(h) = Header::from_bytes("Vary", "Origin") {
                resp = resp.with_header(h);
            }
        }
    }
    if let Ok(h) = Header::from_bytes("Access-Control-Allow-Private-Network", "true") {
        resp = resp.with_header(h);
    }
    if let Ok(h) = Header::from_bytes("Access-Control-Allow-Methods", "GET, POST, OPTIONS") {
        resp = resp.with_header(h);
    }
    if let Ok(h) = Header::from_bytes(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type",
    ) {
        resp = resp.with_header(h);
    }
    if let Ok(h) = Header::from_bytes(
        "Access-Control-Expose-Headers",
        "X-Sample-Rate, X-Frames, X-Asio-Active",
    ) {
        resp = resp.with_header(h);
    }
    if let Ok(h) = Header::from_bytes("Cache-Control", "no-store") {
        resp = resp.with_header(h);
    }
    resp
}

fn json_response<T: Serialize>(
    status: u16,
    body: &T,
    origin: Option<&str>,
) -> Response<std::io::Cursor<Vec<u8>>> {
    let bytes = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let resp = Response::from_data(bytes).with_status_code(StatusCode(status));
    let resp = match Header::from_bytes("Content-Type", "application/json; charset=utf-8") {
        Ok(h) => resp.with_header(h),
        Err(_) => resp,
    };
    add_cors_headers(resp, origin)
}

pub fn load_or_create_shared_token(corpus_dir: &Path) -> String {
    let token_path = corpus_dir.join(".engine_token");
    if let Ok(content) = std::fs::read_to_string(&token_path) {
        let trimmed = content.trim();
        if trimmed.len() >= 16 {
            return trimmed.to_string();
        }
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(1);
    let token = format!("kantok_native_{:032x}_{:x}", nanos, std::process::id());
    if let Some(parent) = token_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(&token_path, &token);
    token
}

pub fn run_safe_loopback_measurement(state: &SharedEngineState) -> LoopbackMeasurement {
    let sr = state.sample_rate.load(Ordering::Relaxed).max(44100);
    // Seguridad acústica: guardar estado y silenciar monitoreo/reproducción durante el chirp (-12 dBFS)
    let prev_mic = state.mic_enabled.swap(false, Ordering::AcqRel);
    let prev_play = state.playing.swap(false, Ordering::AcqRel);

    state.loopback_completed.store(false, Ordering::Release);
    state.calibrate_request.store(true, Ordering::Release);

    // Esperar a que el callback RT complete la ventana de 500 ms (timeout 1800 ms)
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(1800);
    let mut completed = false;
    while std::time::Instant::now() < deadline {
        if state.loopback_completed.load(Ordering::Acquire) {
            completed = true;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }

    // Restaurar estado seguro (dejar mic como estaba, sin auto-reproducir si hubo fallo)
    state.mic_enabled.store(prev_mic, Ordering::Release);
    state.playing.store(prev_play, Ordering::Release);

    if !completed {
        return LoopbackMeasurement {
            detected: false,
            sample_rate: sr,
            measured_samples: None,
            measured_ms: None,
            peak_ratio: 0.0,
            note: "El stream de audio no completó la ventana de captura de loopback en 1.8 s.".into(),
        };
    }

    let mut copy = [0.0f32; CAPTURE_LEN];
    for i in 0..CAPTURE_LEN {
        copy[i] = unsafe { *state.loopback_box.data[i].get() };
    }
    let meas = LoopbackCalibrator::analyze_external(sr, &copy);
    if let Ok(mut meta) = state.meta.lock() {
        meta.last_loopback = Some(meas.clone());
    }
    meas
}

fn build_status(state: &SharedEngineState) -> NativeStatusResponse {
    let sr = state.sample_rate.load(Ordering::Relaxed).max(1);
    let playhead = state.playhead_frame.load(Ordering::Relaxed);
    let total = state.total_frames.load(Ordering::Relaxed);
    let meta = state.meta.lock().ok().map(|m| m.clone());
    let (
        backend_type,
        driver_mode,
        output_device,
        input_device,
        asio_driver_name,
        asio_fallback_reason,
        asio_input_latency_frames,
        asio_output_latency_frames,
        active_song_id,
        active_package_folder,
        drv_ms,
        rec_buf,
        last_loopback,
    ) = match meta {
        Some(m) => (
            m.backend_type,
            m.driver_mode,
            m.output_device,
            m.input_device,
            m.asio_driver_name,
            m.asio_fallback_reason,
            m.asio_input_latency_frames,
            m.asio_output_latency_frames,
            m.active_song_id,
            m.active_package_folder,
            m.reported_driver_latency_ms,
            m.recommended_stable_buffer,
            m.last_loopback,
        ),
        None => (
            "unknown".into(),
            "unknown".into(),
            "unknown".into(),
            "unknown".into(),
            None,
            None,
            None,
            None,
            None,
            None,
            0.0,
            64,
            None,
        ),
    };

    NativeStatusResponse {
        service: "kantok-native-engine",
        version: env!("CARGO_PKG_VERSION"),
        ready: state.stream_running.load(Ordering::Relaxed)
            && !state.device_disconnected.load(Ordering::Relaxed),
        stream_running: state.stream_running.load(Ordering::Relaxed),
        device_disconnected: state.device_disconnected.load(Ordering::Relaxed),
        backend_type,
        asio_active: state.asio_active.load(Ordering::Relaxed),
        asio_driver_name,
        asio_fallback_reason,
        asio_input_latency_frames,
        asio_output_latency_frames,
        driver_mode,
        output_device,
        input_device,
        sample_rate: sr,
        buffer_size: state.buffer_size.load(Ordering::Relaxed),
        recommended_stable_buffer: rec_buf,
        reported_driver_latency_ms: drv_ms,
        algorithmic_latency_ms: (unpack_f32(state.algo_latency_ms_bits.load(Ordering::Relaxed))
            * 100.0)
            .round()
            / 100.0,
        active_song_id,
        active_package_folder,
        playing: state.playing.load(Ordering::Relaxed),
        current_time_sec: ((playhead as f64 / sr as f64) * 1000.0).round() / 1000.0,
        duration_sec: ((total as f64 / sr as f64) * 1000.0).round() / 1000.0,
        mic_enabled: state.mic_enabled.load(Ordering::Relaxed),
        guide_vocal_enabled: state.guide_vocal_enabled.load(Ordering::Relaxed),
        companion_tap_enabled: state.companion_tap_enabled.load(Ordering::Relaxed),
        panic_mute: state.panic_mute.load(Ordering::Relaxed),
        preset: NativePreset::from_u32(state.preset_id.load(Ordering::Relaxed)).as_str(),
        song_transpose_semitones: state.song_transpose_semitones.load(Ordering::Relaxed),
        voice_pitch_shift_semitones: unpack_f32(
            state.voice_pitch_shift_bits.load(Ordering::Relaxed),
        ),
        formant_shift_semitones: unpack_f32(state.formant_shift_bits.load(Ordering::Relaxed)),
        mic_volume: unpack_f32(state.mic_volume_bits.load(Ordering::Relaxed)),
        music_volume: unpack_f32(state.music_volume_bits.load(Ordering::Relaxed)),
        callback_cpu_pct: (state.callback_cpu_pct_x100.load(Ordering::Relaxed) as f64) / 100.0,
        callback_time_us: state.callback_time_us.load(Ordering::Relaxed),
        max_callback_us: state.max_callback_us.load(Ordering::Relaxed),
        xrun_count: state.xrun_count.load(Ordering::Relaxed),
        callbacks_total: state.callbacks_total.load(Ordering::Relaxed),
        voiced: state.voiced.load(Ordering::Relaxed),
        input_freq_hz: unpack_f32(state.input_freq_hz_bits.load(Ordering::Relaxed)),
        applied_cents: unpack_f32(state.applied_cents_bits.load(Ordering::Relaxed)),
        last_loopback,
        safety: NativeSafetyDto {
            feedback_detected: state.feedback_detected.load(Ordering::Relaxed),
            feedback_auto_muted: state.feedback_auto_muted.load(Ordering::Relaxed),
            feedback_auto_mute_count: state.feedback_auto_mute_count.load(Ordering::Relaxed),
            feedback_peak_hz: unpack_f32(state.feedback_peak_hz_bits.load(Ordering::Relaxed)),
            clipping_mic: state.clipping_mic.load(Ordering::Relaxed),
            limiter_reduction_db: unpack_f32(
                state.limiter_reduction_db_bits.load(Ordering::Relaxed),
            ),
        },
    }
}

pub fn run_control_server(
    port: u16,
    corpus_dir: PathBuf,
    state: Arc<SharedEngineState>,
) -> Result<(), String> {
    let bind_addr = format!("127.0.0.1:{port}");
    let server = Server::http(&bind_addr)
        .map_err(|e| format!("No se pudo enlazar {bind_addr}: {e}"))?;
    let expected_token = load_or_create_shared_token(&corpus_dir);

    println!("[KANTOK Native Engine] Control API escuchando en http://{bind_addr}");
    println!("[KANTOK Native Engine] Orígenes permitidos: https://kantok.app, localhost");
    println!(
        "[KANTOK Native Engine] Corpus local vinculado: {}",
        corpus_dir.display()
    );

    for mut req in server.incoming_requests() {
        state.song_mailbox.reclaim_retired();

        let origin = get_header(&req, "Origin").map(|s| s.to_string());
        let origin_ref = origin.as_deref();

        if let Some(orig) = origin_ref {
            if !is_allowed_origin(orig) {
                let resp = json_response(
                    403,
                    &serde_json::json!({ "error": "Origin no autorizado" }),
                    None,
                );
                let _ = req.respond(resp);
                continue;
            }
        }

        if *req.method() == Method::Options {
            let resp = add_cors_headers(
                Response::from_data(Vec::new()).with_status_code(StatusCode(204)),
                origin_ref,
            );
            let _ = req.respond(resp);
            continue;
        }

        let path = req.url().split('?').next().unwrap_or("/").to_string();

        if *req.method() == Method::Get && path == "/health" {
            let meta = state.meta.lock().ok().map(|m| m.clone());
            let payload = serde_json::json!({
                "service": "kantok-native-engine",
                "version": env!("CARGO_PKG_VERSION"),
                "ready": state.stream_running.load(Ordering::Relaxed) && !state.device_disconnected.load(Ordering::Relaxed),
                "backendType": meta.as_ref().map(|m| m.backend_type.as_str()).unwrap_or("unknown"),
                "asioActive": state.asio_active.load(Ordering::Relaxed),
                "asioFallbackReason": meta.as_ref().and_then(|m| m.asio_fallback_reason.as_deref()),
                "driverMode": meta.as_ref().map(|m| m.driver_mode.as_str()).unwrap_or("unknown"),
                "outputDevice": meta.as_ref().map(|m| m.output_device.as_str()).unwrap_or("unknown"),
                "sampleRate": state.sample_rate.load(Ordering::Relaxed),
                "bufferSize": state.buffer_size.load(Ordering::Relaxed),
            });
            let _ = req.respond(json_response(200, &payload, origin_ref));
            continue;
        }

        let auth_ok = get_header(&req, "Authorization")
            .and_then(|v| v.strip_prefix("Bearer "))
            .map(|tok| tok.trim() == expected_token)
            .unwrap_or(false);

        if !auth_ok {
            let _ = req.respond(json_response(
                401,
                &serde_json::json!({ "error": "Autorización Bearer requerida" }),
                origin_ref,
            ));
            continue;
        }

        match (req.method(), path.as_str()) {
            (Method::Get, "/api/native/status") => {
                let status = build_status(&state);
                let _ = req.respond(json_response(200, &status, origin_ref));
            }
            (Method::Get, "/api/native/devices") => {
                let inv = discover_all_audio_devices(true);
                let _ = req.respond(json_response(200, &inv, origin_ref));
            }
            (Method::Get, "/api/native/diagnostics") => {
                let diag = run_auto_diagnostics();
                if let Ok(mut meta) = state.meta.lock() {
                    meta.recommended_stable_buffer = diag.recommended_stable_buffer_frames;
                }
                let _ = req.respond(json_response(200, &diag, origin_ref));
            }
            (Method::Post, "/api/native/companion-tap") => {
                let mut body_str = String::new();
                let _ = req.as_reader().read_to_string(&mut body_str);
                match serde_json::from_str::<CompanionTapToggleBody>(&body_str) {
                    Ok(body) => {
                        if body.enabled {
                            state.companion_tap.clear();
                        }
                        state
                            .companion_tap_enabled
                            .store(body.enabled, Ordering::Release);
                        let _ = req.respond(json_response(
                            200,
                            &serde_json::json!({
                                "ok": true,
                                "companionTapEnabled": body.enabled,
                                "sampleRate": state.sample_rate.load(Ordering::Relaxed),
                            }),
                            origin_ref,
                        ));
                    }
                    Err(e) => {
                        let _ = req.respond(json_response(
                            400,
                            &serde_json::json!({ "error": format!("JSON inválido: {e}") }),
                            origin_ref,
                        ));
                    }
                }
            }
            (Method::Get, "/api/native/companion-tap") => {
                // Habilitar tap automáticamente cuando el puente Companion solicita audio
                state.companion_tap_enabled.store(true, Ordering::Release);
                let interleaved = state.companion_tap.drain_interleaved(4096);
                let frames = interleaved.len() / 2;
                let mut bytes = Vec::with_capacity(interleaved.len() * 4);
                for f in interleaved {
                    bytes.extend_from_slice(&f.to_le_bytes());
                }
                let sr = state.sample_rate.load(Ordering::Relaxed);
                let mut resp = Response::from_data(bytes).with_status_code(StatusCode(200));
                if let Ok(h) = Header::from_bytes("Content-Type", "application/octet-stream") {
                    resp = resp.with_header(h);
                }
                if let Ok(h) = Header::from_bytes("X-Sample-Rate", sr.to_string()) {
                    resp = resp.with_header(h);
                }
                if let Ok(h) = Header::from_bytes("X-Frames", frames.to_string()) {
                    resp = resp.with_header(h);
                }
                if let Ok(h) = Header::from_bytes(
                    "X-Asio-Active",
                    if state.asio_active.load(Ordering::Relaxed) {
                        "true"
                    } else {
                        "false"
                    },
                ) {
                    resp = resp.with_header(h);
                }
                let _ = req.respond(add_cors_headers(resp, origin_ref));
            }
            (Method::Post, "/api/native/load-song") => {
                let mut body_str = String::new();
                let _ = req.as_reader().read_to_string(&mut body_str);
                match serde_json::from_str::<LoadSongBody>(&body_str) {
                    Ok(body) => {
                        let sr = state.sample_rate.load(Ordering::Relaxed).max(44100);
                        match load_rockvox_package_offline(&corpus_dir, &body.package_folder, sr) {
                            Ok(song) => {
                                let song_id = song.song_id.clone();
                                let folder = song.package_folder.clone();
                                let dur = song.total_frames as f64 / sr as f64;
                                let notes_count = song.melody_notes.len();
                                state.playing.store(false, Ordering::Release);
                                state.song_mailbox.publish_song(song);
                                if let Ok(mut meta) = state.meta.lock() {
                                    meta.active_song_id = Some(song_id.clone());
                                    meta.active_package_folder = Some(folder.clone());
                                }
                                let _ = req.respond(json_response(
                                    200,
                                    &serde_json::json!({
                                        "ok": true,
                                        "songId": song_id,
                                        "packageFolder": folder,
                                        "durationSec": (dur * 1000.0).round() / 1000.0,
                                        "melodyNotes": notes_count,
                                    }),
                                    origin_ref,
                                ));
                            }
                            Err(err) => {
                                let _ = req.respond(json_response(
                                    400,
                                    &serde_json::json!({ "ok": false, "error": err }),
                                    origin_ref,
                                ));
                            }
                        }
                    }
                    Err(e) => {
                        let _ = req.respond(json_response(
                            400,
                            &serde_json::json!({ "ok": false, "error": format!("JSON inválido: {e}") }),
                            origin_ref,
                        ));
                    }
                }
            }
            (Method::Post, "/api/native/transport") => {
                let mut body_str = String::new();
                let _ = req.as_reader().read_to_string(&mut body_str);
                match serde_json::from_str::<TransportBody>(&body_str) {
                    Ok(body) => {
                        let sr = state.sample_rate.load(Ordering::Relaxed).max(1) as f64;
                        match body.action.as_str() {
                            "play" => {
                                state.panic_mute.store(false, Ordering::Release);
                                state.playing.store(true, Ordering::Release);
                            }
                            "pause" => {
                                state.playing.store(false, Ordering::Release);
                            }
                            "restart" => {
                                state.seek_target_frame.store(0, Ordering::Relaxed);
                                state.seek_pending.store(true, Ordering::Release);
                            }
                            "seek" => {
                                let sec = body.position_sec.unwrap_or(0.0).max(0.0);
                                state
                                    .seek_target_frame
                                    .store((sec * sr) as u64, Ordering::Relaxed);
                                state.seek_pending.store(true, Ordering::Release);
                            }
                            _ => {}
                        }
                        let status = build_status(&state);
                        let _ = req.respond(json_response(200, &status, origin_ref));
                    }
                    Err(e) => {
                        let _ = req.respond(json_response(
                            400,
                            &serde_json::json!({ "error": format!("JSON inválido: {e}") }),
                            origin_ref,
                        ));
                    }
                }
            }
            (Method::Post, "/api/native/params") => {
                let mut body_str = String::new();
                let _ = req.as_reader().read_to_string(&mut body_str);
                match serde_json::from_str::<ParamsBody>(&body_str) {
                    Ok(body) => {
                        if let Some(p) = body.preset {
                            let preset = NativePreset::from_str(&p);
                            state.apply_preset_atomics(preset);
                        }
                        let mut voice_dirty = false;
                        if let Some(tr) = body.song_transpose_semitones {
                            state
                                .song_transpose_semitones
                                .store(tr.clamp(-12, 12), Ordering::Release);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.voice_pitch_shift_semitones {
                            state
                                .voice_pitch_shift_bits
                                .store(pack_f32(v.clamp(-12.0, 12.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.formant_shift_semitones {
                            state
                                .formant_shift_bits
                                .store(pack_f32(v.clamp(-6.0, 6.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.pitch_intensity {
                            state
                                .pitch_intensity_bits
                                .store(pack_f32(v.clamp(0.0, 100.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.retune_speed_ms {
                            state
                                .retune_speed_ms_bits
                                .store(pack_f32(v.clamp(10.0, 200.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.naturalness {
                            state
                                .naturalness_bits
                                .store(pack_f32(v.clamp(0.0, 100.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.depth {
                            state
                                .depth_bits
                                .store(pack_f32(v.clamp(-100.0, 100.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.brightness {
                            state
                                .brightness_bits
                                .store(pack_f32(v.clamp(-100.0, 100.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.reverb_amount {
                            state
                                .reverb_amount_bits
                                .store(pack_f32(v.clamp(0.0, 100.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.compression_amount {
                            state
                                .compression_amount_bits
                                .store(pack_f32(v.clamp(0.0, 100.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.saturation_amount {
                            state
                                .saturation_amount_bits
                                .store(pack_f32(v.clamp(0.0, 100.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if let Some(v) = body.doubler_amount {
                            state
                                .doubler_amount_bits
                                .store(pack_f32(v.clamp(0.0, 100.0)), Ordering::Relaxed);
                            voice_dirty = true;
                        }
                        if voice_dirty {
                            state.voice_params_dirty.store(true, Ordering::Release);
                        }
                        if let Some(m) = body.mic_enabled {
                            if m {
                                state.panic_mute.store(false, Ordering::Release);
                                state.reset_feedback_mute.store(true, Ordering::Release);
                            }
                            state.mic_enabled.store(m, Ordering::Release);
                        }
                        if let Some(v) = body.mic_volume {
                            state
                                .mic_volume_bits
                                .store(pack_f32(v.clamp(0.0, 1.35)), Ordering::Relaxed);
                        }
                        if let Some(v) = body.music_volume {
                            state
                                .music_volume_bits
                                .store(pack_f32(v.clamp(0.0, 1.35)), Ordering::Relaxed);
                        }
                        if let Some(g) = body.guide_vocal_enabled {
                            state.guide_vocal_enabled.store(g, Ordering::Release);
                        }
                        if let Some(ct) = body.companion_tap_enabled {
                            if ct {
                                state.companion_tap.clear();
                            }
                            state.companion_tap_enabled.store(ct, Ordering::Release);
                        }
                        if let Some(pm) = body.panic_mute {
                            state.panic_mute.store(pm, Ordering::Release);
                            if pm {
                                state.playing.store(false, Ordering::Release);
                                state.mic_enabled.store(false, Ordering::Release);
                            }
                        }
                        if body.reset_feedback_mute == Some(true) {
                            state.reset_feedback_mute.store(true, Ordering::Release);
                        }
                        let status = build_status(&state);
                        let _ = req.respond(json_response(200, &status, origin_ref));
                    }
                    Err(e) => {
                        let _ = req.respond(json_response(
                            400,
                            &serde_json::json!({ "error": format!("JSON inválido: {e}") }),
                            origin_ref,
                        ));
                    }
                }
            }
            (Method::Post, "/api/native/calibrate") => {
                let meas = run_safe_loopback_measurement(&state);
                let _ = req.respond(json_response(
                    200,
                    &serde_json::json!({
                        "ok": true,
                        "asioActive": state.asio_active.load(Ordering::Relaxed),
                        "measurement": meas,
                    }),
                    origin_ref,
                ));
            }
            _ => {
                let _ = req.respond(json_response(
                    404,
                    &serde_json::json!({ "error": "Ruta no encontrada" }),
                    origin_ref,
                ));
            }
        }
    }

    Ok(())
}
