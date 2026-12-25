//! Backend nativo ASIO v2 (COM `IASIO` clean-room) para captura y reproducción dúplex
//! sobre el mismo reloj de hardware, priorizando automáticamente `Focusrite USB ASIO`.
//!
//! - Enumera `HKLM\SOFTWARE\ASIO` y `HKLM\SOFTWARE\WOW6432Node\ASIO`.
//! - Implementa la interfaz binaria COM `IASIO` completa (22 métodos): `init`, `getDriverName`,
//!   `getChannels`, `getLatencies`, `getBufferSize`, `canSampleRate`, `getSampleRate`,
//!   `setSampleRate`, `createBuffers`, `disposeBuffers`, `getChannelInfo`, `start`, `stop`,
//!   `outputReady`.
//! - Ejecuta `RealtimeAudioProcessor::process_rt` directamente en `ASIOCallbacks::bufferSwitch`
//!   con cero asignaciones, cero mutex y cero I/O de disco.
//! - NUNCA simula ni sustituye silenciosamente ASIO por WASAPI: si ASIO no está disponible o
//!   falla `init`/`createBuffers`/`start`, devuelve el error exacto.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use super::AsioDriverInfo;
use crate::state::{RealtimeAudioProcessor, SharedEngineState};

#[cfg(windows)]
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE,
    KEY_READ, REG_SZ,
};

fn classify_asio_priority(name: &str, desc: &str) -> (u8, bool) {
    let combined = format!("{} {}", name, desc).to_lowercase();
    if combined.contains("focusrite") || combined.contains("scarlett") {
        return (0, true);
    }
    if combined.contains("asio4all") || combined.contains("virtual") || combined.contains("flexasio")
    {
        return (2, false);
    }
    (1, false)
}

#[cfg(windows)]
fn read_reg_string(hkey: HKEY, value_name: &str) -> Option<String> {
    let mut name_wide: Vec<u16> = value_name.encode_utf16().chain(std::iter::once(0)).collect();
    let mut reg_type: u32 = 0;
    let mut buf_bytes: u32 = 0;

    let status = unsafe {
        RegQueryValueExW(
            hkey,
            name_wide.as_mut_ptr(),
            std::ptr::null_mut(),
            &mut reg_type,
            std::ptr::null_mut(),
            &mut buf_bytes,
        )
    };
    if status != 0 || reg_type != REG_SZ || buf_bytes < 2 {
        return None;
    }

    let mut data: Vec<u16> = vec![0u16; (buf_bytes as usize + 1) / 2];
    let status2 = unsafe {
        RegQueryValueExW(
            hkey,
            name_wide.as_mut_ptr(),
            std::ptr::null_mut(),
            &mut reg_type,
            data.as_mut_ptr() as *mut u8,
            &mut buf_bytes,
        )
    };
    if status2 != 0 {
        return None;
    }
    while data.last() == Some(&0) {
        data.pop();
    }
    Some(String::from_utf16_lossy(&data))
}

// ============================================================================
// ABI binario estándar COM IASIO v2 (64-bit Windows)
// ============================================================================

#[cfg(windows)]
const ASIO_OK: i32 = 0;
#[cfg(windows)]
const ASIO_SUCCESS: i32 = 0x3f4847a0;

// ASIOSampleType (little-endian Windows x86_64)
#[cfg(windows)]
const ASIO_ST_INT16_LSB: i32 = 16;
#[cfg(windows)]
const ASIO_ST_INT24_LSB: i32 = 17;
#[cfg(windows)]
const ASIO_ST_INT32_LSB: i32 = 18;
#[cfg(windows)]
const ASIO_ST_FLOAT32_LSB: i32 = 19;
#[cfg(windows)]
const ASIO_ST_FLOAT64_LSB: i32 = 20;

#[cfg(windows)]
#[repr(C)]
#[derive(Clone, Copy)]
struct AsioBufferInfo {
    is_input: i32,
    channel_num: i32,
    buffers: [*mut c_void; 2],
}

#[cfg(windows)]
#[repr(C)]
#[derive(Clone, Copy)]
struct AsioChannelInfo {
    channel: i32,
    is_input: i32,
    is_active: i32,
    channel_group: i32,
    sample_type: i32,
    name: [u8; 32],
}

