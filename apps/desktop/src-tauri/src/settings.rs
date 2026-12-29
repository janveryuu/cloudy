//! User settings exposed to the UI. Only whitelisted keys can be read or
//! written from the webviews; values are short strings.

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::store::{self, Store};

const STARTING: &str = "Cloudy is still starting up. Try again in a moment.";

/// (key, default)
pub const KEYS: &[(&str, &str)] = &[
    ("onboarded", "0"),
    // "1": the pet and the resting island are drawn without a web page. "0": pages draw them, as before.
    ("perf.native", "1"),
    ("onboarding.step", "signin"),
    ("activity.enabled", "0"),
    ("pet.main", "cloudy"),
    // Legacy single name, kept so old saves can migrate. The UI reads the per-pet names below.
    ("pet.name", "Cloudy"),
    // Each pet's own name. Empty = its default (Cloudy, Puff, Nova, Mochi).
    ("pet.name.cloudy", ""),
    ("pet.name.puff", ""),
    ("pet.name.nova", ""),
    ("pet.name.mochi", ""),
    ("pet.classic", "vanilla"),
    ("sounds.enabled", "1"),
    ("island.enabled", "1"),
    ("island.material", "satin"),
    ("island.color", "onyx"),
    // Island extras. Notifications read Windows' own toast history, so they're opt-in.
    ("island.pet", "1"),
    ("island.hud", "1"),
    ("island.privacy", "1"),
    ("island.power", "1"),
    ("island.downloads", "1"),
    ("island.notifications", "0"),
    ("island.devices", "1"),
    ("island.wifi", "1"),
    ("island.screenshots", "1"),
    ("island.trackChange", "1"),
    ("island.lyrics", ""),
    ("island.game", "auto"),
    ("island.helper", "0"),
    ("weather.units", "auto"),
    ("dock.weather", "1"),
    ("island.shelfExpire", "never"),
    ("island.shelfView", "grid"),
    ("autostart", "1"),
    ("lang", "auto"),
    ("perf.mode", "auto"),
    ("app.mode", "both"),
    ("home.onLaunch", "0"),
    ("home.look", "light"),
    ("home.theme", "sakura"),
    ("home.sidebar", "open"),
    ("user.kind", ""),
    ("quiet.enabled", "0"),
    ("quiet.from", "22"),
    ("quiet.to", "7"),
    // Pet menu theme. Empty = not chosen yet (the UI migrates its old local copy).
    ("menu.theme", ""),
    ("menu.theme.light", ""),
    ("menu.theme.dark", ""),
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
    ("dock.autohide", "1"),
    ("dock.winkey", "1"),
    ("dock.capture", "1"),
    ("dock.clear", "0"),
    ("dock.ambience", "1"),
    ("dock.dnd", "0"),
    ("dock.genie", "1"),
    ("dock.maxApps", "0"),
    ("dock.magnify", "1"),
    ("dock.position", "bottom"),
    ("dock.layout", "bar"),
];

/// Keys the core writes but the UI may only read.
const INTERNAL: &[&str] = &[
    "dock.taskbarHidden",
    "dock.taskbarState",
    "dock.seeded",
    "migrated.homeOnLaunch",
    "migrated.petNames",
    "migrated.sharedProfile",
    "migrated.lightDefault",
    "pet.position",
    "island.mode",
];

/// Default pet names; must match PET_LABEL in src/lib/settings.ts.
const PET_DEFAULT_NAMES: &[(&str, &str)] = &[("cloudy", "Cloudy"), ("puff", "Puff"), ("nova", "Nova"), ("mochi", "Mochi")];

/// Light menu themes; must match the `mode: "light"` entries in src/lib/theme.ts.
const LIGHT_THEME_IDS: &[&str] = &["cream", "glass", "matcha", "sakura", "ocean", "mono"];

const HOURS: &[&str] = &["0","1","2","3","4","5","6","7","8","9","10","11","12","13","14","15","16","17","18","19","20","21","22","23"];

