//! Tray icons on the dock.
//!
//! Windows has no public API to list other apps' tray icons, and with the
//! taskbar hidden they'd be out of reach. Apps add their icons with
//! `Shell_NotifyIcon`, which finds the tray with `FindWindow("Shell_TrayWnd")`
//! and sends it a `WM_COPYDATA`. So Cloudy keeps a hidden window of that class
//! above Explorer's: it reads each message, then forwards it unchanged to
//! Explorer (so Windows keeps its own state, and AppBar calls keep working).
//! Once started, it asks running apps to re-add their icons (`TaskbarCreated`).
//!
//! Clicks are delivered the way Explorer does: the app's callback message, in
//! the old (v0–v3) or v4 format, after handing it the right to take focus.
//!
//! Safety: if Cloudy exits or crashes, the window is gone and `FindWindow`
//! finds Explorer's tray again. Nothing is ever swallowed.

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Wry};

const SIGNATURE: u32 = 0x3475_3423;
const NIM_ADD: u32 = 0;
const NIM_MODIFY: u32 = 1;
const NIM_DELETE: u32 = 2;
const NIM_SETVERSION: u32 = 4;
const NIF_MESSAGE: u32 = 0x01;
const NIF_ICON: u32 = 0x02;
const NIF_TIP: u32 = 0x04;
const NIF_STATE: u32 = 0x08;
const NIF_GUID: u32 = 0x20;
const NIS_HIDDEN: u32 = 0x01;

/// What the dock shows for one icon.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayItem {
    pub key: String,
    pub tip: String,
    /// PNG data URL.
    pub icon: Option<String>,
}

#[derive(Clone, Debug, Default)]
struct Entry {
    key: String,
    hwnd: u32,
    uid: u32,
    callback: u32,
    version: u32,
    hidden: bool,
    tip: String,
    icon: Option<String>,
}

/// One `Shell_NotifyIcon` call, decoded.
#[derive(Clone, Debug, Default, PartialEq)]
struct Notify {
    msg: u32,
    hwnd: u32,
    uid: u32,
    flags: u32,
    callback: u32,
    icon: u32,
    tip: String,
    state: u32,
    state_mask: u32,
    version: u32,
    guid: Option<[u8; 16]>,
}

static ENTRIES: Mutex<Vec<Entry>> = Mutex::new(Vec::new());
static HOST: AtomicIsize = AtomicIsize::new(0);
static RUNNING: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);
static APP: OnceLock<AppHandle<Wry>> = OnceLock::new();

