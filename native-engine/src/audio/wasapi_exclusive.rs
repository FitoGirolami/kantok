//! Capa de audio Windows WASAPI (cpal + sondeo real de capacidades WASAPI Exclusive
//! y elevación MMCSS `Pro Audio`) con puente SPSC lock-free entre captura y salida.
//!
//! Garantías de tiempo real:
//! - Cero asignaciones en los callbacks de captura y salida.
//! - Cero mutex en los callbacks (ring buffer SPSC atómico preasignado).
//! - Detección inmediata de desconexión de dispositivo -> `device_disconnected = true` + `panic_mute = true`.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, SampleRate, Stream, StreamConfig, SupportedBufferSize};

use super::WasapiDeviceInfo;
use crate::state::{RealtimeAudioProcessor, SharedEngineState};

const RING_CAP: usize = 8192; // Potencia de 2 (~170 ms @ 48 kHz)
const RING_MASK: usize = RING_CAP - 1;

/// Ring buffer SPSC lock-free preasignado para pasar muestras mono del callback de captura
/// al callback de salida sin mutex ni asignaciones.
struct LockFreeMicRing {
    buf: [std::cell::UnsafeCell<f32>; RING_CAP],
    write_idx: AtomicUsize,
    read_idx: AtomicUsize,
}

unsafe impl Sync for LockFreeMicRing {}
unsafe impl Send for LockFreeMicRing {}

impl LockFreeMicRing {
    fn new() -> Self {
        Self {
            buf: std::array::from_fn(|_| std::cell::UnsafeCell::new(0.0)),
            write_idx: AtomicUsize::new(0),
            read_idx: AtomicUsize::new(0),
        }
    }

    #[inline]
    fn push_sample(&self, sample: f32) {
        let w = self.write_idx.load(Ordering::Relaxed);
        let r = self.read_idx.load(Ordering::Acquire);
        if w.wrapping_sub(r) >= RING_CAP - 1 {
            // Buffer lleno (deriva de reloj): descartar muestra más antigua para mantener baja latencia
            self.read_idx.store(r.wrapping_add(1), Ordering::Release);
        }
        unsafe {
            *self.buf[w & RING_MASK].get() = sample;
        }
        self.write_idx.store(w.wrapping_add(1), Ordering::Release);
    }

    #[inline]
    fn pop_block(&self, dst: &mut [f32]) {
        let mut r = self.read_idx.load(Ordering::Relaxed);
        let w = self.write_idx.load(Ordering::Acquire);
        let avail = w.wrapping_sub(r);

        // Si el buffer acumuló más de 4 bloques por deriva de reloj, recortar para no sumar latencia
        let max_backlog = (dst.len() * 3).max(256);
        if avail > max_backlog {
            r = w.wrapping_sub(dst.len());
        }

        for slot in dst.iter_mut() {
            if r != w {
                *slot = unsafe { *self.buf[r & RING_MASK].get() };
                r = r.wrapping_add(1);
            } else {
                *slot = 0.0;
            }
        }
        self.read_idx.store(r, Ordering::Release);
    }
}

