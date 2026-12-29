//! Dock menus (dock, Start, app, tray, overflow) live in their own window
//! instead of inside the dock: they can be as tall as they need, scroll,
//! take keyboard focus and sit on real Acrylic glass.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, Wry};

use super::appbar::{Edge, Rect};
use crate::pet_window::Companion;

pub const LABEL: &str = "dockmenu";
const GAP: f64 = 10.0;
const MARGIN: f64 = 8.0;

/// Where a `w`×`h` popup goes next to a dock on `edge`: beside the anchor
/// (the bar's inner face at an icon), centred on it or starting at it, kept
/// on the monitor. All physical px.
pub fn place_popup(edge: Edge, mon: Rect, (ax, ay): (i32, i32), (w, h): (i32, i32), gap: i32, margin: i32, from_start: bool) -> (i32, i32) {
    let clamp = |v: i32, lo: i32, hi: i32| v.clamp(lo, hi.max(lo));
    match edge {
        Edge::Bottom => {
            let x = if from_start { ax } else { ax - w / 2 };
            (clamp(x, mon.left + margin, mon.right - margin - w), clamp(ay - gap - h, mon.top + margin, ay - gap - h))
        }
        Edge::Left | Edge::Right => {
            let y = if from_start { ay } else { ay - h / 2 };
            let x = if edge == Edge::Left { ax + gap } else { ax - gap - w };
            (x, clamp(y, mon.top + margin, mon.bottom - margin - h))
        }
    }
}

/// How tall a popup may be next to a dock on `edge` (physical px).
pub fn popup_room(edge: Edge, mon: Rect, ay: i32, gap: i32, margin: i32) -> i32 {
    match edge {
        Edge::Bottom => ay - mon.top - gap - margin,
        _ => mon.bottom - mon.top - margin * 2,
    }
}

