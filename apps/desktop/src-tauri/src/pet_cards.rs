//! Usage, sessions and reminder cards beside the native pet: a page that opens
//! over the pet's window when something is shown and closes again after a while.

use std::sync::Mutex;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};

pub const LABEL: &str = "petcards";

/// `{ cards: bool, reminder: kind | null }`, as the pet last asked.
static STATE: Mutex<Value> = Mutex::new(Value::Null);

fn showing(state: &Value) -> bool {
    state["cards"].as_bool().unwrap_or(false) || state["reminder"].is_string()
}

/// Shows or clears the cards. Returns at once; the page may take a moment the first time.
pub fn set(app: &AppHandle, state: Value) {
    let show = showing(&state);
    if let Ok(mut s) = STATE.lock() {
        *s = state.clone();
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if show {
            if let Err(e) = open(&app) {
                log::warn!("pet cards: {e}");
            }
        }
        let _ = app.emit_to(LABEL, "petcards://state", state);
    });
}

fn open(app: &AppHandle) -> Result<(), String> {
    let w = crate::windows::ensure(app, LABEL)?;
    let pet = crate::pet_window::pet(app).ok_or("no pet")?;
    let (x, y, width, height) = pet.rect().ok_or("no pet window")?;
    let err = |e: tauri::Error| e.to_string();
    w.set_position(PhysicalPosition::new(x, y)).map_err(err)?;
    w.set_size(PhysicalSize::new(width, height)).map_err(err)?;
    w.show().map_err(err)
}

#[tauri::command(async)]
pub fn pet_cards_state() -> Value {
    STATE.lock().map(|s| s.clone()).unwrap_or_default()
}

/// The page finished closing its cards. Kept hidden for a while, then released.
#[tauri::command(async)]
pub fn pet_cards_closed(app: AppHandle) {
    let show = STATE.lock().is_ok_and(|s| showing(&s));
    if let (false, Some(w)) = (show, app.get_webview_window(LABEL)) {
        let _ = w.hide();
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn a_reminder_or_open_cards_show_the_page() {
        assert!(super::showing(&json!({ "cards": true, "reminder": null })));
        assert!(super::showing(&json!({ "cards": false, "reminder": "water" })));
        assert!(!super::showing(&json!({ "cards": false, "reminder": null })));
        assert!(!super::showing(&serde_json::Value::Null));
    }
}