/// One-time migrations run at startup.
pub fn migrate<R: Runtime>(app: &AppHandle<R>) {
    // v2: companions start on boot; Home no longer opens every launch.
    if get(app, "migrated.homeOnLaunch") != "1" {
        let _ = set_value(app, "home.onLaunch", "0");
        let _ = set_value(app, "migrated.homeOnLaunch", "1");
    }
    // v3: names belong to each pet. Keep a custom name on the pet that had it.
    if get(app, "migrated.petNames") != "1" {
        let main = get(app, "pet.main");
        if let Some(name) = legacy_name_for(&main, &get(app, "pet.name")) {
            let _ = set_value(app, &format!("pet.name.{main}"), &name);
        }
        let _ = set_value(app, "migrated.petNames", "1");
    }
    // v3: light is the default look for everyone, once. Users can pick dark again after.
    if get(app, "migrated.lightDefault") != "1" {
        let _ = set_value(app, "home.look", "light");
        if !LIGHT_THEME_IDS.contains(&get(app, "menu.theme").as_str()) {
            let _ = set_value(app, "menu.theme", "cream");
        }
        let _ = set_value(app, "migrated.lightDefault", "1");
    }
}

/// The old single `pet.name`, if it was a real custom name for the main pet.
fn legacy_name_for(main: &str, old: &str) -> Option<String> {
    PET_DEFAULT_NAMES.iter().find(|(k, _)| *k == main)?;
    let name = pet_name_value(old.to_owned()).ok()?;
    let is_default = name.is_empty() || PET_DEFAULT_NAMES.iter().any(|(_, d)| *d == name);
    (!is_default).then_some(name)
}

/// Pet names: collapse spaces, trim, at most 24 characters, no control characters. Empty = default name.
fn pet_name_value(value: String) -> Result<String, String> {
    if value.chars().any(char::is_control) {
        return Err("Names can't contain special characters.".into());
    }
    let name = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.chars().count() > 24 {
        return Err("Keep it to 24 characters.".into());
    }
    Ok(name)
}

/// Dock theme ids; must match DOCK_THEMES in src/dock/themes.ts.
/// UI languages (`LANG_IDS` in src/lib/i18n.ts) plus "auto".
const LANG_IDS: &[&str] = &["auto", "en", "fil", "es", "fr", "de", "pt", "it", "tr", "ru", "ja", "ko", "zh", "ar", "he"];
const DOCK_THEME_IDS: &[&str] = &["oat", "obsidian", "porcelain", "cobalt", "amethyst", "teal", "lagoon", "rose", "tangerine", "glass"];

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
    let store = app.state::<Store>();
    let conn = store.0.lock().unwrap_or_else(|e| e.into_inner());
    visible_settings(&conn)
}

fn visible_settings(conn: &rusqlite::Connection) -> serde_json::Map<String, serde_json::Value> {
    let mut values: serde_json::Map<String, serde_json::Value> = KEYS.iter()
        .map(|(k, default)| (k.to_string(), serde_json::Value::String(default.to_string())))
        .collect();
    // Read a consistent snapshot in one query. Never expose internal keys.
    if let Ok(mut query) = conn.prepare_cached("SELECT key, value FROM settings") {
        if let Ok(rows) = query.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))) {
            for (key, value) in rows.flatten() {
                if let Some(slot) = values.get_mut(&key) {
                    *slot = serde_json::Value::String(value);
                }
            }
        }
    }
    values
}

