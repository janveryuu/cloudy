//! Notch island window: docks at the top centre of a display ("notch") or
//! floats wherever the user drops it ("floating").

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Monitor, PhysicalPosition, Runtime, WebviewWindow};

use crate::pet_window::{companion, Companion};

/// The island as a page: always, or only while it is open over the native one.
pub const ISLAND_LABEL: &str = "island";
/// The resting island the core draws itself.
pub const REST_LABEL: &str = "island-rest";
/// The island's window (CSS px). Bigger than any shape it takes; clicks
/// outside the shape fall through (see `set_hitboxes`).
pub const ISLAND_SIZE: (f64, f64) = (680.0, 520.0);

/// The page is the whole island: nothing native is running.
pub fn open_page(app: &AppHandle) -> Result<(), String> {
    let w = create(app, false)?;
    place_notch(app, &Companion::Page(w)).map_err(|e| e.to_string())
}

/// The island on this desktop: the native one when it runs, else the page.
fn resting<R: Runtime>(app: &AppHandle<R>) -> Option<Companion<R>> {
    companion(app, REST_LABEL).or_else(|| companion(app, ISLAND_LABEL))
}

pub fn show<R: Runtime>(app: &AppHandle<R>, on: bool) {
    if let (false, Some(page)) = (on, companion(app, ISLAND_LABEL)) {
        page.show(false);
    }
    // An open page is standing in for the native island right now.
    if on && crate::island_panel::is_up() {
        return;
    }
    if let Some(w) = resting(app) {
        w.show(on);
    }
}

pub fn shown<R: Runtime>(app: &AppHandle<R>) -> bool {
    [REST_LABEL, ISLAND_LABEL].iter().any(|l| companion(app, l).is_some_and(|w| w.is_visible()))
}

/// Build the island's page. `panel`: it opens over the native island and
/// closes again. It shares the dock's GPU-on web profile, so its
/// glass, weather and Now Playing animate on the GPU instead of repainting in
/// software.
pub fn create(app: &AppHandle, panel: bool) -> Result<WebviewWindow<tauri::Wry>, String> {
    if let Some(w) = tauri::Manager::get_webview_window(app, ISLAND_LABEL) {
        return Ok(w);
    }
    crate::dock::dock_webview(app, ISLAND_LABEL, tauri::WebviewUrl::App(if panel { "index.html?window=island&panel=1" } else { "index.html?window=island" }.into()))
        .title("Cloudy island")
        .inner_size(ISLAND_SIZE.0, ISLAND_SIZE.1)
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())
}
/// A floating island dropped this close to the top edge snaps back into the notch.
const SNAP_DISTANCE: f64 = 28.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IslandMode {
    Notch,
    Floating,
}

fn monitor_of<R: Runtime>(app: &AppHandle<R>, window: &Companion<R>) -> tauri::Result<Option<Monitor>> {
    if let Some((x, y, w, _)) = window.rect() {
        if let Some(m) = app.monitor_from_point(x as f64 + w as f64 / 2.0, y as f64 + 1.0)? {
            return Ok(Some(m));
        }
    }
    app.primary_monitor()
}

/// Dock at the top centre of the display the island is on.
pub fn place_notch<R: Runtime>(app: &AppHandle<R>, window: &Companion<R>) -> tauri::Result<()> {
    place(app, window, 0.0)
}

/// Float at the centre lane, `pill_top` CSS px below the top edge (clamped to the band).
fn place_floating<R: Runtime>(app: &AppHandle<R>, window: &Companion<R>, pill_top: f64) -> tauri::Result<()> {
    place(app, window, pill_top.clamp(FLOAT_MIN, FLOAT_MAX) - FLOAT_TOP)
}

fn place<R: Runtime>(app: &AppHandle<R>, window: &Companion<R>, top: f64) -> tauri::Result<()> {
    let (Some(m), Some((_, _, width, _))) = (monitor_of(app, window)?, window.rect()) else { return Ok(()) };
    let x = m.position().x + (m.size().width as i32 - width as i32) / 2;
    window.move_to(x, m.position().y + (top * m.scale_factor()).round() as i32);
    Ok(())
}

/// Where the island was left.
pub fn saved_mode<R: Runtime>(app: &AppHandle<R>) -> IslandMode {
    if crate::settings::get(app, MODE_KEY) == "floating" {
        IslandMode::Floating
    } else {
        IslandMode::Notch
    }
}

fn save_mode<R: Runtime>(app: &AppHandle<R>, mode: IslandMode) {
    let value = if mode == IslandMode::Floating { "floating" } else { "notch" };
    if let Err(e) = crate::settings::set_value(app, MODE_KEY, value) {
        log::warn!("island mode not saved: {e}");
    }
}

