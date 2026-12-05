//! Backup and restore of everything that matters to the player: game,
//! wardrobe, farm, settings and notes. Never includes clipboard history,
//! agent events or hook tokens. The same snapshot feeds cloud save.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, Runtime};

use crate::store::Store;

pub const FORMAT: &str = "cloudy-backup";
pub const VERSION: u64 = 1;
const STARTING: &str = "Cloudy is still starting up. Try again in a moment.";
const KEEP: usize = 4;
const AUTO_EVERY: Duration = Duration::from_secs(7 * 24 * 3600);

/// Tables per save slot. Order matters for restore (none have foreign keys).
pub const SLOTS: &[(&str, &[&str])] = &[
    ("game", &["progress", "ledger", "quests"]),
    ("wardrobe", &["inventory"]),
    ("farm", &["farm_state", "farm_plots", "barn", "market_sales"]),
    ("settings", &["settings"]),
    ("notes", &["notes"]),
];

/// Settings that belong to this PC only and never travel.
fn device_only(key: &str) -> bool {
    key == "autostart" || key.starts_with("onboard") || key.starts_with("sync.") || key.starts_with("device.") || key.contains("token")
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Dump one table as an array of row objects.
pub fn dump_table(conn: &Connection, table: &str) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = conn.prepare(&format!("SELECT * FROM \"{table}\""))?;
    let cols: Vec<String> = stmt.column_names().iter().map(|c| c.to_string()).collect();
    let rows = stmt.query_map([], |r| {
        let mut obj = Map::new();
        for (i, c) in cols.iter().enumerate() {
            let v = match r.get_ref(i)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(n) => Value::from(n),
                ValueRef::Real(f) => Value::from(f),
                ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
                ValueRef::Blob(_) => Value::Null,
            };
            obj.insert(c.clone(), v);
        }
        Ok(Value::Object(obj))
    })?;
    let mut out: Vec<Value> = rows.collect::<rusqlite::Result<_>>()?;
    if table == "settings" {
        out.retain(|row| row.get("key").and_then(Value::as_str).is_some_and(|k| !device_only(k)));
    }
    if table == "notes" {
        out.retain(|row| row.get("deleted_at").is_none_or(Value::is_null));
    }
    Ok(out)
}

/// Snapshot of the given slots: { slot: { table: [rows] } }.
pub fn snapshot(conn: &Connection, slots: &[&str]) -> rusqlite::Result<Map<String, Value>> {
    let mut data = Map::new();
    for (slot, tables) in SLOTS.iter().filter(|(s, _)| slots.contains(s)) {
        let mut t = Map::new();
        for table in *tables {
            t.insert(table.to_string(), Value::Array(dump_table(conn, table)?));
        }
        data.insert(slot.to_string(), Value::Object(t));
    }
    Ok(data)
}

fn checksum(data: &Map<String, Value>) -> String {
    let canon = serde_json::to_string(data).unwrap_or_default();
    Sha256::digest(canon.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// Full backup document, ready to write to disk.
pub fn build(conn: &Connection) -> rusqlite::Result<Value> {
    let all: Vec<&str> = SLOTS.iter().map(|(s, _)| *s).collect();
    let data = snapshot(conn, &all)?;
    let schema: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    Ok(serde_json::json!({
        "format": FORMAT,
        "version": VERSION,
        "schema": schema,
        "app": env!("CARGO_PKG_VERSION"),
        "createdAt": now_ms(),
        "checksum": checksum(&data),
        "data": data,
    }))
}

/// What the import dialog shows before anything is replaced.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub created_at: i64,
    pub xp_total: i64,
    pub coins: i64,
    pub items: usize,
    pub farm_xp: i64,
    pub notes: usize,
}

/// Check a backup document and summarise it. Errors are user-facing.
pub fn validate(doc: &Value, conn: &Connection) -> Result<Preview, String> {
    let bad = "This file isn't a Cloudy backup, or it's damaged.";
    if doc.get("format").and_then(Value::as_str) != Some(FORMAT) {
        return Err(bad.into());
    }
    let version = doc.get("version").and_then(Value::as_u64).ok_or(bad)?;
    let schema = doc.get("schema").and_then(Value::as_i64).ok_or(bad)?;
    let current: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0)).map_err(|e| e.to_string())?;
    if version > VERSION || schema > current {
        return Err("This backup comes from a newer Cloudy. Update Cloudy, then try again.".into());
    }
    let data = doc.get("data").and_then(Value::as_object).ok_or(bad)?;
    if doc.get("checksum").and_then(Value::as_str) != Some(checksum(data).as_str()) {
        return Err(bad.into());
    }
    let rows = |slot: &str, table: &str| -> Vec<Value> {
        data.get(slot).and_then(|s| s.get(table)).and_then(Value::as_array).cloned().unwrap_or_default()
    };
    let int = |v: Option<&Value>, k: &str| v.and_then(|r| r.get(k)).and_then(Value::as_i64).unwrap_or(0);
    let progress = rows("game", "progress");
    let farm = rows("farm", "farm_state");
    Ok(Preview {
        created_at: doc.get("createdAt").and_then(Value::as_i64).unwrap_or(0),
        xp_total: int(progress.first(), "xp_total"),
        coins: int(progress.first(), "coins"),
        items: rows("wardrobe", "inventory").len(),
        farm_xp: int(farm.first(), "xp"),
        notes: rows("notes", "notes").len(),
    })
}

