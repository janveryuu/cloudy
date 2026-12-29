//! Overlay windows (pet, island): placement and pixel-accurate click-through.
//! Each window stays transparent to the mouse except inside the hitboxes its
//! UI reports in window-relative CSS pixels.

use std::collections::HashMap;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, Runtime, WebviewWindow};

pub const PET_LABEL: &str = "pet";

/// Hitbox in CSS pixels relative to the window's top-left corner.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Hitbox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Interactive regions per overlay window (pet body, open cards, island shape).
#[derive(Default)]
pub struct OverlayState {
    pub hitboxes: Mutex<HashMap<String, Vec<Hitbox>>>,
}

/// Overlay windows that are click-through outside their hitboxes.
pub const OVERLAYS: [&str; 2] = [PET_LABEL, "island"];

/// Fixed overlays plus one dock window per monitor and the floating player.
fn is_overlay(label: &str) -> bool {
    OVERLAYS.contains(&label) || crate::dock::is_dock_label(label) || label == "miniplayer" || label == crate::pet_cards::LABEL
}

/// Overlays that get `overlay://press` (to close their menus on outside clicks).
fn wants_press(label: &str) -> bool {
    crate::dock::is_dock_label(label) || label == "miniplayer"
}

/// Cursor position relative to an overlay window, in CSS pixels.
#[derive(Clone, Serialize)]
struct CursorEvent {
    x: f64,
    y: f64,
    inside: bool,
    /// The left button is held (the island notices files dragged toward it).
    down: bool,
}

impl Hitbox {
    /// CSS pixels from a point to this box; 0 inside it.
    fn distance(&self, x: f64, y: f64) -> f64 {
        let dx = (self.x - x).max(x - (self.x + self.width)).max(0.0);
        let dy = (self.y - y).max(y - (self.y + self.height)).max(0.0);
        dx.hypot(dy)
    }
}

/// Where the cursor is, as far as one overlay window cares.
struct Reach {
    /// Distance to the nearest visible part, if the window shows any.
    part: Option<f64>,
    /// Within 160 px of the (mostly transparent) window.
    near: bool,
    /// On a screen edge that brings a hidden dock back.
    edge: bool,
    down: bool,
    pet: bool,
}

/// Shortest time between cursor updates for a window, or None when it needs
/// none. Every update wakes a web page, so only what's drawn at the cursor
/// (hover, pats, dock magnification, the edge reveal) gets the full rate. The
/// windows are far bigger than what they show, so their own size says little.
fn cursor_every(r: &Reach) -> Option<Duration> {
    const BESIDE: f64 = 48.0;
    let ms = if r.edge || r.part.is_some_and(|d| d <= BESIDE) {
        0
    } else if r.near && r.down {
        // A file on its way to the shelf.
        33
    } else if r.near || r.pet {
        // Closing timers, and the pet's eyes from anywhere on screen.
        100
    } else {
        return None;
    };
    Some(Duration::from_millis(ms))
}

#[tauri::command(async)]
pub fn set_hitboxes(window: tauri::Window, state: tauri::State<'_, OverlayState>, hitboxes: Vec<Hitbox>) {
    if let Ok(mut guard) = state.hitboxes.lock() {
        guard.insert(window.label().to_owned(), hitboxes.into_iter().take(16).collect());
    }
}

/// A companion's window, however it is drawn: by the core itself, or by a page.
pub enum Companion<R: Runtime> {
    #[cfg(windows)]
    Native(std::sync::Arc<crate::native::Handle>),
    Page(WebviewWindow<R>),
}

/// The pet on this desktop, if it is up.
pub fn pet<R: Runtime>(app: &AppHandle<R>) -> Option<Companion<R>> {
    companion(app, PET_LABEL)
}

/// The native window with this label, else the page.
pub fn companion<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<Companion<R>> {
    #[cfg(windows)]
    if let Some(h) = crate::native::handle(label) {
        return Some(Companion::Native(h));
    }
    app.get_webview_window(label).map(Companion::Page)
}

