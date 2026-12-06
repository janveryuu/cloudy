//! User settings exposed to the UI. Only whitelisted keys can be read or
//! written from the webviews; values are short strings.

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::store::{self, Store};

const STARTING: &str = "Cloudy is still starting up. Try again in a moment.";

/// (key, default)
pub const KEYS: &[(&str, &str)] = &[
    ("onboarded", "0"),
    ("activity.enabled", "0"),
    ("pet.main", "cloudy"),
    ("pet.name", "Cloudy"),
    ("sounds.enabled", "1"),
    ("island.enabled", "1"),
    ("autostart", "1"),
    // Dock (replaces the Windows taskbar while on).
    ("dock.enabled", "0"),
    ("dock.theme", "oat"),
    ("dock.bulge", "1"),
    ("dock.monitors", "all"),
    ("dock.startWidth", "48"),
    ("dock.startImage", ""),
    ("dock.startFit", "fill"),
    ("dock.playerDetached", "0"),
    ("dock.playerPos", ""),
    ("dock.autohide", "0"),
    ("dock.winkey", "1"),
];

/// Keys the core writes but the UI may only read.
const INTERNAL: &[&str] = &["dock.taskbarHidden", "dock.taskbarState", "dock.seeded"];

pub fn get<R: Runtime>(app: &AppHandle<R>, key: &str) -> String {
    let default = KEYS.iter().find(|(k, _)| *k == key).map(|(_, d)| *d).unwrap_or("");
    app.try_state::<Store>()
        .and_then(|s| s.0.lock().ok().and_then(|c| store::get_setting(&c, key)))
        .unwrap_or_else(|| default.to_owned())
}

#[tauri::command]
pub fn settings_get(app: AppHandle) -> serde_json::Map<String, serde_json::Value> {
    KEYS.iter()
        .map(|(k, _)| (k.to_string(), serde_json::Value::String(get(&app, k))))
        .collect()
}

/// Write a setting from the core and tell every window.
pub fn set_value<R: Runtime>(app: &AppHandle<R>, key: &str, value: &str) -> Result<(), String> {
    if !KEYS.iter().any(|(k, _)| *k == key) && !INTERNAL.contains(&key) {
        return Err("Unknown setting.".into());
    }
    let value: String = value.chars().take(40).collect();
    {
        let store = app.try_state::<Store>().ok_or(STARTING)?;
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        store::set_setting(&conn, key, &value).map_err(|e| e.to_string())?;
    }
    if !INTERNAL.contains(&key) {
        let _ = app.emit("settings://changed", serde_json::json!({ "key": key, "value": value }));
    }
    Ok(())
}

#[tauri::command]
pub fn settings_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    if !KEYS.iter().any(|(k, _)| *k == key) {
        return Err("Unknown setting.".into());
    }
    let value: String = value.chars().take(40).collect();
    let value = sanitize(&key, value)?;
    {
        let store = app.try_state::<Store>().ok_or(STARTING)?;
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        store::set_setting(&conn, &key, &value).map_err(|e| e.to_string())?;
    }
    if key == "dock.enabled" || key == "dock.monitors" {
        // Creating windows from the IPC thread can deadlock on Windows.
        let a = app.clone();
        std::thread::spawn(move || crate::dock::apply(&a));
    }
    if key == "autostart" {
        use tauri_plugin_autostart::ManagerExt;
        let launcher = app.autolaunch();
        let _ = if value == "1" { launcher.enable() } else { launcher.disable() };
    }
    if key == "activity.enabled" {
        if let Some(c) = app.try_state::<std::sync::Arc<crate::activity::Counters>>() {
            c.enabled.store(value == "1", std::sync::atomic::Ordering::Relaxed);
        }
    }
    let _ = app.emit("settings://changed", serde_json::json!({ "key": key, "value": value }));
    Ok(())
}

/// Server-side validation for values the UI sends.
fn sanitize(key: &str, value: String) -> Result<String, String> {
    let bad = || "That value isn't allowed.".to_string();
    let one_of = |allowed: &[&str]| if allowed.contains(&value.as_str()) { Ok(value.clone()) } else { Err(bad()) };
    match key {
        "dock.enabled" | "dock.bulge" | "dock.playerDetached" | "dock.autohide" | "dock.winkey" | "onboarded"
        | "activity.enabled" | "sounds.enabled" | "island.enabled" | "autostart" => one_of(&["0", "1"]),
        "dock.theme" => one_of(&["oat", "obsidian", "porcelain", "cobalt", "amethyst", "teal", "lagoon", "rose", "tangerine", "glass"]),
        "dock.monitors" => one_of(&["all", "primary"]),
        "dock.startFit" => one_of(&["fill", "whole"]),
        "dock.startWidth" => value.parse::<u32>().map(|w| w.clamp(40, 260).to_string()).map_err(|_| bad()),
        // Only the core may point at files; the UI can only clear it.
        "dock.startImage" => {
            if value.is_empty() {
                Ok(value)
            } else {
                Err(bad())
            }
        }
        "dock.playerPos" => {
            let parts: Vec<&str> = value.split(',').collect();
            if value.is_empty() || (parts.len() == 2 && parts.iter().all(|n| n.trim().parse::<i32>().is_ok())) {
                Ok(value)
            } else {
                Err(bad())
            }
        }
        _ => Ok(value),
    }
}
