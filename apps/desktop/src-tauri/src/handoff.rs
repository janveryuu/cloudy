//! One-time move of the island's saved browser data (shelf, notch/floating
//! mode, world clocks) when the island moved to the GPU web profile.
//!
//! Browser storage belongs to a profile, so the island can't read what it
//! saved in the old one. The pet window still lives there: it hands the
//! values to the core, and the island takes them once.

use rusqlite::{params, Connection, OptionalExtension};
use tauri::{AppHandle, Emitter, Manager};

use crate::store::Store;

/// Keys the island may hand over (nothing else is accepted).
pub const KEYS: &[&str] = &["cloudy.island.shelf", "cloudy.island.mode", "cloudy.clocks"];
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
pub fn storage_handoff_put(app: AppHandle, entries: Vec<(String, String)>) -> Result<(), String> {
    let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
    let mut any = false;
    {
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        for (k, v) in entries.iter().take(KEYS.len()) {
            any |= put(&conn, k, v).map_err(|e| e.to_string())?;
        }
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