impl<R: Runtime> Companion<R> {
    /// x, y, width, height in physical pixels.
    pub fn rect(&self) -> Option<(i32, i32, u32, u32)> {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => native::window_rect(h.hwnd),
            Companion::Page(w) => {
                let (p, s) = (w.outer_position().ok()?, w.outer_size().ok()?);
                Some((p.x, p.y, s.width, s.height))
            }
        }
    }

    pub fn label(&self) -> &str {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => &h.label,
            Companion::Page(w) => w.label(),
        }
    }

    /// Physical pixels per window unit.
    pub fn scale(&self) -> Option<f64> {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => native::of(h.hwnd).map(|g| g.scale),
            Companion::Page(w) => w.scale_factor().ok(),
        }
    }

    pub fn hwnd(&self) -> Option<isize> {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => Some(h.hwnd),
            #[cfg(windows)]
            Companion::Page(w) => w.hwnd().ok().map(|h| h.0 as isize),
            #[cfg(not(windows))]
            Companion::Page(_) => None,
        }
    }

    pub fn is_visible(&self) -> bool {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => native::shown(h.hwnd),
            Companion::Page(w) => w.is_visible().unwrap_or(true),
        }
    }

    pub fn show(&self, on: bool) {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => h.show(on),
            Companion::Page(w) => {
                let _ = if on { w.show() } else { w.hide() };
            }
        }
    }

    pub fn move_to(&self, x: i32, y: i32) {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => move_hwnd(h.hwnd, x, y),
            Companion::Page(w) => move_window(w, x, y),
        }
    }

    pub fn send<S: Serialize + Clone>(&self, event: &str, payload: S) {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => h.send(event, &payload),
            Companion::Page(w) => {
                let _ = w.emit_to(EventTarget::webview_window(w.label()), event, payload);
            }
        }
    }

    // ----------------------------------------------- the click-through loop

    fn geometry(&self, label: &str, handles: &mut native::Handles) -> Option<native::Geometry> {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => native::of(h.hwnd),
            Companion::Page(w) => native::geometry(w, label, handles),
        }
    }

    fn click_through(&self, on: bool) -> bool {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => native::set_click_through(h.hwnd, on),
            Companion::Page(w) => w.set_ignore_cursor_events(on).is_ok(),
        }
    }

    fn cursor(&self, e: CursorEvent) {
        match self {
            #[cfg(windows)]
            Companion::Native(h) => h.send_own("overlay://cursor", &e),
            Companion::Page(_) => self.send("overlay://cursor", e),
        }
    }
}

/// Width and height of a window in pixels, while it exists.
#[cfg(windows)]
pub fn window_size(hwnd: isize) -> Option<(i32, i32)> {
    native::window_rect(hwnd).map(|(_, _, w, h)| (w as i32, h as i32))
}

/// Top-left corner of a window on screen, in pixels.
#[cfg(windows)]
pub fn window_corner(hwnd: isize) -> Option<(i32, i32)> {
    native::window_rect(hwnd).map(|(x, y, ..)| (x, y))
}

/// Place the pet just above the taskbar, near the right edge of the primary monitor.
pub fn place<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let (Some(pet), Some(monitor)) = (pet(app), app.primary_monitor()?) else {
        return Ok(());
    };
    let area = monitor.work_area();
    let Some((.., width, height)) = pet.rect() else { return Ok(()) };
    let scale = monitor.scale_factor();
    let margin = (24.0 * scale) as i32;
    let mut floor = area.position.y + area.size.height as i32;
    // Third-party docks float over the work area without reserving space.
    // Perch on top of the highest always-on-top bar hugging the bottom edge.
    let mon_bottom = monitor.position().y + monitor.size().height as i32;
    // Docks often include an invisible magnify area above the bar, so never
    // lift more than ~120 px above the screen edge.
    let band = monitor.size().height as i32 / 2;
    let max_lift = (120.0 * scale) as i32;
    if let Some(dock_top) = bottom_dock_top(monitor.position().x, mon_bottom, monitor.size().width as i32, band) {
        floor = floor.min(dock_top.max(mon_bottom - max_lift));
    } else if area.size.height >= monitor.size().height {
        // Auto-hidden taskbar: keep clear of where it pops up.
        floor -= (56.0 * scale) as i32;
    }
    let x = area.position.x + area.size.width as i32 - width as i32 - margin;
    pet.move_to(x, floor - height as i32);
    Ok(())
}