#[cfg(windows)]
#[repr(C)]
struct AsioCallbacks {
    buffer_switch: unsafe extern "C" fn(double_buffer_index: i32, direct_process: i32),
    sample_rate_did_change: unsafe extern "C" fn(s_rate: f64),
    asio_message: unsafe extern "C" fn(
        selector: i32,
        value: i32,
        message: *mut c_void,
        opt: *mut f64,
    ) -> i32,
    buffer_switch_time_info: unsafe extern "C" fn(
        params: *mut c_void,
        double_buffer_index: i32,
        direct_process: i32,
    ) -> *mut c_void,
}

#[cfg(windows)]
#[repr(C)]
struct IAsioVtbl {
    // IUnknown (0..2)
    query_interface: usize,
    add_ref: usize,
    release: unsafe extern "system" fn(*mut IAsioObj) -> u32,
    // IASIO (3..21)
    init: unsafe extern "system" fn(*mut IAsioObj, *mut c_void) -> i32,
    get_driver_name: unsafe extern "system" fn(*mut IAsioObj, *mut u8),
    get_driver_version: unsafe extern "system" fn(*mut IAsioObj) -> i32,
    get_error_message: unsafe extern "system" fn(*mut IAsioObj, *mut u8),
    start: unsafe extern "system" fn(*mut IAsioObj) -> i32,
    stop: unsafe extern "system" fn(*mut IAsioObj) -> i32,
    get_channels: unsafe extern "system" fn(*mut IAsioObj, *mut i32, *mut i32) -> i32,
    get_latencies: unsafe extern "system" fn(*mut IAsioObj, *mut i32, *mut i32) -> i32,
    get_buffer_size:
        unsafe extern "system" fn(*mut IAsioObj, *mut i32, *mut i32, *mut i32, *mut i32) -> i32,
    can_sample_rate: unsafe extern "system" fn(*mut IAsioObj, f64) -> i32,
    get_sample_rate: unsafe extern "system" fn(*mut IAsioObj, *mut f64) -> i32,
    set_sample_rate: unsafe extern "system" fn(*mut IAsioObj, f64) -> i32,
    get_clock_sources: unsafe extern "system" fn(*mut IAsioObj, *mut c_void, *mut i32) -> i32,
    set_clock_source: unsafe extern "system" fn(*mut IAsioObj, i32) -> i32,
    get_sample_position: unsafe extern "system" fn(*mut IAsioObj, *mut i64, *mut i64) -> i32,
    get_channel_info: unsafe extern "system" fn(*mut IAsioObj, *mut AsioChannelInfo) -> i32,
    create_buffers: unsafe extern "system" fn(
        *mut IAsioObj,
        *mut AsioBufferInfo,
        i32,
        i32,
        *const AsioCallbacks,
    ) -> i32,
    dispose_buffers: unsafe extern "system" fn(*mut IAsioObj) -> i32,
    control_panel: unsafe extern "system" fn(*mut IAsioObj) -> i32,
    future: unsafe extern "system" fn(*mut IAsioObj, i32, *mut c_void) -> i32,
    output_ready: unsafe extern "system" fn(*mut IAsioObj) -> i32,
}

#[cfg(windows)]
#[repr(C)]
struct IAsioObj {
    vtbl: *const IAsioVtbl,
}

#[cfg(windows)]
fn is_asio_ok(code: i32) -> bool {
    code == ASIO_OK || code == ASIO_SUCCESS
}

// ============================================================================
// Conversores cero-asignaciones de formatos ASIO (Int32 / Int24 / Float32 / Int16)
// ============================================================================

#[cfg(windows)]
#[inline]
unsafe fn read_asio_sample(ptr: *const u8, idx: usize, sample_type: i32) -> f32 {
    match sample_type {
        ASIO_ST_INT32_LSB => {
            let v = *(ptr as *const i32).add(idx);
            (v as f32) * (1.0 / 2_147_483_648.0)
        }
        ASIO_ST_FLOAT32_LSB => *(ptr as *const f32).add(idx),
        ASIO_ST_INT24_LSB => {
            let p = ptr.add(idx * 3);
            let b0 = *p as i32;
            let b1 = (*p.add(1) as i32) << 8;
            let b2 = ((*p.add(2) as i8) as i32) << 16;
            ((b0 | b1 | b2) as f32) * (1.0 / 8_388_608.0)
        }
        ASIO_ST_INT16_LSB => {
            let v = *(ptr as *const i16).add(idx);
            (v as f32) * (1.0 / 32_768.0)
        }
        ASIO_ST_FLOAT64_LSB => (*(ptr as *const f64).add(idx)) as f32,
        _ => 0.0,
    }
}

