//! Sound output picker (Speakers / Headphones / HDMI) for the dock's volume
//! popover and the island's Quick Controls.
//!
//! Listing uses public Core Audio. Switching the default device uses
//! IPolicyConfig, the interface Windows' own Sound settings use. It isn't
//! documented, but it has been stable since Windows 7 and is what EarTrumpet
//! and SoundSwitch rely on.

use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Output {
    pub id: String,
    pub name: String,
    /// "headphones" | "speakers" | "hdmi" | "other": picks the icon.
    pub kind: String,
    pub default: bool,
}

/// Rough device kind from its name, for the icon.
pub fn kind_of(name: &str) -> &'static str {
    let n = name.to_ascii_lowercase();
    if ["headphone", "headset", "earbud", "airpods", "buds", "hands-free", "wh-", "wf-"].iter().any(|k| n.contains(k)) {
        "headphones"
    } else if ["hdmi", "displayport", "nvidia high definition", "monitor", "tv"].iter().any(|k| n.contains(k)) {
        "hdmi"
    } else if n.contains("speaker") || n.contains("realtek") {
        "speakers"
    } else {
        "other"
    }
}

#[tauri::command]
pub async fn audio_outputs() -> Result<Vec<Output>, String> {
    tauri::async_runtime::spawn_blocking(platform::list).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn audio_output_set(id: String) -> Result<Vec<Output>, String> {
    if id.is_empty() || id.len() > 512 {
        return Err("Choose a device first.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        platform::set_default(&id)?;
        platform::list()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
#[allow(non_snake_case)]
mod platform {
    use super::{kind_of, Output};
    use std::ffi::c_void;
    use windows::core::{interface, IUnknown, IUnknown_Vtbl, GUID, HRESULT, PCWSTR};
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::{eCommunications, eConsole, eMultimedia, eRender, ERole, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE};
    use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};

    /// IPolicyConfig (Windows 7+). Only SetDefaultEndpoint is called; the
    /// methods before it are declared so the vtable lines up.
    #[interface("f8679f50-850a-41cf-9c72-430f290290c8")]
    unsafe trait IPolicyConfig: IUnknown {
        fn GetMixFormat(&self, id: PCWSTR, f: *mut *mut c_void) -> HRESULT;
        fn GetDeviceFormat(&self, id: PCWSTR, default: i32, f: *mut *mut c_void) -> HRESULT;
        fn ResetDeviceFormat(&self, id: PCWSTR) -> HRESULT;
        fn SetDeviceFormat(&self, id: PCWSTR, a: *mut c_void, b: *mut c_void) -> HRESULT;
        fn GetProcessingPeriod(&self, id: PCWSTR, default: i32, a: *mut i64, b: *mut i64) -> HRESULT;
        fn SetProcessingPeriod(&self, id: PCWSTR, a: *mut i64) -> HRESULT;
        fn GetShareMode(&self, id: PCWSTR, m: *mut c_void) -> HRESULT;
        fn SetShareMode(&self, id: PCWSTR, m: *mut c_void) -> HRESULT;
        fn GetPropertyValue(&self, id: PCWSTR, key: *const c_void, v: *mut c_void) -> HRESULT;
        fn SetPropertyValue(&self, id: PCWSTR, key: *const c_void, v: *mut c_void) -> HRESULT;
        fn SetDefaultEndpoint(&self, id: PCWSTR, role: ERole) -> HRESULT;
        fn SetEndpointVisibility(&self, id: PCWSTR, visible: i32) -> HRESULT;
    }

    const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

    fn init() {
        // SAFETY: per-thread COM init.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
    }

    fn enumerator() -> Result<IMMDeviceEnumerator, String> {
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(|_| "Sound isn't available.".to_string())
    }

    pub fn list() -> Result<Vec<Output>, String> {
        init();
        let e = enumerator()?;
        // SAFETY: COM calls on live objects; strings freed with CoTaskMemFree.
        unsafe {
            let default_id = e.GetDefaultAudioEndpoint(eRender, eMultimedia).ok().and_then(|d| d.GetId().ok()).map(|p| {
                let s = p.to_string().unwrap_or_default();
                CoTaskMemFree(Some(p.0 as _));
                s
            });
            let coll = e.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE).map_err(|e| e.to_string())?;
            let n = coll.GetCount().map_err(|e| e.to_string())?;
            let mut out = Vec::new();
            for i in 0..n {
                let Ok(dev) = coll.Item(i) else { continue };
                let Ok(pid) = dev.GetId() else { continue };
                let id = pid.to_string().unwrap_or_default();
                CoTaskMemFree(Some(pid.0 as _));
                let name = dev
                    .OpenPropertyStore(STGM_READ)
                    .and_then(|s| s.GetValue(&PKEY_Device_FriendlyName))
                    .ok()
                    .and_then(|v| PropVariantToStringAlloc(&v).ok())
                    .map(|p| {
                        let s = p.to_string().unwrap_or_default();
                        CoTaskMemFree(Some(p.0 as _));
                        s
                    })
                    .unwrap_or_else(|| "Audio device".into());
                out.push(Output { kind: kind_of(&name).into(), default: default_id.as_deref() == Some(id.as_str()), id, name });
            }
            Ok(out)
        }
    }

    pub fn set_default(id: &str) -> Result<(), String> {
        init();
        if !list()?.iter().any(|o| o.id == id) {
            return Err("That device isn't connected any more.".into());
        }
        let wide: Vec<u16> = id.encode_utf16().chain(Some(0)).collect();
        // SAFETY: COM object from its CLSID; the id string outlives the calls.
        unsafe {
            let pc: IPolicyConfig = CoCreateInstance(&CLSID_POLICY_CONFIG, None, CLSCTX_ALL).map_err(|_| "Windows didn't allow switching devices.".to_string())?;
            for role in [eConsole, eMultimedia, eCommunications] {
                pc.SetDefaultEndpoint(PCWSTR(wide.as_ptr()), role).ok().map_err(|_| "Windows didn't allow switching devices.".to_string())?;
            }
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Output;
    pub fn list() -> Result<Vec<Output>, String> {
        Ok(Vec::new())
    }
    pub fn set_default(_: &str) -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    pub fn outputs_blocking() -> Result<Vec<super::Output>, String> {
        super::platform::list()
    }

    use super::kind_of;

    #[test]
    fn device_icons_from_names() {
        assert_eq!(kind_of("Headphones (WH-1000XM4)"), "headphones");
        assert_eq!(kind_of("Speakers (Realtek(R) Audio)"), "speakers");
        assert_eq!(kind_of("LG ULTRAGEAR (NVIDIA High Definition Audio)"), "hdmi");
        assert_eq!(kind_of("Line 1 (Virtual Audio Cable)"), "other");
    }

    #[test]
    fn lists_outputs_without_crashing() {
        let _ = super::platform::list();
    }
}