/// Poll the cursor and flip click-through per overlay window when it enters
/// or leaves that window's hitboxes. Also forwards cursor movement so pets
/// can follow it even while their window ignores mouse events.
///
/// Window geometry comes straight from Win32 (`native::geometry`), never from
/// Tauri getters: those wait on the UI thread, so a busy UI thread used to
/// stall this loop and leave the pet unclickable. Click-through is checked
/// against the window's real style every tick, so it heals itself if anything
/// else (a focus change, a style reset) flips it.
pub fn spawn_click_through_loop<R: Runtime>(app: AppHandle<R>) {
    thread::spawn(move || {
        let mut handles = native::Handles::default();
        // Last click-through value we asked for, and when (requests are async).
        let mut asked: HashMap<String, (bool, Instant)> = HashMap::new();
        let mut last_cursor: HashMap<String, (f64, f64)> = HashMap::new();
        let mut last_sent: HashMap<String, Instant> = HashMap::new();
        let mut was_near: HashMap<String, bool> = HashMap::new();
        let mut was_inside: HashMap<String, bool> = HashMap::new();
        let mut any_near = true;
        let mut last_raw = (f64::MAX, f64::MAX);
        // Dock windows come and go with monitors; refresh the list twice a second.
        let mut labels: Vec<String> = OVERLAYS.iter().map(|s| s.to_string()).collect();
        let mut labels_at = Instant::now() - Duration::from_secs(1);
        let mut was_down = false;
        loop {
            // Fast while the cursor is near Cloudy, relaxed otherwise.
            thread::sleep(Duration::from_millis(if any_near { 16 } else { 50 }));
            let Some(cursor) = cursor_position(&app) else { continue };
            let relist = labels_at.elapsed() >= Duration::from_millis(500);
            if relist {
                labels_at = Instant::now();
                labels = app.webview_windows().into_keys().filter(|l| is_overlay(l)).collect();
                #[cfg(windows)]
                labels.extend(crate::native::labels());
                asked.retain(|l, _| labels.contains(l));
                last_cursor.retain(|l, _| labels.contains(l));
                last_sent.retain(|l, _| labels.contains(l));
                was_near.retain(|l, _| labels.contains(l));
                was_inside.retain(|l, _| labels.contains(l));
                handles.retain(&labels);
            }
            // A fresh mouse press anywhere: docks close menus when it's outside them.
            let down = mouse_down();
            let press = down && !was_down;
            let was_down_sent = was_down;
            was_down = down;
            // Even with the cursor at rest, look now and then: a window may have appeared.
            if cursor == last_raw && !any_near && !press && !relist {
                continue;
            }
            last_raw = cursor;
            any_near = false;
            for label in &labels {
                let label = label.as_str();
                let Some(window) = companion(&app, label) else { continue };
                let Some(g) = window.geometry(label, &mut handles) else { continue };
                if !g.visible {
                    // What it knew is stale by the time it shows again.
                    last_cursor.remove(label);
                    was_near.remove(label);
                    was_inside.remove(label);
                    continue;
                }
                // Just shown: tell it where the cursor is, however far away. The
                // cursor may have left while it was still opening.
                let appeared = !was_near.contains_key(label);
                let rel_x = (cursor.0 - g.x as f64) / g.scale;
                let rel_y = (cursor.1 - g.y as f64) / g.scale;

                // Distance to the closest visible part; none while nothing shows.
                let nearest = |label: &str| {
                    app.state::<OverlayState>().hitboxes.lock().ok().and_then(|all| {
                        all.get(label)?.iter().map(|h| h.distance(rel_x, rel_y)).min_by(f64::total_cmp)
                    })
                };
                let part = nearest(label);
                let inside = part == Some(0.0);

                let want = !inside;
                let pending = asked.get(label).copied();
                let current = g.ignoring.or(pending.map(|p| p.0));
                let just_asked = pending.is_some_and(|(v, t)| v == want && t.elapsed() < Duration::from_millis(120));
                if current != Some(want) && !just_asked && window.click_through(want) {
                    asked.insert(label.to_owned(), (want, Instant::now()));
                }

                if press && wants_press(label) {
                    let _ = app.emit_to(EventTarget::webview_window(label), "overlay://press", CursorEvent { x: rel_x, y: rel_y, inside, down });
                }

                let (w, h) = (g.width as f64 / g.scale, g.height as f64 / g.scale);
                let near = rel_x > -160.0 && rel_y > -160.0 && rel_x < w + 160.0 && rel_y < h + 160.0;
                any_near |= near;
                let left = was_near.insert(label.to_owned(), near) == Some(true) && !near;
                let crossed = was_inside.insert(label.to_owned(), inside) != Some(inside);
                let within = rel_x >= 0.0 && rel_y >= 0.0 && rel_x <= w && rel_y <= h;
                let to_side = rel_x.min(rel_y).min(w - rel_x).min(h - rel_y);
                let edge = crate::dock::is_dock_label(label) && within && to_side <= 8.0;
                let since = last_sent.get(label).map(|t| t.elapsed()).unwrap_or(Duration::MAX);
                // Entering, leaving, pressing and letting go never wait.
                let now = appeared || left || (near && (crossed || down != was_down_sent));
                let every = cursor_every(&Reach { part, near, edge, down, pet: label == PET_LABEL });
                let wants = now || every.is_some_and(|t| since >= t);
                let last = last_cursor.get(label).copied().unwrap_or((f64::MAX, f64::MAX));
                let moved = (rel_x - last.0).abs() > 0.5 || (rel_y - last.1).abs() > 0.5;
                if wants && (moved || down != was_down_sent) {
                    last_cursor.insert(label.to_owned(), (rel_x, rel_y));
                    last_sent.insert(label.to_owned(), Instant::now());
                    // The native pet's cards are a page of their own, right on top of it.
                    let on_cards = label == PET_LABEL && nearest(crate::pet_cards::LABEL) == Some(0.0);
                    window.cursor(CursorEvent { x: rel_x, y: rel_y, inside: inside || on_cards, down });
                }
            }
        }
    });
}

