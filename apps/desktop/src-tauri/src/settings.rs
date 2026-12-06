//! User settings exposed to the UI. Only whitelisted keys can be read or
//! written from the webviews; values are short strings.

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::store::{self, Store};

const STARTING: &str = "Cloudy is still starting up. Try again in a moment.";

/// (key, default)
pub const KEYS: &[(&str, &str)] = &[
    ("onboarded", "0"),
    ("onboarding.step", "signin"),
    ("activity.enabled", "0"),
    ("pet.main", "cloudy"),
    ("pet.name", "Cloudy"),
    ("pet.classic", "vanilla"),
    ("sounds.enabled", "1"),
    ("island.enabled", "1"),
    ("autostart", "1"),
    ("lang", "auto"),
    ("perf.mode", "auto"),
    ("app.mode", "both"),
    ("home.onLaunch", "1"),
    ("home.look", "light"),
    // Pet menu theme. Empty = not chosen yet (the UI migrates its old local copy).
    ("menu.theme", ""),
    ("menu.theme.light", ""),
    ("menu.theme.dark", ""),
];

/// Menu theme ids; must match THEMES in src/lib/theme.ts.
const THEME_IDS: &[&str] =
    &["cream", "dark", "glass", "glassdark", "night", "matcha", "sakura", "ocean", "sunset", "mono", "contrast"];

pub fn get<R: Runtime>(app: &AppHandle<R>, key: &str) -> String {
    let default = KEYS.iter().find(|(k, _)| *k == key).map(|(_, d)| *d).unwrap_or("");
    app.try_state::<Store>()
        .and_then(|s| s.0.lock().ok().and_then(|c| store::get_setting(&c, key)))
        .unwrap_or_else(|| default.to_owned())
}

#[tauri::command(async)]
pub fn settings_get(app: AppHandle) -> serde_json::Map<String, serde_json::Value> {
    KEYS.iter()
        .map(|(k, _)| (k.to_string(), serde_json::Value::String(get(&app, k))))
        .collect()
}

/// Settings with a fixed set of choices; anything else is rejected.
fn allowed_values(key: &str) -> Option<&'static [&'static str]> {
    match key {
        "pet.main" => Some(&["cloudy", "puff", "nova", "mochi"]),
        "pet.classic" => Some(&["vanilla", "seal", "pup", "turtle", "mouse"]),
        "app.mode" => Some(&["both", "pet", "island"]),
        "home.look" => Some(&["system", "light", "dark"]),
        "menu.theme" => Some(&[
            "auto", "cream", "dark", "glass", "glassdark", "night", "matcha", "sakura", "ocean", "sunset", "mono", "contrast",
        ]),
        "menu.theme.light" | "menu.theme.dark" => Some(THEME_IDS),
        "home.onLaunch" | "autostart" | "sounds.enabled" | "activity.enabled" | "onboarded" => Some(&["0", "1"]),
        "onboarding.step" => Some(&["signin", "pet", "companions", "typing", "nudges", "agents", "launch"]),
        _ => None,
    }
}

#[tauri::command(async)]
pub fn settings_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    if !KEYS.iter().any(|(k, _)| *k == key) {
        return Err("Unknown setting.".into());
    }
    let value: String = value.chars().take(40).collect();
    if let Some(allowed) = allowed_values(&key) {
        if !allowed.contains(&value.as_str()) {
            return Err("That choice isn't available.".into());
        }
    }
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
    if key == "app.mode" {
        crate::companions::apply(&app);
    }
    let _ = app.emit("settings://changed", serde_json::json!({ "key": key, "value": value }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::allowed_values;

    #[test]
    fn pet_choices_are_checked() {
        let classic = allowed_values("pet.classic").unwrap();
        assert!(classic.contains(&"vanilla") && classic.contains(&"mouse"));
        assert!(!classic.contains(&"axolotl"));
        assert!(allowed_values("pet.main").unwrap().contains(&"mochi"));
        assert!(allowed_values("pet.name").is_none());
        assert!(allowed_values("app.mode").unwrap().contains(&"island"));
        assert!(!allowed_values("home.onLaunch").unwrap().contains(&"yes"));
        assert!(allowed_values("menu.theme").unwrap().contains(&"auto"));
        assert!(!allowed_values("menu.theme.dark").unwrap().contains(&"auto"));
    }

    #[test]
    fn theme_ids_match_the_ui() {
        let ui = include_str!("../../src/lib/theme.ts");
        let start = ui.find("export const THEMES = [").expect("THEMES list");
        let list = &ui[start..start + ui[start..].find("] as const").expect("end of THEMES")];
        for id in super::THEME_IDS {
            assert!(list.contains(&format!("id: \"{id}\"")), "{id} missing from theme.ts");
        }
        assert_eq!(list.matches("{ id: \"").count(), super::THEME_IDS.len(), "theme.ts has a theme the core doesn't know");
    }
}