/// Start hosting (idempotent). Called when the dock turns on.
pub fn start(app: &AppHandle<Wry>) {
    let _ = APP.set(app.clone());
    if RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    STOP.store(false, Ordering::SeqCst);
    if std::thread::Builder::new().name("cloudy-dock-tray".into()).spawn(platform::run).is_err() {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

/// Stop hosting. Called when the dock turns off; Explorer keeps every icon.
pub fn stop() {
    STOP.store(true, Ordering::SeqCst);
    platform::wake(HOST.load(Ordering::SeqCst));
}

/// Icons sent to Cloudy's tray host, or (when apps keep talking to Explorer
/// and none arrive) the running tray apps Windows has on record.
fn items() -> Vec<TrayItem> {
    let hosted = hosted();
    if hosted.is_empty() {
        super::tray_apps::items()
    } else {
        hosted
    }
}

fn hosted() -> Vec<TrayItem> {
    ENTRIES
        .lock()
        .map(|l| l.iter().filter(|e| !e.hidden && e.icon.is_some()).map(|e| TrayItem { key: e.key.clone(), tip: e.tip.clone(), icon: e.icon.clone() }).collect())
        .unwrap_or_default()
}

fn emit() {
    if let Some(app) = APP.get() {
        let _ = app.emit("dock://tray", items());
    }
}

// Async: the record fallback reads icons through COM, which must stay off the UI thread.
#[tauri::command(async)]
pub fn dock_tray_icons() -> Vec<TrayItem> {
    items()
}

/// Click a tray icon. `x`/`y` are the icon's centre in the dock window (CSS px).
#[tauri::command]
pub fn dock_tray_click(window: tauri::WebviewWindow, key: String, button: String, x: f64, y: f64) -> Result<(), String> {
    if key.starts_with(super::tray_apps::PREFIX) {
        return super::tray_apps::open(&key);
    }
    let kind = match button.as_str() {
        "left" => Click::Left,
        "right" => Click::Right,
        "double" => Click::Double,
        _ => return Err("Unknown button.".into()),
    };
    let entry = ENTRIES.lock().ok().and_then(|l| l.iter().find(|e| e.key == key).cloned()).ok_or("That icon is gone.")?;
    let (p, s) = (window.outer_position().map_err(|e| e.to_string())?, window.scale_factor().map_err(|e| e.to_string())?);
    let anchor = ((p.x as f64 + x * s).round() as i32, (p.y as f64 + y * s).round() as i32);
    if platform::click(&entry, kind, anchor) {
        Ok(())
    } else {
        // The app went away without removing its icon.
        if let Ok(mut l) = ENTRIES.lock() {
            l.retain(|e| e.key != key);
        }
        emit();
        Err("That app has closed.".into())
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Click {
    Left,
    Right,
    Double,
}

/// The messages Explorer sends for a click, by icon version.
fn click_messages(kind: Click, version: u32) -> &'static [u32] {
    const WM_CONTEXTMENU: u32 = 0x007B;
    const WM_LBUTTONDOWN: u32 = 0x0201;
    const WM_LBUTTONUP: u32 = 0x0202;
    const WM_LBUTTONDBLCLK: u32 = 0x0203;
    const WM_RBUTTONDOWN: u32 = 0x0204;
    const WM_RBUTTONUP: u32 = 0x0205;
    const NIN_SELECT: u32 = 0x0400;
    let modern = version >= 3;
    match (kind, modern) {
        (Click::Left, true) => &[WM_LBUTTONDOWN, WM_LBUTTONUP, NIN_SELECT],
        (Click::Left, false) => &[WM_LBUTTONDOWN, WM_LBUTTONUP],
        (Click::Right, true) => &[WM_RBUTTONDOWN, WM_RBUTTONUP, WM_CONTEXTMENU],
        (Click::Right, false) => &[WM_RBUTTONDOWN, WM_RBUTTONUP],
        (Click::Double, _) => &[WM_LBUTTONDBLCLK, WM_LBUTTONUP],
    }
}

/// (wParam, lParam) for one callback message.
fn callback_params(version: u32, uid: u32, msg: u32, anchor: (i32, i32)) -> (usize, isize) {
    let lo_hi = |lo: u32, hi: u32| ((hi & 0xFFFF) << 16 | (lo & 0xFFFF)) as usize;
    if version >= 4 {
        (lo_hi(anchor.0 as u32, anchor.1 as u32), lo_hi(msg, uid) as isize)
    } else {
        (uid as usize, msg as isize)
    }
}

fn read_u32(d: &[u8], at: usize) -> Option<u32> {
    d.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn wide(d: &[u8]) -> String {
    let units: Vec<u16> = d.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|u| *u != 0).collect();
    String::from_utf16_lossy(&units).trim().to_owned()
}

/// Decode the `WM_COPYDATA` payload of `Shell_NotifyIcon` (dwData = 1).
///
/// Layout (handles are 32-bit on every architecture):
/// signature, message, then NOTIFYICONDATA: cbSize, hWnd, uID, uFlags,
/// uCallbackMessage, hIcon, szTip[128], dwState, dwStateMask, szInfo[256],
/// uVersion, szInfoTitle[64], dwInfoFlags, guidItem, hBalloonIcon.
fn parse(d: &[u8]) -> Option<Notify> {
    if read_u32(d, 0)? != SIGNATURE {
        return None;
    }
    const N: usize = 8;
    let flags = read_u32(d, N + 12)?;
    let tip = if flags & NIF_TIP != 0 { d.get(N + 24..N + 280).map(wide).unwrap_or_default() } else { String::new() };
    let (state, state_mask) =
        if flags & NIF_STATE != 0 { (read_u32(d, N + 280).unwrap_or(0), read_u32(d, N + 284).unwrap_or(0)) } else { (0, 0) };
    let guid = if flags & NIF_GUID != 0 { d.get(N + 936..N + 952).and_then(|b| <[u8; 16]>::try_from(b).ok()) } else { None };
    Some(Notify {
        msg: read_u32(d, 4)?,
        hwnd: read_u32(d, N + 4)?,
        uid: read_u32(d, N + 8)?,
        flags,
        callback: read_u32(d, N + 16)?,
        icon: read_u32(d, N + 20)?,
        tip,
        state,
        state_mask,
        version: read_u32(d, N + 800).unwrap_or(0),
        guid,
    })
}

fn key_of(n: &Notify) -> String {
    match n.guid {
        Some(g) if g.iter().any(|b| *b != 0) => format!("g:{}", g.iter().map(|b| format!("{b:02x}")).collect::<String>()),
        _ => format!("{:x}:{}", n.hwnd, n.uid),
    }
}

/// Apply one call to the list. Returns whether anything visible changed.
fn apply(list: &mut Vec<Entry>, n: &Notify, render: &dyn Fn(u32) -> Option<String>) -> bool {
    let key = key_of(n);
    let idx = list.iter().position(|e| e.key == key);
    match n.msg {
        NIM_ADD | NIM_MODIFY => {
            let i = match idx {
                Some(i) => i,
                // A modify for an icon added before Cloudy started: adopt it if it says what it looks like.
                None if n.msg == NIM_ADD || n.flags & NIF_ICON != 0 => {
                    list.push(Entry { key, ..Default::default() });
                    list.len() - 1
                }
                None => return false,
            };
            let e = &mut list[i];
            if n.hwnd != 0 {
                e.hwnd = n.hwnd;
                e.uid = n.uid;
            }
            if n.flags & NIF_MESSAGE != 0 {
                e.callback = n.callback;
            }
            if n.flags & NIF_ICON != 0 {
                e.icon = render(n.icon);
            }
            if n.flags & NIF_TIP != 0 {
                e.tip = n.tip.clone();
            }
            if n.flags & NIF_STATE != 0 && n.state_mask & NIS_HIDDEN != 0 {
                e.hidden = n.state & NIS_HIDDEN != 0;
            }
            true
        }
        NIM_DELETE => match idx {
            Some(i) => {
                list.remove(i);
                true
            }
            None => false,
        },
        NIM_SETVERSION => {
            if let Some(i) = idx {
                list[i].version = n.version;
            }
            false
        }
        _ => false,
    }
}

#[cfg(windows)]
mod platform {
    use super::{Click, Entry, ENTRIES, HOST, RUNNING, STOP};
    use std::sync::atomic::{AtomicU32, Ordering};
    use windows::core::{w, BOOL, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, GetObjectW, ReleaseDC, SelectObject, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, DrawIconEx, EnumWindows, FindWindowExW,
        FindWindowW, GetClassNameW, GetIconInfo, GetMessageW, GetWindowRect, GetWindowThreadProcessId, InSendMessage, IsWindow, KillTimer,
        PostMessageW, PostQuitMessage, RegisterClassW, RegisterWindowMessageW, SendMessageTimeoutW, SetTimer, SetWindowPos, TranslateMessage,
        DI_MASK, DI_NORMAL, HICON, HWND_TOPMOST, ICONINFO, MSG, SMTO_ABORTIFHUNG, SWP_NOACTIVATE, WM_COMMAND, WM_COPYDATA, WM_DESTROY,
        WM_NULL, WM_TIMER, WM_USER, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
    };

    const CLASS: PCWSTR = w!("Shell_TrayWnd");
    const ID_RAISE: usize = 1;
    const ID_EMIT: usize = 2;
    const ID_RECAPTURE: usize = 3;
    /// How long a forwarded call may take before giving up (Explorer's own limit is similar).
    const FORWARD_MS: u32 = 4000;

    static TASKBAR_CREATED: AtomicU32 = AtomicU32::new(0);

    #[repr(C)]
    struct CopyData {
        dw_data: usize,
        cb_data: u32,
        lp_data: *const core::ffi::c_void,
    }

    fn own_pid() -> u32 {
        // SAFETY: no arguments.
        unsafe { GetCurrentProcessId() }
    }

    fn pid_of(h: HWND) -> u32 {
        let mut pid = 0u32;
        // SAFETY: writes the pid only.
        unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
        pid
    }

    fn class_of(h: HWND) -> String {
        let mut buf = [0u16; 64];
        // SAFETY: buffer valid for its length.
        let n = unsafe { GetClassNameW(h, &mut buf) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    /// Explorer's tray window (never ours).
    pub fn real_tray() -> Option<HWND> {
        let me = own_pid();
        let mut prev: Option<HWND> = None;
        for _ in 0..16 {
            // SAFETY: plain lookup by class name, continuing after `prev`.
            let h = unsafe { FindWindowExW(None, prev, CLASS, PCWSTR::null()) }.ok().filter(|h| !h.is_invalid())?;
            if pid_of(h) != me {
                return Some(h);
            }
            prev = Some(h);
        }
        None
    }

    pub fn wake(host: isize) {
        if host != 0 {
            // SAFETY: posting to our own window; a stale handle just fails.
            unsafe {
                let _ = PostMessageW(Some(HWND(host as *mut _)), WM_NULL, WPARAM(0), LPARAM(0));
            }
        }
    }

    /// Stay the window `FindWindow` returns, and mirror Explorer's tray rect
    /// for apps that ask where the taskbar is.
    fn raise(h: HWND) {
        // SAFETY: z-order / position change of our own hidden window.
        unsafe {
            let first = FindWindowW(CLASS, PCWSTR::null()).ok();
            let mut r = RECT::default();
            let real = real_tray();
            if let Some(t) = real {
                let _ = GetWindowRect(t, &mut r);
            }
            let mut mine = RECT::default();
            let _ = GetWindowRect(h, &mut mine);
            if first == Some(h) && mine == r {
                return;
            }
            let _ = SetWindowPos(h, Some(HWND_TOPMOST), r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOACTIVATE);
        }
    }

    /// Ask every other app to re-add its icons.
    fn announce() {
        unsafe extern "system" fn visit(h: HWND, lparam: LPARAM) -> BOOL {
            let msg = lparam.0 as u32;
            if pid_of(h) != own_pid() {
                let c = class_of(h);
                if c != "Shell_TrayWnd" && c != "Shell_SecondaryTrayWnd" {
                    let _ = PostMessageW(Some(h), msg, WPARAM(0), LPARAM(0));
                }
            }
            BOOL(1)
        }
        let msg = TASKBAR_CREATED.load(Ordering::Relaxed);
        if msg != 0 {
            // SAFETY: synchronous enumeration; posting never blocks.
            unsafe {
                let _ = EnumWindows(Some(visit), LPARAM(msg as isize));
            }
        }
    }

    /// Drop icons whose owner window is gone.
    fn prune() -> bool {
        let Ok(mut l) = ENTRIES.lock() else { return false };
        let before = l.len();
        // SAFETY: read-only validity check.
        l.retain(|e| unsafe { IsWindow(Some(HWND(e.hwnd as i32 as isize as *mut _))) }.as_bool());
        l.len() != before
    }

    fn schedule_emit(h: HWND) {
        // SAFETY: timer on our own window; re-arming replaces it.
        unsafe {
            SetTimer(Some(h), ID_EMIT, 90, None);
        }
    }

    unsafe fn forward(msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        let Some(real) = real_tray() else { return LRESULT(0) };
        if InSendMessage().as_bool() {
            let mut res = 0usize;
            let _ = SendMessageTimeoutW(real, msg, wp, lp, SMTO_ABORTIFHUNG, FORWARD_MS, Some(&mut res));
            LRESULT(res as isize)
        } else {
            let _ = PostMessageW(Some(real), msg, wp, lp);
            LRESULT(0)
        }
    }

    unsafe fn on_copydata(h: HWND, wp: WPARAM, lp: LPARAM) -> LRESULT {
        let cds = lp.0 as *const CopyData;
        if cds.is_null() {
            return forward(WM_COPYDATA, wp, lp);
        }
        let (kind, len, ptr) = ((*cds).dw_data, (*cds).cb_data as usize, (*cds).lp_data);
        let had_real = real_tray().is_some();
        let res = forward(WM_COPYDATA, wp, lp);
        if kind == 1 && !ptr.is_null() && (8..=64 * 1024).contains(&len) {
            let data = std::slice::from_raw_parts(ptr as *const u8, len);
            if let Some(n) = super::parse(data) {
                let changed = ENTRIES.lock().map(|mut l| super::apply(&mut l, &n, &render)).unwrap_or(false);
                if changed {
                    schedule_emit(h);
                }
                // No Explorer tray right now (it's restarting): still tell the app it worked.
                if !had_real {
                    return LRESULT(1);
                }
            }
        }
        res
    }

    unsafe extern "system" fn wndproc(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        match msg {
            WM_NULL => {
                if STOP.load(Ordering::SeqCst) {
                    let _ = DestroyWindow(h);
                }
                return LRESULT(0);
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                return LRESULT(0);
            }
            WM_TIMER => {
                match wp.0 {
                    ID_RAISE => {
                        raise(h);
                        if prune() {
                            schedule_emit(h);
                        }
                    }
                    ID_EMIT => {
                        let _ = KillTimer(Some(h), ID_EMIT);
                        super::emit();
                    }
                    ID_RECAPTURE => {
                        let _ = KillTimer(Some(h), ID_RECAPTURE);
                        raise(h);
                        announce();
                    }
                    _ => {}
                }
                return LRESULT(0);
            }
            WM_COPYDATA => return on_copydata(h, wp, lp),
            _ => {}
        }
        let created = TASKBAR_CREATED.load(Ordering::Relaxed);
        if created != 0 && msg == created {
            // Explorer restarted: its new tray sits above ours. Take the top
            // spot back, then ask apps once more for anything we missed.
            raise(h);
            SetTimer(Some(h), ID_RECAPTURE, 2500, None);
            return LRESULT(0);
        }
        // Commands and private messages meant for the taskbar go on to Explorer.
        // (Registered messages are usually broadcasts Explorer gets itself.)
        if msg == WM_COMMAND || (WM_USER..0xC000).contains(&msg) {
            return forward(msg, wp, lp);
        }
        DefWindowProcW(h, msg, wp, lp)
    }

    pub fn run() {
        // SAFETY: standard Win32 window + message loop on this dedicated thread.
        unsafe {
            TASKBAR_CREATED.store(RegisterWindowMessageW(w!("TaskbarCreated")), Ordering::Relaxed);
            let instance = GetModuleHandleW(None).unwrap_or_default();
            let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), hInstance: instance.into(), lpszClassName: CLASS, ..Default::default() };
            RegisterClassW(&wc);
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE,
                CLASS,
                w!(""),
                WS_POPUP,
                0,
                0,
                0,
                0,
                None,
                None,
                Some(instance.into()),
                None,
            );
            if let Ok(hwnd) = hwnd {
                HOST.store(hwnd.0 as isize, Ordering::SeqCst);
                if !STOP.load(Ordering::SeqCst) {
                    raise(hwnd);
                    SetTimer(Some(hwnd), ID_RAISE, 2000, None);
                    announce();
                    let mut msg = MSG::default();
                    while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                } else {
                    let _ = DestroyWindow(hwnd);
                }
            }
            HOST.store(0, Ordering::SeqCst);
            if let Ok(mut l) = ENTRIES.lock() {
                l.clear();
            }
            super::emit();
            RUNNING.store(false, Ordering::SeqCst);
        }
    }

    pub fn click(e: &Entry, kind: Click, anchor: (i32, i32)) -> bool {
        let owner = HWND(e.hwnd as i32 as isize as *mut _);
        // SAFETY: validity check, then posts to the icon's owner window.
        unsafe {
            if !IsWindow(Some(owner)).as_bool() {
                return false;
            }
            if e.callback == 0 {
                return true;
            }
            // Let the app bring its window or menu to the front.
            crate::dock::apps::grant_foreground(pid_of(owner));
            for m in super::click_messages(kind, e.version) {
                let (wp, lp) = super::callback_params(e.version, e.uid, *m, anchor);
                let _ = PostMessageW(Some(owner), e.callback, WPARAM(wp), LPARAM(lp));
            }
        }
        true
    }

    /// HICON (32-bit handle value) to a PNG data URL.
    fn render(icon: u32) -> Option<String> {
        if icon == 0 {
            return None;
        }
        let hicon = HICON(icon as i32 as isize as *mut _);
        // SAFETY: GDI calls on a handle the sender keeps alive while it waits
        // for this message; every object we create is released.
        unsafe {
            let mut ii = ICONINFO::default();
            GetIconInfo(hicon, &mut ii).ok()?;
            let mut bm = BITMAP::default();
            let side = if !ii.hbmColor.is_invalid() {
                GetObjectW(HGDIOBJ(ii.hbmColor.0), std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut BITMAP as _));
                bm.bmWidth
            } else {
                GetObjectW(HGDIOBJ(ii.hbmMask.0), std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut BITMAP as _));
                bm.bmWidth
            };
            if !ii.hbmColor.is_invalid() {
                let _ = DeleteObject(HGDIOBJ(ii.hbmColor.0));
            }
            if !ii.hbmMask.is_invalid() {
                let _ = DeleteObject(HGDIOBJ(ii.hbmMask.0));
            }
            let side = side.clamp(16, 64);
            let normal = draw(hicon, side, DI_NORMAL)?;
            let has_alpha = normal.chunks_exact(4).any(|p| p[3] != 0);
            let mut rgba = Vec::with_capacity(normal.len());
            if has_alpha {
                for p in normal.chunks_exact(4) {
                    let a = p[3] as u32;
                    let un = |c: u8| if (1..255).contains(&a) { ((c as u32 * 255 + a / 2) / a).min(255) as u8 } else { c };
                    rgba.extend_from_slice(&[un(p[2]), un(p[1]), un(p[0]), p[3]]);
                }
            } else {
                // Old-style icon: transparency lives in the mask (black = opaque).
                let mask = draw(hicon, side, DI_MASK)?;
                for (p, m) in normal.chunks_exact(4).zip(mask.chunks_exact(4)) {
                    let opaque = m[0] < 128 && m[1] < 128 && m[2] < 128;
                    rgba.extend_from_slice(&[p[2], p[1], p[0], if opaque { 255 } else { 0 }]);
                }
            }
            if rgba.chunks_exact(4).all(|p| p[3] == 0) {
                return None;
            }
            let png = crate::dock::apps::encode_png(&rgba, side as u32, side as u32)?;
            use base64::Engine;
            Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
        }
    }

    /// Draw the icon into a zeroed 32-bit top-down DIB; returns BGRA bytes.
    unsafe fn draw(hicon: HICON, side: i32, flags: windows::Win32::UI::WindowsAndMessaging::DI_FLAGS) -> Option<Vec<u8>> {
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: side,
                biHeight: -side,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let out = match CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(bmp) if !bits.is_null() => {
                let old = SelectObject(dc, HGDIOBJ(bmp.0));
                let len = (side * side * 4) as usize;
                std::ptr::write_bytes(bits as *mut u8, 0, len);
                let ok = DrawIconEx(dc, 0, 0, hicon, side, side, 0, None, flags).is_ok();
                let px = ok.then(|| std::slice::from_raw_parts(bits as *const u8, len).to_vec());
                SelectObject(dc, old);
                let _ = DeleteObject(HGDIOBJ(bmp.0));
                px
            }
            _ => None,
        };
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        out
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{Click, Entry, RUNNING};
    use std::sync::atomic::Ordering;
    pub fn run() {
        RUNNING.store(false, Ordering::SeqCst);
    }
    pub fn wake(_: isize) {}
    pub fn click(_: &Entry, _: Click, _: (i32, i32)) -> bool {
        false
    }
}

