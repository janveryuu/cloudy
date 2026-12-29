//! The first upgrade splash reads the old profile. Store only whitelisted
//! preferences until the pet and island can import them in the shared profile.

use rusqlite::{params, Connection, OptionalExtension};
use tauri::{AppHandle, Emitter, Manager};

use crate::store::Store;

/// Only these browser preferences can cross the profile boundary.
pub const KEYS: &[&str] = &["cloudy.island.shelf", "cloudy.island.mode", "cloudy.clocks",
    "cloudy.pet.position.v2", "cloudy.theme", "cloudy.theme.light", "cloudy.theme.dark"];
const MAX_VALUE: usize = 64 * 1024;

fn ensure(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS handoff (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
}

pub fn put(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<bool> {
    if !KEYS.contains(&key) || value.len() > MAX_VALUE {
        return Ok(false);
    }
    ensure(conn)?;
    // First write wins: a later run must never overwrite what's still waiting.
    Ok(conn.execute("INSERT OR IGNORE INTO handoff (key, value) VALUES (?1, ?2)", params![key, value])? > 0)
}

pub fn take(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    ensure(conn)?;
    let v: Option<String> = conn.query_row("SELECT value FROM handoff WHERE key = ?1", params![key], |r| r.get(0)).optional()?;
    if v.is_some() {
        conn.execute("DELETE FROM handoff WHERE key = ?1", params![key])?;
    }
    Ok(v)
}

#[tauri::command(async)]
pub fn storage_handoff_put(app: AppHandle, window: tauri::Window, entries: Vec<(String, String)>) -> Result<(), String> {
    let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
    if window.label() != "splash" {
        return Err("Only the upgrade splash can export settings.".into());
    }
    let mut any = false;
    {
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        for (k, v) in entries.iter().take(KEYS.len()) {
            any |= put(&tx, k, v).map_err(|e| e.to_string())?;
        }
        crate::store::set_setting(&tx, "migrated.sharedProfile", "1").map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
    }
    if any {
        let _ = app.emit("storage://handoff", ());
    }
    Ok(())
}

#[tauri::command(async)]
pub fn storage_handoff_take(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    take(&conn, &key).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{put, take};

    #[test]
    fn hands_over_once_and_only_known_keys() {
        let conn = crate::store::open_in_memory().unwrap();
        assert!(put(&conn, "cloudy.island.mode", "floating").unwrap());
        // A second run doesn't overwrite what's waiting.
        assert!(!put(&conn, "cloudy.island.mode", "notch").unwrap());
        assert!(!put(&conn, "cloudy.secret", "x").unwrap());
        assert_eq!(take(&conn, "cloudy.island.mode").unwrap().as_deref(), Some("floating"));
        assert_eq!(take(&conn, "cloudy.island.mode").unwrap(), None);
        assert_eq!(take(&conn, "cloudy.secret").unwrap(), None);
    }
}
