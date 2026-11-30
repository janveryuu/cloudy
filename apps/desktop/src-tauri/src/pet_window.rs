//! Pet window behaviour: taskbar perch placement and pixel-accurate
//! click-through. The window stays transparent to the mouse everywhere except
//! the pet's own hitbox, which the UI reports in window-relative CSS pixels.

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Runtime, WebviewWindow};

pub const PET_LABEL: &str = "pet";

/// Hitbox in CSS pixels relative to the window's top-left corner.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Hitbox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Default)]
pub struct PetState {
    pub hitbox: Mutex<Option<Hitbox>>,
}

/// Cursor position relative to the pet window, in CSS pixels.
#[derive(Clone, Serialize)]
struct CursorEvent {
    x: f64,
    y: f64,
    inside: bool,
}

#[tauri::command]
pub fn set_pet_hitbox(state: tauri::State<'_, PetState>, hitbox: Hitbox) {
    if let Ok(mut guard) = state.hitbox.lock() {
        *guard = Some(hitbox);
    }
}

/// Place the pet just above the taskbar, near the right edge of the primary monitor.
pub fn place_on_taskbar<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<()> {
    let Some(monitor) = window.primary_monitor()? else {
        return Ok(());
    };
    let area = monitor.work_area();
    let size = window.outer_size()?;
    let scale = monitor.scale_factor();
    let margin = (24.0 * scale) as i32;
    // An auto-hidden taskbar or a third-party dock does not shrink the work
    // area, so lift the pet clear of whatever floats along the bottom edge.
    let full_height = area.size.height >= monitor.size().height;
    let lift = if full_height { (110.0 * scale) as i32 } else { 0 };
    let x = area.position.x + area.size.width as i32 - size.width as i32 - margin;
    let y = area.position.y + area.size.height as i32 - size.height as i32 - lift;
    window.set_position(PhysicalPosition::new(x, y))?;
    Ok(())
}

/// Poll the cursor and flip click-through when it enters or leaves the pet.
/// Also forwards cursor movement so the pet's eyes can follow it even while
/// the window ignores mouse events.
pub fn spawn_click_through_loop<R: Runtime>(app: AppHandle<R>) {
    thread::spawn(move || {
        let mut ignoring: Option<bool> = None;
        let mut last_cursor = (f64::NAN, f64::NAN);
        loop {
            thread::sleep(Duration::from_millis(16));
            let Some(window) = app.get_webview_window(PET_LABEL) else {
                continue;
            };
            let (Ok(cursor), Ok(origin), Ok(scale)) = (
                app.cursor_position(),
                window.outer_position(),
                window.scale_factor(),
            ) else {
                continue;
            };
            let rel_x = (cursor.x - origin.x as f64) / scale;
            let rel_y = (cursor.y - origin.y as f64) / scale;

            let hitbox = app
                .state::<PetState>()
                .hitbox
                .lock()
                .ok()
                .and_then(|g| *g);
            let inside = hitbox.is_some_and(|h| {
                rel_x >= h.x && rel_x <= h.x + h.width && rel_y >= h.y && rel_y <= h.y + h.height
            });

            if ignoring != Some(!inside) {
                if window.set_ignore_cursor_events(!inside).is_ok() {
                    ignoring = Some(!inside);
                }
            }

            if (rel_x - last_cursor.0).abs() > 0.5 || (rel_y - last_cursor.1).abs() > 0.5 {
                last_cursor = (rel_x, rel_y);
                let _ = window.emit(
                    "pet://cursor",
                    CursorEvent {
                        x: rel_x,
                        y: rel_y,
                        inside,
                    },
                );
            }
        }
    });
}
