//! Hiding and restoring the Windows taskbar while the Cloudy dock replaces it.
//!
//! The taskbar always comes back: on quit, on panic, on Ctrl+Alt+Shift+R, when
//! the dock is switched off, and through a tiny watchdog process if Cloudy is
//! killed outright. A flag in settings repairs anything left over at launch.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

/// True while Cloudy has the taskbar hidden.
static HIDDEN: AtomicBool = AtomicBool::new(false);
/// The taskbar's AppBar state (auto-hide bit) from before Cloudy touched it.
static PREVIOUS: AtomicU32 = AtomicU32::new(0);

pub const WATCHDOG_ARG: &str = "--taskbar-watchdog";

pub fn is_hidden() -> bool {
    HIDDEN.load(Ordering::SeqCst)
}

pub fn previous_state() -> u32 {
    PREVIOUS.load(Ordering::SeqCst)
}

/// Hide every taskbar. Returns the AppBar state to restore later.
pub fn hide() -> u32 {
    let prev = if HIDDEN.load(Ordering::SeqCst) { PREVIOUS.load(Ordering::SeqCst) } else { platform::state() };
    PREVIOUS.store(prev, Ordering::SeqCst);
    HIDDEN.store(true, Ordering::SeqCst);
    platform::hide();
    prev
}

/// Bring the taskbar back exactly as it was.
pub fn restore() {
    if HIDDEN.swap(false, Ordering::SeqCst) {
        platform::restore(PREVIOUS.load(Ordering::SeqCst));
    }
}

/// Restore with an explicit saved state (startup repair, watchdog).
pub fn restore_state(state: u32) {
    HIDDEN.store(false, Ordering::SeqCst);
    platform::restore(state);
}

/// Explorer sometimes re-shows the taskbar (Start menu, explorer restart).
/// Call this whenever a taskbar window may have reappeared.
pub fn enforce() {
    if HIDDEN.load(Ordering::SeqCst) {
        platform::hide();
    }
}

/// Whether `hwnd` is one of the taskbar windows.
pub fn is_taskbar(hwnd: isize) -> bool {
    platform::is_taskbar(hwnd)
}

/// Restore from a panic hook. Must not allocate much or lock anything.
pub fn install_panic_hook() {
    let prior = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        restore();
        prior(info);
    }));
}

/// Start a watchdog that restores the taskbar if this process dies.
pub fn spawn_watchdog(state: u32) -> Option<std::process::Child> {
    let exe = std::env::current_exe().ok()?;
    let mut cmd = std::process::Command::new(exe);
    cmd.args([WATCHDOG_ARG, &std::process::id().to_string(), &state.to_string()]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn().ok()
}

/// Entry point for `cloudy.exe --taskbar-watchdog <pid> <state>`.
/// Waits for the parent to exit, then puts the taskbar back.
pub fn run_watchdog(args: &[String]) {
    let pid: u32 = args.first().and_then(|s| s.parse().ok()).unwrap_or(0);
    let state: u32 = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    if pid == 0 {
        return;
    }
    platform::wait_for_exit(pid);
    platform::restore(state);
}

#[cfg(windows)]
mod platform {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WAIT_TIMEOUT};
    use windows::Win32::System::Threading::{GetCurrentProcessId, OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE};
    use windows::Win32::UI::Shell::{SHAppBarMessage, ABM_GETSTATE, ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible, ShowWindow, SW_HIDE, SW_SHOWNA,
    };

    fn class_of(hwnd: HWND) -> String {
        let mut buf = [0u16; 64];
        // SAFETY: buffer is valid for its length.
        let n = unsafe { GetClassNameW(hwnd, &mut buf) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn taskbars() -> Vec<HWND> {
        unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let out = &mut *(lparam.0 as *mut Vec<HWND>);
            let c = class_of(hwnd);
            // Skip Cloudy's own tray stand-in (see tray.rs).
            if (c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") && !own(hwnd) {
                out.push(hwnd);
            }
            BOOL(1)
        }
        let mut out: Vec<HWND> = Vec::new();
        // SAFETY: `out` outlives the synchronous enumeration.
        unsafe {
            let _ = EnumWindows(Some(visit), LPARAM(&mut out as *mut Vec<HWND> as isize));
        }
        out
    }

    fn own(hwnd: HWND) -> bool {
        let mut pid = 0u32;
        // SAFETY: writes the pid only.
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        // SAFETY: no arguments.
        pid == unsafe { GetCurrentProcessId() }
    }

    /// Explorer's taskbar (never Cloudy's tray stand-in).
    fn primary() -> Option<HWND> {
        crate::dock::tray::real_tray().map(|h| HWND(h as *mut _))
    }

    pub fn is_taskbar(hwnd: isize) -> bool {
        let c = class_of(HWND(hwnd as *mut _));
        c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd"
    }

    fn data(hwnd: HWND, lparam: isize) -> APPBARDATA {
        APPBARDATA {
            cbSize: std::mem::size_of::<APPBARDATA>() as u32,
            hWnd: hwnd,
            lParam: LPARAM(lparam),
            ..Default::default()
        }
    }

    pub fn state() -> u32 {
        let Some(tray) = primary() else { return 0 };
        let mut d = data(tray, 0);
        // SAFETY: APPBARDATA is fully initialised.
        unsafe { SHAppBarMessage(ABM_GETSTATE, &mut d) as u32 }
    }

    pub fn hide() {
        if let Some(tray) = primary() {
            // Auto-hide frees the space the taskbar reserves; then hide it outright.
            let current = state();
            if current & ABS_AUTOHIDE == 0 {
                let mut d = data(tray, (current | ABS_AUTOHIDE) as isize);
                // SAFETY: as above.
                unsafe { SHAppBarMessage(ABM_SETSTATE, &mut d) };
            }
        }
        for h in taskbars() {
            // SAFETY: hiding a window we found by class name.
            unsafe {
                if IsWindowVisible(h).as_bool() {
                    let _ = ShowWindow(h, SW_HIDE);
                }
            }
        }
    }

    pub fn restore(prev: u32) {
        if let Some(tray) = primary() {
            let mut d = data(tray, prev as isize);
            // SAFETY: as above.
            unsafe { SHAppBarMessage(ABM_SETSTATE, &mut d) };
        }
        for h in taskbars() {
            // SAFETY: showing the taskbar windows again.
            unsafe {
                let _ = ShowWindow(h, SW_SHOWNA);
            }
        }
    }

    pub fn wait_for_exit(pid: u32) {
        // SAFETY: handle is closed below; SYNCHRONIZE is the only right requested.
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) else { return };
            while WaitForSingleObject(h, INFINITE) == WAIT_TIMEOUT {}
            let _ = CloseHandle(h);
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn is_taskbar(_: isize) -> bool {
        false
    }
    pub fn state() -> u32 {
        0
    }
    pub fn hide() {}
    pub fn restore(_: u32) {}
    pub fn wait_for_exit(_: u32) {}
}
