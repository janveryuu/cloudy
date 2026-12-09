//! Volume mixer: default output device, master volume, per-app volumes and
//! microphone mute, via WASAPI (Windows Core Audio).

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVolume {
    pub pid: u32,
    /// Every process of this app with a session (Discord, browsers run several).
    pub pids: Vec<u32>,
    pub name: String,
    /// Full exe path, for its icon.
    pub exe: String,
    /// 0.0..=1.0
    pub volume: f32,
    pub muted: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MixerState {
    pub device: String,
    pub master: f32,
    pub muted: bool,
    pub mic_muted: Option<bool>,
    pub apps: Vec<AppVolume>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "target", rename_all = "kebab-case")]
pub enum MixerChange {
    Master { volume: Option<f32>, muted: Option<bool> },
    App { pids: Vec<u32>, volume: Option<f32>, muted: Option<bool> },
    Mic { muted: bool },
}

#[tauri::command]
pub async fn mixer_state() -> Result<MixerState, String> {
    tauri::async_runtime::spawn_blocking(platform::read)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mixer_set(change: MixerChange) -> Result<MixerState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        platform::apply(change)?;
        platform::read()
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Apply a change from the core (dock volume pill).
pub fn apply(change: MixerChange) -> Result<(), String> {
    platform::apply(change)
}

/// Apps recording from any microphone right now (active capture sessions).
pub fn recording_apps() -> Vec<String> {
    platform::recording_apps()
}

/// Master volume (0..=1) and mute of the default output, if any.
pub fn master() -> Option<(f32, bool)> {
    platform::master()
}

/// "chrome" → "Chrome", "msedge" → "Edge", "Spotify" → "Spotify".
pub fn pretty_name(exe_stem: &str) -> String {
    let lower = exe_stem.to_ascii_lowercase();
    let known = [
        ("msedge", "Edge"),
        ("chrome", "Chrome"),
        ("firefox", "Firefox"),
        ("spotify", "Spotify"),
        ("discord", "Discord"),
        ("teams", "Teams"),
        ("ms-teams", "Teams"),
        ("zoom", "Zoom"),
        ("vlc", "VLC"),
        ("snippingtool", "Snipping Tool"),
        ("explorer", "Windows"),
    ];
    for (k, v) in known {
        if lower == k {
            return v.into();
        }
    }
    let mut c = exe_stem.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => "App".into(),
    }
}