/// Where an overlay window is, read without touching the UI thread.
mod native {
    use std::collections::HashMap;
    use tauri::{Runtime, WebviewWindow};

    pub struct Geometry {
        pub x: i32,
        pub y: i32,
        pub width: u32,
        pub height: u32,
        pub scale: f64,
        pub visible: bool,
        /// Real click-through state, when the platform can tell.
        pub ignoring: Option<bool>,
    }

    /// Native handles, fetched once per window (that one fetch uses the UI thread).
    #[derive(Default)]
    pub struct Handles(#[allow(dead_code)] HashMap<String, isize>);

    impl Handles {
        /// Forget handles of windows that no longer exist.
        pub fn retain(&mut self, labels: &[String]) {
            self.0.retain(|l, _| labels.contains(l));
        }
    }

    #[cfg(windows)]
    pub fn geometry<R: Runtime>(w: &WebviewWindow<R>, label: &str, handles: &mut Handles) -> Option<Geometry> {
        let raw = match handles.0.get(label) {
            Some(h) => *h,
            None => {
                let h = w.hwnd().ok()?.0 as isize;
                handles.0.insert(label.to_owned(), h);
                h
            }
        };
        let g = of(raw);
        if g.is_none() {
            handles.0.remove(label);
        }
        g
    }

    /// None once the window is gone.
    #[cfg(windows)]
    pub fn of(raw: isize) -> Option<Geometry> {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::HiDpi::GetDpiForWindow;
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongW, GWL_EXSTYLE, WS_EX_TRANSPARENT};
        let (x, y, width, height) = window_rect(raw)?;
        let hwnd = HWND(raw as _);
        // SAFETY: read-only queries on a window handle owned by this process.
        let (dpi, ex) = unsafe { (GetDpiForWindow(hwnd), GetWindowLongW(hwnd, GWL_EXSTYLE) as u32) };
        Some(Geometry {
            x,
            y,
            width,
            height,
            scale: if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 },
            visible: shown(raw),
            ignoring: Some(ex & WS_EX_TRANSPARENT.0 != 0),
        })
    }

    #[cfg(windows)]
    pub fn window_rect(raw: isize) -> Option<(i32, i32, u32, u32)> {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowRect, IsWindow};
        let hwnd = HWND(raw as _);
        let mut r = RECT::default();
        // SAFETY: IsWindow guards against a handle that has since been destroyed.
        unsafe {
            if !IsWindow(Some(hwnd)).as_bool() {
                return None;
            }
            GetWindowRect(hwnd, &mut r).ok()?;
        }
        Some((r.left, r.top, (r.right - r.left).max(0) as u32, (r.bottom - r.top).max(0) as u32))
    }

    #[cfg(windows)]
    pub fn shown(raw: isize) -> bool {
        // SAFETY: read-only query.
        unsafe { windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(windows::Win32::Foundation::HWND(raw as _)) }.as_bool()
    }

    /// Lets the mouse through a layered window, or not.
    #[cfg(windows)]
    pub fn set_click_through(raw: isize, on: bool) -> bool {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongW, SetWindowLongW, GWL_EXSTYLE, WS_EX_TRANSPARENT};
        let hwnd = HWND(raw as _);
        // SAFETY: a style bit on our own window.
        unsafe {
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let bit = WS_EX_TRANSPARENT.0 as i32;
            SetWindowLongW(hwnd, GWL_EXSTYLE, if on { ex | bit } else { ex & !bit }) != 0
        }
    }

    #[cfg(not(windows))]
    pub fn geometry<R: Runtime>(w: &WebviewWindow<R>, _label: &str, _: &mut Handles) -> Option<Geometry> {
        let pos = w.outer_position().ok()?;
        let size = w.outer_size().ok()?;
        Some(Geometry {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            scale: w.scale_factor().ok()?,
            visible: w.is_visible().ok()?,
            ignoring: None,
        })
    }
}

