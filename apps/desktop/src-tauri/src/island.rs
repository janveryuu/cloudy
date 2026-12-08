//! Notch island window: docks at the top centre of a display ("notch") or
//! floats wherever the user drops it ("floating").

use serde::{Deserialize, Serialize};
use tauri::{Monitor, PhysicalPosition, Runtime, WebviewWindow};

pub const ISLAND_LABEL: &str = "island";
/// A floating island dropped this close to the top edge snaps back into the notch.
const SNAP_DISTANCE: f64 = 28.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IslandMode {
    Notch,
    Floating,
}

fn monitor_of<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<Option<Monitor>> {
    Ok(match window.current_monitor()? {
        Some(m) => Some(m),
        None => window.primary_monitor()?,
    })
}

/// Dock at the top centre of the display the island is on.
pub fn place_notch<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<()> {
    let Some(m) = monitor_of(window)? else { return Ok(()) };
    let size = window.outer_size()?;
    let x = m.position().x + (m.size().width as i32 - size.width as i32) / 2;
    window.set_position(PhysicalPosition::new(x, m.position().y))?;
    Ok(())
}

/// Called after a drag ends, or to force a mode. Returns the resulting mode.
#[tauri::command(async)]
pub fn island_set_mode(window: WebviewWindow, mode: Option<IslandMode>) -> Result<IslandMode, String> {
    let resolved = match mode {
        Some(m) => m,
        None => {
            // Decide from where it was dropped.
            let pos = window.outer_position().map_err(|e| e.to_string())?;
            let m = monitor_of(&window).map_err(|e| e.to_string())?.ok_or("no monitor")?;
            let scale = m.scale_factor();
            let from_top = (pos.y - m.position().y) as f64 / scale;
            if from_top <= SNAP_DISTANCE {
                IslandMode::Notch
            } else {
                IslandMode::Floating
            }
        }
    };
    if resolved == IslandMode::Notch {
        place_notch(&window).map_err(|e| e.to_string())?;
    }
    Ok(resolved)
}

/// Pull the notch down past this (CSS px) and it breaks free.
const BREAK_PULL: f64 = 64.0;
/// Floating island's shape top inside its window (matches FLOAT_TOP in the UI).
const FLOAT_TOP: f64 = 10.0;
/// Gap kept between the island and the screen edges.
const EDGE_MARGIN: f64 = 12.0;
/// How far past an edge the island gives before it stops (rubber band).
const EDGE_GIVE: f64 = 22.0;
/// Home zone: drag the pill this close to the top centre and it docks.
const HOME_Y: f64 = 40.0;
const HOME_X: f64 = 150.0;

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

/// The part of the window (CSS px) that must stay on screen: the island
/// at its largest, so it always opens fully visible wherever it floats.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Reach {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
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

/// x, y, width, height in physical px.
type Rect = (i32, i32, i32, i32);

/// The monitor under a point: (monitor rect, work area, scale).
fn screen_at<R: Runtime>(w: &WebviewWindow<R>, x: f64, y: f64) -> Option<(Rect, Rect, f64)> {
    let m = w.monitor_from_point(x, y).ok().flatten().or_else(|| monitor_of(w).ok().flatten())?;
    let wa = m.work_area();
    Some((
        (m.position().x, m.position().y, m.size().width as i32, m.size().height as i32),
        (wa.position.x, wa.position.y, wa.size.width as i32, wa.size.height as i32),
        m.scale_factor(),
    ))
}