#[cfg(windows)]
#[inline]
unsafe fn write_asio_sample(ptr: *mut u8, idx: usize, sample_type: i32, val: f32) {
    let clamped = val.clamp(-1.0, 1.0);
    match sample_type {
        ASIO_ST_INT32_LSB => {
            let s = (clamped * 2_147_483_520.0) as i32;
            *(ptr as *mut i32).add(idx) = s;
        }
        ASIO_ST_FLOAT32_LSB => {
            *(ptr as *mut f32).add(idx) = clamped;
        }
        ASIO_ST_INT24_LSB => {
            let s = (clamped * 8_388_607.0) as i32;
            let p = ptr.add(idx * 3);
            *p = (s & 0xFF) as u8;
            *p.add(1) = ((s >> 8) & 0xFF) as u8;
            *p.add(2) = ((s >> 16) & 0xFF) as u8;
        }
        ASIO_ST_INT16_LSB => {
            let s = (clamped * 32_767.0) as i16;
            *(ptr as *mut i16).add(idx) = s;
        }
        ASIO_ST_FLOAT64_LSB => {
            *(ptr as *mut f64).add(idx) = clamped as f64;
        }
        _ => {}
    }
}

// ============================================================================
// Contexto RT global único para ASIOCallbacks (ASIO v2 no pasa user_data)
// ============================================================================

#[cfg(windows)]
struct ActiveAsioCallbackContext {
    asio: *mut IAsioObj,
    use_output_ready: bool,
    buffer_size: usize,
    in_bufs: [*mut c_void; 2],
    out_l_bufs: [*mut c_void; 2],
    out_r_bufs: [*mut c_void; 2],
    in_sample_type: i32,
    out_sample_type: i32,
    processor: RealtimeAudioProcessor,
    mic_scratch: [f32; 2048],
    out_l_scratch: [f32; 2048],
    out_r_scratch: [f32; 2048],
    state: Arc<SharedEngineState>,
}

#[cfg(windows)]
static ACTIVE_ASIO_CTX: std::sync::atomic::AtomicPtr<ActiveAsioCallbackContext> =
    std::sync::atomic::AtomicPtr::new(std::ptr::null_mut());

#[cfg(windows)]
static ASIO_RESET_REQUESTED: AtomicBool = AtomicBool::new(false);

#[cfg(windows)]
unsafe extern "C" fn asio_buffer_switch(double_buffer_index: i32, _direct_process: i32) {
    let ctx_ptr = ACTIVE_ASIO_CTX.load(Ordering::Acquire);
    if ctx_ptr.is_null() {
        return;
    }
    let ctx = &mut *ctx_ptr;
    let idx = (double_buffer_index as usize) & 1;
    let frames = ctx.buffer_size.min(2048);

    let in_ptr = ctx.in_bufs[idx] as *const u8;
    if !in_ptr.is_null() {
        for i in 0..frames {
            ctx.mic_scratch[i] = read_asio_sample(in_ptr, i, ctx.in_sample_type);
        }
    } else {
        for i in 0..frames {
            ctx.mic_scratch[i] = 0.0;
        }
    }

    ctx.processor.process_rt(
        &ctx.mic_scratch[..frames],
        &mut ctx.out_l_scratch[..frames],
        &mut ctx.out_r_scratch[..frames],
    );

    let out_l = ctx.out_l_bufs[idx] as *mut u8;
    let out_r = ctx.out_r_bufs[idx] as *mut u8;
    if !out_l.is_null() {
        for i in 0..frames {
            write_asio_sample(out_l, i, ctx.out_sample_type, ctx.out_l_scratch[i]);
        }
    }
    if !out_r.is_null() {
        for i in 0..frames {
            write_asio_sample(out_r, i, ctx.out_sample_type, ctx.out_r_scratch[i]);
        }
    }

    if ctx.use_output_ready && !ctx.asio.is_null() {
        let vtbl = &*(*ctx.asio).vtbl;
        let _ = (vtbl.output_ready)(ctx.asio);
    }
}

#[cfg(windows)]
unsafe extern "C" fn asio_buffer_switch_time_info(
    _params: *mut c_void,
    double_buffer_index: i32,
    direct_process: i32,
) -> *mut c_void {
    asio_buffer_switch(double_buffer_index, direct_process);
    std::ptr::null_mut()
}

#[cfg(windows)]
unsafe extern "C" fn asio_sample_rate_did_change(s_rate: f64) {
    let ctx_ptr = ACTIVE_ASIO_CTX.load(Ordering::Acquire);
    if !ctx_ptr.is_null() {
        let ctx = &*ctx_ptr;
        if s_rate > 8000.0 && s_rate <= 192000.0 {
            ctx.state.sample_rate.store(s_rate as u32, Ordering::Relaxed);
        }
    }
}