const MODE_KEY: &str = "island.mode";

/// Puts the island where `mode` says, and remembers it.
pub fn set_mode<R: Runtime>(app: &AppHandle<R>, window: &Companion<R>, mode: IslandMode) -> Result<(), String> {
    match mode {
        IslandMode::Notch => place_notch(app, window),
        IslandMode::Floating => place_floating(app, window, FLOAT_REST),
    }
    .map_err(|e| e.to_string())?;
    save_mode(app, mode);
    Ok(())
}

/// Where the page kept the mode before the core did. Only fills a gap.
#[tauri::command(async)]
pub fn island_mode_import(app: AppHandle, mode: IslandMode) {
    if !crate::settings::get(&app, MODE_KEY).is_empty() {
        return;
    }
    match companion(&app, REST_LABEL) {
        Some(w) => {
            if set_mode(&app, &w, mode).is_ok() {
                w.send("island://mode", mode);
            }
        }
        None => save_mode(&app, mode),
    }
}

/// Force a mode (or decide from where it sits). Returns the resulting mode.
#[tauri::command(async)]
pub fn island_set_mode(window: WebviewWindow, mode: Option<IslandMode>) -> Result<IslandMode, String> {
    let app = tauri::Manager::app_handle(&window).clone();
    let window = Companion::Page(window);
    let resolved = match mode {
        Some(m) => m,
        None => {
            let (_, y, ..) = window.rect().ok_or("no window")?;
            let m = monitor_of(&app, &window).map_err(|e| e.to_string())?.ok_or("no monitor")?;
            if (y - m.position().y) as f64 / m.scale_factor() <= SNAP_DISTANCE {
                IslandMode::Notch
            } else {
                IslandMode::Floating
            }
        }
    };
    set_mode(&app, &window, resolved)?;
    Ok(resolved)
}

/// Pull the notch down past this (CSS px) and it breaks free.
const BREAK_PULL: f64 = 64.0;
/// Floating island's shape top inside its window (matches FLOAT_TOP in the UI).
const FLOAT_TOP: f64 = 10.0;
/// The floating pill lives in a short lane at the top centre (CSS px from
/// the top edge to the pill's top), like Navisle: never wandering the screen.
const FLOAT_MIN: f64 = 8.0;
const FLOAT_MAX: f64 = 96.0;
/// Where a freshly floated island rests.
const FLOAT_REST: f64 = 22.0;
/// How far past the lane the pill gives before it stops (rubber band).
const EDGE_GIVE: f64 = 22.0;
/// Drop the pill above this and it docks back into the notch.
const HOME_Y: f64 = FLOAT_MIN + 6.0;
/// An upward flick faster than this (CSS px per second) sends it home.
const FLICK_UP: f64 = 900.0;

/// Rubber band: follows 1:1 at first, then resists, never passing `limit`.
fn rubber(x: f64, limit: f64) -> f64 {
    if x < 0.0 {
        return -rubber(-x, limit);
    }
    limit * (1.0 - (-x / limit).exp())
}

/// Clamp into [lo, hi], letting a small rubber-band overshoot through.
fn soft_clamp(v: f64, lo: f64, hi: f64, give: f64) -> f64 {
    let hi = hi.max(lo);
    if v < lo {
        lo - rubber(lo - v, give)
    } else if v > hi {
        hi + rubber(v - hi, give)
    } else {
        v
    }
}

#[derive(Clone, Serialize, PartialEq)]
struct DragEvent {
    /// Downward pull while still docked (CSS px, rubber-banded).
    stretch: f64,
    /// Sideways lean while still docked (CSS px).
    lean: f64,
    floating: bool,
    /// Over the home zone: the island previews itself as the notch.
    home: bool,
}

/// Drive a drag from the core until the mouse button is released: the notch
/// stretches and breaks free, the floating pill slides up and down its lane
/// at the top centre with a rubber-band edge, and a drop or flick at the top
/// sends it home. Returns the new mode.
#[tauri::command(async)]
pub fn island_drag(window: WebviewWindow, mode: IslandMode) -> Result<IslandMode, String> {
    let app = tauri::Manager::app_handle(&window).clone();
    drag(&app, &Companion::Page(window), mode)
}

pub fn drag<R: Runtime>(app: &AppHandle<R>, window: &Companion<R>, mode: IslandMode) -> Result<IslandMode, String> {
    let to = follow(app, window, mode)?;
    save_mode(app, to);
    Ok(to)
}

