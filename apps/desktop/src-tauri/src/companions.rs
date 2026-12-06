//! Cloudy Home and the desktop companions (pet + notch island).
//!
//! Cloudy Home opens first (on first run, or every launch if the user wants);
//! the pet and island stay hidden until the user launches them or closes Home.
//! The `app.mode` setting picks which companions appear: both, pet or island.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::{island::ISLAND_LABEL, pet_window::PET_LABEL, settings};

pub const HOME_LABEL: &str = "home";

static LAUNCHED: AtomicBool = AtomicBool::new(false);
/// Set once Cloudy is quitting, so closing windows can't bring companions back.
pub static QUITTING: AtomicBool = AtomicBool::new(false);
static NEXT_SECTION: Mutex<Option<String>> = Mutex::new(None);

/// Sections Home can be opened on.
const SECTIONS: &[&str] = &[
    "overview", "pet", "store", "farm", "lab", "focus", "agents", "reminders", "appearance", "account", "data",
    "help", "settings",
];

/// Which companions a mode shows: (pet, island).
pub fn visible_for(mode: &str) -> (bool, bool) {
    match mode {
        "pet" => (true, false),
        "island" => (false, true),
        _ => (true, true),
    }
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CompanionsState {
    launched: bool,
    mode: String,
}

fn state<R: Runtime>(app: &AppHandle<R>) -> CompanionsState {
    CompanionsState { launched: LAUNCHED.load(Ordering::Relaxed), mode: settings::get(app, "app.mode") }
}

/// Show or hide the pet and island to match `app.mode`. No-op until launched.
pub fn apply<R: Runtime>(app: &AppHandle<R>) {
    if QUITTING.load(Ordering::Relaxed) {
        return;
    }
    if LAUNCHED.load(Ordering::Relaxed) {
        let (pet, island) = visible_for(&settings::get(app, "app.mode"));
        for (label, on) in [(PET_LABEL, pet), (ISLAND_LABEL, island)] {
            if let Some(w) = app.get_webview_window(label) {
                let _ = if on { w.show() } else { w.hide() };
            }
        }
        if !pet {
            if let Some(menu) = app.get_webview_window(crate::island::MENU_LABEL) {
                let _ = menu.hide();
            }
        }
    }
    let _ = app.emit("companions://changed", state(app));
}

/// Bring out the companions. Calling it again re-shows a pet the user hid.
pub fn launch<R: Runtime>(app: &AppHandle<R>) {
    if !LAUNCHED.swap(true, Ordering::Relaxed) {
        log::info!("companions launched ({})", settings::get(app, "app.mode"));
    }
    apply(app);
}

/// Open Cloudy Home, optionally on a section.
pub fn open<R: Runtime>(app: &AppHandle<R>, section: Option<&str>) -> Result<(), String> {
    if let Some(s) = section.filter(|s| SECTIONS.contains(s)) {
        if let Ok(mut n) = NEXT_SECTION.lock() {
            *n = Some(s.to_owned());
        }
        let _ = app.emit_to(HOME_LABEL, "home://go", s);
    }
    let w = crate::windows::show(app, HOME_LABEL)?;
    if w.is_minimized().unwrap_or(false) {
        let _ = w.unminimize();
    }
    Ok(())
}

#[tauri::command]
pub async fn home_open(app: AppHandle, section: Option<String>) -> Result<(), String> {
    open(&app, section.as_deref())
}

#[tauri::command(async)]
pub fn home_take_section() -> Option<String> {
    NEXT_SECTION.lock().ok().and_then(|mut v| v.take())
}

#[tauri::command(async)]
pub fn companions_state(app: AppHandle) -> CompanionsState {
    state(&app)
}

/// Launch the companions. `close_home` also closes Cloudy Home.
#[tauri::command(async)]
pub fn companions_launch(app: AppHandle, close_home: bool) {
    launch(&app);
    if close_home {
        if let Some(w) = app.get_webview_window(HOME_LABEL) {
            let _ = w.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::visible_for;

    #[test]
    fn modes_pick_companions() {
        assert_eq!(visible_for("both"), (true, true));
        assert_eq!(visible_for("pet"), (true, false));
        assert_eq!(visible_for("island"), (false, true));
        assert_eq!(visible_for("garbage"), (true, true));
    }
}
