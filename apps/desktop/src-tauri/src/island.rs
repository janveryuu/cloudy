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