#[cfg(windows)]
mod platform {
    use super::{pretty_name, AppVolume, MixerChange, MixerState};
    use std::collections::HashMap;
    use windows::core::{Interface, PWSTR};
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        eCapture, eMultimedia, eRender, AudioSessionStateExpired, IAudioSessionControl2, IAudioSessionManager2,
        IMMDevice, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};
    use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;

    fn init() {
        // SAFETY: per-thread COM init; S_FALSE when already initialised is fine.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
    }

    fn enumerator() -> Result<IMMDeviceEnumerator, String> {
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(|e| e.to_string())
    }

    fn output() -> Result<IMMDevice, String> {
        unsafe { enumerator()?.GetDefaultAudioEndpoint(eRender, eMultimedia) }
            .map_err(|_| "No speakers or headphones found.".to_string())
    }

    fn device_name(dev: &IMMDevice) -> String {
        unsafe {
            let Ok(store) = dev.OpenPropertyStore(STGM_READ) else { return "Speakers".into() };
            let Ok(v) = store.GetValue(&PKEY_Device_FriendlyName) else { return "Speakers".into() };
            let Ok(p) = PropVariantToStringAlloc(&v) else { return "Speakers".into() };
            let s = p.to_string().unwrap_or_else(|_| "Speakers".into());
            CoTaskMemFree(Some(p.0 as _));
            s
        }
    }

    fn process_stem(pid: u32) -> Option<String> {
        let path = process_path(pid)?;
        let file = path.rsplit('\\').next()?.to_owned();
        Some(file.trim_end_matches(".exe").trim_end_matches(".EXE").to_owned())
    }

    fn process_path(pid: u32) -> Option<String> {
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 520];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(h);
            if !ok {
                return None;
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            let file = path.rsplit('\\').next()?.to_owned();
            Some(file.trim_end_matches(".exe").trim_end_matches(".EXE").to_owned())
        }
    }

    fn for_each_session(dev: &IMMDevice, mut f: impl FnMut(u32, &ISimpleAudioVolume)) -> Result<(), String> {
        unsafe {
            let mgr: IAudioSessionManager2 = dev.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
            let list = mgr.GetSessionEnumerator().map_err(|e| e.to_string())?;
            let count = list.GetCount().map_err(|e| e.to_string())?;
            for i in 0..count {
                let Ok(ctl) = list.GetSession(i) else { continue };
                let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else { continue };
                if ctl2.IsSystemSoundsSession().0 == 0 {
                    continue; // S_OK means it IS the system sounds session
                }
                if ctl.GetState().map(|s| s == AudioSessionStateExpired).unwrap_or(true) {
                    continue;
                }
                let pid = ctl2.GetProcessId().unwrap_or(0);
                if pid == 0 || process_stem(pid).is_some_and(|n| n.eq_ignore_ascii_case("audiodg")) {
                    continue; // system audio engine, not an app
                }
                let Ok(vol) = ctl.cast::<ISimpleAudioVolume>() else { continue };
                f(pid, &vol);
            }
        }
        Ok(())
    }

    pub fn read() -> Result<MixerState, String> {
        init();
        let dev = output()?;
        let ep: IAudioEndpointVolume = unsafe { dev.Activate(CLSCTX_ALL, None) }.map_err(|e| e.to_string())?;
        let master = unsafe { ep.GetMasterVolumeLevelScalar() }.unwrap_or(0.0);
        let muted = unsafe { ep.GetMute() }.map(|b| b.as_bool()).unwrap_or(false);

        // Several sessions and processes can belong to one app (browser tabs,
        // Discord's helpers): merge them by exe so each app shows once.
        let mut by_exe: HashMap<String, AppVolume> = HashMap::new();
        for_each_session(&dev, |pid, vol| unsafe {
            let exe = process_path(pid).unwrap_or_else(|| format!("pid:{pid}"));
            let (v, m) = (vol.GetMasterVolume().unwrap_or(1.0), vol.GetMute().map(|b| b.as_bool()).unwrap_or(false));
            let entry = by_exe.entry(exe.to_ascii_lowercase()).or_insert_with(|| AppVolume {
                pid,
                pids: Vec::new(),
                name: process_stem(pid).map(|s| pretty_name(&s)).unwrap_or_else(|| "App".into()),
                exe: exe.clone(),
                volume: v,
                muted: m,
            });
            if !entry.pids.contains(&pid) {
                entry.pids.push(pid);
            }
            entry.volume = entry.volume.max(v);
            entry.muted &= m;
        })?;
        let mut apps: Vec<AppVolume> = by_exe.into_values().collect();
        apps.sort_by(|a, b| a.name.cmp(&b.name));

        let mic_muted = unsafe {
            enumerator()
                .ok()
                .and_then(|e| e.GetDefaultAudioEndpoint(eCapture, eMultimedia).ok())
                .and_then(|d| d.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok())
                .and_then(|v| v.GetMute().ok())
                .map(|b| b.as_bool())
        };

        Ok(MixerState { device: device_name(&dev), master, muted, mic_muted, apps })
    }

    pub fn recording_apps() -> Vec<String> {
        use windows::Win32::Media::Audio::{AudioSessionStateActive, DEVICE_STATE_ACTIVE};
        init();
        let mut out: Vec<String> = Vec::new();
        let Ok(e) = enumerator() else { return out };
        // SAFETY: COM calls on interfaces owned by this scope.
        unsafe {
            let Ok(devices) = e.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) else { return out };
            for i in 0..devices.GetCount().unwrap_or(0) {
                let Ok(dev) = devices.Item(i) else { continue };
                let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
                let Ok(list) = mgr.GetSessionEnumerator() else { continue };
                for j in 0..list.GetCount().unwrap_or(0) {
                    let Ok(ctl) = list.GetSession(j) else { continue };
                    if ctl.GetState().map(|s| s != AudioSessionStateActive).unwrap_or(true) {
                        continue;
                    }
                    let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else { continue };
                    let pid = ctl2.GetProcessId().unwrap_or(0);
                    if pid == 0 || pid == std::process::id() {
                        continue;
                    }
                    let name = process_stem(pid).map(|s| pretty_name(&s)).unwrap_or_else(|| "An app".into());
                    if !out.contains(&name) {
                        out.push(name);
                    }
                }
            }
        }
        out.sort();
        out
    }

    /// Master volume and mute only: cheap enough to sample every second.
    pub fn master() -> Option<(f32, bool)> {
        init();
        let dev = output().ok()?;
        let ep: IAudioEndpointVolume = unsafe { dev.Activate(CLSCTX_ALL, None) }.ok()?;
        let v = unsafe { ep.GetMasterVolumeLevelScalar() }.ok()?;
        let m = unsafe { ep.GetMute() }.map(|b| b.as_bool()).unwrap_or(false);
        Some((v, m))
    }

    pub fn apply(change: MixerChange) -> Result<(), String> {
        init();
        let clamp = |v: f32| v.clamp(0.0, 1.0);
        unsafe {
            match change {
                MixerChange::Master { volume, muted } => {
                    let ep: IAudioEndpointVolume = output()?.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
                    if let Some(v) = volume {
                        ep.SetMasterVolumeLevelScalar(clamp(v), std::ptr::null()).map_err(|e| e.to_string())?;
                    }
                    if let Some(m) = muted {
                        ep.SetMute(m, std::ptr::null()).map_err(|e| e.to_string())?;
                    }
                }
                MixerChange::App { pids, volume, muted } => {
                    let dev = output()?;
                    for_each_session(&dev, |p, vol| {
                        if pids.contains(&p) {
                            if let Some(v) = volume {
                                let _ = vol.SetMasterVolume(clamp(v), std::ptr::null());
                            }
                            if let Some(m) = muted {
                                let _ = vol.SetMute(m, std::ptr::null());
                            }
                        }
                    })?;
                }
                MixerChange::Mic { muted } => {
                    let dev = enumerator()?
                        .GetDefaultAudioEndpoint(eCapture, eMultimedia)
                        .map_err(|_| "No microphone found.".to_string())?;
                    let ep: IAudioEndpointVolume = dev.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
                    ep.SetMute(muted, std::ptr::null()).map_err(|e| e.to_string())?;
                }
            }
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{MixerChange, MixerState};
    pub fn recording_apps() -> Vec<String> {
        vec![]
    }
    pub fn read() -> Result<MixerState, String> {
        Err("The volume mixer isn't available on this platform yet.".into())
    }
    pub fn master() -> Option<(f32, bool)> {
        None
    }
    pub fn apply(_: MixerChange) -> Result<(), String> {
        Err("The volume mixer isn't available on this platform yet.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::pretty_name;

    #[test]
    fn names() {
        assert_eq!(pretty_name("msedge"), "Edge");
        assert_eq!(pretty_name("Spotify"), "Spotify");
        assert_eq!(pretty_name("obs64"), "Obs64");
        assert_eq!(pretty_name(""), "App");
    }

    #[cfg(windows)]
    #[test]
    fn reads_default_device_without_crashing() {
        // Machines without audio return a friendly error instead of panicking.
        match super::platform::read() {
            Ok(s) => assert!((0.0..=1.0).contains(&s.master)),
            Err(e) => assert!(!e.is_empty()),
        }
    }
}
