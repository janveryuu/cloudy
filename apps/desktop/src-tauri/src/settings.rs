//! User settings exposed to the UI. Only whitelisted keys can be read or
//! written from the webviews; values are short strings.

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::store::{self, Store};

const STARTING: &str = "Cloudy is still starting up. Try again in a moment.";

/// (key, default)
pub const KEYS: &[(&str, &str)] = &[
    ("onboarded", "0"),
    ("onboarding.step", "pet"),
    ("activity.enabled", "0"),
    ("pet.main", "cloudy"),
    ("pet.name", "Cloudy"),
    ("sounds.enabled", "1"),
    ("island.enabled", "1"),
    ("autostart", "1"),
    ("lang", "auto"),
];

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

#[tauri::command]
pub fn settings_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    if !KEYS.iter().any(|(k, _)| *k == key) {
        return Err("Unknown setting.".into());
    }
    let value: String = value.chars().take(40).collect();
    {
        let store = app.try_state::<Store>().ok_or(STARTING)?;
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        store::set_setting(&conn, &key, &value).map_err(|e| e.to_string())?;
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