fn follow<R: Runtime>(app: &AppHandle<R>, window: &Companion<R>, mode: IslandMode) -> Result<IslandMode, String> {
    use crate::pet_window::{button_held, cursor_position};
    use std::time::{Duration, Instant};
    let start = cursor_position(app).ok_or("no cursor")?;
    let (_, top_px, width, _) = window.rect().ok_or("no window")?;
    // The lane belongs to the display the island is on; it never hops screens.
    let m = monitor_of(app, window).map_err(|e| e.to_string())?.ok_or("no monitor")?;
    let scale = m.scale_factor();
    let my = m.position().y as f64;
    let x = m.position().x + (m.size().width as i32 - width as i32) / 2;
    let mut floating = mode == IslandMode::Floating;
    // Pill top (CSS px from the screen top) when the drag began.
    let mut origin = if floating { (top_px as f64 - my) / scale + FLOAT_TOP } else { 0.0 };
    let mut anchor = start.1;
    let mut last: Option<DragEvent> = None;
    let mut top = origin;
    let mut home = false;
    // Recent (time, pill top) samples for the release velocity.
    let mut trail: std::collections::VecDeque<(Instant, f64)> = Default::default();
    let emit = |ev: DragEvent, last: &mut Option<DragEvent>| {
        if last.as_ref() != Some(&ev) {
            window.send("island://drag", ev.clone());
            *last = Some(ev);
        }
    };
    loop {
        std::thread::sleep(Duration::from_millis(8));
        // Check after the sleep so a release never moves the island to a stale spot.
        if !button_held() {
            break;
        }
        let Some(c) = cursor_position(app) else { continue };
        if !floating {
            let pull = (c.1 - start.1) / scale;
            if pull < BREAK_PULL {
                let stretch = rubber(pull.max(0.0), 46.0);
                let lean = rubber((c.0 - start.0) / scale, 14.0);
                emit(DragEvent { stretch, lean, floating: false, home: false }, &mut last);
                continue;
            }
            // Broke free: the pill appears at rest and follows from here.
            floating = true;
            origin = FLOAT_REST;
            anchor = c.1;
        }
        top = soft_clamp(origin + (c.1 - anchor) / scale, FLOAT_MIN, FLOAT_MAX, EDGE_GIVE);
        let now = Instant::now();
        trail.push_back((now, top));
        while trail.len() > 2 && now.duration_since(trail[0].0) > Duration::from_millis(90) {
            trail.pop_front();
        }
        home = top < HOME_Y;
        let y = if home { my } else { my + (top - FLOAT_TOP) * scale };
        window.move_to(x, y.round() as i32);
        emit(DragEvent { stretch: 0.0, lean: 0.0, floating: !home, home }, &mut last);
    }
    if !floating {
        emit(DragEvent { stretch: 0.0, lean: 0.0, floating: false, home: false }, &mut last);
        return Ok(IslandMode::Notch);
    }
    if home || flicked_up(&trail) {
        place_notch(app, window).map_err(|e| e.to_string())?;
        return Ok(IslandMode::Notch);
    }
    // Settle any rubber-band overshoot back inside the lane.
    let to = top.clamp(FLOAT_MIN, FLOAT_MAX);
    for i in 1..=10 {
        let t = 1.0 - (1.0 - i as f64 / 10.0).powi(3);
        let v = top + (to - top) * t;
        window.move_to(x, (my + (v - FLOAT_TOP) * scale).round() as i32);
        std::thread::sleep(Duration::from_millis(12));
    }
    Ok(IslandMode::Floating)
}

/// Upward speed over the last samples, in CSS px per second.
fn flicked_up(trail: &std::collections::VecDeque<(std::time::Instant, f64)>) -> bool {
    let (Some(a), Some(b)) = (trail.front(), trail.back()) else { return false };
    let dt = b.0.duration_since(a.0).as_secs_f64();
    dt > 0.0 && (a.1 - b.1) / dt > FLICK_UP
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rubber_band_follows_then_resists() {
        assert_eq!(rubber(0.0, 20.0), 0.0);
        assert!((rubber(1.0, 20.0) - 1.0).abs() < 0.05);
        assert!(rubber(1000.0, 20.0) <= 20.0 && rubber(30.0, 20.0) < 20.0);
        assert_eq!(rubber(-5.0, 20.0), -rubber(5.0, 20.0));
    }

    #[test]
    fn soft_clamp_gives_a_little_past_edges() {
        assert_eq!(soft_clamp(50.0, 0.0, 100.0, 10.0), 50.0);
        let past = soft_clamp(500.0, 0.0, 100.0, 10.0);
        assert!(past > 100.0 && past <= 110.0);
        let before = soft_clamp(-500.0, 0.0, 100.0, 10.0);
        assert!(before < 0.0 && before >= -10.0);
        // Screen smaller than the island: pin to the low edge.
        assert_eq!(soft_clamp(5.0, 10.0, 0.0, 4.0), 10.0 - rubber(5.0, 4.0));
    }

    #[test]
    fn upward_flick_sends_it_home() {
        use std::time::{Duration, Instant};
        let t = Instant::now();
        let fast: std::collections::VecDeque<_> = [(t, 80.0), (t + Duration::from_millis(40), 30.0)].into();
        let slow: std::collections::VecDeque<_> = [(t, 80.0), (t + Duration::from_millis(80), 70.0)].into();
        let down: std::collections::VecDeque<_> = [(t, 30.0), (t + Duration::from_millis(40), 80.0)].into();
        assert!(flicked_up(&fast));
        assert!(!flicked_up(&slow) && !flicked_up(&down));
    }
}