#[cfg(windows)]
fn probe_wasapi_default_periods() -> (Option<(f64, f64, bool, bool)>, Option<(f64, f64, bool, bool)>) {
    // Sondeo directo mediante Win32 MMDevice + IAudioClient para obtener periodos reales de hardware
    // y compatibilidad WASAPI Exclusive (48 kHz f32 / i16).
    use windows_sys::core::GUID;
    use windows_sys::Win32::Media::Audio::{
        eCapture, eConsole, eRender, AUDCLNT_SHAREMODE_EXCLUSIVE, WAVEFORMATEX,
        WAVE_FORMAT_PCM,
    };
    use windows_sys::Win32::Media::KernelStreaming::WAVE_FORMAT_EXTENSIBLE;
    use windows_sys::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED,
    };

    // CLSID_MMDeviceEnumerator = {BCDE0395-E52F-467C-8E3D-C4579291692E}
    const CLSID_MM_DEVICE_ENUMERATOR: GUID = GUID {
        data1: 0xBCDE0395,
        data2: 0xE52F,
        data3: 0x467C,
        data4: [0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E],
    };
    // IID_IMMDeviceEnumerator = {A95664D2-9614-4F35-A746-DE8DB63617E6}
    const IID_IMM_DEVICE_ENUMERATOR: GUID = GUID {
        data1: 0xA95664D2,
        data2: 0x9614,
        data3: 0x4F35,
        data4: [0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6],
    };
    // IID_IAudioClient = {1CB9AD4C-DBFA-4c32-B178-C2F568A703B2}
    const IID_IAUDIO_CLIENT: GUID = GUID {
        data1: 0x1CB9AD4C,
        data2: 0xDBFA,
        data3: 0x4C32,
        data4: [0xB1, 0x78, 0xC2, 0xF5, 0x68, 0xA7, 0x03, 0xB2],
    };

    #[repr(C)]
    struct IMMDeviceEnumeratorVtbl {
        qi: usize,
        add_ref: usize,
        release: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32,
        enum_audio_endpoints: usize,
        get_default_audio_endpoint:
            unsafe extern "system" fn(*mut std::ffi::c_void, i32, i32, *mut *mut std::ffi::c_void) -> i32,
    }

    #[repr(C)]
    struct IMMDeviceVtbl {
        qi: usize,
        add_ref: usize,
        release: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32,
        activate: unsafe extern "system" fn(
            *mut std::ffi::c_void,
            *const GUID,
            u32,
            *mut std::ffi::c_void,
            *mut *mut std::ffi::c_void,
        ) -> i32,
    }

    #[repr(C)]
    struct IAudioClientVtbl {
        qi: usize,
        add_ref: usize,
        release: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32,
        initialize: usize,
        get_buffer_size: usize,
        get_stream_latency: usize,
        get_current_padding: usize,
        is_format_supported: unsafe extern "system" fn(
            *mut std::ffi::c_void,
            i32,
            *const WAVEFORMATEX,
            *mut *mut WAVEFORMATEX,
        ) -> i32,
        get_mix_format: usize,
        get_device_period:
            unsafe extern "system" fn(*mut std::ffi::c_void, *mut i64, *mut i64) -> i32,
    }

    unsafe fn probe_flow(enumerator: *mut std::ffi::c_void, flow: i32) -> Option<(f64, f64, bool, bool)> {
        let enum_vtbl = &*(*(enumerator as *mut *const IMMDeviceEnumeratorVtbl));
        let mut dev_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
        if (enum_vtbl.get_default_audio_endpoint)(enumerator, flow, eConsole, &mut dev_ptr) != 0
            || dev_ptr.is_null()
        {
            return None;
        }
        let dev_vtbl = &*(*(dev_ptr as *mut *const IMMDeviceVtbl));
        let mut client_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
        let hr_act = (dev_vtbl.activate)(
            dev_ptr,
            &IID_IAUDIO_CLIENT,
            CLSCTX_ALL,
            std::ptr::null_mut(),
            &mut client_ptr,
        );
        (dev_vtbl.release)(dev_ptr);
        if hr_act != 0 || client_ptr.is_null() {
            return None;
        }

        let client_vtbl = &*(*(client_ptr as *mut *const IAudioClientVtbl));
        let mut def_hns = 0i64;
        let mut min_hns = 0i64;
        let hr_per = (client_vtbl.get_device_period)(client_ptr, &mut def_hns, &mut min_hns);

        // Probar 48 kHz 16-bit PCM estéreo en modo Exclusivo
        let fmt_i16 = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: 2,
            nSamplesPerSec: 48000,
            nAvgBytesPerSec: 48000 * 4,
            nBlockAlign: 4,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        let mut closest: *mut WAVEFORMATEX = std::ptr::null_mut();
        let hr_i16 = (client_vtbl.is_format_supported)(
            client_ptr,
            AUDCLNT_SHAREMODE_EXCLUSIVE,
            &fmt_i16,
            &mut closest,
        );
        if !closest.is_null() {
            CoTaskMemFree(closest as *const std::ffi::c_void);
        }

        // Probar 48 kHz 24-in-32 PCM WAVEFORMATEXTENSIBLE en modo Exclusivo (estándar Scarlett Solo USB)
        #[repr(C, packed)]
        struct WaveFormatExtensible {
            format: WAVEFORMATEX,
            valid_bits_per_sample: u16,
            channel_mask: u32,
            sub_format: GUID,
        }
        // KSDATAFORMAT_SUBTYPE_PCM = {00000001-0000-0010-8000-00aa00389b71}
        let subtype_pcm = GUID {
            data1: 0x00000001,
            data2: 0x0000,
            data3: 0x0010,
            data4: [0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71],
        };
        let fmt_ext_24 = WaveFormatExtensible {
            format: WAVEFORMATEX {
                wFormatTag: 0xFFFE, // WAVE_FORMAT_EXTENSIBLE
                nChannels: 2,
                nSamplesPerSec: 48000,
                nAvgBytesPerSec: 48000 * 8,
                nBlockAlign: 8,
                wBitsPerSample: 32,
                cbSize: 22,
            },
            valid_bits_per_sample: 24,
            channel_mask: 0x3, // SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT
            sub_format: subtype_pcm,
        };
        let _ = WAVE_FORMAT_EXTENSIBLE;
        let mut closest_ext: *mut WAVEFORMATEX = std::ptr::null_mut();
        let hr_ext24 = (client_vtbl.is_format_supported)(
            client_ptr,
            AUDCLNT_SHAREMODE_EXCLUSIVE,
            &fmt_ext_24 as *const WaveFormatExtensible as *const WAVEFORMATEX,
            &mut closest_ext,
        );
        if !closest_ext.is_null() {
            CoTaskMemFree(closest_ext as *const std::ffi::c_void);
        }

        // Probar 48 kHz 32-bit float estéreo en modo Exclusivo (WAVE_FORMAT_IEEE_FLOAT = 3)
        let fmt_f32 = WAVEFORMATEX {
            wFormatTag: 3u16,
            nChannels: 2,
            nSamplesPerSec: 48000,
            nAvgBytesPerSec: 48000 * 8,
            nBlockAlign: 8,
            wBitsPerSample: 32,
            cbSize: 0,
        };
        let mut closest2: *mut WAVEFORMATEX = std::ptr::null_mut();
        let hr_f32 = (client_vtbl.is_format_supported)(
            client_ptr,
            AUDCLNT_SHAREMODE_EXCLUSIVE,
            &fmt_f32,
            &mut closest2,
        );
        if !closest2.is_null() {
            CoTaskMemFree(closest2 as *const std::ffi::c_void);
        }

        (client_vtbl.release)(client_ptr);

        if hr_per == 0 {
            let def_ms = (def_hns as f64) / 10_000.0;
            let min_ms = (min_hns as f64) / 10_000.0;
            Some((
                (def_ms * 100.0).round() / 100.0,
                (min_ms * 100.0).round() / 100.0,
                hr_f32 == 0 || hr_ext24 == 0,
                hr_i16 == 0 || hr_ext24 == 0,
            ))
        } else {
            None
        }
    }

    unsafe {
        let _ = CoInitializeEx(std::ptr::null(), COINIT_MULTITHREADED as u32);
        let mut enum_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
        let hr = CoCreateInstance(
            &CLSID_MM_DEVICE_ENUMERATOR,
            std::ptr::null_mut(),
            CLSCTX_ALL,
            &IID_IMM_DEVICE_ENUMERATOR,
            &mut enum_ptr,
        );
        if hr != 0 || enum_ptr.is_null() {
            CoUninitialize();
            return (None, None);
        }
        let out_info = probe_flow(enum_ptr, eRender);
        let in_info = probe_flow(enum_ptr, eCapture);
        let enum_vtbl = &*(*(enum_ptr as *mut *const IMMDeviceEnumeratorVtbl));
        (enum_vtbl.release)(enum_ptr);
        CoUninitialize();
        (out_info, in_info)
    }
}

