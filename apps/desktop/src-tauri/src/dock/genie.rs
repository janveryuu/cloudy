//! Genie minimise / restore for windows minimised and restored from the dock.
//!
//! Zero-flicker hand-off:
//! 1. capture the window (`PrintWindow`, full content) and remember it;
//! 2. a transparent click-through overlay paints that exact image in place;
//! 3. only then is the real window minimised, with Windows' own animation
//!    turned off for it, and the overlay warps the image into the dock icon.
//!
//! Restore plays the cached image in reverse and shows the real window at the
//! end.
//!
//! Title-bar minimise: a light poll of the left button (no hooks) hit-tests the
//! window under a fresh press. On its minimise button, the window is captured
//! and the overlay pre-painted over it ("hold"), with Windows' own animation
//! turned off. If the window minimises within a moment of the release, the
//! overlay pours it into its dock icon; otherwise everything is undone.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, Wry};

pub const LABEL: &str = "genie";
const MAX_CACHED: usize = 8;
// Eight full-size snapshots can otherwise retain hundreds of MiB.
const CACHE_BYTES: usize = 32 * 1024 * 1024;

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
    /// Title-bar minimise: paint, then wait for `go` (the real minimise).
    hold: bool,
    /// The overlay has painted its first frame.
    ready: bool,
    /// The real window minimised; animate as soon as the overlay is ready.
    go: bool,
}

static SEQ: AtomicU64 = AtomicU64::new(0);
static CACHE: Mutex<Vec<Frame>> = Mutex::new(Vec::new());
static CURRENT: Mutex<Option<Play>> = Mutex::new(None);
/// Each dock window's icon rects (dock app id, physical screen rect).
type IconRects = HashMap<String, Vec<(String, Target)>>;
static ICON_RECTS: Mutex<Option<IconRects>> = Mutex::new(None);
static WATCHING: AtomicBool = AtomicBool::new(false);
static SAVING_POWER: AtomicBool = AtomicBool::new(false);

pub fn set_power_saver(active: bool) {
    SAVING_POWER.store(active, Ordering::Relaxed);
}

/// The persistent pet webview also observes battery and hardware changes.
#[tauri::command]
pub fn power_saver_changed(window: tauri::Window, active: bool) {
    if window.label() == crate::pet_window::PET_LABEL {
        set_power_saver(active);
    }
}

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
    hold: bool,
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
    super::apply_page_capture_policy(&w);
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

fn start(app: &AppHandle<Wry>, hwnd: isize, target: Target, restore: bool, hold: bool) -> bool {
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
    *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = Some(Play { seq, hwnd, restore, hold, ready: false, go: false });
    let ev = PlayEvent {
        seq,
        restore,
        width,
        height,
        from: to_css([rect[0] as f64, rect[1] as f64, rect[2] as f64, rect[3] as f64], origin, scale),
        to: to_css([target.x, target.y, target.w, target.h], origin, scale),
        hold,
    };
    let _ = w.show();
    let _ = app.emit_to(LABEL, "genie://play", ev);
    if !hold {
        safety_net(app, seq);
    }
    true
}

/// If the overlay never answers, don't leave the window stuck.
fn safety_net(app: &AppHandle<Wry>, seq: u64) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        let stale = CURRENT.lock().ok().and_then(|c| c.as_ref().map(|p| p.seq == seq)).unwrap_or(false);
        if stale {
            finish(&app, seq, true);
        }
    });
}

/// Minimise `hwnd` into the icon at `target` with the genie effect.
/// Returns false when the effect can't run (caller minimises normally).
pub fn minimize(app: &AppHandle<Wry>, hwnd: isize, target: Target) -> bool {
    let Some(frame) = platform::capture(hwnd) else { return false };
    remember(frame);
    start(app, hwnd, target, false, false)
}

/// Restore `hwnd` out of the icon. Returns false when there's no snapshot.
pub fn restore(app: &AppHandle<Wry>, hwnd: isize, target: Target) -> bool {
    has_snapshot(hwnd) && start(app, hwnd, target, true, false)
}