/// Drag progress sent to the pet UI: horizontal velocity in CSS px/s.
#[derive(Clone, Serialize)]
struct DragEvent {
    vx: f64,
    vy: f64,
}

/// Final resting spot after a drag, in physical pixels.
#[derive(Clone, Serialize)]
struct DragEndEvent {
    x: i32,
    y: i32,
}

/// Guards against two drag loops running at once.
static DRAGGING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Move the pet window with the cursor until the mouse button is released.
/// Replaces the OS drag, which shows an outline box and lags on Windows when
/// "show window contents while dragging" is off.
#[tauri::command(async)]
pub fn pet_drag_start(app: AppHandle) {
    drag(&app);
}

pub fn drag<R: Runtime>(app: &AppHandle<R>) {
    use std::sync::atomic::Ordering;
    let Some(pet) = pet(app) else { return };
    if DRAGGING.swap(true, Ordering::SeqCst) {
        return;
    }
    let (Some(cursor), Some(origin)) = (cursor_position(app), pet.rect()) else {
        DRAGGING.store(false, Ordering::SeqCst);
        // Always end the drag in the UI, or the pet stays stuck "held".
        let pos = pet.rect().unwrap_or_default();
        pet.send("pet://drag-end", DragEndEvent { x: pos.0, y: pos.1 });
        return;
    };
    let grab = (cursor.0 - origin.0 as f64, cursor.1 - origin.1 as f64);
    // The pet's visible body inside its (mostly empty) window: always the first hitbox.
    let body = app
        .state::<OverlayState>()
        .hitboxes
        .lock()
        .ok()
        .and_then(|all| all.get(PET_LABEL).and_then(|b| b.first().copied()));
    let app = app.clone();
    thread::spawn(move || {
        let mut pos = (origin.0, origin.1);
        let mut last = (cursor, Instant::now());
        let mut vel = (0.0f64, 0.0f64);
        let mut last_emit = Instant::now();
        // The window is 660 units wide on every screen, so its size tells the scaling.
        let scale_now = |pet: &Companion<R>| pet.rect().map_or(1.0, |r| r.2 as f64 / 660.0).max(0.5);
        let scale = scale_now(&pet);
        while button_held() {
            if let Some(c) = cursor_position(&app) {
                let next = ((c.0 - grab.0).round() as i32, (c.1 - grab.1).round() as i32);
                if next != pos {
                    pos = next;
                    pet.move_to(pos.0, pos.1);
                }
                let dt = last.1.elapsed().as_secs_f64();
                if dt > 0.0 {
                    // Smooth the velocity so the swing doesn't jitter.
                    let inst = ((c.0 - last.0 .0) / scale / dt, (c.1 - last.0 .1) / scale / dt);
                    vel = (vel.0 * 0.7 + inst.0 * 0.3, vel.1 * 0.7 + inst.1 * 0.3);
                }
                last = (c, Instant::now());
            }
            if last_emit.elapsed() >= Duration::from_millis(16) {
                last_emit = Instant::now();
                pet.send("pet://drag", DragEvent { vx: vel.0, vy: vel.1 });
            }
            thread::sleep(Duration::from_millis(4));
        }
        // Keep the whole pet on the screen it was dropped on, right up to every edge.
        if let (Some(b), Ok(monitors)) = (body, app.available_monitors()) {
            let body = Area::of_hitbox(&b, scale_now(&pet));
            let screens: Vec<Area> = monitors.iter().map(Area::of_monitor).collect();
            let settled = settle(pos, body, &screens);
            if settled != pos {
                pos = settled;
                pet.move_to(pos.0, pos.1);
            }
        }
        DRAGGING.store(false, Ordering::SeqCst);
        remember(&app, pos.0, pos.1);
        pet.send("pet://drag-end", DragEndEvent { x: pos.0, y: pos.1 });
    });
}