/// Settings with a fixed set of choices; anything else is rejected.
fn allowed_values(key: &str) -> Option<&'static [&'static str]> {
    match key {
        "lang" => Some(LANG_IDS),
        "pet.main" => Some(&["cloudy", "puff", "nova", "mochi"]),
        "pet.classic" => Some(&["vanilla", "seal", "pup", "turtle", "mouse"]),
        "app.mode" => Some(&["both", "pet", "island"]),
        "perf.mode" => Some(&["auto", "smooth", "saver"]),
        "home.look" => Some(&["system", "light", "dark"]),
        "menu.theme" => Some(&[
            "auto", "cream", "dark", "glass", "glassdark", "night", "matcha", "sakura", "ocean", "sunset", "mono", "contrast",
        ]),
        "menu.theme.light" | "menu.theme.dark" => Some(THEME_IDS),
        "perf.native" | "home.onLaunch" | "autostart" | "sounds.enabled" | "activity.enabled" | "onboarded" | "quiet.enabled" => Some(&["0", "1"]),
        "home.theme" => Some(&["sakura", "azure"]),
        "island.material" => Some(&["matte", "satin", "glass"]),
        "island.pet" | "island.hud" | "island.privacy" | "island.power" | "island.downloads" | "island.notifications" | "island.devices" | "island.wifi"
        | "island.screenshots" | "island.trackChange" | "island.helper" | "dock.weather" => Some(&["0", "1"]),
        "island.lyrics" => Some(&["", "0", "1"]),
        "island.game" => Some(&["auto", "on", "off"]),
        "weather.units" => Some(&["auto", "c", "f"]),
        "island.shelfExpire" => Some(&["never", "1d", "7d"]),
        "island.shelfView" => Some(&["grid", "pile"]),
        "island.color" => Some(&[
            "auto", "dock", "onyx", "obsidian", "graphite", "porcelain", "oat", "midnight", "cobalt", "amethyst", "teal", "lagoon", "rose",
            "tangerine", "plum", "sage",
        ]),
        "home.sidebar" => Some(&["open", "rail"]),
        "user.kind" => Some(&["", "dev", "everyday"]),
        "quiet.from" | "quiet.to" => Some(HOURS),
        "onboarding.step" => Some(&["signin", "kind", "look", "pet", "companions", "typing", "nudges", "agents", "launch"]),
        "dock.enabled" | "dock.bulge" | "dock.playerDetached" | "dock.autohide" | "dock.winkey" | "dock.capture"
        | "dock.clear" | "dock.ambience" | "dock.dnd" | "dock.genie" => Some(&["0", "1"]),
        "dock.magnify" => Some(&["0", "1", "subtle", "normal", "large"]),
        "dock.theme" => Some(DOCK_THEME_IDS),
        "dock.monitors" => Some(&["all", "primary"]),
        "dock.position" => Some(&["bottom", "left", "right"]),
        "dock.layout" => Some(&["bar", "mac"]),
        "dock.maxApps" => Some(&["0", "4", "6", "8", "10", "12", "16"]),
        "dock.startFit" => Some(&["fill", "whole"]),
        _ => None,
    }
}