#[cfg(windows)]
unsafe extern "C" fn asio_message(
    selector: i32,
    value: i32,
    _message: *mut c_void,
    _opt: *mut f64,
) -> i32 {
    // Selectores estándar ASIO v2:
    // 1 = kAsioSelectorSupported, 2 = kAsioEngineVersion, 3 = kAsioResetRequest,
    // 4 = kAsioBufferSizeChange, 5 = kAsioResyncRequest, 6 = kAsioLatenciesChanged,
    // 7 = kAsioSupportsTimeInfo
    match selector {
        1 => match value {
            2 | 3 | 4 | 5 | 6 | 7 => 1,
            _ => 0,
        },
        2 => 2, // ASIO v2
        3 | 4 => {
            ASIO_RESET_REQUESTED.store(true, Ordering::Release);
            let ctx_ptr = ACTIVE_ASIO_CTX.load(Ordering::Acquire);
            if !ctx_ptr.is_null() {
                let ctx = &*ctx_ptr;
                ctx.state.device_disconnected.store(true, Ordering::Release);
                ctx.state.panic_mute.store(true, Ordering::Release);
            }
            1
        }
        5 | 6 | 7 => 1,
        _ => 0,
    }
}

// ============================================================================
// Sesión activa ASIO v2 real (propietaria del hilo STA COM)
// ============================================================================

pub struct ActiveAsioSession {
    pub driver_name: String,
    pub sample_rate: u32,
    pub buffer_size: u32,
    pub input_channels: i32,
    pub output_channels: i32,
    pub input_latency_frames: i32,
    pub output_latency_frames: i32,
    pub reported_rtl_ms: f64,
    pub sample_type_name: String,
    stop_flag: Arc<AtomicBool>,
    join_handle: Option<std::thread::JoinHandle<()>>,
}

impl Drop for ActiveAsioSession {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(h) = self.join_handle.take() {
            let _ = h.join();
        }
    }
}

#[cfg(windows)]
fn sample_type_label(st: i32) -> &'static str {
    match st {
        ASIO_ST_INT16_LSB => "Int16LSB",
        ASIO_ST_INT24_LSB => "Int24LSB",
        ASIO_ST_INT32_LSB => "Int32LSB",
        ASIO_ST_FLOAT32_LSB => "Float32LSB",
        ASIO_ST_FLOAT64_LSB => "Float64LSB",
        _ => "Unknown",
    }
}

