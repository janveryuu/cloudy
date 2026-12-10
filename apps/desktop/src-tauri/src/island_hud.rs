//! Volume and brightness in the island instead of Windows' own pop-up.
//!
//! Volume keys are taken over with a low-level keyboard hook while the island
//! HUD is on and the island is showing: Cloudy changes the volume itself, so
//! Windows never draws its flyout. If Cloudy stalls, Windows times the hook
//! out and the keys work as usual. Brightness keys can't be taken over (the
//! firmware handles them), so the island only mirrors brightness changes.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Wry};

use crate::island::ISLAND_LABEL;

static ENABLED: AtomicBool = AtomicBool::new(false);
static APP: OnceLock<AppHandle<Wry>> = OnceLock::new();

/// Windows' own volume step.
pub const STEP: f32 = 0.02;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Hud {
    Volume { value: f32, muted: bool },
    Brightness { value: f32 },
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Key {
    Up,
    Down,
    Mute,
}

/// Turned on or off once a second by the island's sense loop.
pub fn set_enabled(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
}

/// The new (volume, muted) after a key, from the current one.
pub fn after(key: Key, volume: f32, muted: bool) -> (f32, bool) {
    // Move to the next point on the 2% grid, so 37% + up = 38%, then 40%.
    let at = volume / STEP;
    match key {
        Key::Up => ((((at + 1e-3).floor() + 1.0) * STEP).clamp(0.0, 1.0), false),
        Key::Down => ((((at - 1e-3).ceil() - 1.0) * STEP).clamp(0.0, 1.0), muted),
        Key::Mute => (volume, !muted),
    }
}

fn show(h: Hud) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to(tauri::EventTarget::webview_window(ISLAND_LABEL), "island://hud", h);
    }
}

fn press(key: Key) {
    let Some((v, m)) = crate::mixer::master() else { return };
    let (nv, nm) = after(key, v, m);
    let change = crate::mixer::MixerChange::Master { volume: (nv != v).then_some(nv), muted: (nm != m).then_some(nm) };
    if crate::mixer::apply(change).is_ok() {
        show(Hud::Volume { value: nv, muted: nm });
    }
}

pub fn start(app: AppHandle<Wry>) {
    if APP.set(app).is_err() {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel::<Key>();
    // Audio calls stay off the hook thread so the hook always answers fast.
    std::thread::Builder::new()
        .name("island-hud".into())
        .spawn(move || {
            while let Ok(k) = rx.recv() {
                press(k);
            }
        })
        .ok();
    platform::run(tx);
}

#[cfg(windows)]
mod platform {
    use super::{show, Hud, Key, ENABLED};
    use std::sync::atomic::Ordering;
    use std::sync::mpsc::Sender;
    use std::sync::{Mutex, OnceLock};
    use windows::Win32::Foundation::{HANDLE, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Power::{PowerSettingRegisterNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, POWERBROADCAST_SETTING};
    use windows::Win32::System::SystemServices::GUID_VIDEO_CURRENT_MONITOR_BRIGHTNESS;
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetMessageW, SetWindowsHookExW, TranslateMessage, DEVICE_NOTIFY_CALLBACK, KBDLLHOOKSTRUCT,
        LLKHF_INJECTED, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_SYSKEYDOWN,
    };

    static TX: OnceLock<Mutex<Sender<Key>>> = OnceLock::new();
    static STARTED_AT: OnceLock<std::time::Instant> = OnceLock::new();
    const PBT_POWERSETTINGCHANGE: u32 = 0x8013;

    unsafe extern "system" fn hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 && ENABLED.load(Ordering::Relaxed) {
            // SAFETY: for WH_KEYBOARD_LL, lparam points at a KBDLLHOOKSTRUCT.
            let k = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
            let key = match k.vkCode as u16 {
                v if v == VK_VOLUME_UP.0 => Some(Key::Up),
                v if v == VK_VOLUME_DOWN.0 => Some(Key::Down),
                v if v == VK_VOLUME_MUTE.0 => Some(Key::Mute),
                _ => None,
            };
            if let Some(key) = key.filter(|_| k.flags.0 & LLKHF_INJECTED.0 == 0) {
                let down = wparam.0 as u32 == WM_KEYDOWN || wparam.0 as u32 == WM_SYSKEYDOWN;
                if down {
                    if let Some(tx) = TX.get().and_then(|t| t.lock().ok()) {
                        let _ = tx.send(key);
                    }
                }
                return LRESULT(1); // swallowed: Windows won't show its flyout
            }
        }
        // SAFETY: pass everything else on.
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    unsafe extern "system" fn brightness(_: *const core::ffi::c_void, kind: u32, setting: *const core::ffi::c_void) -> u32 {
        // Registering reports the current value once; that isn't a change.
        let settled = STARTED_AT.get().is_some_and(|t| t.elapsed().as_secs() >= 3);
        if kind == PBT_POWERSETTINGCHANGE && settled && ENABLED.load(Ordering::Relaxed) && !setting.is_null() {
            // SAFETY: Windows passes a POWERBROADCAST_SETTING with a DWORD of data.
            let s = unsafe { &*(setting as *const POWERBROADCAST_SETTING) };
            if s.DataLength >= 4 {
                let v = unsafe { std::ptr::read_unaligned(s.Data.as_ptr() as *const u32) };
                show(Hud::Brightness { value: (v.min(100) as f32) / 100.0 });
            }
        }
        0
    }

    pub fn run(tx: Sender<Key>) {
        let _ = TX.set(Mutex::new(tx));
        let _ = STARTED_AT.set(std::time::Instant::now());
        std::thread::Builder::new()
            .name("island-hud-hook".into())
            .spawn(|| unsafe {
                // SAFETY: the parameters are leaked so they live as long as the registration (the whole process).
                let params: &'static mut DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS =
                    Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS { Callback: Some(brightness), Context: std::ptr::null_mut() }));
                let mut reg: *mut core::ffi::c_void = std::ptr::null_mut();
                let _ = PowerSettingRegisterNotification(
                    &GUID_VIDEO_CURRENT_MONITOR_BRIGHTNESS,
                    DEVICE_NOTIFY_CALLBACK,
                    HANDLE(params as *mut _ as *mut _),
                    &mut reg,
                );
                let module = GetModuleHandleW(None).ok();
                let Ok(_hook) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook), module.map(|m| m.into()), 0) else { return };
                // A low-level hook needs a message loop on its thread.
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            })
            .ok();
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn run(_: std::sync::mpsc::Sender<super::Key>) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_step_like_windows() {
        let (v, m) = after(Key::Up, 0.37, true);
        assert!((v - 0.38).abs() < 1e-4 && !m, "up unmutes");
        assert_eq!(after(Key::Up, 1.0, false).0, 1.0);
        assert_eq!(after(Key::Down, 0.0, false).0, 0.0);
        assert_eq!(after(Key::Mute, 0.5, false), (0.5, true));
        assert!(after(Key::Down, 0.5, true).1, "down keeps mute");
        assert!((after(Key::Up, 0.38, false).0 - 0.40).abs() < 1e-4);
        assert!((after(Key::Down, 0.37, false).0 - 0.36).abs() < 1e-4);
    }
}