#[cfg(not(windows))]
fn probe_wasapi_default_periods() -> (Option<(f64, f64, bool, bool)>, Option<(f64, f64, bool, bool)>) {
    (None, None)
}

pub fn enumerate_wasapi_devices() -> (Vec<WasapiDeviceInfo>, Vec<WasapiDeviceInfo>) {
    let host = cpal::default_host();
    let default_out_name = host.default_output_device().and_then(|d| d.name().ok());
    let default_in_name = host.default_input_device().and_then(|d| d.name().ok());
    let (def_out_probe, def_in_probe) = probe_wasapi_default_periods();

    let mut outputs = Vec::new();
    if let Ok(devs) = host.output_devices() {
        for dev in devs {
            let name = dev.name().unwrap_or_else(|_| "Unknown Output".into());
            let is_default = default_out_name.as_deref() == Some(name.as_str());
            let is_focusrite = name.to_lowercase().contains("focusrite")
                || name.to_lowercase().contains("scarlett");
            let mut supports_48k = false;
            let mut min_b = None;
            let mut max_b = None;
            if let Ok(cfgs) = dev.supported_output_configs() {
                for c in cfgs {
                    if c.min_sample_rate().0 <= 48000 && c.max_sample_rate().0 >= 48000 {
                        supports_48k = true;
                        if let SupportedBufferSize::Range { min, max } = c.buffer_size() {
                            min_b = Some(*min);
                            max_b = Some(*max);
                        }
                    }
                }
            }
            let (def_ms, min_ms, exc_f32, exc_i16) = if is_default {
                match def_out_probe {
                    Some((d, m, f, i)) => (Some(d), Some(m), Some(f), Some(i)),
                    None => (None, None, None, None),
                }
            } else {
                (None, None, None, None)
            };
            outputs.push(WasapiDeviceInfo {
                name,
                direction: "output".into(),
                is_default,
                is_focusrite,
                supports_48khz_shared: supports_48k,
                supports_48khz_exclusive_f32: exc_f32,
                supports_48khz_exclusive_i16: exc_i16,
                default_period_ms: def_ms,
                min_period_ms: min_ms,
                min_buffer_frames: min_b,
                max_buffer_frames: max_b,
            });
        }
    }

    let mut inputs = Vec::new();
    if let Ok(devs) = host.input_devices() {
        for dev in devs {
            let name = dev.name().unwrap_or_else(|_| "Unknown Input".into());
            let is_default = default_in_name.as_deref() == Some(name.as_str());
            let is_focusrite = name.to_lowercase().contains("focusrite")
                || name.to_lowercase().contains("scarlett");
            let mut supports_48k = false;
            let mut min_b = None;
            let mut max_b = None;
            if let Ok(cfgs) = dev.supported_input_configs() {
                for c in cfgs {
                    if c.min_sample_rate().0 <= 48000 && c.max_sample_rate().0 >= 48000 {
                        supports_48k = true;
                        if let SupportedBufferSize::Range { min, max } = c.buffer_size() {
                            min_b = Some(*min);
                            max_b = Some(*max);
                        }
                    }
                }
            }
            let (def_ms, min_ms, exc_f32, exc_i16) = if is_default {
                match def_in_probe {
                    Some((d, m, f, i)) => (Some(d), Some(m), Some(f), Some(i)),
                    None => (None, None, None, None),
                }
            } else {
                (None, None, None, None)
            };
            inputs.push(WasapiDeviceInfo {
                name,
                direction: "input".into(),
                is_default,
                is_focusrite,
                supports_48khz_shared: supports_48k,
                supports_48khz_exclusive_f32: exc_f32,
                supports_48khz_exclusive_i16: exc_i16,
                default_period_ms: def_ms,
                min_period_ms: min_ms,
                min_buffer_frames: min_b,
                max_buffer_frames: max_b,
            });
        }
    }

    (outputs, inputs)
}