/// Inicia una sesión dúplex ASIO real sobre el driver de mayor prioridad disponible
/// (priorizando estrictamente `Focusrite USB ASIO`). Si no existe driver Focusrite ASIO
/// instalado o el hardware no responde a COM `IASIO::init`, devuelve `Err(motivo_exacto)`.
#[cfg(windows)]
pub fn start_live_asio_session(
    state: Arc<SharedEngineState>,
    requested_sr: u32,
    requested_buffer: u32,
    preferred_driver_filter: Option<&str>,
) -> Result<ActiveAsioSession, String> {
    let drivers = enumerate_asio_drivers(false);
    let candidate = if let Some(filter) = preferred_driver_filter {
        let f = filter.to_lowercase();
        drivers.into_iter().find(|d| {
            d.registry_name.to_lowercase().contains(&f)
                || d.description.to_lowercase().contains(&f)
        })
    } else {
        // Priorizar estrictamente Focusrite USB ASIO primero
        drivers.into_iter().find(|d| d.is_focusrite)
    };

    let drv = candidate.ok_or_else(|| {
        "Focusrite USB ASIO no está registrado en HKLM\\SOFTWARE\\ASIO (driver oficial Focusrite no instalado en Windows)".to_string()
    })?;

    if drv.clsid.is_empty() {
        return Err(format!("Driver ASIO '{}' sin CLSID válido", drv.registry_name));
    }

    let stop_flag = Arc::new(AtomicBool::new(false));
    let stop_worker = Arc::clone(&stop_flag);
    let state_worker = Arc::clone(&state);
    let clsid_str = drv.clsid.clone();
    let reg_name = drv.registry_name.clone();

    let (tx, rx) = std::sync::mpsc::channel::<Result<(String, u32, u32, i32, i32, i32, i32, f64, String), String>>();

    let join_handle = std::thread::Builder::new()
        .name("kantok-asio-sta".into())
        .spawn(move || {
            use windows_sys::core::GUID;
            use windows_sys::Win32::System::Com::{
                CLSIDFromString, CoCreateInstance, CoInitializeEx, CoUninitialize,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            };

            unsafe {
                let _ = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);

                let wide: Vec<u16> = clsid_str.encode_utf16().chain(std::iter::once(0)).collect();
                let mut clsid = GUID {
                    data1: 0,
                    data2: 0,
                    data3: 0,
                    data4: [0; 8],
                };
                if CLSIDFromString(wide.as_ptr(), &mut clsid) != 0 {
                    let _ = tx.send(Err(format!("CLSID ASIO inválido: {clsid_str}")));
                    CoUninitialize();
                    return;
                }

                let mut obj_ptr: *mut c_void = std::ptr::null_mut();
                let hr = CoCreateInstance(
                    &clsid,
                    std::ptr::null_mut(),
                    CLSCTX_INPROC_SERVER,
                    &clsid,
                    &mut obj_ptr,
                );
                if hr != 0 || obj_ptr.is_null() {
                    let _ = tx.send(Err(format!(
                        "CoCreateInstance falló para '{reg_name}' (HRESULT 0x{:08x})",
                        hr as u32
                    )));
                    CoUninitialize();
                    return;
                }

                let asio = obj_ptr as *mut IAsioObj;
                let vtbl = &*(*asio).vtbl;

                if (vtbl.init)(asio, std::ptr::null_mut()) == 0 {
                    let mut err_buf = [0u8; 128];
                    (vtbl.get_error_message)(asio, err_buf.as_mut_ptr());
                    let msg = std::ffi::CStr::from_ptr(err_buf.as_ptr() as *const i8)
                        .to_string_lossy()
                        .to_string();
                    (vtbl.release)(asio);
                    CoUninitialize();
                    let _ = tx.send(Err(format!(
                        "IASIO::init falló para '{reg_name}': {msg}"
                    )));
                    return;
                }

                let mut name_buf = [0u8; 64];
                (vtbl.get_driver_name)(asio, name_buf.as_mut_ptr());
                let drv_name = std::ffi::CStr::from_ptr(name_buf.as_ptr() as *const i8)
                    .to_string_lossy()
                    .trim()
                    .to_string();
                let drv_name = if drv_name.is_empty() {
                    reg_name.clone()
                } else {
                    drv_name
                };

                let mut in_ch = 0i32;
                let mut out_ch = 0i32;
                if !is_asio_ok((vtbl.get_channels)(asio, &mut in_ch, &mut out_ch))
                    || in_ch < 1
                    || out_ch < 2
                {
                    (vtbl.release)(asio);
                    CoUninitialize();
                    let _ = tx.send(Err(format!(
                        "Driver ASIO '{drv_name}' reportó canales insuficientes (in={in_ch}, out={out_ch})"
                    )));
                    return;
                }

                // Intentar configurar 48 kHz (o la frecuencia solicitada)
                let req_sr_f = requested_sr as f64;
                if is_asio_ok((vtbl.can_sample_rate)(asio, req_sr_f)) {
                    let _ = (vtbl.set_sample_rate)(asio, req_sr_f);
                }
                let mut actual_sr = req_sr_f;
                if !is_asio_ok((vtbl.get_sample_rate)(asio, &mut actual_sr)) || actual_sr < 8000.0 {
                    actual_sr = 48000.0;
                }
                let sr_u32 = actual_sr.round() as u32;

                let mut min_b = 0i32;
                let mut max_b = 0i32;
                let mut pref_b = 0i32;
                let mut gran = 0i32;
                if !is_asio_ok((vtbl.get_buffer_size)(
                    asio,
                    &mut min_b,
                    &mut max_b,
                    &mut pref_b,
                    &mut gran,
                )) {
                    (vtbl.release)(asio);
                    CoUninitialize();
                    let _ = tx.send(Err(format!(
                        "IASIO::getBufferSize falló para '{drv_name}'"
                    )));
                    return;
                }

                // Elegir tamaño de buffer respetando restricciones reales del driver ASIO
                let chosen_buf = if min_b == max_b && pref_b > 0 {
                    // Focusrite USB ASIO fija el buffer desde Focusrite Device Settings (min==max==pref)
                    pref_b
                } else {
                    (requested_buffer as i32).clamp(min_b.max(32), max_b.min(2048))
                };

                // Configurar 1 canal de entrada (micrófono canal 0) + 2 canales de salida (L/R 0,1)
                let mut buf_infos = [
                    AsioBufferInfo {
                        is_input: 1,
                        channel_num: 0,
                        buffers: [std::ptr::null_mut(); 2],
                    },
                    AsioBufferInfo {
                        is_input: 0,
                        channel_num: 0,
                        buffers: [std::ptr::null_mut(); 2],
                    },
                    AsioBufferInfo {
                        is_input: 0,
                        channel_num: 1,
                        buffers: [std::ptr::null_mut(); 2],
                    },
                ];

                static CALLBACKS: AsioCallbacks = AsioCallbacks {
                    buffer_switch: asio_buffer_switch,
                    sample_rate_did_change: asio_sample_rate_did_change,
                    asio_message,
                    buffer_switch_time_info: asio_buffer_switch_time_info,
                };

                let create_res = (vtbl.create_buffers)(
                    asio,
                    buf_infos.as_mut_ptr(),
                    3,
                    chosen_buf,
                    &CALLBACKS,
                );
                if !is_asio_ok(create_res) {
                    (vtbl.release)(asio);
                    CoUninitialize();
                    let _ = tx.send(Err(format!(
                        "IASIO::createBuffers({chosen_buf}) falló (código {create_res})"
                    )));
                    return;
                }

                let mut ch_in_info = AsioChannelInfo {
                    channel: 0,
                    is_input: 1,
                    is_active: 0,
                    channel_group: 0,
                    sample_type: ASIO_ST_INT32_LSB,
                    name: [0; 32],
                };
                let mut ch_out_info = AsioChannelInfo {
                    channel: 0,
                    is_input: 0,
                    is_active: 0,
                    channel_group: 0,
                    sample_type: ASIO_ST_INT32_LSB,
                    name: [0; 32],
                };
                let _ = (vtbl.get_channel_info)(asio, &mut ch_in_info);
                let _ = (vtbl.get_channel_info)(asio, &mut ch_out_info);

                let mut in_lat = 0i32;
                let mut out_lat = 0i32;
                let _ = (vtbl.get_latencies)(asio, &mut in_lat, &mut out_lat);
                let reported_rtl_ms =
                    (((in_lat + out_lat) as f64 / actual_sr) * 1000.0 * 100.0).round() / 100.0;
                let use_output_ready = is_asio_ok((vtbl.output_ready)(asio));

                state_worker.sample_rate.store(sr_u32, Ordering::Relaxed);
                state_worker
                    .buffer_size
                    .store(chosen_buf as u32, Ordering::Relaxed);
                state_worker
                    .device_disconnected
                    .store(false, Ordering::Release);

                let ctx = Box::new(ActiveAsioCallbackContext {
                    asio,
                    use_output_ready,
                    buffer_size: chosen_buf as usize,
                    in_bufs: buf_infos[0].buffers,
                    out_l_bufs: buf_infos[1].buffers,
                    out_r_bufs: buf_infos[2].buffers,
                    in_sample_type: ch_in_info.sample_type,
                    out_sample_type: ch_out_info.sample_type,
                    processor: RealtimeAudioProcessor::new(Arc::clone(&state_worker), sr_u32),
                    mic_scratch: [0.0; 2048],
                    out_l_scratch: [0.0; 2048],
                    out_r_scratch: [0.0; 2048],
                    state: Arc::clone(&state_worker),
                });
                let ctx_raw = Box::into_raw(ctx);
                ASIO_RESET_REQUESTED.store(false, Ordering::Release);
                ACTIVE_ASIO_CTX.store(ctx_raw, Ordering::Release);

                let start_res = (vtbl.start)(asio);
                if !is_asio_ok(start_res) {
                    ACTIVE_ASIO_CTX.store(std::ptr::null_mut(), Ordering::Release);
                    drop(Box::from_raw(ctx_raw));
                    let _ = (vtbl.dispose_buffers)(asio);
                    (vtbl.release)(asio);
                    CoUninitialize();
                    let _ = tx.send(Err(format!(
                        "IASIO::start falló para '{drv_name}' (código {start_res})"
                    )));
                    return;
                }

                state_worker.stream_running.store(true, Ordering::Release);
                state_worker.asio_active.store(true, Ordering::Release);
                if let Ok(mut meta) = state_worker.meta.lock() {
                    meta.backend_type = "asio".into();
                    meta.driver_mode = format!("ASIO ({drv_name})");
                    meta.output_device = drv_name.clone();
                    meta.input_device = drv_name.clone();
                    meta.asio_driver_name = Some(drv_name.clone());
                    meta.asio_fallback_reason = None;
                    meta.asio_input_latency_frames = Some(in_lat);
                    meta.asio_output_latency_frames = Some(out_lat);
                    meta.reported_driver_latency_ms = reported_rtl_ms;
                }

                let _ = tx.send(Ok((
                    drv_name,
                    sr_u32,
                    chosen_buf as u32,
                    in_ch,
                    out_ch,
                    in_lat,
                    out_lat,
                    reported_rtl_ms,
                    sample_type_label(ch_out_info.sample_type).to_string(),
                )));

                // Mantener el hilo STA vivo mientras ASIO corre; vigilar calibración loopback fuera de RT
                while !stop_worker.load(Ordering::Acquire)
                    && !ASIO_RESET_REQUESTED.load(Ordering::Acquire)
                {
                    std::thread::sleep(std::time::Duration::from_millis(25));
                    if state_worker.loopback_completed.swap(false, Ordering::AcqRel) {
                        // Analizar captura de loopback de forma segura fuera del callback
                        let meas = (*ctx_raw).processor.analyze_loopback_offline();
                        if let Ok(mut meta) = state_worker.meta.lock() {
                            meta.last_loopback = Some(meas);
                        }
                    }
                }

                let _ = (vtbl.stop)(asio);
                ACTIVE_ASIO_CTX.store(std::ptr::null_mut(), Ordering::Release);
                std::thread::sleep(std::time::Duration::from_millis(20));
                let _ = (vtbl.dispose_buffers)(asio);
                (vtbl.release)(asio);
                drop(Box::from_raw(ctx_raw));
                state_worker.asio_active.store(false, Ordering::Release);
                state_worker.stream_running.store(false, Ordering::Release);
                CoUninitialize();
            }
        })
        .map_err(|e| format!("No se pudo crear hilo STA ASIO: {e}"))?;

    match rx.recv_timeout(std::time::Duration::from_secs(5)) {
        Ok(Ok((
            driver_name,
            sample_rate,
            buffer_size,
            input_channels,
            output_channels,
            input_latency_frames,
            output_latency_frames,
            reported_rtl_ms,
            sample_type_name,
        ))) => Ok(ActiveAsioSession {
            driver_name,
            sample_rate,
            buffer_size,
            input_channels,
            output_channels,
            input_latency_frames,
            output_latency_frames,
            reported_rtl_ms,
            sample_type_name,
            stop_flag,
            join_handle: Some(join_handle),
        }),
        Ok(Err(e)) => {
            stop_flag.store(true, Ordering::Release);
            let _ = join_handle.join();
            Err(e)
        }
        Err(_) => {
            stop_flag.store(true, Ordering::Release);
            Err("Tiempo de espera agotado inicializando driver COM ASIO".into())
        }
    }
}

