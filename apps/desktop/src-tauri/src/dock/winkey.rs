//! Win key: Cloudy first, Windows second.
//!
//! A lone tap of the Windows key opens the Cloudy menu. Tapping it again while
//! the menu is open lets Windows Start open as usual. Win+<key> shortcuts
//! (Win+E, Win+D, Win+Shift+S…) are never touched.
//!
//! To stop Start from opening, the hook holds back the Win key-up and replays
//! it right after an unassigned "mask" key, so the shell sees a combo instead
//! of a lone tap (the same trick PowerToys and AutoHotkey use).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};

/// Dock on and the user wants the takeover.
static ACTIVE: AtomicBool = AtomicBool::new(false);
static WIN_DOWN: AtomicBool = AtomicBool::new(false);
static OTHER_KEY: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);
static TX: OnceLock<Mutex<Sender<Action>>> = OnceLock::new();

enum Action {
    OpenMenu,
    HideMenu,
}

pub fn set_active(on: bool) {
    ACTIVE.store(on, Ordering::SeqCst);
}

/// Start the hook thread once. Actions run on a worker so the hook returns fast.
pub fn start(app: tauri::AppHandle<tauri::Wry>) {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let (tx, rx) = channel::<Action>();
    let _ = TX.set(Mutex::new(tx));
    std::thread::Builder::new()
        .name("cloudy-winkey-actions".into())
        .spawn(move || {
            while let Ok(a) = rx.recv() {
                match a {
                    Action::OpenMenu => {
                        let _ = super::launcher::toggle(&app, None, None);
                    }
                    Action::HideMenu => super::launcher::launcher_hide(app.clone()),
                }
            }
        })
        .ok();
    let _ = std::thread::Builder::new().name("cloudy-winkey".into()).spawn(platform::run);
}

fn send(a: Action) {
    if let Some(tx) = TX.get().and_then(|m| m.lock().ok()) {
        let _ = tx.send(a);
    }
}

/// Decide what to do with one key event. Pure, so it can be tested.
/// Returns (swallow_this_event, replay_masked_win_up, action).
fn decide(is_win: bool, down: bool, menu_open: bool) -> (bool, bool, Option<bool>) {
    if is_win {
        if down {
            if !WIN_DOWN.swap(true, Ordering::SeqCst) {
                OTHER_KEY.store(false, Ordering::SeqCst);
            }
            return (false, false, None);
        }
        let was_down = WIN_DOWN.swap(false, Ordering::SeqCst);
        if !was_down || OTHER_KEY.load(Ordering::SeqCst) {
            return (false, false, None);
        }
        if menu_open {
            // Second tap: Windows Start opens normally; our menu steps aside.
            return (false, false, Some(false));
        }
        // First tap: hold this key-up, replay it masked, open the Cloudy menu.
        return (true, true, Some(true));
    }
    if down && WIN_DOWN.load(Ordering::SeqCst) {
        OTHER_KEY.store(true, Ordering::SeqCst);
    }
    (false, false, None)
}

#[cfg(windows)]
mod platform {
    use super::{decide, send, Action, ACTIVE};
    use std::sync::atomic::Ordering;
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_LWIN, VK_RWIN,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetMessageW, SetWindowsHookExW, TranslateMessage, KBDLLHOOKSTRUCT, MSG,
        WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    /// Unassigned virtual key used as the mask.
    const VK_MASK: VIRTUAL_KEY = VIRTUAL_KEY(0xE8);

    fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() },
                    dwExtraInfo: crate::dock::INJECTED_TAG,
                    ..Default::default()
                },
            },
        }
    }

    unsafe extern "system" fn hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code < 0 || !ACTIVE.load(Ordering::Relaxed) {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        let k = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        if k.dwExtraInfo == crate::dock::INJECTED_TAG {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        let msg = wparam.0 as u32;
        let down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
        let up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
        if !down && !up {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        let vk = VIRTUAL_KEY(k.vkCode as u16);
        let is_win = vk == VK_LWIN || vk == VK_RWIN;
        let (swallow, replay, action) = decide(is_win, down, crate::dock::launcher::is_open());
        if replay {
            SendInput(&[key(VK_MASK, false), key(VK_MASK, true), key(vk, true)], std::mem::size_of::<INPUT>() as i32);
        }
        match action {
            Some(true) => send(Action::OpenMenu),
            Some(false) => send(Action::HideMenu),
            None => {}
        }
        if swallow {
            return LRESULT(1);
        }
        CallNextHookEx(None, code, wparam, lparam)
    }

    pub fn run() {
        // SAFETY: low-level hooks need a message loop on the installing thread.
        unsafe {
            let module = GetModuleHandleW(None).ok();
            let Ok(_hook) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook), module.map(|m| m.into()), 0) else { return };
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn run() {}
}

#[cfg(test)]
mod tests {
    use super::*;

    // The decision state is global; tests must not interleave.
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn reset() -> std::sync::MutexGuard<'static, ()> {
        let g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        WIN_DOWN.store(false, Ordering::SeqCst);
        OTHER_KEY.store(false, Ordering::SeqCst);
        g
    }

    #[test]
    fn lone_tap_opens_cloudy_and_masks_start() {
        let _g = reset();
        assert_eq!(decide(true, true, false), (false, false, None));
        assert_eq!(decide(true, false, false), (true, true, Some(true)));
    }

    #[test]
    fn second_tap_lets_windows_start_open() {
        let _g = reset();
        decide(true, true, true);
        assert_eq!(decide(true, false, true), (false, false, Some(false)));
    }

    #[test]
    fn shortcuts_pass_through_untouched() {
        let _g = reset();
        decide(true, true, false);
        assert_eq!(decide(false, true, false), (false, false, None)); // Win+E down
        decide(false, false, false);
        assert_eq!(decide(true, false, false), (false, false, None));
    }

    #[test]
    fn key_repeat_while_holding_win_keeps_the_combo_state() {
        let _g = reset();
        decide(true, true, false);
        decide(false, true, false);
        decide(true, true, false); // auto-repeat of Win down must not clear OTHER_KEY
        assert_eq!(decide(true, false, false), (false, false, None));
    }
}
