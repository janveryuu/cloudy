//! Local SQLite store (WAL). Everything Cloudy keeps on this PC lives here:
//! settings, notes, clipboard history, and later progress and the XP ledger.
//! Timestamps are UTC milliseconds.

use std::path::Path;
use std::sync::Mutex;

use rusqlite::Connection;

pub struct Store(pub Mutex<Connection>);

/// Ordered migrations; index + 1 is the schema version.
const MIGRATIONS: &[&str] = &[
    // v1
    "CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
     );
     CREATE TABLE notes (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        checklist TEXT NOT NULL DEFAULT '[]',
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
     );
     CREATE INDEX notes_updated ON notes(updated_at DESC) WHERE deleted_at IS NULL;
     CREATE TABLE clips (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('text', 'link', 'image')),
        text TEXT,
        image_path TEXT,
        thumb TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
     );
     CREATE INDEX clips_created ON clips(created_at DESC);",
    // v2: game layer
    "CREATE TABLE progress (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        xp_total INTEGER NOT NULL DEFAULT 0,
        coins INTEGER NOT NULL DEFAULT 0,
        streak_days INTEGER NOT NULL DEFAULT 0,
        streak_last_day TEXT,
        friendship INTEGER NOT NULL DEFAULT 0
     );
     INSERT INTO progress (id) VALUES (1);
     CREATE TABLE ledger (
        id INTEGER PRIMARY KEY,
        reason TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        coins INTEGER NOT NULL DEFAULT 0,
        ref TEXT UNIQUE,
        day TEXT NOT NULL,
        created_at INTEGER NOT NULL
     );
     CREATE INDEX ledger_day_reason ON ledger(day, reason);
     CREATE TABLE quests (
        day TEXT NOT NULL,
        quest_id TEXT NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0,
        goal INTEGER NOT NULL,
        claimed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, quest_id)
     );
     CREATE TABLE inventory (
        item_id TEXT PRIMARY KEY,
        acquired_at INTEGER NOT NULL,
        equipped INTEGER NOT NULL DEFAULT 0
     );",
    // v3: farm
    crate::farm::MIGRATION,
];

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "busy_timeout", 3000)?;
    migrate(&conn)?;
    Ok(conn)
}

#[cfg(test)]
pub fn open_in_memory() -> rusqlite::Result<Connection> {
    let conn = Connection::open_in_memory()?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

pub fn get_setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).ok()
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_and_is_idempotent() {
        let c = open_in_memory().unwrap();
        migrate(&c).unwrap();
        let v: i64 = c.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len() as i64);
    }

    #[test]
    fn settings_round_trip() {
        let c = open_in_memory().unwrap();
        assert!(get_setting(&c, "theme").is_none());
        set_setting(&c, "theme", "matcha").unwrap();
        set_setting(&c, "theme", "night").unwrap();
        assert_eq!(get_setting(&c, "theme").as_deref(), Some("night"));
    }
}
