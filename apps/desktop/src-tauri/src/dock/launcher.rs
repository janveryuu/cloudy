//! The Cloudy start menu ("launcher"): search every installed app, pinned
//! apps, quick settings. Opens above the Start button of the dock it was
//! called from, or on the monitor under the cursor for the Win key.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, Wry};

pub const LABEL: &str = "launcher";
const W: f64 = 400.0;
const H: f64 = 540.0;
/// Bar top above the dock window's bottom edge (gap + bar), CSS px.
const BAR_TOP: f64 = 56.0;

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

/// Each dock's Start-button left edge (CSS px from the dock window's left).
static START_X: Mutex<std::collections::BTreeMap<String, f64>> = Mutex::new(std::collections::BTreeMap::new());

/// The dock reports where its Start button sits, so the Win key opens the menu there.
#[tauri::command]
pub fn dock_start_anchor(window: tauri::WebviewWindow, x: f64) {
    if super::is_dock_label(window.label()) && x.is_finite() {
        if let Ok(mut m) = START_X.lock() {
            m.insert(window.label().to_string(), x);
        }
    }
}

static INDEX: Mutex<Option<(Instant, Vec<IndexedApp>)>> = Mutex::new(None);
const INDEX_TTL: Duration = Duration::from_secs(90);

fn ensure_window(app: &AppHandle<Wry>) -> Result<tauri::WebviewWindow, String> {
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
        .inspect(super::apply_capture_policy)
        .map_err(|e| e.to_string())
}

/// Open (or close) the launcher above a dock's Start button.
pub fn toggle(app: &AppHandle<Wry>, dock: Option<&tauri::WebviewWindow>, anchor_x: f64) -> Result<bool, String> {
    let w = ensure_window(app)?;
    if w.is_visible().unwrap_or(false) {
        w.hide().map_err(|e| e.to_string())?;
        set_open(app, false);
        return Ok(false);
    }
    // Which dock: the caller, else the one on the monitor under the cursor.
    let dock = match dock {
        Some(d) => Some(d.clone()),
        None => {
            let cursor = app.cursor_position().ok();
            app.webview_windows().into_iter().filter(|(l, _)| super::is_dock_label(l)).map(|(_, w)| w).find(|d| {
                match (cursor, d.outer_position(), d.outer_size()) {
                    (Some(c), Ok(p), Ok(s)) => c.x >= p.x as f64 && c.x < (p.x + s.width as i32) as f64,
                    _ => false,
                }
            })
        }
    };
    if let Some(d) = dock {
        if let (Ok(p), Ok(s), Ok(scale), Ok(Some(mon))) = (d.outer_position(), d.outer_size(), d.scale_factor(), d.current_monitor()) {
            let ww = (W * scale) as i32;
            let wh = (H * scale) as i32;
            let mut x = p.x + (anchor_x * scale) as i32;
            if anchor_x <= 0.0 {
                // Win key: open over that dock's Start button, like a click on it.
                let start = START_X.lock().ok().and_then(|m| m.get(d.label()).copied());
                x = match start {
                    Some(sx) => p.x + (sx * scale) as i32,
                    None => p.x + s.width as i32 / 2 - ww / 2,
                };
            }
            let min_x = mon.position().x + (8.0 * scale) as i32;
            let max_x = mon.position().x + mon.size().width as i32 - ww - (8.0 * scale) as i32;
            x = x.clamp(min_x, max_x.max(min_x));
            let y = p.y + s.height as i32 - ((BAR_TOP + 12.0) * scale) as i32 - wh;
            let _ = w.set_position(PhysicalPosition::new(x, y));
        }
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
pub async fn dock_toggle_launcher(app: AppHandle, window: tauri::WebviewWindow, anchor_x: f64) -> Result<bool, String> {
    let dock = super::is_dock_label(window.label()).then_some(window);
    toggle(&app, dock.as_ref(), anchor_x)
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
