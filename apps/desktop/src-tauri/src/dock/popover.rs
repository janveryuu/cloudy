//! Dock menus (dock, Start, app, tray, overflow) live in their own window
//! instead of inside the dock: they can be as tall as they need, scroll,
//! take keyboard focus and sit on real Acrylic glass.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, Wry};

pub const LABEL: &str = "dockmenu";
/// Bar top above the dock window's bottom edge (gap + bar), CSS px.
const BAR_TOP: f64 = 56.0;
const GAP: f64 = 10.0;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenPayload {
    kind: String,
    app_id: Option<String>,
    dock: String,
}

/// Where the open menu hangs from: screen anchor x and the bar's top y (physical px).
static ANCHOR: std::sync::Mutex<(i32, i32)> = std::sync::Mutex::new((0, 0));

fn ensure_window(app: &AppHandle<Wry>) -> Result<tauri::WebviewWindow, String> {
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
        .inspect(super::apply_capture_policy)
        .map_err(|e| e.to_string())
}

fn set_open(app: &AppHandle<Wry>, on: bool) {
    // Auto-hidden docks stay up while a menu is open.
    let _ = app.emit("dock://menu", on);
}

/// Open a menu above `anchor_x` (CSS px in the calling dock window).
#[tauri::command]
pub fn dock_menu_open(app: AppHandle, window: tauri::WebviewWindow, kind: String, anchor_x: f64, app_id: Option<String>) -> Result<(), String> {
    if !matches!(kind.as_str(), "bar" | "start" | "app" | "tray" | "more") || !anchor_x.is_finite() {
        return Err("Unknown menu.".into());
    }
    let w = ensure_window(&app)?;
    let (p, s, scale) = (
        window.outer_position().map_err(|e| e.to_string())?,
        window.outer_size().map_err(|e| e.to_string())?,
        window.scale_factor().map_err(|e| e.to_string())?,
    );
    if let Ok(mut a) = ANCHOR.lock() {
        *a = (p.x + (anchor_x * scale) as i32, p.y + s.height as i32 - (BAR_TOP * scale) as i32);
    }
    let dock = window.label().to_string();
    let _ = w.emit_to(LABEL, "dockmenu://open", OpenPayload { kind, app_id, dock });
    set_open(&app, true);
    Ok(())
}

/// The menu measured itself: size and place the window, then show it.
#[tauri::command]
pub fn dock_menu_fit(app: AppHandle, width: f64, height: f64) -> Result<f64, String> {
    let w = app.get_webview_window(LABEL).ok_or("No menu.")?;
    let (ax, top) = ANCHOR.lock().map(|a| *a).unwrap_or_default();
    let mon = w
        .available_monitors()
        .ok()
        .and_then(|ms| {
            ms.into_iter().find(|m| {
                let (mx, my) = (m.position().x, m.position().y);
                ax >= mx && ax < mx + m.size().width as i32 && top >= my && top <= my + m.size().height as i32
            })
        })
        .or_else(|| w.primary_monitor().ok().flatten())
        .ok_or("No screen.")?;
    let scale = mon.scale_factor();
    // Never taller than the space above the dock: the content scrolls instead.
    let room = (top - mon.position().y) as f64 / scale - GAP * 2.0;
    let css_h = height.clamp(40.0, room.max(120.0));
    let css_w = width.clamp(120.0, 640.0);
    let (pw, ph) = ((css_w * scale).round() as i32, (css_h * scale).round() as i32);
    let min_x = mon.position().x + (8.0 * scale) as i32;
    let max_x = mon.position().x + mon.size().width as i32 - pw - (8.0 * scale) as i32;
    let x = (ax - pw / 2).clamp(min_x, max_x.max(min_x));
    let y = top - (GAP * scale) as i32 - ph;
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

#[tauri::command]
pub fn dock_menu_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.hide();
    }
    set_open(&app, false);
}