/// Explorer's tray window, skipping Cloudy's own stand-in.
#[cfg(windows)]
pub fn real_tray() -> Option<isize> {
    platform::real_tray().map(|h| h.0 as isize)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[allow(clippy::too_many_arguments)]
    fn payload(msg: u32, hwnd: u32, uid: u32, flags: u32, callback: u32, icon: u32, tip: &str, version: u32) -> Vec<u8> {
        let mut d = vec![0u8; 8 + 956];
        d[0..4].copy_from_slice(&SIGNATURE.to_le_bytes());
        d[4..8].copy_from_slice(&msg.to_le_bytes());
        let put = |d: &mut Vec<u8>, at: usize, v: u32| d[8 + at..8 + at + 4].copy_from_slice(&v.to_le_bytes());
        put(&mut d, 0, 956);
        put(&mut d, 4, hwnd);
        put(&mut d, 8, uid);
        put(&mut d, 12, flags);
        put(&mut d, 16, callback);
        put(&mut d, 20, icon);
        for (i, u) in tip.encode_utf16().enumerate() {
            d[8 + 24 + i * 2..8 + 26 + i * 2].copy_from_slice(&u.to_le_bytes());
        }
        put(&mut d, 800, version);
        d
    }

    fn fake_render(h: u32) -> Option<String> {
        Some(format!("icon-{h}"))
    }

    #[test]
    fn decodes_shell_notify_icon_payloads() {
        let d = payload(NIM_ADD, 0x1234, 7, NIF_MESSAGE | NIF_ICON | NIF_TIP, 0x8001, 0x55, "Steam", 0);
        let n = parse(&d).expect("valid payload");
        assert_eq!((n.msg, n.hwnd, n.uid, n.callback, n.icon), (NIM_ADD, 0x1234, 7, 0x8001, 0x55));
        assert_eq!(n.tip, "Steam");
        assert_eq!(n.guid, None);
        // Wrong signature or a truncated payload is ignored, never misread.
        let mut bad = d.clone();
        bad[0] = 0;
        assert!(parse(&bad).is_none());
        assert!(parse(&d[..20]).is_none());
    }

    #[test]
    fn add_modify_hide_delete() {
        let mut list = Vec::new();
        let add = parse(&payload(NIM_ADD, 0x10, 1, NIF_MESSAGE | NIF_ICON | NIF_TIP, 0x8001, 5, "Discord", 0)).unwrap();
        assert!(apply(&mut list, &add, &fake_render));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].icon.as_deref(), Some("icon-5"));

        let tip = parse(&payload(NIM_MODIFY, 0x10, 1, NIF_TIP, 0, 0, "Discord - 3 unread", 0)).unwrap();
        assert!(apply(&mut list, &tip, &fake_render));
        assert_eq!(list[0].tip, "Discord - 3 unread");
        assert_eq!(list[0].icon.as_deref(), Some("icon-5"), "a tip change keeps the icon");

        let mut hide = parse(&payload(NIM_MODIFY, 0x10, 1, NIF_STATE, 0, 0, "", 0)).unwrap();
        hide.state = NIS_HIDDEN;
        hide.state_mask = NIS_HIDDEN;
        apply(&mut list, &hide, &fake_render);
        assert!(list[0].hidden);

        let ver = parse(&payload(NIM_SETVERSION, 0x10, 1, 0, 0, 0, "", 4)).unwrap();
        apply(&mut list, &ver, &fake_render);
        assert_eq!(list[0].version, 4);

        let del = parse(&payload(NIM_DELETE, 0x10, 1, 0, 0, 0, "", 0)).unwrap();
        assert!(apply(&mut list, &del, &fake_render));
        assert!(list.is_empty());
    }

    #[test]
    fn adopts_icons_added_before_cloudy_started() {
        let mut list = Vec::new();
        // A bare tip update for an unknown icon tells us nothing to show.
        let tip = parse(&payload(NIM_MODIFY, 0x20, 2, NIF_TIP, 0, 0, "Hi", 0)).unwrap();
        assert!(!apply(&mut list, &tip, &fake_render));
        // An icon update does.
        let icon = parse(&payload(NIM_MODIFY, 0x20, 2, NIF_ICON, 0, 9, "", 0)).unwrap();
        assert!(apply(&mut list, &icon, &fake_render));
        assert_eq!(list.len(), 1);
    }

    #[test]
    fn clicks_use_the_icons_message_format() {
        // v4: wParam = anchor x/y, lParam = message | id << 16.
        let (wp, lp) = callback_params(4, 3, 0x0202, (100, 1040));
        assert_eq!(wp, (1040 << 16) | 100);
        assert_eq!(lp, ((3 << 16) | 0x0202) as isize);
        // Older: wParam = id, lParam = message.
        assert_eq!(callback_params(0, 3, 0x0202, (100, 1040)), (3, 0x0202));
        assert_eq!(click_messages(Click::Right, 4).last(), Some(&0x007B));
        assert_eq!(click_messages(Click::Left, 0).len(), 2);
    }
}
