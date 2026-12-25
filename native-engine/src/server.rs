//! Puente HTTP local seguro en `127.0.0.1:47893` para integración transparente con `https://kantok.app`.
//!
//! Seguridad obligatoria:
//! - Solo escucha en loopback (`127.0.0.1`), nunca en `0.0.0.0`.
//! - Validación estricta de cabecera `Origin` (`https://kantok.app`, `http://localhost:*`, `http://127.0.0.1:*`).
//! - Cabecera `Access-Control-Allow-Private-Network: true` para Chrome PNA desde HTTPS.
//! - Autenticación explícita Bearer Token compartida con `corpus/procesados/.engine_token`.

use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::audio::discover_all_audio_devices;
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
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeStatusResponse {
    service: &'static str,
    version: &'static str,
    ready: bool,
    stream_running: bool,
    device_disconnected: bool,
    driver_mode: String,
    output_device: String,
    input_device: String,
    sample_rate: u32,
    buffer_size: u32,
    reported_driver_latency_ms: f64,
    algorithmic_latency_ms: f32,
    active_song_id: Option<String>,
    active_package_folder: Option<String>,
    playing: bool,
    current_time_sec: f64,
    duration_sec: f64,
    mic_enabled: bool,
    guide_vocal_enabled: bool,
    panic_mute: bool,
    preset: &'static str,
    mic_volume: f32,
    music_volume: f32,
    callback_cpu_pct: f64,
    callback_time_us: u32,
    xrun_count: u64,
    callbacks_total: u64,
    voiced: bool,
    applied_cents: f32,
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
    // Generar token aleatorio pseudo-criptográfico sin dependencias adicionales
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

fn build_status(state: &SharedEngineState) -> NativeStatusResponse {
    let sr = state.sample_rate.load(Ordering::Relaxed).max(1);
    let playhead = state.playhead_frame.load(Ordering::Relaxed);
    let total = state.total_frames.load(Ordering::Relaxed);
    let meta = state.meta.lock().ok().map(|m| m.clone());
    let (driver_mode, output_device, input_device, active_song_id, active_package_folder, drv_ms) =
        match meta {
            Some(m) => (
                m.driver_mode,
                m.output_device,
                m.input_device,
                m.active_song_id,
                m.active_package_folder,
                m.reported_driver_latency_ms,
            ),
            None => (
                "unknown".into(),
                "unknown".into(),
                "unknown".into(),
                None,
                None,
                0.0,
            ),
        };

    NativeStatusResponse {
        service: "kantok-native-engine",
        version: env!("CARGO_PKG_VERSION"),
        ready: state.stream_running.load(Ordering::Relaxed)
            && !state.device_disconnected.load(Ordering::Relaxed),
        stream_running: state.stream_running.load(Ordering::Relaxed),
        device_disconnected: state.device_disconnected.load(Ordering::Relaxed),
        driver_mode,
        output_device,
        input_device,
        sample_rate: sr,
        buffer_size: state.buffer_size.load(Ordering::Relaxed),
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
        panic_mute: state.panic_mute.load(Ordering::Relaxed),
        preset: NativePreset::from_u32(state.preset_id.load(Ordering::Relaxed)).as_str(),
        mic_volume: unpack_f32(state.mic_volume_bits.load(Ordering::Relaxed)),
        music_volume: unpack_f32(state.music_volume_bits.load(Ordering::Relaxed)),
        callback_cpu_pct: (state.callback_cpu_pct_x100.load(Ordering::Relaxed) as f64) / 100.0,
        callback_time_us: state.callback_time_us.load(Ordering::Relaxed),
        xrun_count: state.xrun_count.load(Ordering::Relaxed),
        callbacks_total: state.callbacks_total.load(Ordering::Relaxed),
        voiced: state.voiced.load(Ordering::Relaxed),
        applied_cents: unpack_f32(state.applied_cents_bits.load(Ordering::Relaxed)),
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
        // Reclamar buffers de canciones retiradas fuera del hilo RT
        state.song_mailbox.reclaim_retired();

        let origin = get_header(&req, "Origin").map(|s| s.to_string());
        let origin_ref = origin.as_deref();

        // Rechazar orígenes no autorizados explícitamente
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

        // Preflight CORS / PNA
        if *req.method() == Method::Options {
            let resp = add_cors_headers(
                Response::from_data(Vec::new()).with_status_code(StatusCode(204)),
                origin_ref,
            );
            let _ = req.respond(resp);
            continue;
        }

        let path = req.url().split('?').next().unwrap_or("/").to_string();

        // /health: descubrimiento seguro sin exponer canciones ni controles
        if *req.method() == Method::Get && path == "/health" {
            let meta = state.meta.lock().ok().map(|m| m.clone());
            let payload = serde_json::json!({
                "service": "kantok-native-engine",
                "version": env!("CARGO_PKG_VERSION"),
                "ready": state.stream_running.load(Ordering::Relaxed) && !state.device_disconnected.load(Ordering::Relaxed),
                "driverMode": meta.as_ref().map(|m| m.driver_mode.as_str()).unwrap_or("unknown"),
                "outputDevice": meta.as_ref().map(|m| m.output_device.as_str()).unwrap_or("unknown"),
                "sampleRate": state.sample_rate.load(Ordering::Relaxed),
                "bufferSize": state.buffer_size.load(Ordering::Relaxed),
            });
            let _ = req.respond(json_response(200, &payload, origin_ref));
            continue;
        }

        // Todos los endpoints /api/native/* exigen Bearer Token explícito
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
                let inv = discover_all_audio_devices(false);
                let _ = req.respond(json_response(200, &inv, origin_ref));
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
                            state.preset_id.store(preset as u32, Ordering::Release);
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
                state.calibrate_request.store(true, Ordering::Release);
                let _ = req.respond(json_response(
                    202,
                    &serde_json::json!({
                        "ok": true,
                        "status": "calibration_chirp_triggered",
                        "note": "Conecte loopback físico salida->entrada para medición real en hardware."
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
