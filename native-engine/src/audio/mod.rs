pub mod asio;
pub mod wasapi_exclusive;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct AsioDriverInfo {
    pub registry_name: String,
    pub description: String,
    pub clsid: String,
    pub priority_rank: u8, // 0 = Focusrite USB ASIO, 1 = hardware ASIO, 2 = virtual
    pub is_focusrite: bool,
    pub probe_status: String,
    pub input_channels: Option<i32>,
    pub output_channels: Option<i32>,
    pub min_buffer_frames: Option<i32>,
    pub max_buffer_frames: Option<i32>,
    pub preferred_buffer_frames: Option<i32>,
    pub supports_48khz: Option<bool>,
    pub reported_input_latency_frames: Option<i32>,
    pub reported_output_latency_frames: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WasapiDeviceInfo {
    pub name: String,
    pub direction: String, // "output" | "input"
    pub is_default: bool,
    pub is_focusrite: bool,
    pub supports_48khz_shared: bool,
    pub supports_48khz_exclusive_f32: Option<bool>,
    pub supports_48khz_exclusive_i16: Option<bool>,
    pub default_period_ms: Option<f64>,
    pub min_period_ms: Option<f64>,
    pub min_buffer_frames: Option<u32>,
    pub max_buffer_frames: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DetectedAudioInventory {
    pub platform: String,
    pub focusrite_detected: bool,
    pub recommended_driver: String,
    pub asio_drivers: Vec<AsioDriverInfo>,
    pub wasapi_outputs: Vec<WasapiDeviceInfo>,
    pub wasapi_inputs: Vec<WasapiDeviceInfo>,
}

pub fn discover_all_audio_devices(probe_asio_com: bool) -> DetectedAudioInventory {
    let asio_drivers = asio::enumerate_asio_drivers(probe_asio_com);
    let (wasapi_outputs, wasapi_inputs) = wasapi_exclusive::enumerate_wasapi_devices();

    let focusrite_asio = asio_drivers.iter().any(|d| d.is_focusrite);
    let focusrite_wasapi = wasapi_outputs.iter().any(|d| d.is_focusrite)
        || wasapi_inputs.iter().any(|d| d.is_focusrite);
    let focusrite_detected = focusrite_asio || focusrite_wasapi;

    let recommended_driver = if focusrite_asio {
        "Focusrite USB ASIO".to_string()
    } else if wasapi_outputs
        .iter()
        .any(|d| d.is_default && (d.supports_48khz_exclusive_f32 == Some(true) || d.supports_48khz_exclusive_i16 == Some(true)))
    {
        "WASAPI Exclusive (48 kHz)".to_string()
    } else {
        "WASAPI Shared (cpal 48 kHz)".to_string()
    };

    DetectedAudioInventory {
        platform: std::env::consts::OS.to_string(),
        focusrite_detected,
        recommended_driver,
        asio_drivers,
        wasapi_outputs,
        wasapi_inputs,
    }
}
