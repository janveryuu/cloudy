//! Registers each dock window as a Windows AppBar so maximised windows stop
//! above the dock, and listens for full-screen apps to step out of their way.

/// Physical-pixel rectangle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[cfg(windows)]
mod platform {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::Rect;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::UI::Shell::{
        DefSubclassProc, RemoveWindowSubclass, SHAppBarMessage, SetWindowSubclass, ABE_BOTTOM, ABM_NEW,
        ABM_REMOVE, ABM_SETPOS, APPBARDATA,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowRect, SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WINDOWPOS, WM_APP,
        WM_WINDOWPOSCHANGING,
    };

    pub const CALLBACK: u32 = WM_APP + 0x3c1;
    const ABN_POSCHANGED: usize = 1;
    const ABN_FULLSCREENAPP: usize = 2;
    const SUBCLASS_ID: usize = 0xC10D;

    /// hwnd -> (monitor rect, reserved height) for re-asserting after changes.
    static BARS: Mutex<Option<HashMap<isize, (Rect, i32)>>> = Mutex::new(None);

    fn data(hwnd: HWND) -> APPBARDATA {
        APPBARDATA {
            cbSize: std::mem::size_of::<APPBARDATA>() as u32,
            hWnd: hwnd,
            uCallbackMessage: CALLBACK,
            uEdge: ABE_BOTTOM,
            ..Default::default()
        }
    }

    /// Register (idempotent) and reserve `reserve` physical px at the bottom
    /// of `mon`. Returns the bottom edge the dock should sit on.
    pub fn reserve(hwnd: isize, mon: Rect, reserve: i32) -> i32 {
        let h = HWND(hwnd as *mut _);
        let first = {
            let mut g = BARS.lock().unwrap_or_else(|e| e.into_inner());
            let map = g.get_or_insert_with(HashMap::new);
            map.insert(hwnd, (mon, reserve)).is_none()
        };
        let mut d = data(h);
        // SAFETY: APPBARDATA is initialised; hwnd is our own top-level window.
        unsafe {
            if first {
                SHAppBarMessage(ABM_NEW, &mut d);
            }
            // The dock replaces the taskbar, so it always owns the bottom edge.
            // No ABM_QUERYPOS: a stale reservation left by a killed Cloudy
            // would otherwise stack the new dock on top of a ghost.
            d.rc = RECT { left: mon.left, top: mon.bottom - reserve, right: mon.right, bottom: mon.bottom };
            SHAppBarMessage(ABM_SETPOS, &mut d);
        }
        mon.bottom
    }

    pub fn release(hwnd: isize) {
        let had = BARS
            .lock()
            .map(|mut g| g.as_mut().and_then(|m| m.remove(&hwnd)).is_some())
            .unwrap_or(false);
        if had {
            let mut d = data(HWND(hwnd as *mut _));
            // SAFETY: removing our own AppBar registration.
            unsafe {
                SHAppBarMessage(ABM_REMOVE, &mut d);
            }
        }
    }

    pub fn release_all() {
        let all: Vec<isize> = BARS
            .lock()
            .map(|g| g.as_ref().map(|m| m.keys().copied().collect()).unwrap_or_default())
            .unwrap_or_default();
        for h in all {
            release(h);
        }
    }

    /// Re-register every bar (after explorer restarts it forgets them).
    pub fn reassert_all() {
        let all: Vec<(isize, (Rect, i32))> = BARS
            .lock()
            .map(|g| g.as_ref().map(|m| m.iter().map(|(k, v)| (*k, *v)).collect()).unwrap_or_default())
            .unwrap_or_default();
        for (h, (mon, res)) in all {
            let mut d = data(HWND(h as *mut _));
            // SAFETY: re-adding our own registration; ABM_NEW fails harmlessly if present.
            unsafe {
                SHAppBarMessage(ABM_NEW, &mut d);
            }
            reserve(h, mon, res);
        }
    }

