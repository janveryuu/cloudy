//! System-wide typing and scrolling activity, as COUNTS only.
//!
//! Privacy contract: key identities never leave this module. A virtual-key
//! code is held only long enough to filter auto-repeat, then discarded. The UI
//! receives "n keys pressed" and "scroll delta", nothing else.
//!
//! Windows: Raw Input with RIDEV_INPUTSINK on a message-only window. This
//! observes input without hooking it (unlike WH_KEYBOARD_LL), so it cannot
//! delay or alter keystrokes.

use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
use std::sync::{Arc, OnceLock};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

#[derive(Default)]
pub struct Counters {
    keys: AtomicU32,
    scroll: AtomicI32,
    /// User toggle (keyboard watching is opt-in at onboarding).
    pub enabled: AtomicBool,
}

/// Wakes the emitter the moment input arrives, so a keypress reaches the pet
/// on the next frame instead of waiting for a polling tick.
static WAKE: OnceLock<SyncSender<()>> = OnceLock::new();

fn wake() {
    if let Some(tx) = WAKE.get() {
        // A full queue already means "wake up"; dropping extras is fine.
        let _ = tx.try_send(());
    }
}

/// Scroll can fire hundreds of events a second on precision touchpads; batch
/// it a little. Keys are never held back.
const SCROLL_BATCH: Duration = Duration::from_millis(16);

#[derive(Clone, Serialize)]
struct ActivityEvent {
    keys: u32,
    scroll: i32,
}

/// Start the listener and an emitter that forwards input as soon as it lands.
pub fn start<R: Runtime>(app: AppHandle<R>) -> Arc<Counters> {
    let counters = Arc::new(Counters::default());
    // Opt-in: off until the user turns it on during onboarding or in the menu.
    counters.enabled.store(crate::settings::get(&app, "activity.enabled") == "1", Ordering::Relaxed);

    #[cfg(windows)]
    {
        let c = counters.clone();
        thread::Builder::new()
            .name("cloudy-raw-input".into())
            .spawn(move || {
                if let Err(e) = win::run(c) {
                    log::error!("raw input listener stopped: {e}");
                }
            })
            .ok();
    }

    let (tx, rx) = mpsc::sync_channel::<()>(1);
    let _ = WAKE.set(tx);
    let c = counters.clone();
    thread::Builder::new()
        .name("cloudy-activity-emit".into())
        .spawn(move || {
            let mut last_active_minute = 0i64;
            loop {
                match rx.recv_timeout(Duration::from_secs(1)) {
                    Ok(()) => {}
                    Err(RecvTimeoutError::Timeout) => continue,
                    Err(RecvTimeoutError::Disconnected) => break,
                }
                // Scroll-only bursts wait a moment so they arrive as one delta.
                if c.keys.load(Ordering::Relaxed) == 0 {
                    thread::sleep(SCROLL_BATCH);
                }
                let keys = c.keys.swap(0, Ordering::Relaxed);
                let scroll = c.scroll.swap(0, Ordering::Relaxed);
                if !c.enabled.load(Ordering::Relaxed) || (keys == 0 && scroll == 0) {
                    continue;
                }
                let _ = app.emit("input://activity", ActivityEvent { keys, scroll });
                // Count each minute with any activity toward "stay active" quests.
                let minute = crate::agents::now_ms() / 60_000;
                if minute != last_active_minute {
                    last_active_minute = minute;
                    crate::game::record(&app, "active_minute", None);
                }
            }
        })
        .ok();

    counters
}

#[cfg(windows)]
mod win {
    use super::Counters;
    use std::collections::HashSet;
    use std::mem::size_of;
    use std::sync::atomic::Ordering;
    use std::sync::{Arc, OnceLock};

    use windows::core::{w, Result};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::{
        GetRawInputData, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE,
        RAWINPUTHEADER, RIDEV_INPUTSINK, RID_INPUT, RIM_TYPEKEYBOARD, RIM_TYPEMOUSE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
        HWND_MESSAGE, MSG, RI_KEY_BREAK, WINDOW_EX_STYLE, WINDOW_STYLE, WM_INPUT, WNDCLASSW,
    };

    const RI_MOUSE_WHEEL: u16 = 0x0400;

    static COUNTERS: OnceLock<Arc<Counters>> = OnceLock::new();

    thread_local! {
        static HELD: std::cell::RefCell<HashSet<u16>> = std::cell::RefCell::new(HashSet::new());
    }

    pub fn run(counters: Arc<Counters>) -> Result<()> {
        let _ = COUNTERS.set(counters);
        unsafe {
            let instance = GetModuleHandleW(None)?;
            let class = w!("CloudyRawInput");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: instance.into(),
                lpszClassName: class,
                ..Default::default()
            };
            RegisterClassW(&wc);
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class,
                w!("Cloudy input"),
                WINDOW_STYLE(0),
                0,
                0,
                0,
                0,
                Some(HWND_MESSAGE),
                None,
                Some(instance.into()),
                None,
            )?;

            let devices = [
                // Generic desktop page (0x01): keyboard (0x06), mouse (0x02).
                RAWINPUTDEVICE { usUsagePage: 0x01, usUsage: 0x06, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd },
                RAWINPUTDEVICE { usUsagePage: 0x01, usUsage: 0x02, dwFlags: RIDEV_INPUTSINK, hwndTarget: hwnd },
            ];
            RegisterRawInputDevices(&devices, size_of::<RAWINPUTDEVICE>() as u32)?;

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                DispatchMessageW(&msg);
            }
        }
        Ok(())
    }

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if msg == WM_INPUT {
            handle_input(HRAWINPUT(lparam.0 as _));
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe fn handle_input(handle: HRAWINPUT) {
        let Some(counters) = COUNTERS.get() else { return };
        let mut raw = RAWINPUT::default();
        let mut size = size_of::<RAWINPUT>() as u32;
        let read = GetRawInputData(
            handle,
            RID_INPUT,
            Some(&mut raw as *mut _ as *mut _),
            &mut size,
            size_of::<RAWINPUTHEADER>() as u32,
        );
        if read == u32::MAX || read == 0 {
            return;
        }
        if raw.header.dwType == RIM_TYPEKEYBOARD.0 {
            let kb = raw.data.keyboard;
            let released = (kb.Flags as u32 & RI_KEY_BREAK) != 0;
            // Only used to drop auto-repeat; never stored beyond key release.
            let vk = kb.VKey;
            let fresh = HELD.with(|h| {
                let mut h = h.borrow_mut();
                if released {
                    h.remove(&vk);
                    false
                } else {
                    h.insert(vk)
                }
            });
            if fresh {
                counters.keys.fetch_add(1, Ordering::Relaxed);
                super::wake();
            }
        } else if raw.header.dwType == RIM_TYPEMOUSE.0 {
            let m = raw.data.mouse.Anonymous.Anonymous;
            if m.usButtonFlags & RI_MOUSE_WHEEL != 0 {
                // Wheel delta: +120 per notch away from the user (scroll up).
                let delta = m.usButtonData as i16 as i32;
                counters.scroll.fetch_add(-delta, Ordering::Relaxed);
                super::wake();
            }
        }
    }
}
