//! Descubrimiento nativo de drivers ASIO en Windows (`HKLM\SOFTWARE\ASIO`)
//! y puente COM `IASIO` v2 clean-room (sin redistribuir headers propietarios del SDK de Steinberg).
//!
//! Prioriza automáticamente `Focusrite USB ASIO` (rango 0) sobre otros drivers ASIO de hardware (1)
//! o virtuales (2).

use super::AsioDriverInfo;

#[cfg(windows)]
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE,
    KEY_READ, REG_SZ,
};

fn classify_asio_priority(name: &str, desc: &str) -> (u8, bool) {
    let combined = format!("{} {}", name, desc).to_lowercase();
    if combined.contains("focusrite") {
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

#[cfg(windows)]
pub fn enumerate_asio_drivers(probe_com: bool) -> Vec<AsioDriverInfo> {
    let mut drivers = Vec::new();
    let subkey: Vec<u16> = "SOFTWARE\\ASIO"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let mut root_key: HKEY = std::ptr::null_mut();

    let open_res =
        unsafe { RegOpenKeyExW(HKEY_LOCAL_MACHINE, subkey.as_ptr(), 0, KEY_READ, &mut root_key) };
    if open_res != 0 {
        return drivers;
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

        // Sondeo COM opcional SOLO para Focusrite o si se solicita explícitamente
        if probe_com && is_focusrite && !info.clsid.is_empty() {
            probe_asio_driver_com(&mut info);
        }

        drivers.push(info);
    }

    unsafe {
        RegCloseKey(root_key);
    }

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

    // Definición binaria estándar de vtable COM IASIO (64-bit Windows ABI, interfaz pública COM)
    #[repr(C)]
    struct IAsioVtbl {
        query_interface: usize,
        add_ref: usize,
        release: unsafe extern "system" fn(*mut IAsioObj) -> u32,
        init: unsafe extern "system" fn(*mut IAsioObj, *mut std::ffi::c_void) -> i32,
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
    }

    #[repr(C)]
    struct IAsioObj {
        vtbl: *const IAsioVtbl,
    }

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

        let mut obj_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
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
            if (vtbl.get_channels)(asio, &mut in_ch, &mut out_ch) == 0 {
                info.input_channels = Some(in_ch);
                info.output_channels = Some(out_ch);
            }
            let mut min_b = 0i32;
            let mut max_b = 0i32;
            let mut pref_b = 0i32;
            let mut gran = 0i32;
            if (vtbl.get_buffer_size)(asio, &mut min_b, &mut max_b, &mut pref_b, &mut gran) == 0 {
                info.min_buffer_frames = Some(min_b);
                info.max_buffer_frames = Some(max_b);
                info.preferred_buffer_frames = Some(pref_b);
            }
            let mut in_lat = 0i32;
            let mut out_lat = 0i32;
            if (vtbl.get_latencies)(asio, &mut in_lat, &mut out_lat) == 0 {
                info.reported_input_latency_frames = Some(in_lat);
                info.reported_output_latency_frames = Some(out_lat);
            }
            info.supports_48khz = Some((vtbl.can_sample_rate)(asio, 48000.0) == 0);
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