    /// Whether the foreground window is a real full-screen app on the monitor of dock `hwnd`.
    pub fn fullscreen_over(hwnd: isize) -> bool {
        use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
        use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetWindowThreadProcessId};
        // SAFETY: read-only queries on live window handles.
        unsafe {
            let fg = GetForegroundWindow();
            if fg.is_invalid() {
                return false;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(fg, Some(&mut pid));
            if pid == std::process::id() {
                return false;
            }
            let mut buf = [0u16; 64];
            let n = GetClassNameW(fg, &mut buf).max(0) as usize;
            let class = String::from_utf16_lossy(&buf[..n]);
            if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
                return false;
            }
            let mon = MonitorFromWindow(HWND(hwnd as *mut _), MONITOR_DEFAULTTONEAREST);
            if MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST) != mon {
                return false;
            }
            let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            let mut r = RECT::default();
            if !GetMonitorInfoW(mon, &mut mi).as_bool() || GetWindowRect(fg, &mut r).is_err() {
                return false;
            }
            let m = mi.rcMonitor;
            r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
        }
    }

    fn entry(hwnd: isize) -> Option<(Rect, i32)> {
        BARS.lock().ok().and_then(|g| g.as_ref().and_then(|m| m.get(&hwnd).copied()))
    }

    /// Put a dock window back on its monitor's bottom edge.
    pub fn pin_to_bottom(hwnd: isize) {
        let Some((mon, _)) = entry(hwnd) else { return };
        let h = HWND(hwnd as *mut _);
        let mut r = RECT::default();
        // SAFETY: our own window.
        unsafe {
            if GetWindowRect(h, &mut r).is_ok() && (r.bottom != mon.bottom || r.left != mon.left) {
                let _ = SetWindowPos(h, None, mon.left, mon.bottom - (r.bottom - r.top), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            }
        }
    }

    unsafe extern "system" fn proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        // Nothing (work-area changes, the shell, DPI moves) may lift the dock
        // off the bottom edge: rewrite any move to the pinned position.
        if msg == WM_WINDOWPOSCHANGING && lparam.0 != 0 {
            if let Some((mon, _)) = entry(hwnd.0 as isize) {
                let wp = &mut *(lparam.0 as *mut WINDOWPOS);
                if wp.flags.0 & SWP_NOMOVE.0 == 0 {
                    let height = if wp.flags.0 & SWP_NOSIZE.0 == 0 {
                        wp.cy
                    } else {
                        let mut r = RECT::default();
                        let _ = GetWindowRect(hwnd, &mut r);
                        r.bottom - r.top
                    };
                    wp.x = mon.left;
                    wp.y = mon.bottom - height;
                }
            }
        }
        if msg == CALLBACK {
            match wparam.0 {
                ABN_POSCHANGED => {
                    let entry = BARS.lock().ok().and_then(|g| g.as_ref().and_then(|m| m.get(&(hwnd.0 as isize)).copied()));
                    if let Some((mon, res)) = entry {
                        reserve(hwnd.0 as isize, mon, res);
                    }
                }
                ABN_FULLSCREENAPP => {
                    // Windows also sends this for the desktop itself (Show desktop,
                    // a click on the wallpaper) and some frameless maximised apps:
                    // trust only a window that really covers our monitor.
                    let entering = lparam.0 != 0;
                    if !entering || fullscreen_over(hwnd.0 as isize) {
                        crate::dock::on_fullscreen(hwnd.0 as isize, entering);
                    }
                }
                _ => {}
            }
            return LRESULT(0);
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    /// Must run on the thread that owns the window (the main thread).
    pub fn subclass(hwnd: isize) {
        // SAFETY: proc lives for the program; removed in `unsubclass`.
        unsafe {
            let _ = SetWindowSubclass(HWND(hwnd as *mut _), Some(proc), SUBCLASS_ID, 0);
        }
    }

    pub fn unsubclass(hwnd: isize) {
        // SAFETY: removes the subclass installed above, if any.
        unsafe {
            let _ = RemoveWindowSubclass(HWND(hwnd as *mut _), Some(proc), SUBCLASS_ID);
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Rect;
    pub fn reserve(_: isize, mon: Rect, _: i32) -> i32 {
        mon.bottom
    }
    pub fn release(_: isize) {}
    pub fn release_all() {}
    pub fn reassert_all() {}
    pub fn fullscreen_over(_: isize) -> bool {
        false
    }
    pub fn subclass(_: isize) {}
    pub fn pin_to_bottom(_: isize) {}
    pub fn unsubclass(_: isize) {}
}

pub use platform::{fullscreen_over, pin_to_bottom, reassert_all, release, release_all, reserve, subclass, unsubclass};