fn remember<R: Runtime>(app: &AppHandle<R>, x: i32, y: i32) {
    if let Err(e) = crate::settings::set_value(app, "pet.position", &format!("{x},{y}")) {
        log::warn!("pet position not saved: {e}");
    }
}

/// Where the page kept the pet's spot before the core did. Only fills a gap.
#[tauri::command(async)]
pub fn pet_position_import(app: AppHandle, x: f64, y: f64) {
    if x.is_finite() && y.is_finite() && x.abs() < 1e6 && y.abs() < 1e6 && crate::settings::get(&app, "pet.position").is_empty() {
        remember(&app, x as i32, y as i32);
        #[cfg(windows)]
        if let Some(h) = crate::native::handle(PET_LABEL) {
            h.send(crate::native::RESTORE, &());
        }
    }
}

/// A rectangle in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Area {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

impl Area {
    fn of_monitor(m: &tauri::Monitor) -> Self {
        Self { x: m.position().x, y: m.position().y, w: m.size().width as i32, h: m.size().height as i32 }
    }

    fn of_hitbox(b: &Hitbox, scale: f64) -> Self {
        let px = |v: f64| (v * scale).round() as i32;
        Self { x: px(b.x), y: px(b.y), w: px(b.width), h: px(b.height) }
    }

    /// Squared distance from a point to the nearest point of this rectangle (0 inside).
    fn distance(&self, x: i32, y: i32) -> i64 {
        let dx = (self.x - x).max(x - (self.x + self.w)).max(0) as i64;
        let dy = (self.y - y).max(y - (self.y + self.h)).max(0) as i64;
        dx * dx + dy * dy
    }
}

