//! Genie minimise / restore for windows minimised and restored from the dock.
//!
//! Zero-flicker hand-off:
//! 1. capture the window (`PrintWindow`, full content) and remember it;
//! 2. a transparent click-through overlay paints that exact image in place;
//! 3. only then is the real window minimised, with Windows' own animation
//!    turned off for it, and the overlay warps the image into the dock icon.
//!
//! Restore plays the cached image in reverse and shows the real window at the
//! end. The overlay is a plain window painted by the core (crates/cloudy-stage),
//! one for each animation and gone with it.
//!
//! Title-bar minimise: a light poll of the left button (no hooks) hit-tests the
//! window under a fresh press. On its minimise button, the window is captured
//! and the overlay pre-painted over it ("hold"), with Windows' own animation
//! turned off. If the window minimises within a moment of the release, the
//! overlay pours it into its dock icon; otherwise everything is undone.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Wry};

const MAX_CACHED: usize = 8;
// Eight full-size snapshots can otherwise retain hundreds of MiB.
const CACHE_BYTES: usize = 32 * 1024 * 1024;

#[derive(Clone)]
struct Frame {
    hwnd: isize,
    width: u32,
    height: u32,
    /// 0xAARRGGBB, top-down.
    pixels: Arc<Vec<u32>>,
    /// Visible window bounds, physical screen px.
    rect: [i32; 4],
}

struct Play {
    seq: u64,
    frame: Frame,
    target: Target,
    restore: bool,
    /// Title-bar minimise: paint, then wait here for the real minimise.
    hold: Option<Arc<AtomicU8>>,
    /// The dock's edge: 0 bottom, 1 left, 2 right.
    side: u8,
    /// The monitor it stays on: left, top, right, bottom.
    screen: [i32; 4],
    scale: f64,
}

/// What a held animation is told.
const WAIT: u8 = 0;
const GO: u8 = 1;
const CANCEL: u8 = 2;

static SEQ: AtomicU64 = AtomicU64::new(0);
static CACHE: Mutex<Vec<Frame>> = Mutex::new(Vec::new());
/// Running animations and their windows. A newer one for the same window ends the older.
static PLAYING: Mutex<Vec<(u64, isize)>> = Mutex::new(Vec::new());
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

/// Is animation `seq` still the newest for its window?
fn playing(seq: u64) -> bool {
    PLAYING.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|p| p.0 == seq)
}

fn start(app: &AppHandle<Wry>, hwnd: isize, target: Target, restore: bool, hold: Option<Arc<AtomicU8>>) -> bool {
    let monitor = |x: f64, y: f64| app.monitor_from_point(x, y).ok().flatten();
    let Some(m) = monitor(target.x + target.w / 2.0, target.y + target.h / 2.0) else { return false };
    let Some(frame) = CACHE.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|f| f.hwnd == hwnd).cloned() else { return false };
    let r = frame.rect;
    // Only animate on the dock's own monitor; across screens, Windows' animation is used.
    if monitor((r[0] + r[2] / 2) as f64, (r[1] + r[3] / 2) as f64).is_none_or(|n| n.position() != m.position()) {
        return false;
    }
    let (p, s) = (*m.position(), *m.size());
    let side = match crate::settings::get(app, "dock.position").as_str() {
        "left" => 1,
        "right" => 2,
        _ => 0,
    };
    let seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let play = Play { seq, frame, target, restore, hold, side, screen: [p.x, p.y, p.x + s.width as i32, p.y + s.height as i32], scale: m.scale_factor() };
    {
        let mut all = PLAYING.lock().unwrap_or_else(|e| e.into_inner());
        all.retain(|p| p.1 != hwnd);
        all.push((seq, hwnd));
    }
    let made = std::thread::Builder::new().name("cloudy-genie".into()).spawn(move || {
        platform::play(&play);
        PLAYING.lock().unwrap_or_else(|e| e.into_inner()).retain(|p| p.0 != play.seq);
        super::apps::mark_dirty();
    });
    if made.is_err() {
        PLAYING.lock().unwrap_or_else(|e| e.into_inner()).retain(|p| p.0 != seq);
    }
    made.is_ok()
}

/// Minimise `hwnd` into the icon at `target` with the genie effect.
/// Returns false when the effect can't run (caller minimises normally).
pub fn minimize(app: &AppHandle<Wry>, hwnd: isize, target: Target) -> bool {
    let Some(frame) = platform::capture(hwnd) else { return false };
    remember(frame);
    start(app, hwnd, target, false, None)
}

