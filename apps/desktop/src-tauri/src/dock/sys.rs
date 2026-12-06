//! One background thread with a hidden top-level window and a message loop.
//! It owns everything the dock hears from the system: the restore hotkey,
//! explorer restarts, display and wallpaper changes, and window events
//! (create/destroy/focus/minimise) that keep the app list live without polling.

use std::sync::atomic::{AtomicBool, Ordering};

static STARTED: AtomicBool = AtomicBool::new(false);

pub fn start() {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = std::thread::Builder::new().name("cloudy-dock-sys".into()).spawn(platform::run);
}

#[cfg(windows)]
mod platform {
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW, RegisterWindowMessageW,
        TranslateMessage, MSG, WINDOW_EX_STYLE, WM_DISPLAYCHANGE, WM_HOTKEY, WM_SETTINGCHANGE, WNDCLASSW,
        WS_OVERLAPPED,
    };

    const HOTKEY_RESTORE: i32 = 1;
    const SPI_SETDESKWALLPAPER: usize = 0x0014;

    // Window events we care about.
    const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
    const EVENT_SYSTEM_MINIMIZESTART: u32 = 0x0016;
    const EVENT_SYSTEM_MINIMIZEEND: u32 = 0x0017;
    const EVENT_OBJECT_CREATE: u32 = 0x8000;
    const EVENT_OBJECT_SHOW: u32 = 0x8002;
    const EVENT_OBJECT_HIDE: u32 = 0x8003;
    const EVENT_OBJECT_NAMECHANGE: u32 = 0x800C;
    const EVENT_OBJECT_CLOAKED: u32 = 0x8017;
    const EVENT_OBJECT_UNCLOAKED: u32 = 0x8018;
    const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
    const WINEVENT_SKIPOWNPROCESS: u32 = 0x0002;

    static mut TASKBAR_CREATED: u32 = 0;

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        let taskbar_created = TASKBAR_CREATED;
        if msg == WM_HOTKEY && wparam.0 as i32 == HOTKEY_RESTORE {
            crate::dock::on_restore_hotkey();
            return LRESULT(0);
        }
        if taskbar_created != 0 && msg == taskbar_created {
            crate::dock::on_explorer_restarted();
            return LRESULT(0);
        }
        if msg == WM_DISPLAYCHANGE {
            crate::dock::on_displays_changed();
        }
        if msg == WM_SETTINGCHANGE && wparam.0 == SPI_SETDESKWALLPAPER {
            crate::dock::on_wallpaper_changed();
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe extern "system" fn on_event(
        _hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        id_object: i32,
        id_child: i32,
        _thread: u32,
        _time: u32,
    ) {
        // Only whole top-level windows (OBJID_WINDOW, CHILDID_SELF).
        if id_object != 0 || id_child != 0 || hwnd.is_invalid() {
            return;
        }
        if event == EVENT_OBJECT_SHOW && crate::dock::taskbar::is_hidden() && crate::dock::taskbar::is_taskbar(hwnd.0 as isize) {
            crate::dock::taskbar::enforce();
            return;
        }
        crate::dock::apps::on_window_event(event == EVENT_SYSTEM_FOREGROUND);
    }

    pub fn run() {
        // SAFETY: standard Win32 window + message loop on this dedicated thread.
        unsafe {
            TASKBAR_CREATED = RegisterWindowMessageW(w!("TaskbarCreated"));
            let instance = GetModuleHandleW(None).unwrap_or_default();
            let class = w!("CloudyDockSys");
            let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), hInstance: instance.into(), lpszClassName: class, ..Default::default() };
            RegisterClassW(&wc);
            // A real (never shown) top-level window: message-only windows don't
            // receive broadcasts like TaskbarCreated or WM_DISPLAYCHANGE.
            let Ok(hwnd) = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class,
                w!("Cloudy dock events"),
                WS_OVERLAPPED,
                0,
                0,
                0,
                0,
                None,
                None,
                Some(instance.into()),
                None,
            ) else {
                return;
            };
            let _ = RegisterHotKey(Some(hwnd), HOTKEY_RESTORE, MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, u32::from(b'R'));

            for (lo, hi) in [
                (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND),
                (EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND),
                (EVENT_OBJECT_CREATE, EVENT_OBJECT_HIDE),
                (EVENT_OBJECT_NAMECHANGE, EVENT_OBJECT_NAMECHANGE),
                (EVENT_OBJECT_CLOAKED, EVENT_OBJECT_UNCLOAKED),
            ] {
                SetWinEventHook(lo, hi, None, Some(on_event), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
            }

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
