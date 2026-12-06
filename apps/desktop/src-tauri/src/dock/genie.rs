//! Genie minimise / restore for windows minimised and restored from the dock.
//!
//! Zero-flicker hand-off:
//! 1. capture the window (`PrintWindow`, full content) and remember it;
//! 2. a transparent click-through overlay paints that exact image in place;
//! 3. only then is the real window minimised, with Windows' own animation
//!    turned off for it, and the overlay warps the image into the dock icon.
//!
//! Restore plays the cached image in reverse and shows the real window at the
//! end. Windows minimised from their title bar restore normally (there is no
//! image of them to animate).

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, Wry};

pub const LABEL: &str = "genie";
const MAX_CACHED: usize = 8;

struct Frame {
    hwnd: isize,
    width: u32,
    height: u32,
    /// BGRA, top-down.
    pixels: Vec<u8>,
    /// Visible window bounds, physical screen px.
    rect: [i32; 4],
}

struct Play {
    seq: u64,
    hwnd: isize,
    restore: bool,
}

static SEQ: AtomicU64 = AtomicU64::new(0);
static CACHE: Mutex<Vec<Frame>> = Mutex::new(Vec::new());
static CURRENT: Mutex<Option<Play>> = Mutex::new(None);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlayEvent {
    seq: u64,
    restore: bool,
    width: u32,
    height: u32,
    /// Source (window) and target (icon) rects in overlay CSS px: x, y, w, h.
    from: [f64; 4],
    to: [f64; 4],
}

/// Icon rectangle in physical screen px.
#[derive(Clone, Copy, Debug)]
pub struct Target {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

pub fn has_snapshot(hwnd: isize) -> bool {
    CACHE.lock().map(|c| c.iter().any(|f| f.hwnd == hwnd)).unwrap_or(false)
}

fn ensure(app: &AppHandle<Wry>) -> Result<tauri::WebviewWindow, String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    let w = super::dock_webview(app, LABEL, WebviewUrl::App("index.html?window=genie".into()))
        .title("Cloudy genie")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .focusable(false)
        .visible(false)
        .inner_size(100.0, 100.0)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = w.set_ignore_cursor_events(true);
    super::apply_capture_policy(&w);
    Ok(w)
}

/// Cover the monitor that holds the dock icon; returns (origin, scale).
fn cover_monitor(app: &AppHandle<Wry>, w: &tauri::WebviewWindow, t: Target) -> Option<((i32, i32), f64)> {
    let m = app.monitor_from_point(t.x + t.w / 2.0, t.y + t.h / 2.0).ok().flatten()?;
    let (p, s) = (*m.position(), *m.size());
    let _ = w.set_size(PhysicalSize::new(s.width, s.height));
    let _ = w.set_position(PhysicalPosition::new(p.x, p.y));
    Some(((p.x, p.y), m.scale_factor()))
}

fn to_css(r: [f64; 4], origin: (i32, i32), scale: f64) -> [f64; 4] {
    [(r[0] - origin.0 as f64) / scale, (r[1] - origin.1 as f64) / scale, r[2] / scale, r[3] / scale]
}

fn start(app: &AppHandle<Wry>, hwnd: isize, target: Target, restore: bool) -> bool {
    let Ok(w) = ensure(app) else { return false };
    let Some((origin, scale)) = cover_monitor(app, &w, target) else { return false };
    let (width, height, rect) = {
        let cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        let Some(f) = cache.iter().find(|f| f.hwnd == hwnd) else { return false };
        (f.width, f.height, f.rect)
    };
    // Only animate on the dock's own monitor; across screens, Windows' animation is used.
    let centre = ((rect[0] + rect[2] / 2) as f64, (rect[1] + rect[3] / 2) as f64);
    let same = app
        .monitor_from_point(centre.0, centre.1)
        .ok()
        .flatten()
        .is_some_and(|m| m.position().x == origin.0 && m.position().y == origin.1);
    if !same {
        return false;
    }
    let seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = Some(Play { seq, hwnd, restore });
    let ev = PlayEvent {
        seq,
        restore,
        width,
        height,
        from: to_css([rect[0] as f64, rect[1] as f64, rect[2] as f64, rect[3] as f64], origin, scale),
        to: to_css([target.x, target.y, target.w, target.h], origin, scale),
    };
    let _ = w.show();
    let _ = app.emit_to(LABEL, "genie://play", ev);
    // Safety net: if the overlay never answers, don't leave the window stuck.
    let app2 = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        let stale = CURRENT.lock().ok().and_then(|c| c.as_ref().map(|p| p.seq == seq)).unwrap_or(false);
        if stale {
            finish(&app2, seq, true);
        }
    });
    true
}