/// Restore `hwnd` out of the icon. Returns false when there's no snapshot.
pub fn restore(app: &AppHandle<Wry>, hwnd: isize, target: Target) -> bool {
    has_snapshot(hwnd) && start(app, hwnd, target, true, None)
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
    let mut bytes: usize = cache.iter().map(|f| f.pixels.len() * 4).sum();
    while cache.len() > MAX_CACHED || bytes > limit {
        bytes -= cache.remove(0).pixels.len() * 4;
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
                if !enabled && on {
                    CACHE.lock().unwrap_or_else(|e| e.into_inner()).clear();
                }
                on = enabled;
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
    if !PLAYING.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
        return;
    }
    let Some(hwnd) = platform::min_button_at(x as i32, y as i32) else { return };
    let Some(id) = super::apps::app_for_hwnd(hwnd) else { return };
    let Some(target) = icon_near(app, &id, x, y) else { return };
    // Off first: the release may come any moment now.
    platform::transitions(hwnd, false);
    let hold = Arc::new(AtomicU8::new(WAIT));
    let armed = platform::capture(hwnd).is_some_and(|f| {
        remember(f);
        start(app, hwnd, target, false, Some(hold.clone()))
    });
    if !armed {
        platform::transitions(hwnd, true);
        return;
    }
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
    hold.store(if minimized { GO } else { CANCEL }, Ordering::SeqCst);
    if minimized {
        super::reveal(app);
        platform::transitions_later(hwnd);
    } else {
        platform::transitions(hwnd, true);
    }
}

/// Is (x, y) on the first of the three title-bar buttons in `all` (left, top, right, bottom)?
#[cfg_attr(not(windows), allow(dead_code))]
fn first_of_three(all: [i32; 4], x: i32, y: i32) -> bool {
    let [l, t, r, b] = all;
    x >= l && x < l + (r - l) / 3 && y >= t && y < b
}