#[cfg(windows)]
fn boost_thread_pro_audio() {
    use windows_sys::Win32::System::Threading::AvSetMmThreadCharacteristicsW;
    let task: Vec<u16> = "Pro Audio".encode_utf16().chain(std::iter::once(0)).collect();
    let mut task_idx: u32 = 0;
    unsafe {
        let _ = AvSetMmThreadCharacteristicsW(task.as_ptr(), &mut task_idx);
    }
}

#[cfg(not(windows))]
fn boost_thread_pro_audio() {}

pub struct ActiveAudioStreams {
    _output_stream: Stream,
    _input_stream: Option<Stream>,
    pub sample_rate: u32,
    pub buffer_size: u32,
    pub driver_mode: String,
    pub output_name: String,
    pub input_name: String,
    pub reported_driver_latency_ms: f64,
}

/// Inicia la sesión de audio dúplex en vivo (priorizando Focusrite -> WASAPI 48 kHz).
pub fn start_live_audio_session(
    state: Arc<SharedEngineState>,
    requested_buffer: u32,
) -> Result<ActiveAudioStreams, String> {
    let host = cpal::default_host();

    // Priorizar Focusrite si está presente en dispositivos WASAPI; si no, usar predeterminado
    let out_dev = host
        .output_devices()
        .ok()
        .and_then(|mut it| {
            it.find(|d| {
                let n = d.name().unwrap_or_default().to_lowercase();
                n.contains("focusrite") || n.contains("scarlett")
            })
        })
        .or_else(|| host.default_output_device())
        .ok_or_else(|| "No se encontró ningún dispositivo de salida de audio".to_string())?;

    let in_dev = host
        .input_devices()
        .ok()
        .and_then(|mut it| {
            it.find(|d| {
                let n = d.name().unwrap_or_default().to_lowercase();
                n.contains("focusrite") || n.contains("scarlett")
            })
        })
        .or_else(|| host.default_input_device());

    let out_name = out_dev.name().unwrap_or_else(|_| "Default Output".into());
    let in_name = in_dev
        .as_ref()
        .and_then(|d| d.name().ok())
        .unwrap_or_else(|| "No Input Detected".into());

    let def_out_cfg = out_dev
        .default_output_config()
        .map_err(|e| format!("Error leyendo configuración de salida: {e}"))?;
    let target_sr = def_out_cfg.sample_rate().0;
    let out_channels = def_out_cfg.channels().max(1);

    let buffer_pref = match requested_buffer {
        32 | 64 | 128 | 256 => BufferSize::Fixed(requested_buffer),
        _ => BufferSize::Default,
    };

    let out_stream_cfg = StreamConfig {
        channels: out_channels,
        sample_rate: SampleRate(target_sr),
        buffer_size: buffer_pref,
    };

    let mic_ring = Arc::new(LockFreeMicRing::new());

    // 1. Iniciar captura de micrófono si existe dispositivo de entrada
    let input_stream = if let Some(ref idev) = in_dev {
        if let Ok(def_in) = idev.default_input_config() {
            let in_ch = def_in.channels().max(1) as usize;
            let in_cfg = StreamConfig {
                channels: def_in.channels(),
                sample_rate: def_in.sample_rate(),
                buffer_size: BufferSize::Default,
            };
            let ring_tx = Arc::clone(&mic_ring);
            let err_state = Arc::clone(&state);
            let mut mmcss_done = false;
            match idev.build_input_stream(
                &in_cfg,
                move |data: &[f32], _: &cpal::InputCallbackInfo| {
                    if !mmcss_done {
                        boost_thread_pro_audio();
                        mmcss_done = true;
                    }
                    for frame in data.chunks(in_ch) {
                        // Sumar entrada 1 + entrada 2 (Scarlett Solo XLR ch0 / Line ch1) para nunca perder señal de micrófono
                        let s = if in_ch >= 2 {
                            (frame[0] + frame[1]).clamp(-1.0, 1.0)
                        } else {
                            frame[0]
                        };
                        ring_tx.push_sample(s);
                    }
                },
                move |err| {
                    eprintln!("[KANTOK Native] Error captura de micrófono: {err}");
                    err_state.device_disconnected.store(true, Ordering::Release);
                    err_state.mic_enabled.store(false, Ordering::Release);
                },
                None,
            ) {
                Ok(s) => {
                    let _ = s.play();
                    Some(s)
                }
                Err(e) => {
                    eprintln!("[KANTOK Native] Advertencia: no se pudo abrir captura ({e})");
                    None
                }
            }
        } else {
            None
        }
    } else {
        None
    };

    // 2. Iniciar stream de salida con el procesador RT cero-asignaciones
    state.sample_rate.store(target_sr, Ordering::Relaxed);
    state.buffer_size.store(requested_buffer, Ordering::Relaxed);
    state.device_disconnected.store(false, Ordering::Release);

    let processor = RealtimeAudioProcessor::new(Arc::clone(&state), target_sr);
    let ring_rx = Arc::clone(&mic_ring);
    let err_state_out = Arc::clone(&state);
    let mut mic_scratch = [0.0f32; 2048];
    let mut out_l_scratch = [0.0f32; 2048];
    let mut out_r_scratch = [0.0f32; 2048];
    let mut mmcss_out_done = false;
    let ch_usize = out_channels as usize;

    let build_out = |cfg: &StreamConfig,
                     mut proc: RealtimeAudioProcessor,
                     ring: Arc<LockFreeMicRing>,
                     st_err: Arc<SharedEngineState>| {
        out_dev.build_output_stream(
            cfg,
            move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                if !mmcss_out_done {
                    boost_thread_pro_audio();
                    mmcss_out_done = true;
                }
                let total_frames = data.len() / ch_usize;
                let mut offset = 0usize;
                while offset < total_frames {
                    let chunk = (total_frames - offset).min(2048);
                    ring.pop_block(&mut mic_scratch[..chunk]);
                    proc.process_rt(
                        &mic_scratch[..chunk],
                        &mut out_l_scratch[..chunk],
                        &mut out_r_scratch[..chunk],
                    );
                    for i in 0..chunk {
                        let base = (offset + i) * ch_usize;
                        data[base] = out_l_scratch[i];
                        if ch_usize >= 2 {
                            data[base + 1] = out_r_scratch[i];
                        }
                        for extra in 2..ch_usize {
                            data[base + extra] = 0.0;
                        }
                    }
                    offset += chunk;
                }
            },
            move |err| {
                eprintln!("[KANTOK Native] Error dispositivo de salida (protección activada): {err}");
                st_err.device_disconnected.store(true, Ordering::Release);
                st_err.panic_mute.store(true, Ordering::Release);
                st_err.playing.store(false, Ordering::Release);
                st_err.stream_running.store(false, Ordering::Release);
            },
            None,
        )
    };

    let output_stream = match build_out(&out_stream_cfg, processor, Arc::clone(&ring_rx), Arc::clone(&err_state_out)) {
        Ok(s) => s,
        Err(_) => {
            // Reintentar con BufferSize::Default si el driver WASAPI Shared rechaza tamaño fijo
            let fallback_cfg = StreamConfig {
                channels: out_channels,
                sample_rate: SampleRate(target_sr),
                buffer_size: BufferSize::Default,
            };
            let proc2 = RealtimeAudioProcessor::new(Arc::clone(&state), target_sr);
            build_out(&fallback_cfg, proc2, ring_rx, err_state_out)
                .map_err(|e| format!("No se pudo abrir salida WASAPI: {e}"))?
        }
    };

    output_stream
        .play()
        .map_err(|e| format!("No se pudo iniciar reproducción WASAPI: {e}"))?;
    state.stream_running.store(true, Ordering::Release);

    let (def_out_probe, _) = probe_wasapi_default_periods();
    let reported_driver_latency_ms = def_out_probe.map(|(d, _, _, _)| d).unwrap_or(10.0);
    let driver_mode = if out_name.to_lowercase().contains("focusrite")
        || out_name.to_lowercase().contains("scarlett")
    {
        "WASAPI Shared (Scarlett Solo USB genérico — NO ASIO)".to_string()
    } else {
        "WASAPI Shared (cpal Pro Audio — NO ASIO)".to_string()
    };

    state.asio_active.store(false, Ordering::Release);
    if let Ok(mut meta) = state.meta.lock() {
        meta.backend_type = "wasapi_shared".into();
        meta.driver_mode = driver_mode.clone();
        meta.output_device = out_name.clone();
        meta.input_device = in_name.clone();
        meta.asio_driver_name = None;
        meta.reported_driver_latency_ms = reported_driver_latency_ms;
    }

    Ok(ActiveAudioStreams {
        _output_stream: output_stream,
        _input_stream: input_stream,
        sample_rate: target_sr,
        buffer_size: requested_buffer,
        driver_mode,
        output_name: out_name,
        input_name: in_name,
        reported_driver_latency_ms,
    })
}