/// Free-form dock values: normalise, or reject.
fn dock_value(key: &str, value: String) -> Result<String, String> {
    let bad = || "That value isn't allowed.".to_string();
    match key {
        "dock.startWidth" => value.parse::<u32>().map(|w| w.clamp(40, 260).to_string()).map_err(|_| bad()),
        // Only the core points at files (after validating the image); the UI can only clear it.
        "dock.startImage" if !value.is_empty() => Err(bad()),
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
    let value = dock_value(&key, value)?;
    let value = if key.starts_with("pet.name.") { pet_name_value(value)? } else { value };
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
    if key == "dock.winkey" {
        crate::dock::refresh_winkey(&app);
    }
    if key == "dock.capture" {
        crate::dock::apply_capture_policy_all(&app);
    }
    if key == "dock.enabled" || key == "dock.monitors" || key == "dock.autohide" || key == "dock.position" {
        // Creating windows from the IPC thread can deadlock on Windows.
        let a = app.clone();
        std::thread::spawn(move || crate::dock::apply(&a));
    }
    let _ = app.emit("settings://changed", serde_json::json!({ "key": key, "value": value }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::allowed_values;

    #[test]
    fn snapshot_only_exposes_user_settings_with_defaults() {
        let db = crate::store::open_in_memory().unwrap();
        crate::store::set_setting(&db, "perf.mode", "saver").unwrap();
        crate::store::set_setting(&db, "dock.taskbarHidden", "1").unwrap();
        let values = super::visible_settings(&db);
        assert_eq!(values.len(), super::KEYS.len());
        assert_eq!(values["perf.mode"], "saver");
        assert_eq!(values["dock.enabled"], "0");
        assert!(!values.contains_key("dock.taskbarHidden"));
    }

    #[test]
    fn pet_choices_are_checked() {
        let classic = allowed_values("pet.classic").unwrap();
        assert!(classic.contains(&"vanilla") && classic.contains(&"mouse"));
        assert!(!classic.contains(&"axolotl"));
        assert!(allowed_values("pet.main").unwrap().contains(&"mochi"));
        assert!(allowed_values("pet.name").is_none());
        assert!(allowed_values("pet.name.mochi").is_none());
        assert!(allowed_values("app.mode").unwrap().contains(&"island"));
        assert!(!allowed_values("home.onLaunch").unwrap().contains(&"yes"));
        assert!(allowed_values("menu.theme").unwrap().contains(&"auto"));
        assert!(!allowed_values("menu.theme.dark").unwrap().contains(&"auto"));
    }

    #[test]
    fn pet_names_are_checked() {
        assert_eq!(super::pet_name_value("  Cutiee   patootie ".into()).unwrap(), "Cutiee patootie");
        assert_eq!(super::pet_name_value("O'Brien".into()).unwrap(), "O'Brien");
        assert_eq!(super::pet_name_value(String::new()).unwrap(), "");
        assert!(super::pet_name_value("a".repeat(25)).is_err());
        assert!(super::pet_name_value("bad\u{0}name".into()).is_err());
    }

    #[test]
    fn legacy_names_move_to_their_pet() {
        assert_eq!(super::legacy_name_for("mochi", "Cutiee patootie").as_deref(), Some("Cutiee patootie"));
        assert_eq!(super::legacy_name_for("mochi", "Mochi"), None);
        assert_eq!(super::legacy_name_for("puff", "Cloudy"), None);
        assert_eq!(super::legacy_name_for("cloudy", "  "), None);
        assert_eq!(super::legacy_name_for("ghost", "Boo"), None);
    }

    #[test]
    fn light_theme_ids_match_the_ui() {
        let ui = include_str!("../../src/lib/theme.ts");
        for line in ui.lines().filter(|l| l.contains("{ id: \"") && l.contains("mode: \"")) {
            let id = line.split('"').nth(1).unwrap();
            assert_eq!(super::LIGHT_THEME_IDS.contains(&id), line.contains("mode: \"light\""), "{id} light/dark mismatch");
        }
    }

    #[test]
    fn pet_default_names_match_the_ui() {
        let ui = include_str!("../../src/lib/settings.ts");
        for (kind, name) in super::PET_DEFAULT_NAMES {
            assert!(ui.contains(&format!("{kind}: {{ name: \"{name}\"")), "{kind} default name differs in settings.ts");
        }
    }

    #[test]
    fn dock_values_are_checked() {
        assert!(allowed_values("dock.theme").unwrap().contains(&"glass"));
        assert!(!allowed_values("dock.theme").unwrap().contains(&"cream"));
        assert_eq!(super::dock_value("dock.startWidth", "999".into()).unwrap(), "260");
        assert!(super::dock_value("dock.startWidth", "wide".into()).is_err());
        assert!(super::dock_value("dock.startImage", "C:/evil.exe".into()).is_err());
        assert_eq!(super::dock_value("dock.startImage", String::new()).unwrap(), "");
        assert!(super::dock_value("dock.playerPos", "10,-20".into()).is_ok());
        assert!(super::dock_value("dock.playerPos", "a,b".into()).is_err());
    }

    #[test]
    fn dock_theme_ids_match_the_ui() {
        let ui = include_str!("../../src/dock/themes.ts");
        for id in super::DOCK_THEME_IDS {
            assert!(ui.contains(&format!("id: \"{id}\"")), "{id} missing from dock/themes.ts");
        }
        assert_eq!(ui.matches("    id: \"").count(), super::DOCK_THEME_IDS.len(), "dock/themes.ts has a theme the core doesn't know");
    }

    #[test]
    fn lang_ids_match_the_ui() {
        let ui = include_str!("../../src/lib/strings.ts");
        let start = ui.find("export const LANG_IDS = [").expect("LANG_IDS list");
        let list = &ui[start..start + ui[start..].find("] as const").expect("end of LANG_IDS")];
        let ids: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
        assert_eq!(ids, super::LANG_IDS[1..].to_vec(), "strings.ts LANG_IDS and settings.rs disagree");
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