#[cfg(windows)]
mod platform {
    use super::{playing, Frame, Play, CANCEL, WAIT};
    use cloudy_stage::genie::{wait_for_screen, Overlay, Pour};
    use std::sync::atomic::Ordering;
    use std::time::Duration;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_CAPTION_BUTTON_BOUNDS, DWMWA_EXTENDED_FRAME_BOUNDS, DWMWA_TRANSITIONS_FORCEDISABLED};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
    use windows::Win32::Foundation::{LPARAM, POINT, WPARAM};
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic, SendMessageTimeoutW, ShowWindow, SystemParametersInfoW, WindowFromPoint,
        GA_ROOT, GWL_STYLE, SMTO_ABORTIFHUNG, SMTO_BLOCK, SPI_GETCLIENTAREAANIMATION, SW_MINIMIZE, SW_RESTORE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
        WM_NCHITTEST, WS_MINIMIZEBOX,
    };

    const PW_RENDERFULLCONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);
    /// Largest side we keep; bigger windows are animated from a scaled image.
    const MAX_SIDE: i32 = 2048;

    /// Runs one animation to its end. However it goes, the window ends up where it was sent.
    pub fn play(play: &Play) {
        // SAFETY: affects this thread's windows only.
        unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        let hwnd = play.frame.hwnd;
        let mut overlay = open(play).inspect_err(|e| eprintln!("[cloudy] genie: {e}")).ok();
        if let Some(on) = &overlay {
            on.pump();
        }
        match (&play.hold, play.restore) {
            (Some(hold), _) => {
                // The real window is still there under this exact image; wait until it minimises.
                while hold.load(Ordering::SeqCst) == WAIT && playing(play.seq) {
                    if let Some(on) = &overlay {
                        on.pump();
                    }
                    std::thread::sleep(Duration::from_millis(4));
                }
                if hold.load(Ordering::SeqCst) == CANCEL {
                    return;
                }
            }
            (None, false) => minimize_instantly(hwnd),
            _ => {}
        }
        if let Some(on) = &mut overlay {
            let _ = on.play(play.restore, || playing(play.seq));
        }
        if play.restore && playing(play.seq) {
            restore_instantly(hwnd);
            crate::dock::apps::force_foreground(hwnd);
            crate::dock::apps::mark_dirty();
            // The overlay goes a beat after the real window is in place, so there's no gap.
            wait_composed();
        }
    }

    /// The overlay with its first picture on the screen.
    fn open(play: &Play) -> windows::core::Result<Overlay> {
        let (f, t) = (&play.frame, play.target);
        let pour = Pour { from: f.rect.map(|v| v as f32), to: [t.x, t.y, t.w, t.h].map(|v| v as f32), side: play.side, round: 8.0 * play.scale as f32 };
        let mut on = Overlay::new(f.pixels.clone(), (f.width as usize, f.height as usize), pour, play.screen)?;
        on.paint(if play.restore { 1.0 } else { 0.0 })?;
        // Two pictures: the first is on screen before the real window disappears.
        wait_for_screen();
        wait_for_screen();
        Ok(on)
    }

    /// `WM_NCHITTEST` answer for the minimise button.
    const HTMINBUTTON: usize = 8;
    const HTCAPTION: usize = 2;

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
            (ok.0 != 0 && (hit == HTMINBUTTON || hit == HTCAPTION && drawn_min_button(root, x, y))).then_some(root.0 as isize)
        }
    }

    /// Windows' own title bars answer the hit test with the buttons' old, narrower places.
    /// This asks where they are drawn. Apps with a title bar of their own have none here.
    unsafe fn drawn_min_button(h: HWND, x: i32, y: i32) -> bool {
        let (mut wr, mut all) = (RECT::default(), RECT::default());
        GetWindowLongPtrW(h, GWL_STYLE) as u32 & WS_MINIMIZEBOX.0 != 0
            && GetWindowRect(h, &mut wr).is_ok()
            && DwmGetWindowAttribute(h, DWMWA_CAPTION_BUTTON_BOUNDS, &mut all as *mut RECT as _, std::mem::size_of::<RECT>() as u32).is_ok()
            && super::first_of_three([all.left, all.top, all.right, all.bottom], x - wr.left, y - wr.top)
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
                let src = std::slice::from_raw_parts(bits as *const u32, (ww * wh) as usize);
                // Crop to the visible frame (drop the invisible resize borders).
                let (ox, oy) = ((fr.left - wr.left).clamp(0, ww), (fr.top - wr.top).clamp(0, wh));
                let (fw, fh) = ((fr.right - fr.left).min(ww - ox), (fr.bottom - fr.top).min(wh - oy));
                if fw > 0 && fh > 0 {
                    let step = ((fw.max(fh) + MAX_SIDE - 1) / MAX_SIDE).max(1);
                    let (tw, th) = (fw / step, fh / step);
                    let mut px = Vec::with_capacity((tw * th) as usize);
                    for y in 0..th {
                        let row = ((oy + y * step) * ww + ox) as usize;
                        px.extend((0..tw).map(|x| src[row + (x * step) as usize] | 0xff00_0000));
                    }
                    out = Some(Frame {
                        hwnd,
                        width: tw as u32,
                        height: th as u32,
                        pixels: px.into(),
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

    fn minimize_instantly(hwnd: isize) {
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
    fn wait_composed() {
        std::thread::sleep(std::time::Duration::from_millis(24));
        // SAFETY: no arguments; returns once the next composition pass is done.
        unsafe {
            let _ = windows::Win32::Graphics::Dwm::DwmFlush();
            let _ = windows::Win32::Graphics::Dwm::DwmFlush();
        }
    }

    fn restore_instantly(hwnd: isize) {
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
    use super::{Frame, Play};
    pub fn play(_: &Play) {}
    pub fn capture(_: isize) -> Option<Frame> {
        None
    }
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

    fn frame(hwnd: isize, pixels: usize) -> Frame {
        Frame { hwnd, width: 1, height: 1, pixels: vec![0; pixels].into(), rect: [0; 4] }
    }

    #[test]
    fn snapshots_are_bounded_by_bytes_and_count_and_replace_old_frames() {
        let mut cache = Vec::new();
        insert_snapshot(&mut cache, frame(1, 8), 40);
        insert_snapshot(&mut cache, frame(2, 6), 40);
        assert_eq!(cache.len(), 1);
        assert_eq!(cache[0].hwnd, 2);
        insert_snapshot(&mut cache, frame(2, 2), 40);
        assert_eq!(cache.len(), 1);
        for i in 3..20 {
            insert_snapshot(&mut cache, frame(i, 1), 40);
        }
        assert_eq!(cache.len(), MAX_CACHED);
        assert_eq!(cache.last().unwrap().hwnd, 19);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_the_minimise_button_counts() {
        let all = [563, 0, 709, 30];
        let on = |x, y| super::first_of_three(all, x, y);
        assert!(on(563, 5) && on(593, 20) && on(610, 29));
        assert!(!on(562, 5) && !on(612, 5) && !on(700, 5) && !on(593, 30));
        // An app that draws its own title bar.
        assert!(!super::first_of_three([1911, 0, 1911, 30], 1911, 5));
    }
}