#[cfg(not(windows))]
pub fn start_live_asio_session(
    _state: Arc<SharedEngineState>,
    _requested_sr: u32,
    _requested_buffer: u32,
    _preferred_driver_filter: Option<&str>,
) -> Result<ActiveAsioSession, String> {
    Err("ASIO solo está disponible en Windows".into())
}

// ============================================================================
// Enumeración de drivers ASIO registrados (64-bit y WOW6432Node)
// ============================================================================

#[cfg(windows)]
fn enumerate_asio_subkey(subkey_str: &str, probe_com: bool, out: &mut Vec<AsioDriverInfo>) {
    let subkey: Vec<u16> = subkey_str
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let mut root_key: HKEY = std::ptr::null_mut();

    let open_res =
        unsafe { RegOpenKeyExW(HKEY_LOCAL_MACHINE, subkey.as_ptr(), 0, KEY_READ, &mut root_key) };
    if open_res != 0 {
        return;
    }

    let mut index = 0u32;
    loop {
        let mut name_buf = [0u16; 256];
        let mut name_len = name_buf.len() as u32;
        let enum_res = unsafe {
            RegEnumKeyExW(
                root_key,
                index,
                name_buf.as_mut_ptr(),
                &mut name_len,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if enum_res != 0 {
            break;
        }
        index += 1;

        let reg_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
        if out.iter().any(|d| d.registry_name.eq_ignore_ascii_case(&reg_name)) {
            continue;
        }

        let mut drv_key: HKEY = std::ptr::null_mut();
        let child_wide: Vec<u16> = reg_name.encode_utf16().chain(std::iter::once(0)).collect();
        let open_child =
            unsafe { RegOpenKeyExW(root_key, child_wide.as_ptr(), 0, KEY_READ, &mut drv_key) };
        if open_child != 0 {
            continue;
        }

        let clsid = read_reg_string(drv_key, "CLSID").unwrap_or_default();
        let description = read_reg_string(drv_key, "Description").unwrap_or_else(|| reg_name.clone());
        unsafe {
            RegCloseKey(drv_key);
        }

        let (priority_rank, is_focusrite) = classify_asio_priority(&reg_name, &description);

        let mut info = AsioDriverInfo {
            registry_name: reg_name,
            description,
            clsid,
            priority_rank,
            is_focusrite,
            probe_status: if probe_com {
                "registered_hardware_not_connected".to_string()
            } else {
                "registered_in_windows_registry".to_string()
            },
            input_channels: None,
            output_channels: None,
            min_buffer_frames: None,
            max_buffer_frames: None,
            preferred_buffer_frames: None,
            supports_48khz: None,
            reported_input_latency_frames: None,
            reported_output_latency_frames: None,
        };

        if probe_com && is_focusrite && !info.clsid.is_empty() {
            probe_asio_driver_com(&mut info);
        }

        out.push(info);
    }

    unsafe {
        RegCloseKey(root_key);
    }
}

#[cfg(windows)]
pub fn enumerate_asio_drivers(probe_com: bool) -> Vec<AsioDriverInfo> {
    let mut drivers = Vec::new();
    enumerate_asio_subkey("SOFTWARE\\ASIO", probe_com, &mut drivers);
    enumerate_asio_subkey("SOFTWARE\\WOW6432Node\\ASIO", probe_com, &mut drivers);

    drivers.sort_by(|a, b| {
        a.priority_rank
            .cmp(&b.priority_rank)
            .then_with(|| a.registry_name.cmp(&b.registry_name))
    });
    drivers
}

#[cfg(windows)]
fn probe_asio_driver_com(info: &mut AsioDriverInfo) {
    use windows_sys::core::GUID;
    use windows_sys::Win32::System::Com::{
        CLSIDFromString, CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };

    unsafe {
        let _ = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);
        let wide: Vec<u16> = info.clsid.encode_utf16().chain(std::iter::once(0)).collect();
        let mut clsid = GUID {
            data1: 0,
            data2: 0,
            data3: 0,
            data4: [0; 8],
        };
        if CLSIDFromString(wide.as_ptr(), &mut clsid) != 0 {
            info.probe_status = "invalid_clsid".into();
            CoUninitialize();
            return;
        }

        let mut obj_ptr: *mut c_void = std::ptr::null_mut();
        let hr = CoCreateInstance(
            &clsid,
            std::ptr::null_mut(),
            CLSCTX_INPROC_SERVER,
            &clsid,
            &mut obj_ptr,
        );
        if hr != 0 || obj_ptr.is_null() {
            info.probe_status = format!("com_create_failed_0x{:08x}", hr as u32);
            CoUninitialize();
            return;
        }

        let asio = obj_ptr as *mut IAsioObj;
        let vtbl = &*(*asio).vtbl;
        let inited = (vtbl.init)(asio, std::ptr::null_mut());
        if inited != 0 {
            let mut in_ch = 0i32;
            let mut out_ch = 0i32;
            if is_asio_ok((vtbl.get_channels)(asio, &mut in_ch, &mut out_ch)) {
                info.input_channels = Some(in_ch);
                info.output_channels = Some(out_ch);
            }
            let mut min_b = 0i32;
            let mut max_b = 0i32;
            let mut pref_b = 0i32;
            let mut gran = 0i32;
            if is_asio_ok((vtbl.get_buffer_size)(
                asio,
                &mut min_b,
                &mut max_b,
                &mut pref_b,
                &mut gran,
            )) {
                info.min_buffer_frames = Some(min_b);
                info.max_buffer_frames = Some(max_b);
                info.preferred_buffer_frames = Some(pref_b);
            }
            let mut in_lat = 0i32;
            let mut out_lat = 0i32;
            if is_asio_ok((vtbl.get_latencies)(asio, &mut in_lat, &mut out_lat)) {
                info.reported_input_latency_frames = Some(in_lat);
                info.reported_output_latency_frames = Some(out_lat);
            }
            info.supports_48khz = Some(is_asio_ok((vtbl.can_sample_rate)(asio, 48000.0)));
            info.probe_status = "ready_hardware_connected".into();
        } else {
            info.probe_status = "driver_present_hardware_not_attached".into();
        }

        (vtbl.release)(asio);
        CoUninitialize();
    }
}

#[cfg(not(windows))]
pub fn enumerate_asio_drivers(_probe_com: bool) -> Vec<AsioDriverInfo> {
    Vec::new()
}
