//! Small Windows switches for the island's Quick Controls and popups: keep
//! the PC awake, light/dark mode, opening an app from a notification, and
//! copying files to the clipboard.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

static AWAKE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemState {
    pub keep_awake: bool,
    /// Windows apps use dark mode.
    pub dark: Option<bool>,
    /// Airplane mode; None when this PC has no radio management.
    pub airplane: Option<bool>,
}

#[tauri::command]
pub fn system_state() -> SystemState {
    SystemState { keep_awake: AWAKE.load(Ordering::Relaxed), dark: platform::dark(), airplane: on_com_thread(platform::airplane).flatten() }
}

/// Keep the screen on and the PC from sleeping until turned off (or Cloudy quits).
#[tauri::command]
pub fn system_keep_awake(on: bool) -> SystemState {
    if AWAKE.swap(on, Ordering::SeqCst) != on && on {
        platform::hold_awake(&AWAKE);
    }
    system_state()
}

#[tauri::command(async)]
pub fn system_set_dark(dark: bool) -> Result<SystemState, String> {
    platform::set_dark(dark)?;
    Ok(system_state())
}

/// Airplane mode on or off (every radio), as the Windows quick setting does.
#[tauri::command(async)]
pub fn system_set_airplane(on: bool) -> Result<SystemState, String> {
    on_com_thread(move || platform::set_airplane(on)).unwrap_or(Err("Airplane mode isn't available on this PC.".into()))?;
    std::thread::sleep(std::time::Duration::from_millis(300));
    Ok(system_state())
}

/// Radio management wants an apartment-threaded COM thread of its own.
fn on_com_thread<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    std::thread::spawn(move || {
        platform::init_sta();
        f()
    })
    .join()
    .ok()
}

/// An app User Model ID (or a "Company.App_hash!App" form) is safe to hand to the shell.
pub fn valid_aumid(id: &str) -> bool {
    !id.is_empty() && id.len() <= 200 && id.chars().all(|c| c.is_ascii_alphanumeric() || "._-!{}".contains(c)) && !id.contains("..")
}

/// Open the app a notification came from.
#[tauri::command(async)]
pub fn system_open_app(aumid: String) -> Result<(), String> {
    // Desktop apps are keyed by their exe path with '#' for '\\' ("C:#Program Files#Zoom#bin#Zoom.exe").
    if aumid.contains('#') {
        let path = aumid.replace('#', "\\");
        let p = std::path::Path::new(&path);
        if p.is_absolute() && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) && p.is_file() {
            return crate::dock::apps::launch(&path);
        }
        return Err("That app can't be opened from here.".into());
    }
    if !valid_aumid(&aumid) {
        return Err("That app can't be opened from here.".into());
    }
    crate::dock::apps::launch(&format!("shell:AppsFolder\\{aumid}"))
}

/// Put files on the clipboard, as Explorer's Copy does (paste into a folder or a chat).
#[tauri::command(async)]
pub fn system_copy_files(paths: Vec<String>) -> Result<(), String> {
    let paths: Vec<String> = paths.into_iter().filter(|p| std::path::Path::new(p).exists()).take(64).collect();
    if paths.is_empty() {
        return Err("Those files aren't there any more.".into());
    }
    platform::copy_files(&paths)
}