/// The monitor containing a physical point.
pub fn monitor_at(app: &AppHandle<Wry>, (x, y): (i32, i32)) -> Option<(Rect, f64)> {
    let m = app
        .available_monitors()
        .ok()?
        .into_iter()
        .find(|m| {
            let (mx, my) = (m.position().x, m.position().y);
            x >= mx && x < mx + m.size().width as i32 && y >= my && y < my + m.size().height as i32
        })
        .or_else(|| app.primary_monitor().ok().flatten())?;
    let r = Rect { left: m.position().x, top: m.position().y, right: m.position().x + m.size().width as i32, bottom: m.position().y + m.size().height as i32 };
    Some((r, m.scale_factor()))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPayload {
    kind: String,
    app_id: Option<String>,
    dock: String,
}

/// Where the open menu hangs from: the bar's inner face at the icon (physical px).
static ANCHOR: std::sync::Mutex<(i32, i32)> = std::sync::Mutex::new((0, 0));
/// The last open request: a menu page that starts after it was sent picks it up here.
static PENDING: std::sync::Mutex<Option<OpenPayload>> = std::sync::Mutex::new(None);

/// The cursor rests on something that opens a menu: have the page ready, still hidden.
pub fn warm(app: &AppHandle<Wry>) -> Result<(), String> {
    crate::windows::used(LABEL);
    ensure_window(app).map(drop)
}

fn ensure_window(app: &AppHandle<Wry>) -> Result<tauri::WebviewWindow, String> {
    // A click may come while the page is being made for the hover before it.
    static MAKING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one = MAKING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    super::dock_webview(app, LABEL, WebviewUrl::App("index.html?window=dockmenu".into()))
        .title("Cloudy dock menu")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .inner_size(240.0, 200.0)
        .build()
        .inspect(super::apply_page_capture_policy)
        .map_err(|e| e.to_string())
}

fn set_open(app: &AppHandle<Wry>, on: bool) {
    // Auto-hidden docks stay up while a menu is open.
    let _ = app.emit("dock://menu", on);
}

/// Open a menu beside the dock at `(x, y)`: CSS px in the calling dock window,
/// on the bar's inner face.
// Async: building a webview inside a sync (main-thread) command deadlocks WebView2.
#[tauri::command(async)]
pub fn dock_menu_open(app: AppHandle, window: tauri::WebviewWindow, kind: String, x: f64, y: f64, app_id: Option<String>) -> Result<(), String> {
    open_menu(&app, &Companion::Page(window), kind, (x, y), app_id)
}

/// The same for a dock drawn either way.
pub fn open_menu(app: &AppHandle<Wry>, window: &Companion<Wry>, kind: String, (x, y): (f64, f64), app_id: Option<String>) -> Result<(), String> {
    if !matches!(kind.as_str(), "bar" | "start" | "app" | "tray" | "more" | "calendar" | "volume" | "stats" | "weather") || !x.is_finite() || !y.is_finite() {
        return Err("Unknown menu.".into());
    }
    let w = ensure_window(app)?;
    let ((left, top, ..), scale) = window.rect().zip(window.scale()).ok_or("The dock is gone.")?;
    if let Ok(mut a) = ANCHOR.lock() {
        *a = (left + (x * scale) as i32, top + (y * scale) as i32);
    }
    let dock = window.label().to_string();
    let payload = OpenPayload { kind, app_id, dock };
    if let Ok(mut p) = PENDING.lock() {
        *p = Some(payload.clone());
    }
    let _ = w.emit_to(LABEL, "dockmenu://open", payload);
    set_open(app, true);
    Ok(())
}

/// The menu measured itself: size and place the window, then show it.
#[tauri::command]
pub fn dock_menu_fit(app: AppHandle, width: f64, height: f64) -> Result<f64, String> {
    let w = app.get_webview_window(LABEL).ok_or("No menu.")?;
    let anchor = ANCHOR.lock().map(|a| *a).unwrap_or_default();
    let (mon, scale) = monitor_at(&app, anchor).ok_or("No screen.")?;
    let edge = super::edge(&app);
    let (gap, margin) = ((GAP * scale) as i32, (MARGIN * scale) as i32);
    // Never taller than the room beside the dock: the content scrolls instead.
    let room = popup_room(edge, mon, anchor.1, gap, margin) as f64 / scale;
    let css_h = height.clamp(40.0, room.max(120.0));
    let css_w = width.clamp(120.0, 640.0);
    let (pw, ph) = ((css_w * scale).round() as i32, (css_h * scale).round() as i32);
    let (x, y) = place_popup(edge, mon, anchor, (pw, ph), gap, margin, false);
    let _ = w.set_size(PhysicalSize::new(pw as u32, ph as u32));
    let _ = w.set_position(PhysicalPosition::new(x, y));
    if !w.is_visible().unwrap_or(false) {
        w.show().map_err(|e| e.to_string())?;
        if let Ok(h) = w.hwnd() {
            super::apps::force_foreground(h.0 as isize);
        }
        let _ = w.set_focus();
    }
    Ok(css_h)
}

/// The open request the menu page may have missed while it was starting.
#[tauri::command]
pub fn dock_menu_pending() -> Option<OpenPayload> {
    PENDING.lock().ok().and_then(|mut p| p.take())
}

#[tauri::command]
pub fn dock_menu_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.hide();
    }
    // Over with: a page made for a hover later must not open it again.
    if let Ok(mut p) = PENDING.lock() {
        *p = None;
    }
    set_open(&app, false);
}

#[cfg(test)]
mod tests {
    use super::{place_popup, popup_room};
    use crate::dock::appbar::{Edge, Rect};

    const MON: Rect = Rect { left: 0, top: 0, right: 1920, bottom: 1080 };

    #[test]
    fn popups_open_beside_the_dock_and_stay_on_screen() {
        // Bottom dock: above the bar, centred on the icon.
        assert_eq!(place_popup(Edge::Bottom, MON, (960, 1024), (200, 300), 10, 8, false), (860, 714));
        // ...but never off the left edge.
        assert_eq!(place_popup(Edge::Bottom, MON, (20, 1024), (200, 300), 10, 8, false), (8, 714));
        // Left dock: to the right of the bar, centred, kept below the top.
        assert_eq!(place_popup(Edge::Left, MON, (56, 40), (200, 300), 10, 8, false), (66, 8));
        // Right dock: to the left of the bar, starting at the anchor.
        assert_eq!(place_popup(Edge::Right, MON, (1864, 500), (200, 300), 10, 8, true), (1654, 500));
        assert_eq!(popup_room(Edge::Bottom, MON, 1024, 10, 8), 1006);
        assert_eq!(popup_room(Edge::Left, MON, 500, 10, 8), 1064);
    }
}