/// Replace the given slots with snapshot data, in one transaction.
/// Column names are checked against the live schema, never trusted.
pub fn restore(conn: &Connection, data: &Map<String, Value>) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    for (slot, tables) in SLOTS {
        let Some(slot_data) = data.get(*slot).and_then(Value::as_object) else { continue };
        for table in *tables {
            let Some(rows) = slot_data.get(*table).and_then(Value::as_array) else { continue };
            let live: Vec<String> = {
                let mut stmt = tx.prepare(&format!("PRAGMA table_info(\"{table}\")")).map_err(|e| e.to_string())?;
                let names = stmt.query_map([], |r| r.get::<_, String>(1)).map_err(|e| e.to_string())?;
                names.collect::<rusqlite::Result<_>>().map_err(|e| e.to_string())?
            };
            if *table == "settings" {
                // Keep this PC's own settings.
                let keep: Vec<String> = {
                    let mut stmt = tx.prepare("SELECT key FROM settings").map_err(|e| e.to_string())?;
                    let k = stmt.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
                    k.filter_map(Result::ok).filter(|k| !device_only(k)).collect()
                };
                for k in keep {
                    tx.execute("DELETE FROM settings WHERE key = ?1", [k]).map_err(|e| e.to_string())?;
                }
            } else {
                tx.execute(&format!("DELETE FROM \"{table}\""), []).map_err(|e| e.to_string())?;
            }
            for row in rows {
                let Some(obj) = row.as_object() else { continue };
                if *table == "settings" && obj.get("key").and_then(Value::as_str).is_none_or(device_only) {
                    continue;
                }
                let cols: Vec<&String> = obj.keys().filter(|k| live.contains(k)).collect();
                if cols.is_empty() {
                    continue;
                }
                let names = cols.iter().map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(",");
                let marks = (1..=cols.len()).map(|i| format!("?{i}")).collect::<Vec<_>>().join(",");
                let values: Vec<rusqlite::types::Value> = cols.iter().map(|c| to_sql(&obj[*c])).collect();
                tx.execute(
                    &format!("INSERT OR REPLACE INTO \"{table}\" ({names}) VALUES ({marks})"),
                    rusqlite::params_from_iter(values),
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

fn to_sql(v: &Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as S;
    match v {
        Value::Null => S::Null,
        Value::Bool(b) => S::Integer(*b as i64),
        Value::Number(n) => n.as_i64().map(S::Integer).unwrap_or_else(|| S::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => S::Text(s.clone()),
        other => S::Text(other.to_string()),
    }
}

// ------------------------------------------------------------------ files

fn backups_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn write_doc(path: &Path, doc: &Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(doc).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).map_err(|_| "Couldn't write the backup file. Check the folder isn't read-only.".to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Write a backup into the app's backups folder, keeping the newest `KEEP` per prefix.
fn local_backup<R: Runtime>(app: &AppHandle<R>, prefix: &str) -> Result<PathBuf, String> {
    let doc = with_conn(app, |c| build(c).map_err(|e| e.to_string()))?;
    let dir = backups_dir(app)?;
    let path = dir.join(format!("{prefix}-{}.cloudy", chrono::Utc::now().format("%Y%m%d-%H%M%S")));
    write_doc(&path, &doc)?;
    let mut olds: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(prefix) && n.ends_with(".cloudy")))
        .collect();
    olds.sort();
    while olds.len() > KEEP {
        let _ = std::fs::remove_file(olds.remove(0));
    }
    Ok(path)
}

/// Keep a local copy of current data before something replaces it.
pub fn safety_copy<R: Runtime>(app: &AppHandle<R>, prefix: &str) -> Result<PathBuf, String> {
    local_backup(app, prefix)
}

fn with_conn<R: Runtime, T>(app: &AppHandle<R>, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
    let store = app.try_state::<Store>().ok_or(STARTING)?;
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    f(&conn)
}

/// Weekly automatic backup, checked once at start-up.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(30));
        let Ok(dir) = backups_dir(&app) else { return };
        let newest = std::fs::read_dir(&dir)
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with("auto-"))
            .filter_map(|e| e.metadata().ok()?.modified().ok())
            .max();
        let due = newest.is_none_or(|t| t.elapsed().unwrap_or_default() >= AUTO_EVERY);
        if due {
            if let Err(e) = local_backup(&app, "auto") {
                log::warn!("auto backup failed: {e}");
            }
        }
    });
}