/// Where the pet's window ends up after a drop at `pos`: the nearest spot that
/// keeps its visible `body` (relative to the window) on the closest screen.
fn settle(pos: (i32, i32), body: Area, screens: &[Area]) -> (i32, i32) {
    let (cx, cy) = (pos.0 + body.x + body.w / 2, pos.1 + body.y + body.h / 2);
    let Some(s) = screens.iter().min_by_key(|s| s.distance(cx, cy)) else { return pos };
    let fit = |v: i32, lo: i32, hi: i32| v.max(lo).min(hi.max(lo));
    (
        fit(pos.0, s.x - body.x, s.x + s.w - body.x - body.w),
        fit(pos.1, s.y - body.y, s.y + s.h - body.y - body.h),
    )
}

#[cfg(windows)]
pub(crate) fn button_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};
    // SAFETY: plain state queries with no pointers.
    unsafe {
        let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
        (GetAsyncKeyState(key.0 as i32) as u16 & 0x8000) != 0
    }
}

#[cfg(not(windows))]
pub(crate) fn button_held() -> bool {
    false
}

/// Whether the left or right mouse button is held.
#[cfg(windows)]
fn mouse_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    // SAFETY: reads global key state only.
    unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 || (GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16 & 0x8000) != 0 }
}

#[cfg(not(windows))]
fn mouse_down() -> bool {
    false
}

/// Move without activating or resizing; async so the drag thread never blocks on the UI thread.
#[cfg(windows)]
pub(crate) fn move_window<R: Runtime>(window: &WebviewWindow<R>, x: i32, y: i32) {
    match window.hwnd() {
        Ok(raw) => move_hwnd(raw.0 as isize, x, y),
        Err(_) => {
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
    }
}

#[cfg(windows)]
fn move_hwnd(raw: isize, x: i32, y: i32) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER,
    };
    // SAFETY: the handle belongs to one of our live windows; flags keep size and z-order.
    unsafe {
        let _ = SetWindowPos(
            HWND(raw as _),
            None,
            x,
            y,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
        );
    }
}

#[cfg(not(windows))]
pub(crate) fn move_window<R: Runtime>(window: &WebviewWindow<R>, x: i32, y: i32) {
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

/// Physical cursor position in screen coordinates.
#[cfg(windows)]
pub(crate) fn cursor_position<R: Runtime>(_app: &AppHandle<R>) -> Option<(f64, f64)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut p = POINT::default();
    // SAFETY: GetCursorPos only writes into the provided POINT.
    unsafe { GetCursorPos(&mut p) }.ok()?;
    Some((p.x as f64, p.y as f64))
}

#[cfg(not(windows))]
pub(crate) fn cursor_position<R: Runtime>(app: &AppHandle<R>) -> Option<(f64, f64)> {
    app.cursor_position().ok().map(|p| (p.x, p.y))
}

/// Top edge of the highest visible always-on-top window that spans part of
/// the bottom band of the monitor (a dock or an auto-hide taskbar), if any.
#[cfg(windows)]
fn bottom_dock_top(mon_x: i32, mon_bottom: i32, mon_width: i32, band: i32) -> Option<i32> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible, GWL_EXSTYLE,
        WS_EX_TOPMOST,
    };

    struct Ctx {
        mon_x: i32,
        mon_bottom: i32,
        mon_width: i32,
        band: i32,
        own_pid: u32,
        best: Option<i32>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == ctx.own_pid {
            return BOOL(1);
        }
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TOPMOST.0 == 0 {
            return BOOL(1);
        }
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return BOOL(1);
        }
        let width = r.right - r.left;
        let height = r.bottom - r.top;
        let hugs_bottom = r.bottom >= ctx.mon_bottom - 4 && r.bottom <= ctx.mon_bottom + 4;
        let dock_like = width >= ctx.mon_width / 4 && height > 16 && height <= ctx.band;
        let on_monitor = r.right > ctx.mon_x && r.left < ctx.mon_x + ctx.mon_width;
        if hugs_bottom && dock_like && on_monitor {
            ctx.best = Some(ctx.best.map_or(r.top, |b| b.min(r.top)));
        }
        BOOL(1)
    }

    let mut ctx = Ctx { mon_x, mon_bottom, mon_width, band, own_pid: std::process::id(), best: None };
    // SAFETY: ctx outlives the synchronous EnumWindows call.
    unsafe {
        let _ = EnumWindows(Some(visit), LPARAM(&mut ctx as *mut Ctx as isize));
    }
    ctx.best
}

