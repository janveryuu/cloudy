//! The Cloudy start menu ("launcher"): search every installed app, pinned
//! apps, quick settings. Opens above the Start button of the dock it was
//! called from, or on the monitor under the cursor for the Win key.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, Wry};

use crate::pet_window::Companion;

pub const LABEL: &str = "launcher";
const W: f64 = 400.0;
const H: f64 = 540.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedApp {
    pub name: String,
    /// `shell:AppsFolder\<id>`: launch target and icon key.
    pub target: String,
}

/// Whether the launcher is showing (read by the Win-key hook, so it must be cheap).
static OPEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn is_open() -> bool {
    OPEN.load(std::sync::atomic::Ordering::Relaxed)
}

fn set_open(app: &AppHandle<Wry>, on: bool) {
    OPEN.store(on, std::sync::atomic::Ordering::Relaxed);
    // Auto-hidden docks stay up while the launcher is open.
    let _ = app.emit("dock://launcher", on);
}

/// Each dock's Start button: the bar's inner face at its leading edge (CSS px in the dock window).
static START: Mutex<std::collections::BTreeMap<String, (f64, f64)>> = Mutex::new(std::collections::BTreeMap::new());

/// The dock reports where its Start button sits, so the Win key opens the menu there.
#[tauri::command]
pub fn dock_start_anchor(window: tauri::WebviewWindow, x: f64, y: f64) {
    if super::is_dock_label(window.label()) {
        start_at(window.label(), x, y);
    }
}

pub fn start_at(dock: &str, x: f64, y: f64) {
    if x.is_finite() && y.is_finite() {
        if let Ok(mut m) = START.lock() {
            m.insert(dock.to_owned(), (x, y));
        }
    }
}

static INDEX: Mutex<Option<(Instant, Vec<IndexedApp>)>> = Mutex::new(None);
const INDEX_TTL: Duration = Duration::from_secs(90);

/// The cursor rests on something that opens this: have it ready, still hidden.
pub fn warm(app: &AppHandle<Wry>) -> Result<(), String> {
    crate::windows::used(LABEL);
    ensure_window(app).map(drop)
}

fn ensure_window(app: &AppHandle<Wry>) -> Result<tauri::WebviewWindow, String> {
    // A click may come while the page is being made for the hover before it.
    static MAKING: Mutex<()> = Mutex::new(());
    let _one = MAKING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    super::dock_webview(app, LABEL, WebviewUrl::App("index.html?window=launcher".into()))
        .title("Cloudy menu")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .inner_size(W, H)
        .build()
        .inspect(super::apply_page_capture_policy)
        .map_err(|e| e.to_string())
}

/// Open (or close) the launcher beside a dock's Start button. `anchor` is a
/// point in the dock window (CSS px); `None` uses the Start button (Win key).
pub fn toggle(app: &AppHandle<Wry>, dock: Option<&Companion<Wry>>, anchor: Option<(f64, f64)>) -> Result<bool, String> {
    let w = ensure_window(app)?;
    if w.is_visible().unwrap_or(false) {
        w.hide().map_err(|e| e.to_string())?;
        set_open(app, false);
        return Ok(false);
    }
    // Which dock: the caller, else the one under the cursor.
    let found = match dock {
        Some(_) => None,
        None => {
            let cursor = app.cursor_position().ok();
            super::docks(app).into_iter().find(|d| match (cursor, d.rect()) {
                (Some(c), Some((x, y, w, h))) => c.x >= x as f64 && c.x < (x + w as i32) as f64 && c.y >= y as f64 && c.y < (y + h as i32) as f64,
                _ => false,
            })
        }
    };
    let placed = dock.or(found.as_ref()).and_then(|d| {
        let ((left, top, ..), scale) = d.rect().zip(d.scale())?;
        let (ax, ay) = anchor.or_else(|| START.lock().ok().and_then(|m| m.get(d.label()).copied()))?;
        let pt = (left + (ax * scale) as i32, top + (ay * scale) as i32);
        let (mon, scale) = super::popover::monitor_at(app, pt)?;
        let size = ((W * scale) as i32, (H * scale) as i32);
        Some(super::popover::place_popup(super::edge(app), mon, pt, size, (12.0 * scale) as i32, (8.0 * scale) as i32, true))
    });
    if let Some((x, y)) = placed {
        let _ = w.set_position(PhysicalPosition::new(x, y));
    } else if let Ok(Some(m)) = app.primary_monitor() {
        // No dock: open centred near the bottom of the main screen.
        let scale = m.scale_factor();
        let x = m.position().x + (m.size().width as i32 - (W * scale) as i32) / 2;
        let y = m.position().y + m.size().height as i32 - ((H + 80.0) * scale) as i32;
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
    let _ = app.emit_to(LABEL, "launcher://open", ());
    w.show().map_err(|e| e.to_string())?;
    set_open(app, true);
    // Win the foreground first (the click came through the non-activating
    // dock), then hand keyboard focus to the web view inside.
    if let Ok(h) = w.hwnd() {
        super::apps::force_foreground(h.0 as isize);
    }
    let _ = w.set_focus();
    Ok(true)
}

#[tauri::command]
pub async fn dock_toggle_launcher(app: AppHandle, window: tauri::WebviewWindow, x: Option<f64>, y: Option<f64>) -> Result<bool, String> {
    let dock = super::is_dock_label(window.label()).then_some(Companion::Page(window));
    let anchor = x.zip(y).filter(|(x, y)| x.is_finite() && y.is_finite());
    toggle(&app, dock.as_ref(), anchor)
}

#[tauri::command]
pub fn launcher_hide(app: AppHandle) {
    set_open(&app, false);
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.hide();
    }
}