/// Minimise `hwnd` into the icon at `target` with the genie effect.
/// Returns false when the effect can't run (caller minimises normally).
pub fn minimize(app: &AppHandle<Wry>, hwnd: isize, target: Target) -> bool {
    let Some(frame) = platform::capture(hwnd) else { return false };
    {
        let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        cache.retain(|f| f.hwnd != hwnd);
        cache.push(frame);
        if cache.len() > MAX_CACHED {
            cache.remove(0);
        }
    }
    start(app, hwnd, target, false)
}

/// Restore `hwnd` out of the icon. Returns false when there's no snapshot.
pub fn restore(app: &AppHandle<Wry>, hwnd: isize, target: Target) -> bool {
    has_snapshot(hwnd) && start(app, hwnd, target, true)
}

/// Overlay painted the first frame: now it's safe to hide the real window.
#[tauri::command]
pub fn genie_ready(seq: u64) {
    let cur = CURRENT.lock().ok().and_then(|c| c.as_ref().map(|p| (p.seq, p.hwnd, p.restore)));
    if let Some((s, hwnd, restore)) = cur {
        if s == seq && !restore {
            platform::minimize_instantly(hwnd);
        }
    }
}

/// Animation finished.
#[tauri::command]
pub fn genie_done(app: AppHandle, seq: u64) {
    finish(&app, seq, false);
}

fn finish(app: &AppHandle<Wry>, seq: u64, timed_out: bool) {
    let play = {
        let mut cur = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
        if cur.as_ref().map(|p| p.seq) != Some(seq) {
            return;
        }
        cur.take()
    };
    let Some(play) = play else { return };
    if play.restore {
        platform::restore_instantly(play.hwnd);
        super::apps::force_foreground(play.hwnd);
    } else if timed_out {
        platform::minimize_instantly(play.hwnd);
    }
    super::apps::mark_dirty();
    // Hide the overlay a beat after the real window is in place, so there's no gap.
    if let Some(w) = app.get_webview_window(LABEL) {
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(if play.restore { 40 } else { 0 }));
            let _ = w.hide();
        });
    }
}

/// The frame for the current animation (BGRA bytes, binary IPC).
#[tauri::command]
pub fn genie_frame(seq: u64) -> Result<Response, String> {
    let hwnd = CURRENT
        .lock()
        .ok()
        .and_then(|c| c.as_ref().filter(|p| p.seq == seq).map(|p| p.hwnd))
        .ok_or("No animation.")?;
    let cache = CACHE.lock().map_err(|e| e.to_string())?;
    let f = cache.iter().find(|f| f.hwnd == hwnd).ok_or("No frame.")?;
    Ok(Response::new(f.pixels.clone()))
}

/// Forget snapshots of windows that closed.
pub fn prune(alive: &[isize]) {
    if let Ok(mut c) = CACHE.lock() {
        c.retain(|f| alive.contains(&f.hwnd));
    }
}