#[cfg(not(windows))]
fn bottom_dock_top(_: i32, _: i32, _: i32, _: i32) -> Option<i32> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = Area { x: 0, y: 0, w: 1920, h: 1080 };
    const BODY: Area = Area { x: 270, y: 145, w: 120, h: 95 };

    #[test]
    fn the_pet_can_rest_against_every_edge() {
        // Window pushed far past each edge: the body itself stops at the edge.
        assert_eq!(settle((600, -900), BODY, &[SCREEN]), (600, -145));
        assert_eq!(settle((600, 5000), BODY, &[SCREEN]), (600, 1080 - 145 - 95));
        assert_eq!(settle((-900, 300), BODY, &[SCREEN]), (-270, 300));
        assert_eq!(settle((5000, 300), BODY, &[SCREEN]), (1920 - 270 - 120, 300));
    }

    #[test]
    fn a_drop_inside_the_screen_stays_put() {
        assert_eq!(settle((600, -145), BODY, &[SCREEN]), (600, -145));
        assert_eq!(settle((600, 400), BODY, &[SCREEN]), (600, 400));
    }

    #[test]
    fn a_drop_on_a_second_screen_stays_on_it() {
        let left = Area { x: -1280, y: 200, w: 1280, h: 720 };
        assert_eq!(settle((-900, -300), BODY, &[SCREEN, left]), (-900, 200 - 145));
    }

    fn every(part: Option<f64>, near: bool) -> Option<u64> {
        cursor_every(&Reach { part, near, edge: false, down: false, pet: false }).map(|d| d.as_millis() as u64)
    }

    #[test]
    fn distance_is_to_the_visible_part() {
        let h = Hitbox { x: 100.0, y: 50.0, width: 200.0, height: 40.0 };
        assert_eq!(h.distance(100.0, 50.0), 0.0);
        assert_eq!(h.distance(300.0, 90.0), 0.0);
        assert_eq!(h.distance(200.0, 60.0), 0.0);
        assert_eq!(h.distance(330.0, 130.0), 50.0);
        assert_eq!(h.distance(90.0, 60.0), 10.0);
    }

    #[test]
    fn only_the_visible_part_gets_every_cursor_move() {
        assert_eq!(every(Some(0.0), true), Some(0));
        assert_eq!(every(Some(48.0), true), Some(0));
        // Over the empty part of the window, and while nothing shows.
        assert_eq!(every(Some(200.0), true), Some(100));
        assert_eq!(every(None, true), Some(100));
        // Elsewhere on screen only the pet's eyes follow.
        assert_eq!(every(Some(900.0), false), None);
        let pet = Reach { part: Some(900.0), near: false, edge: false, down: false, pet: true };
        assert_eq!(cursor_every(&pet), Some(Duration::from_millis(100)));
    }

    #[test]
    fn the_dock_edge_and_dragged_files_stay_quick() {
        let hidden_dock = Reach { part: None, near: true, edge: true, down: false, pet: false };
        assert_eq!(cursor_every(&hidden_dock), Some(Duration::ZERO));
        let file = Reach { part: Some(300.0), near: true, edge: false, down: true, pet: false };
        assert_eq!(cursor_every(&file), Some(Duration::from_millis(33)));
    }

    #[test]
    fn no_screens_changes_nothing() {
        assert_eq!(settle((5, 6), BODY, &[]), (5, 6));
    }
}
