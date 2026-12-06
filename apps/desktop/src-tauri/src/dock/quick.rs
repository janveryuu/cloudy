//! Quick settings in the Cloudy menu: Wi-Fi and Bluetooth radios, keeping
//! the dock out of screen captures, and power (lock, sleep, restart…).

use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Radios {
    /// None when this PC has no such radio (or Windows won't let us see it).
    pub wifi: Option<bool>,
    pub bluetooth: Option<bool>,
}

#[tauri::command]
pub async fn dock_radios() -> Radios {
    tauri::async_runtime::spawn_blocking(platform::radios).await.unwrap_or_default()
}

/// Turn the Wi-Fi or Bluetooth radio on or off.
#[tauri::command]
pub async fn dock_radio_set(kind: String, on: bool) -> Result<Radios, String> {
    if kind != "wifi" && kind != "bluetooth" {
        return Err("Unknown radio.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        platform::set_radio(&kind, on)?;
        Ok(platform::radios())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Lock, sleep, sign out, restart or shut down. The UI asks for
/// confirmation before the last three.
#[tauri::command]
pub fn dock_power(action: String) -> Result<(), String> {
    match action.as_str() {
        "lock" | "sleep" | "signout" | "restart" | "shutdown" => platform::power(&action),
        _ => Err("Unknown action.".into()),
    }
}

pub fn set_capture_excluded(hwnd: isize, excluded: bool) {
    platform::capture(hwnd, excluded);
}

#[cfg(windows)]
mod platform {
    use super::Radios;
    use windows::Devices::Radios::{Radio, RadioKind, RadioState};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
    use windows::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};

    fn init() {
        // SAFETY: per-thread WinRT init; repeated calls are harmless.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
    }

    fn all() -> Vec<Radio> {
        init();
        let _ = Radio::RequestAccessAsync().and_then(|op| op.get());
        Radio::GetRadiosAsync()
            .and_then(|op| op.get())
            .map(|list| list.into_iter().collect())
            .unwrap_or_default()
    }

    pub fn radios() -> Radios {
        let mut r = Radios::default();
        for radio in all() {
            let on = radio.State().map(|s| s == RadioState::On).ok();
            match radio.Kind() {
                Ok(k) if k == RadioKind::WiFi => r.wifi = r.wifi.or(on),
                Ok(k) if k == RadioKind::Bluetooth => r.bluetooth = r.bluetooth.or(on),
                _ => {}
            }
        }
        r
    }

    pub fn set_radio(kind: &str, on: bool) -> Result<(), String> {
        let want = if kind == "wifi" { RadioKind::WiFi } else { RadioKind::Bluetooth };
        let radio = all()
            .into_iter()
            .find(|r| r.Kind().map(|k| k == want).unwrap_or(false))
            .ok_or(if kind == "wifi" { "This PC has no Wi-Fi." } else { "This PC has no Bluetooth." })?;
        let state = if on { RadioState::On } else { RadioState::Off };
        let status = radio.SetStateAsync(state).and_then(|op| op.get()).map_err(|_| "Windows didn't allow that change.")?;
        if status == windows::Devices::Radios::RadioAccessStatus::Allowed {
            Ok(())
        } else {
            Err("Windows didn't allow that change. Check airplane mode in Settings.".into())
        }
    }

    pub fn capture(hwnd: isize, excluded: bool) {
        // SAFETY: affinity change on our own top-level window.
        unsafe {
            let _ = SetWindowDisplayAffinity(HWND(hwnd as *mut _), if excluded { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE });
        }
    }

    pub fn power(action: &str) -> Result<(), String> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let shutdown = |args: &[&str]| -> Result<(), String> {
            std::process::Command::new("shutdown.exe")
                .args(args)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map(|_| ())
                .map_err(|_| "Windows didn't accept that.".to_string())
        };
        match action {
            // SAFETY: plain system calls with no pointers.
            "lock" => unsafe { windows::Win32::System::Shutdown::LockWorkStation() }.map_err(|_| "Couldn't lock this PC.".into()),
            "sleep" => {
                // SAFETY: as above.
                if unsafe { windows::Win32::System::Power::SetSuspendState(false, false, false) } {
                    Ok(())
                } else {
                    Err("This PC can't sleep right now.".into())
                }
            }
            "signout" => shutdown(&["/l"]),
            "restart" => shutdown(&["/r", "/t", "0"]),
            "shutdown" => shutdown(&["/s", "/t", "0"]),
            _ => Err("Unknown action.".into()),
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Radios;
    pub fn radios() -> Radios {
        Radios::default()
    }
    pub fn set_radio(_: &str, _: bool) -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
    pub fn capture(_: isize, _: bool) {}
    pub fn power(_: &str) -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
}