/// Drive a drag from the core until the mouse button is released: the notch
/// stretches and breaks free, the floating island stays on screen with a
/// rubber-band edge, and the top centre pulls it home. Returns the new mode.
#[tauri::command(async)]
pub fn island_drag(window: WebviewWindow, mode: IslandMode, reach: Reach) -> Result<IslandMode, String> {
    use crate::pet_window::{button_held, cursor_position, move_window};
    use tauri::{Emitter, EventTarget};
    let app = tauri::Manager::app_handle(&window).clone();
    let start = cursor_position(&app).ok_or("no cursor")?;
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let win_w = window.outer_size().map_err(|e| e.to_string())?.width as f64;
    let (mut mon, mut wa, mut scale) = screen_at(&window, start.0, start.1).ok_or("no monitor")?;
    let mut floating = mode == IslandMode::Floating;
    // Cursor offset inside the window; the shape sits FLOAT_TOP lower once floating.
    let mut grab = (start.0 - pos.x as f64, start.1 - pos.y as f64 + if floating { 0.0 } else { FLOAT_TOP * scale });
    let mut last: Option<DragEvent> = None;
    let mut at = (pos.x as f64, pos.y as f64);
    let mut home = false;
    let emit = |ev: DragEvent, last: &mut Option<DragEvent>| {
        if last.as_ref() != Some(&ev) {
            let _ = app.emit_to(EventTarget::webview_window(ISLAND_LABEL), "island://drag", ev.clone());
            *last = Some(ev);
        }
    };
    loop {
        std::thread::sleep(std::time::Duration::from_millis(8));
        // Check after the sleep so a release never moves the island to a stale spot.
        if !button_held() {
            break;
        }
        let Some(c) = cursor_position(&app) else { continue };
        if !floating {
            let pull = (c.1 - start.1) / scale;
            if pull < BREAK_PULL {
                let stretch = rubber(pull.max(0.0), 46.0);
                let lean = rubber((c.0 - start.0) / scale, 14.0);
                emit(DragEvent { stretch, lean, floating: false, home: false }, &mut last);
                continue;
            }
            floating = true;
            grab.0 = grab.0.clamp(reach.x * scale, (reach.x + reach.width) * scale);
        }
        // Follow the monitor under the cursor (only ask when it leaves this one).
        let (mx, my, mw, mh) = mon;
        if (c.0 as i32) < mx || (c.0 as i32) >= mx + mw || (c.1 as i32) < my || (c.1 as i32) >= my + mh {
            if let Some(s) = screen_at(&window, c.0, c.1) {
                (mon, wa, scale) = s;
            }
        }
        let (mx, my, mw, _) = mon;
        let (ax, ay, aw, ah) = wa;
        let (tx, ty) = (c.0 - grab.0, c.1 - grab.1);
        let m = EDGE_MARGIN * scale;
        let give = EDGE_GIVE * scale;
        let x = soft_clamp(tx, ax as f64 + m - reach.x * scale, (ax + aw) as f64 - m - (reach.x + reach.width) * scale, give);
        let y = soft_clamp(
            ty,
            my as f64 + 6.0 * scale - FLOAT_TOP * scale,
            (ay + ah) as f64 - m - (reach.y + reach.height) * scale,
            give,
        );
        let pill_top = (y - my as f64) / scale + FLOAT_TOP;
        let centre = (x + win_w / 2.0 - (mx as f64 + mw as f64 / 2.0)) / scale;
        home = pill_top < HOME_Y && centre.abs() < HOME_X;
        at = if home { (mx as f64 + (mw as f64 - win_w) / 2.0, my as f64) } else { (x, y) };
        move_window(&window, at.0.round() as i32, at.1.round() as i32);
        emit(DragEvent { stretch: 0.0, lean: 0.0, floating: !home, home }, &mut last);
    }
    if !floating {
        emit(DragEvent { stretch: 0.0, lean: 0.0, floating: false, home: false }, &mut last);
        return Ok(IslandMode::Notch);
    }
    if home {
        place_notch(&window).map_err(|e| e.to_string())?;
        return Ok(IslandMode::Notch);
    }
    // Settle any rubber-band overshoot back inside the edges.
    let (ax, ay, aw, ah) = wa;
    let m = EDGE_MARGIN * scale;
    let (my, sh) = (mon.1 as f64, scale);
    let x = at.0.clamp(ax as f64 + m - reach.x * sh, ((ax + aw) as f64 - m - (reach.x + reach.width) * sh).max(ax as f64 + m - reach.x * sh));
    let lo_y = my + 6.0 * sh - FLOAT_TOP * sh;
    let y = at.1.clamp(lo_y, ((ay + ah) as f64 - m - (reach.y + reach.height) * sh).max(lo_y));
    for i in 1..=10 {
        let t = 1.0 - (1.0 - i as f64 / 10.0).powi(3);
        move_window(&window, (at.0 + (x - at.0) * t).round() as i32, (at.1 + (y - at.1) * t).round() as i32);
        std::thread::sleep(std::time::Duration::from_millis(12));
    }
    Ok(IslandMode::Floating)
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
    for label in [MENU_LABEL, crate::pet_window::PET_LABEL] {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.hide();
        }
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
    use tauri::Manager;
    let menu = crate::windows::ensure(&app, MENU_LABEL)?;
    let msize = menu.outer_size().map_err(|e| e.to_string())?;
    if let Some(pet) = app.get_webview_window(crate::pet_window::PET_LABEL) {
        if let (Ok(p), Ok(ps), Ok(Some(mon))) = (pet.outer_position(), pet.outer_size(), pet.current_monitor()) {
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