#[cfg(windows)]
mod platform {
    use super::Frame;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS, DWMWA_TRANSITIONS_FORCEDISABLED};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowRect, IsIconic, ShowWindow, SW_MINIMIZE, SW_RESTORE};

    const PW_RENDERFULLCONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);
    /// Largest side we keep; bigger windows are animated from a scaled image.
    const MAX_SIDE: i32 = 2560;

    fn transitions(h: HWND, enabled: bool) {
        let v = BOOL(if enabled { 0 } else { 1 });
        // SAFETY: documented attribute on a top-level window; size matches BOOL.
        unsafe {
            let _ = DwmSetWindowAttribute(h, DWMWA_TRANSITIONS_FORCEDISABLED, &v as *const BOOL as _, 4);
        }
    }

    pub fn capture(hwnd: isize) -> Option<Frame> {
        let h = HWND(hwnd as *mut _);
        // SAFETY: GDI objects are released on every path; buffers sized from the rects.
        unsafe {
            if IsIconic(h).as_bool() {
                return None;
            }
            let mut wr = RECT::default();
            GetWindowRect(h, &mut wr).ok()?;
            let mut fr = RECT::default();
            if DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, &mut fr as *mut RECT as _, std::mem::size_of::<RECT>() as u32).is_err() {
                fr = wr;
            }
            let (ww, wh) = (wr.right - wr.left, wr.bottom - wr.top);
            if ww <= 0 || wh <= 0 || ww > 8192 || wh > 8192 {
                return None;
            }
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: ww,
                    biHeight: -wh,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            let bmp = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0);
            let Ok(bmp) = bmp else {
                let _ = DeleteDC(dc);
                ReleaseDC(None, screen);
                return None;
            };
            let old = SelectObject(dc, HGDIOBJ(bmp.0));
            let ok = PrintWindow(h, dc, PW_RENDERFULLCONTENT).as_bool();
            let mut out = None;
            if ok && !bits.is_null() {
                let src = std::slice::from_raw_parts(bits as *const u8, (ww * wh * 4) as usize);
                // Crop to the visible frame (drop the invisible resize borders).
                let (ox, oy) = ((fr.left - wr.left).clamp(0, ww), (fr.top - wr.top).clamp(0, wh));
                let (fw, fh) = ((fr.right - fr.left).min(ww - ox), (fr.bottom - fr.top).min(wh - oy));
                if fw > 0 && fh > 0 {
                    let step = ((fw.max(fh) + MAX_SIDE - 1) / MAX_SIDE).max(1);
                    let (tw, th) = (fw / step, fh / step);
                    let mut px = vec![0u8; (tw * th * 4) as usize];
                    for y in 0..th {
                        for x in 0..tw {
                            let s = (((oy + y * step) * ww + ox + x * step) * 4) as usize;
                            let d = ((y * tw + x) * 4) as usize;
                            px[d..d + 3].copy_from_slice(&src[s..s + 3]);
                            px[d + 3] = 255;
                        }
                    }
                    out = Some(Frame {
                        hwnd,
                        width: tw as u32,
                        height: th as u32,
                        pixels: px,
                        rect: [fr.left, fr.top, fr.right - fr.left, fr.bottom - fr.top],
                    });
                }
            }
            SelectObject(dc, old);
            let _ = DeleteObject(HGDIOBJ(bmp.0));
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
            out
        }
    }

    pub fn minimize_instantly(hwnd: isize) {
        let h = HWND(hwnd as *mut _);
        transitions(h, false);
        // SAFETY: plain window command.
        unsafe {
            let _ = ShowWindow(h, SW_MINIMIZE);
        }
        // Give Windows its own animation back afterwards (title-bar use etc.).
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(700));
            transitions(HWND(hwnd as *mut _), true);
        });
    }

    pub fn restore_instantly(hwnd: isize) {
        let h = HWND(hwnd as *mut _);
        transitions(h, false);
        // SAFETY: plain window command.
        unsafe {
            let _ = ShowWindow(h, SW_RESTORE);
        }
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(700));
            transitions(HWND(hwnd as *mut _), true);
        });
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Frame;
    pub fn capture(_: isize) -> Option<Frame> {
        None
    }
    pub fn minimize_instantly(_: isize) {}
    pub fn restore_instantly(_: isize) {}
}