/// Show and focus another Cloudy window (store, farm, lab), building it if needed.
#[tauri::command]
pub async fn open_window(app: tauri::AppHandle, label: String) -> Result<(), String> {
    // Store, farm and lab live inside Cloudy Home now.
    match label.as_str() {
        "store" | "farm" | "lab" | "home" => crate::companions::open(&app, Some(label.as_str()).filter(|l| *l != "home")),
        _ => crate::windows::show(&app, &label).map(|_| ()),
    }
}

#[tauri::command(async)]
pub fn app_quit(app: tauri::AppHandle) {
    quit(&app);
}

/// Quit for sure: hide everything at once so the click feels instant, ask
/// Tauri to shut down cleanly, and force the exit if that hangs.
pub fn quit<R: Runtime>(app: &tauri::AppHandle<R>) {
    use std::sync::atomic::Ordering;
    use tauri::Manager;
    if crate::companions::QUITTING.swap(true, Ordering::SeqCst) {
        return;
    }
    log::info!("quitting");
    for w in app.webview_windows().values() {
        let _ = w.hide();
    }
    for w in [crate::pet_window::PET_LABEL, REST_LABEL].iter().filter_map(|l| companion(app, l)) {
        w.show(false);
    }
    let _ = app.remove_tray_by_id("main");
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(2500));
        std::process::exit(0);
    });
    app.exit(0);
}

pub const MENU_LABEL: &str = "menu";

/// Right-click on the pet: always open (never toggle), so a click that also
/// blurs an open menu can't close it again straight away.
#[tauri::command]
pub async fn menu_open(app: tauri::AppHandle) -> Result<(), String> {
    show_menu(app)
}

/// Hide the pet (and its menu). The tray icon or Cloudy Home brings it back.
#[tauri::command]
pub async fn pet_hide(app: tauri::AppHandle) {
    use tauri::Manager;
    if let Some(menu) = app.get_webview_window(MENU_LABEL) {
        let _ = menu.hide();
    }
    if let Some(pet) = crate::pet_window::pet(&app) {
        pet.show(false);
    }
}

/// Tray click: open the menu, or close it if it is already open.
pub fn toggle_menu<R: Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    if let Some(menu) = tauri::Manager::get_webview_window(&app, MENU_LABEL) {
        if menu.is_visible().unwrap_or(false) {
            return menu.hide().map_err(|e| e.to_string());
        }
    }
    show_menu(app)
}

/// Open the menu card next to the pet (or the tray), keeping it on screen.
pub fn show_menu<R: Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    let menu = crate::windows::ensure(&app, MENU_LABEL)?;
    let msize = menu.outer_size().map_err(|e| e.to_string())?;
    if let Some((px, py, pw, ph)) = crate::pet_window::pet(&app).and_then(|p| p.rect()) {
        let (p, ps) = (PhysicalPosition::new(px, py), tauri::PhysicalSize::new(pw, ph));
        let middle = (px as f64 + pw as f64 / 2.0, py as f64 + ph as f64 / 2.0);
        if let Ok(Some(mon)) = app.monitor_from_point(middle.0, middle.1) {
            // Centre over the pet, sitting above it, clamped to the monitor.
            let mx = mon.position().x;
            let my = mon.position().y;
            let mw = mon.size().width as i32;
            let mh = mon.size().height as i32;
            let mut x = p.x + ps.width as i32 / 2 - msize.width as i32 / 2;
            let mut y = p.y + ps.height as i32 - (ps.height as f64 * 0.75) as i32 - msize.height as i32;
            x = x.clamp(mx + 8, mx + mw - msize.width as i32 - 8);
            if y < my + 8 {
                y = (p.y + ps.height as i32).min(my + mh - msize.height as i32 - 8);
            }
            menu.set_position(PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        }
    }
    menu.show().map_err(|e| e.to_string())?;
    menu.set_focus().map_err(|e| e.to_string())
}

/// Live glass is off: let screenshots see the island again.
#[tauri::command]
pub fn island_backdrop_stop(window: WebviewWindow) {
    if let Ok(h) = window.hwnd() {
        crate::dock::quick::set_capture_excluded(h.0 as isize, false);
    }
}
