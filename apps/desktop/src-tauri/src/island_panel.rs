//! The open island: a page that takes over from the native resting one.
//!
//! The native island grows at once when the user points at it and asks for the
//! page. When both the page and the growing are done, the page appears in the
//! same spot and the native one steps aside. After the page folds itself up
//! again, the native island comes back and the page is let go a little later.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};

use crate::island::{ISLAND_LABEL, REST_LABEL};
use crate::pet_window::companion;

/// What to open: `{ page, shelf, dropping, count, asking, floating }`. None while nothing is wanted.
static WANTED: Mutex<Option<Value>> = Mutex::new(None);
/// The page is the island on screen right now.
static UP: AtomicBool = AtomicBool::new(false);

pub fn is_up() -> bool {
    UP.load(Ordering::SeqCst)
}

/// The page may be released while it is hidden, but only if there is a native island to come back to.
pub fn releasable() -> &'static str {
    #[cfg(windows)]
    if !is_up() && crate::native::handle(REST_LABEL).is_some() {
        return ISLAND_LABEL;
    }
    ""
}

fn wanted() -> std::sync::MutexGuard<'static, Option<Value>> {
    WANTED.lock().unwrap_or_else(|e| e.into_inner())
}

/// Builds the page ahead of time: the cursor just reached the island.
pub fn warm(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = crate::island::create(&app, true) {
            log::warn!("island page: {e}");
        }
    });
}

/// Gets the page ready with this request. It answers with `island_panel_ready`.
pub fn open(app: &AppHandle, request: Value) {
    *wanted() = Some(request.clone());
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = crate::island::create(&app, true) {
            log::error!("island page: {e}");
            *wanted() = None;
            tell(&app, "panel://failed", Value::Null);
            return;
        }
        // A page still loading asks for the request itself.
        let _ = app.emit_to(ISLAND_LABEL, "panel://open", request);
    });
}

/// The cursor left before the page was there.
pub fn cancel(app: &AppHandle) {
    if wanted().take().is_some() {
        let _ = app.emit_to(ISLAND_LABEL, "panel://cancel", ());
    }
}

/// The native island has grown and the page is ready: swap them.
pub fn swap(app: &AppHandle) {
    if wanted().take().is_none() {
        return;
    }
    UP.store(true, Ordering::SeqCst);
    let app = app.clone();
    std::thread::spawn(move || {
        let (Some(rest), Some(page)) = (companion(&app, REST_LABEL), app.get_webview_window(ISLAND_LABEL)) else {
            UP.store(false, Ordering::SeqCst);
            return tell(&app, "panel://failed", Value::Null);
        };
        if let Some((x, y, w, h)) = rest.rect() {
            let _ = page.set_position(PhysicalPosition::new(x, y));
            let _ = page.set_size(PhysicalSize::new(w, h));
        }
        let _ = page.show();
        let _ = app.emit_to(ISLAND_LABEL, "panel://shown", ());
        // Both show the same shape for a moment, so nothing flickers.
        std::thread::sleep(OVERLAP);
        if is_up() {
            rest.show(false);
        }
    });
}

/// Two frames on a slow screen.
const OVERLAP: std::time::Duration = std::time::Duration::from_millis(50);

fn tell(app: &AppHandle, event: &str, payload: Value) {
    if let Some(rest) = companion(app, REST_LABEL) {
        rest.send(event, payload);
    }
}

/// The page asks what it should open with.
#[tauri::command(async)]
pub fn island_panel_request() -> Option<Value> {
    wanted().clone()
}

/// The page has drawn itself open.
#[tauri::command(async)]
pub fn island_panel_ready(app: AppHandle) {
    tell(&app, "panel://ready", Value::Null);
}

/// The page folded itself up again: the native island takes its place.
#[tauri::command(async)]
pub fn island_panel_closed(app: AppHandle, page: String, hidden: bool, floating: bool, inside: bool) {
    if !UP.swap(false, Ordering::SeqCst) {
        return;
    }
    let (Some(rest), Some(window)) = (companion(&app, REST_LABEL), companion(&app, ISLAND_LABEL)) else { return };
    if let Some((x, y, ..)) = window.rect() {
        rest.move_to(x, y);
    }
    rest.send("panel://closed", json!({ "page": page, "hidden": hidden, "floating": floating, "inside": inside }));
    let wanted = crate::companions::visible_for(&crate::settings::get(&app, "app.mode")).1;
    if wanted && !crate::companions::QUITTING.load(Ordering::Relaxed) {
        rest.show(true);
        std::thread::sleep(OVERLAP);
    }
    if !is_up() {
        window.show(false);
    }
}

/// The native island is gone for good: whatever page is left becomes the island.
pub fn retire(app: &AppHandle) {
    UP.store(false, Ordering::SeqCst);
    *wanted() = None;
    if let Some(w) = app.get_webview_window(ISLAND_LABEL) {
        let _ = w.destroy();
    }
}