/// Reload every window so they pick up restored data.
pub fn reload_all<R: Runtime>(app: &AppHandle<R>) {
    for (_, w) in app.webview_windows() {
        let _ = w.eval("location.reload()");
    }
}

// --------------------------------------------------------------- commands

#[tauri::command]
pub async fn backup_export(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let doc = with_conn(&app, |c| build(c).map_err(|e| e.to_string()))?;
    let name = format!("cloudy-backup-{}.cloudy", chrono::Local::now().format("%Y-%m-%d"));
    let Some(path) = app
        .dialog()
        .file()
        .set_title("Save Cloudy backup")
        .set_file_name(&name)
        .add_filter("Cloudy backup", &["cloudy"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    write_doc(&path, &doc)?;
    Ok(Some(path.display().to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedBackup {
    path: String,
    preview: Preview,
}

/// Let the user pick a backup file and return its summary. Nothing changes yet.
#[tauri::command]
pub async fn backup_pick(app: AppHandle) -> Result<Option<PickedBackup>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(path) = app
        .dialog()
        .file()
        .set_title("Open Cloudy backup")
        .add_filter("Cloudy backup", &["cloudy", "json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let doc = read_doc(&path)?;
    let preview = with_conn(&app, |c| validate(&doc, c))?;
    Ok(Some(PickedBackup { path: path.display().to_string(), preview }))
}

fn read_doc(path: &Path) -> Result<Value, String> {
    let meta = std::fs::metadata(path).map_err(|_| "Couldn't open that file.".to_string())?;
    if meta.len() > 20 * 1024 * 1024 {
        return Err("That file is too big to be a Cloudy backup.".into());
    }
    let text = std::fs::read_to_string(path).map_err(|_| "Couldn't read that file.".to_string())?;
    serde_json::from_str(&text).map_err(|_| "This file isn't a Cloudy backup, or it's damaged.".to_string())
}

/// Replace current data with the picked backup, after a safety copy.
#[tauri::command]
pub async fn backup_restore(app: AppHandle, path: String) -> Result<(), String> {
    let doc = read_doc(Path::new(&path))?;
    with_conn(&app, |c| validate(&doc, c).map(|_| ()))?;
    local_backup(&app, "before-import")?;
    let data = doc.get("data").and_then(Value::as_object).cloned().unwrap_or_default();
    with_conn(&app, |c| restore(c, &data))?;
    reload_all(&app);
    Ok(())
}

/// Open the folder with automatic backups.
#[tauri::command]
pub fn backup_folder(app: AppHandle) -> Result<String, String> {
    Ok(backups_dir(&app)?.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::open_in_memory;

    fn seeded() -> Connection {
        let c = open_in_memory().unwrap();
        c.execute_batch(
            "UPDATE progress SET xp_total = 1234, coins = 56 WHERE id = 1;
             INSERT INTO inventory (item_id, acquired_at, equipped) VALUES ('hat.beanie', 1, 1);
             INSERT INTO notes (title, body, created_at, updated_at) VALUES ('Hi', 'O''Brien', 1, 2);
             INSERT INTO notes (title, created_at, updated_at, deleted_at) VALUES ('gone', 1, 2, 3);
             INSERT INTO clips (kind, text, created_at) VALUES ('text', 'secret', 1);
             INSERT INTO settings (key, value) VALUES ('pet.main', 'nova'), ('autostart', '0'), ('hooks.token', 'x');
             UPDATE farm_state SET xp = 77 WHERE id = 1;",
        )
        .unwrap();
        c
    }

    #[test]
    fn round_trip_restores_everything() {
        let src = seeded();
        let doc = build(&src).unwrap();
        let dst = open_in_memory().unwrap();
        dst.execute("INSERT INTO settings (key, value) VALUES ('autostart', '1')", []).unwrap();
        let p = validate(&doc, &dst).unwrap();
        assert_eq!((p.xp_total, p.coins, p.items, p.farm_xp, p.notes), (1234, 56, 1, 77, 1));
        restore(&dst, doc["data"].as_object().unwrap()).unwrap();
        let coins: i64 = dst.query_row("SELECT coins FROM progress", [], |r| r.get(0)).unwrap();
        let pet: String = dst.query_row("SELECT value FROM settings WHERE key='pet.main'", [], |r| r.get(0)).unwrap();
        let auto: String = dst.query_row("SELECT value FROM settings WHERE key='autostart'", [], |r| r.get(0)).unwrap();
        let body: String = dst.query_row("SELECT body FROM notes", [], |r| r.get(0)).unwrap();
        assert_eq!((coins, pet.as_str(), auto.as_str(), body.as_str()), (56, "nova", "1", "O'Brien"));
    }

    #[test]
    fn never_exports_clipboard_or_tokens() {
        let text = build(&seeded()).unwrap().to_string();
        assert!(!text.contains("secret"));
        assert!(!text.contains("hooks.token"));
        assert!(!text.contains("autostart"));
        assert!(!text.contains("gone"));
    }

    #[test]
    fn tampered_file_is_refused() {
        let c = seeded();
        let mut doc = build(&c).unwrap();
        doc["data"]["game"]["progress"][0]["coins"] = Value::from(999_999);
        assert!(validate(&doc, &c).unwrap_err().contains("damaged"));
    }

    #[test]
    fn newer_backup_is_refused_kindly() {
        let c = seeded();
        let mut doc = build(&c).unwrap();
        doc["schema"] = Value::from(999);
        assert!(validate(&doc, &c).unwrap_err().contains("newer Cloudy"));
    }

    #[test]
    fn unknown_columns_are_ignored() {
        let c = open_in_memory().unwrap();
        let mut data = Map::new();
        data.insert(
            "wardrobe".into(),
            serde_json::json!({ "inventory": [{ "item_id": "x", "acquired_at": 1, "equipped": 0, "evil\"; DROP TABLE notes;--": 1 }] }),
        );
        restore(&c, &data).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM inventory", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }
}

// ------------------------------------------------------------ privacy tools

const GAME_RESET_SQL: &str = "DELETE FROM ledger; DELETE FROM quests; DELETE FROM inventory;
     UPDATE progress SET xp_total = 0, coins = 0, streak_days = 0, streak_last_day = NULL, friendship = 0 WHERE id = 1;
     DELETE FROM farm_plots; DELETE FROM barn; DELETE FROM market_sales;
     UPDATE farm_state SET xp = 0, water = 6, water_at = NULL WHERE id = 1;";

/// Start the game over (level, coins, wardrobe, farm). Keeps a safety copy.
#[tauri::command]
pub async fn data_reset_progress(app: AppHandle) -> Result<(), String> {
    local_backup(&app, "before-reset")?;
    with_conn(&app, |c| c.execute_batch(GAME_RESET_SQL).map_err(|e| e.to_string()))?;
    reload_all(&app);
    Ok(())
}

/// Remove everything Cloudy keeps on this PC and disconnect agents.
/// The cloud account (if any) is signed out, not deleted.
#[tauri::command]
pub async fn data_delete_all(app: AppHandle) -> Result<(), String> {
    use crate::agents::model::Agent;
    for agent in [Agent::Claude, Agent::Codex, Agent::Gemini, Agent::Antigravity] {
        if let Err(e) = crate::agents::installer::uninstall(agent) {
            log::warn!("uninstall {agent:?}: {e}");
        }
    }
    crate::account::clear_session(&app);
    let images: Vec<String> = with_conn(&app, |c| {
        let mut stmt = c.prepare("SELECT image_path FROM clips WHERE image_path IS NOT NULL").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| r.get(0)).map_err(|e| e.to_string())?;
        Ok(rows.filter_map(Result::ok).collect())
    })?;
    for img in images {
        let _ = std::fs::remove_file(img);
    }
    with_conn(&app, |c| {
        c.execute_batch(&format!("{GAME_RESET_SQL} DELETE FROM clips; DELETE FROM notes; DELETE FROM settings;"))
            .map_err(|e| e.to_string())
    })?;
    if let Ok(dir) = backups_dir(&app) {
        let _ = std::fs::remove_dir_all(dir);
    }
    reload_all(&app);
    let _ = crate::windows::show(&app, "welcome");
    Ok(())
}

#[cfg(test)]
mod reset_tests {
    use super::*;
    use crate::store::open_in_memory;

    #[test]
    fn reset_clears_game_but_keeps_notes_and_settings() {
        let c = open_in_memory().unwrap();
        c.execute_batch(
            "UPDATE progress SET xp_total = 50, coins = 9 WHERE id = 1;
             INSERT INTO inventory (item_id, acquired_at) VALUES ('a', 1);
             INSERT INTO notes (title, created_at, updated_at) VALUES ('keep', 1, 1);
             INSERT INTO settings (key, value) VALUES ('pet.main', 'nova');",
        )
        .unwrap();
        c.execute_batch(GAME_RESET_SQL).unwrap();
        let (xp, items, notes, settings): (i64, i64, i64, i64) = c
            .query_row(
                "SELECT (SELECT xp_total FROM progress), (SELECT COUNT(*) FROM inventory), (SELECT COUNT(*) FROM notes), (SELECT COUNT(*) FROM settings)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!((xp, items, notes, settings), (0, 0, 1, 1));
    }
}