/// Every app from Start's "All apps" list (cached briefly).
#[tauri::command]
pub async fn dock_app_index() -> Vec<IndexedApp> {
    if let Some((at, list)) = INDEX.lock().ok().and_then(|g| g.clone()) {
        if at.elapsed() < INDEX_TTL {
            return list;
        }
    }
    let list = tauri::async_runtime::spawn_blocking(platform::index).await.unwrap_or_default();
    if let Ok(mut g) = INDEX.lock() {
        *g = Some((Instant::now(), list.clone()));
    }
    list
}

/// Only targets Cloudy itself offered may be launched from the UI.
pub fn is_known_target(target: &str) -> bool {
    // System tools the dock panels open.
    if matches!(target, "taskmgr" | "ms-screenclip:") {
        return true;
    }
    if target.starts_with("ms-settings:") && target.len() < 64 && target.chars().all(|c| c.is_ascii_alphanumeric() || ":-".contains(c)) {
        return true;
    }
    INDEX
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|(_, l)| l.iter().any(|a| a.target == target)))
        .unwrap_or(false)
}

/// Signed-in user's first name for the menu footer.
#[tauri::command]
pub fn dock_user_name() -> String {
    std::env::var("USERNAME").unwrap_or_default().chars().take(40).collect()
}

#[cfg(windows)]
mod platform {
    use super::IndexedApp;
    use windows::core::HSTRING;
    use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        IEnumShellItems, IShellItem, SHCreateItemFromParsingName, BHID_EnumItems, SIGDN_NORMALDISPLAY, SIGDN_PARENTRELATIVEPARSING,
    };

    fn name(item: &IShellItem, kind: windows::Win32::UI::Shell::SIGDN) -> Option<String> {
        // SAFETY: returned string is freed.
        unsafe {
            let p = item.GetDisplayName(kind).ok()?;
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as _));
            s
        }
    }

    pub fn index() -> Vec<IndexedApp> {
        let mut out = Vec::new();
        // SAFETY: COM enumeration of the Apps folder on an STA thread.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let Ok(folder) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from("shell:AppsFolder"), None) else { return out };
            let Ok(items) = folder.BindToHandler::<_, IEnumShellItems>(None, &BHID_EnumItems) else { return out };
            loop {
                let mut batch: [Option<IShellItem>; 32] = Default::default();
                let mut got = 0u32;
                if items.Next(&mut batch, Some(&mut got)).is_err() || got == 0 {
                    break;
                }
                for item in batch.iter().take(got as usize).flatten() {
                    let (Some(n), Some(id)) = (name(item, SIGDN_NORMALDISPLAY), name(item, SIGDN_PARENTRELATIVEPARSING)) else { continue };
                    let lower = n.to_lowercase();
                    if lower.contains("uninstall") || lower.ends_with("readme") || lower.contains("release notes") {
                        continue;
                    }
                    out.push(IndexedApp { name: n, target: format!("shell:AppsFolder\\{id}") });
                }
                if out.len() > 2000 {
                    break;
                }
            }
        }
        out.sort_by_key(|a| a.name.to_lowercase());
        out.dedup_by(|a, b| a.name == b.name && a.target == b.target);
        out
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn index() -> Vec<super::IndexedApp> {
        Vec::new()
    }
}