/// Overlay painted the first frame: now it's safe to hide the real window.
#[tauri::command]
pub fn genie_ready(app: AppHandle, seq: u64) {
    let cur = {
        let mut c = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
        c.as_mut().filter(|p| p.seq == seq).map(|p| {
            p.ready = true;
            (p.hwnd, p.restore, p.hold, p.go)
        })
    };
    match cur {
        Some((hwnd, false, false, _)) => platform::minimize_instantly(hwnd),
        // Title bar: the window already went while the overlay was loading.
        Some((_, _, true, true)) => go_now(&app, seq),
        _ => {}
    }
}

fn go_now(app: &AppHandle<Wry>, seq: u64) {
    super::reveal(app);
    let _ = app.emit_to(LABEL, "genie://go", seq);
    safety_net(app, seq);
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
    } else if play.hold {
        platform::transitions_later(play.hwnd);
    } else if timed_out {
        platform::minimize_instantly(play.hwnd);
    }
    super::apps::mark_dirty();
    // Hide the overlay a beat after the real window is in place, so there's no gap.
    if let Some(w) = app.get_webview_window(LABEL) {
        std::thread::spawn(move || {
            if play.restore {
                // Wait until the restored window has actually been composed on screen.
                platform::wait_composed();
            }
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

fn remember(frame: Frame) {
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    insert_snapshot(&mut cache, frame, CACHE_BYTES);
}

fn insert_snapshot(cache: &mut Vec<Frame>, frame: Frame, limit: usize) {
    cache.retain(|f| f.hwnd != frame.hwnd);
    cache.push(frame);
    let mut bytes: usize = cache.iter().map(|f| f.pixels.len()).sum();
    while cache.len() > MAX_CACHED || bytes > limit {
        bytes -= cache.remove(0).pixels.len();
    }
}

// ------------------------------------------------------------------ title-bar minimise

/// A dock window reports where its icons are (CSS px, relative to the window,
/// as if the dock were showing).
#[tauri::command]
pub fn dock_icon_rects(window: tauri::WebviewWindow, rects: Vec<(String, [f64; 4])>) {
    set_icon_rects(&crate::pet_window::Companion::Page(window), rects);
}

/// The same for a dock drawn either way.
pub fn set_icon_rects(window: &crate::pet_window::Companion<Wry>, rects: Vec<(String, [f64; 4])>) {
    let Some(((left, top, ..), s)) = window.rect().zip(window.scale()) else { return };
    let list = rects
        .into_iter()
        .take(64)
        .filter(|(_, r)| r.iter().all(|v| v.is_finite()) && r[2] > 0.0 && r[3] > 0.0)
        .map(|(id, r)| (id, Target { x: left as f64 + r[0] * s, y: top as f64 + r[1] * s, w: r[2] * s, h: r[3] * s }))
        .collect();
    let mut all = ICON_RECTS.lock().unwrap_or_else(|e| e.into_inner());
    all.get_or_insert_with(HashMap::new).insert(window.label().to_owned(), list);
}

/// Drop rects of dock windows that closed.
pub fn forget_rects(label: &str) {
    if let Ok(mut all) = ICON_RECTS.lock() {
        if let Some(m) = all.as_mut() {
            m.remove(label);
        }
    }
}

/// The icon for `id` on the dock that shares a monitor with point (x, y).
fn icon_near(app: &AppHandle<Wry>, id: &str, x: f64, y: f64) -> Option<Target> {
    let mon = app.monitor_from_point(x, y).ok().flatten()?;
    let (mp, ms) = (*mon.position(), *mon.size());
    let inside = |t: &Target| {
        let (cx, cy) = (t.x + t.w / 2.0, t.y + t.h / 2.0);
        cx >= mp.x as f64 && cx < (mp.x + ms.width as i32) as f64 && cy >= mp.y as f64 && cy < (mp.y + ms.height as i32) as f64
    };
    let all = ICON_RECTS.lock().ok()?;
    all.as_ref()?.values().flatten().find(|(i, t)| i == id && inside(t)).map(|(_, t)| *t)
}

/// Start the title-bar watcher (once). It idles cheaply while the dock or
/// the genie setting is off.
pub fn watch(app: &AppHandle<Wry>) {
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("cloudy-genie-watch".into()).spawn(move || {
        let mut was_down = true;
        let mut on = false;
        let mut checked: Option<Instant> = None;
        loop {
            if checked.is_none_or(|c| c.elapsed() >= Duration::from_secs(1)) {
                checked = Some(Instant::now());
                let enabled = super::enabled() && !SAVING_POWER.load(Ordering::Relaxed)
                    && crate::settings::get(&app, "dock.genie") != "0" && platform::animations_on();
                if enabled && !on {
                    // Warm before the first minimise so its play event isn't lost.
                    on = ensure(&app).is_ok();
                } else if !enabled && on && CURRENT.lock().is_ok_and(|p| p.is_none()) {
                    if let Some(w) = app.get_webview_window(LABEL) {
                        let _ = w.destroy();
                    }
                    if let Ok(mut cache) = CACHE.lock() {
                        cache.clear();
                    }
                    on = false;
                }
            }
            if !on {
                was_down = true;
                std::thread::sleep(Duration::from_millis(250));
                continue;
            }
            std::thread::sleep(Duration::from_millis(12));
            let down = super::apps::button_held();
            if down && !was_down {
                if let Some((x, y)) = super::apps::cursor() {
                    on_press(&app, x, y);
                }
                // That press was followed to its end; wait for a fresh one.
                was_down = super::apps::button_held();
                continue;
            }
            was_down = down;
        }
    });
}

fn on_press(app: &AppHandle<Wry>, x: f64, y: f64) {
    if CURRENT.lock().map(|c| c.is_some()).unwrap_or(true) {
        return;
    }
    let Some(hwnd) = platform::min_button_at(x as i32, y as i32) else { return };
    let Some(id) = super::apps::app_for_hwnd(hwnd) else { return };
    let Some(target) = icon_near(app, &id, x, y) else { return };
    // Off first: the release may come any moment now.
    platform::transitions(hwnd, false);
    let armed = platform::capture(hwnd).is_some_and(|f| {
        remember(f);
        start(app, hwnd, target, false, true)
    });
    if !armed {
        platform::transitions(hwnd, true);
        return;
    }
    let seq = SEQ.load(Ordering::SeqCst);
    let pressed = Instant::now();
    while super::apps::button_held() && pressed.elapsed() < Duration::from_secs(8) {
        if platform::is_minimized(hwnd) {
            break;
        }
        std::thread::sleep(Duration::from_millis(8));
    }
    let released = Instant::now();
    let mut minimized = false;
    while released.elapsed() < Duration::from_millis(300) {
        if platform::is_minimized(hwnd) {
            minimized = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(6));
    }
    if minimized {
        let ready = {
            let mut c = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
            c.as_mut().filter(|p| p.seq == seq).map(|p| {
                p.go = true;
                p.ready
            })
        };
        if ready == Some(true) {
            go_now(app, seq);
        }
    } else {
        cancel(app, seq);
        platform::transitions(hwnd, true);
    }
}

fn cancel(app: &AppHandle<Wry>, seq: u64) {
    {
        let mut cur = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
        if cur.as_ref().map(|p| p.seq) != Some(seq) {
            return;
        }
        *cur = None;
    }
    let _ = app.emit_to(LABEL, "genie://cancel", seq);
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.hide();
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
    use windows::Win32::Foundation::{LPARAM, POINT, WPARAM};
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetWindowRect, GetWindowThreadProcessId, IsIconic, SendMessageTimeoutW, ShowWindow, SystemParametersInfoW, WindowFromPoint,
        GA_ROOT, SMTO_ABORTIFHUNG, SMTO_BLOCK, SPI_GETCLIENTAREAANIMATION, SW_MINIMIZE, SW_RESTORE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
        WM_NCHITTEST,
    };

    const PW_RENDERFULLCONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);
    /// Largest side we keep; bigger windows are animated from a scaled image.
    const MAX_SIDE: i32 = 2048;

    /// `WM_NCHITTEST` answer for the minimise button.
    const HTMINBUTTON: usize = 8;

    fn set_transitions(h: HWND, enabled: bool) {
        let v = BOOL(if enabled { 0 } else { 1 });
        // SAFETY: documented attribute on a top-level window; size matches BOOL.
        unsafe {
            let _ = DwmSetWindowAttribute(h, DWMWA_TRANSITIONS_FORCEDISABLED, &v as *const BOOL as _, 4);
        }
    }

    pub fn transitions(hwnd: isize, enabled: bool) {
        set_transitions(HWND(hwnd as *mut _), enabled);
    }

    /// Give Windows its animation back once the minimise has settled.
    pub fn transitions_later(hwnd: isize) {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(700));
            set_transitions(HWND(hwnd as *mut _), true);
        });
    }

    pub fn is_minimized(hwnd: isize) -> bool {
        // SAFETY: read-only query; a stale handle just reads false.
        unsafe { IsIconic(HWND(hwnd as *mut _)).as_bool() }
    }

    /// Windows' "Animation effects" setting.
    pub fn animations_on() -> bool {
        let mut on = BOOL(1);
        // SAFETY: writes one BOOL.
        unsafe {
            let _ = SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some(&mut on as *mut BOOL as _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
        }
        on.as_bool()
    }

    /// The top-level window (of another app) whose minimise button is at (x, y).
    pub fn min_button_at(x: i32, y: i32) -> Option<isize> {
        // SAFETY: plain window queries; the hit-test is sent with a short timeout
        // and gives up on hung windows.
        unsafe {
            let child = WindowFromPoint(POINT { x, y });
            if child.is_invalid() {
                return None;
            }
            let root = GetAncestor(child, GA_ROOT);
            if root.is_invalid() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(root, Some(&mut pid));
            if pid == 0 || pid == GetCurrentProcessId() {
                return None;
            }
            let lp = LPARAM((((y as i16 as u16 as u32) << 16) | (x as i16 as u16 as u32)) as isize);
            let mut hit = 0usize;
            let ok = SendMessageTimeoutW(root, WM_NCHITTEST, WPARAM(0), lp, SMTO_ABORTIFHUNG | SMTO_BLOCK, 40, Some(&mut hit));
            (ok.0 != 0 && hit == HTMINBUTTON).then_some(root.0 as isize)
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
            if ww <= 0 || wh <= 0 || ww > 8192 || wh > 8192 || ww * wh > 16 * 1024 * 1024 {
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
        set_transitions(h, false);
        // SAFETY: plain window command.
        unsafe {
            let _ = ShowWindow(h, SW_MINIMIZE);
        }
        // Give Windows its own animation back afterwards (title-bar use etc.).
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(700));
            set_transitions(HWND(hwnd as *mut _), true);
        });
    }

    /// Block until DWM has presented a couple of frames (the restored window's first paint).
    pub fn wait_composed() {
        std::thread::sleep(std::time::Duration::from_millis(24));
        // SAFETY: no arguments; returns once the next composition pass is done.
        unsafe {
            let _ = windows::Win32::Graphics::Dwm::DwmFlush();
            let _ = windows::Win32::Graphics::Dwm::DwmFlush();
        }
    }

    pub fn restore_instantly(hwnd: isize) {
        let h = HWND(hwnd as *mut _);
        set_transitions(h, false);
        // SAFETY: plain window command.
        unsafe {
            let _ = ShowWindow(h, SW_RESTORE);
        }
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(700));
            set_transitions(HWND(hwnd as *mut _), true);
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
    pub fn wait_composed() {}
    pub fn transitions(_: isize, _: bool) {}
    pub fn transitions_later(_: isize) {}
    pub fn is_minimized(_: isize) -> bool {
        false
    }
    pub fn animations_on() -> bool {
        false
    }
    pub fn min_button_at(_: i32, _: i32) -> Option<isize> {
        None
    }
}

#[cfg(test)]
mod cache_tests {
    use super::*;

    fn frame(hwnd: isize, bytes: usize) -> Frame {
        Frame { hwnd, width: 1, height: 1, pixels: vec![0; bytes], rect: [0; 4] }
    }

    #[test]
    fn snapshots_are_bounded_by_bytes_and_count_and_replace_old_frames() {
        let mut cache = Vec::new();
        insert_snapshot(&mut cache, frame(1, 8), 10);
        insert_snapshot(&mut cache, frame(2, 6), 10);
        assert_eq!(cache.len(), 1);
        assert_eq!(cache[0].hwnd, 2);
        insert_snapshot(&mut cache, frame(2, 2), 10);
        assert_eq!(cache.len(), 1);
        for i in 3..20 {
            insert_snapshot(&mut cache, frame(i, 1), 10);
        }
        assert_eq!(cache.len(), MAX_CACHED);
        assert_eq!(cache.last().unwrap().hwnd, 19);
    }
}