#[cfg(windows)]
#[allow(non_snake_case)]
mod platform {
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows::core::w;
    use windows::Win32::Foundation::{HANDLE, HGLOBAL, HWND, LPARAM, WPARAM};
    use windows::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData};
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE, GMEM_ZEROINIT};
    use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
    use windows::Win32::System::Registry::{RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_DWORD, RRF_RT_REG_DWORD};
    use windows::Win32::UI::Shell::DROPFILES;
    use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE};

    use windows::core::{interface, IUnknown, IUnknown_Vtbl, GUID, HRESULT};

    /// Windows' radio manager (what the Airplane mode quick setting uses).
    /// Not documented, but stable since Windows 8. "System radio state on"
    /// means radios allowed, so airplane mode is its opposite.
    #[interface("db3afbfb-08e6-46c6-aa70-bf9a34c30ab7")]
    unsafe trait IRadioManager: IUnknown {
        fn IsRMSupported(&self, supported: *mut u32) -> HRESULT;
        fn GetUIRadioInstances(&self, out: *mut *mut core::ffi::c_void) -> HRESULT;
        fn GetSystemRadioState(&self, enabled: *mut i32, policy: *mut i32, reason: *mut i32) -> HRESULT;
        fn SetSystemRadioState(&self, enabled: i32) -> HRESULT;
        fn Refresh(&self) -> HRESULT;
        fn OnHardwareSliderChange(&self, a: i32, b: i32) -> HRESULT;
    }
    const CLSID_RADIO_MANAGEMENT: GUID = GUID::from_u128(0x581333f6_28db_41be_bc7a_ff201f12f3f6);

    pub fn init_sta() {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        // SAFETY: fresh thread, apartment init.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        }
    }

    fn radio_manager() -> Option<IRadioManager> {
        use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_LOCAL_SERVER};
        // SAFETY: COM object from its CLSID.
        unsafe { CoCreateInstance(&CLSID_RADIO_MANAGEMENT, None, CLSCTX_LOCAL_SERVER).ok() }
    }

    pub fn airplane() -> Option<bool> {
        let rm = radio_manager()?;
        let (mut on, mut policy, mut reason) = (0i32, 0i32, 0i32);
        // SAFETY: out-params.
        unsafe { rm.GetSystemRadioState(&mut on, &mut policy, &mut reason).ok().ok()? };
        Some(on == 0)
    }

    pub fn set_airplane(on: bool) -> Result<(), String> {
        let rm = radio_manager().ok_or("Airplane mode isn't available on this PC.")?;
        // SAFETY: plain call on a live object.
        unsafe { rm.SetSystemRadioState(if on { 0 } else { 1 }).ok() }.map_err(|_| "Windows didn't allow that change.".to_string())
    }

    const PERSONALIZE: windows::core::PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");

    /// The execution state belongs to a thread: one stays alive holding it while the flag is on.
    pub fn hold_awake(flag: &'static AtomicBool) {
        let _ = std::thread::Builder::new().name("cloudy-keep-awake".into()).spawn(move || {
            // SAFETY: plain flag calls on this thread.
            unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED) };
            while flag.load(Ordering::Relaxed) && !crate::companions::QUITTING.load(Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
            unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
        });
    }

    pub fn dark() -> Option<bool> {
        let mut v = 0u32;
        let mut size = 4u32;
        // SAFETY: DWORD out-param.
        unsafe { RegGetValueW(HKEY_CURRENT_USER, PERSONALIZE, w!("AppsUseLightTheme"), RRF_RT_REG_DWORD, None, Some(&mut v as *mut u32 as *mut _), Some(&mut size)) }
            .ok()
            .ok()
            .map(|_| v == 0)
    }

    pub fn set_dark(dark: bool) -> Result<(), String> {
        let light: u32 = if dark { 0 } else { 1 };
        for name in [w!("AppsUseLightTheme"), w!("SystemUsesLightTheme")] {
            // SAFETY: writes one DWORD under the user's own key.
            unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, PERSONALIZE, name, REG_DWORD.0, Some(&light as *const u32 as *const _), 4) }
                .ok()
                .map_err(|_| "Windows didn't allow changing the colour mode.".to_string())?;
        }
        // Tell every window so apps and the taskbar repaint now.
        // SAFETY: broadcast with a static string; abort if a window hangs.
        unsafe {
            let _ = SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, WPARAM(0), LPARAM(w!("ImmersiveColorSet").as_ptr() as isize), SMTO_ABORTIFHUNG, 200, None);
        }
        Ok(())
    }

    pub fn copy_files(paths: &[String]) -> Result<(), String> {
        // DROPFILES header, then NUL-separated wide paths, then a final NUL.
        let mut wide: Vec<u16> = Vec::new();
        for p in paths {
            wide.extend(p.encode_utf16());
            wide.push(0);
        }
        wide.push(0);
        let header = std::mem::size_of::<DROPFILES>();
        let bytes = header + wide.len() * 2;
        // SAFETY: the clipboard owns the memory once SetClipboardData succeeds; we write within `bytes`.
        unsafe {
            OpenClipboard(Some(HWND::default())).map_err(|_| "The clipboard is busy. Try again.".to_string())?;
            let result = (|| {
                EmptyClipboard().map_err(|e| e.to_string())?;
                let mem: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, bytes).map_err(|e| e.to_string())?;
                let ptr = GlobalLock(mem) as *mut u8;
                if ptr.is_null() {
                    return Err("Out of memory.".to_string());
                }
                let df = ptr as *mut DROPFILES;
                (*df).pFiles = header as u32;
                (*df).fWide = true.into();
                std::ptr::copy_nonoverlapping(wide.as_ptr() as *const u8, ptr.add(header), wide.len() * 2);
                let _ = GlobalUnlock(mem);
                SetClipboardData(15 /* CF_HDROP */, Some(HANDLE(mem.0))).map_err(|e| e.to_string())?;
                // "Copy", not "Move", when pasted into a folder.
                let effect = RegisterClipboardFormatW(w!("Preferred DropEffect"));
                if let Ok(m) = GlobalAlloc(GMEM_MOVEABLE, 4) {
                    let p = GlobalLock(m) as *mut u32;
                    if !p.is_null() {
                        *p = 1; // DROPEFFECT_COPY
                        let _ = GlobalUnlock(m);
                        let _ = SetClipboardData(effect, Some(HANDLE(m.0)));
                    }
                }
                Ok(())
            })();
            let _ = CloseClipboard();
            result
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use std::sync::atomic::AtomicBool;
    pub fn hold_awake(_: &'static AtomicBool) {}
    pub fn dark() -> Option<bool> {
        None
    }
    pub fn set_dark(_: bool) -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
    pub fn copy_files(_: &[String]) -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
    pub fn init_sta() {}
    pub fn airplane() -> Option<bool> {
        None
    }
    pub fn set_airplane(_: bool) -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::valid_aumid;

    #[test]
    fn reads_airplane_mode_without_crashing() {
        let s = super::system_state();
        println!("airplane: {:?}", s.airplane);
    }

    #[test]
    fn only_plain_app_ids_reach_the_shell() {
        assert!(valid_aumid("Microsoft.WindowsTerminal_8wekyb3d8bbwe!App"));
        assert!(valid_aumid("Discord"));
        assert!(!valid_aumid(""));
        assert!(!valid_aumid("..\\..\\cmd.exe"));
        assert!(!valid_aumid("a b"));
        assert!(!valid_aumid("x&calc"));
    }
}
