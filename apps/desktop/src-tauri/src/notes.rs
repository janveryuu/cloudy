//! Quick notes with checklists for the island Notes page. Local only.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Runtime};

use crate::agents::now_ms;
use crate::store::Store;

const MAX_TITLE: usize = 120;
const MAX_BODY: usize = 20_000;
const MAX_ITEMS: usize = 100;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CheckItem {
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: i64,
    pub title: String,
    pub body: String,
    pub checklist: Vec<CheckItem>,
    pub pinned: bool,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteInput {
    pub id: Option<i64>,
    pub title: String,
    pub body: String,
    pub checklist: Vec<CheckItem>,
    pub pinned: bool,
}

fn clip(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    let checklist: String = r.get(3)?;
    Ok(Note {
        id: r.get(0)?,
        title: r.get(1)?,
        body: r.get(2)?,
        checklist: serde_json::from_str(&checklist).unwrap_or_default(),
        pinned: r.get::<_, i64>(4)? != 0,
        updated_at: r.get(5)?,
    })
}

pub fn list(conn: &Connection, query: Option<&str>) -> rusqlite::Result<Vec<Note>> {
    let q = query.map(|q| format!("%{}%", q.replace('%', "\\%").replace('_', "\\_")));
    let mut stmt = conn.prepare(
        "SELECT id, title, body, checklist, pinned, updated_at FROM notes
         WHERE deleted_at IS NULL AND (?1 IS NULL OR title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\' OR checklist LIKE ?1 ESCAPE '\\')
         ORDER BY pinned DESC, updated_at DESC LIMIT 100",
    )?;
    let rows = stmt.query_map(params![q], row)?;
    rows.collect()
}

pub fn save(conn: &Connection, input: &NoteInput, now: i64) -> rusqlite::Result<Note> {
    let title = clip(input.title.trim(), MAX_TITLE);
    let body = clip(&input.body, MAX_BODY);
    let items: Vec<CheckItem> = input
        .checklist
        .iter()
        .take(MAX_ITEMS)
        .map(|c| CheckItem { text: clip(&c.text, 300), done: c.done })
        .collect();
    let checklist = serde_json::to_string(&items).unwrap_or_else(|_| "[]".into());
    let id = match input.id {
        Some(id) => {
            conn.execute(
                "UPDATE notes SET title = ?1, body = ?2, checklist = ?3, pinned = ?4, updated_at = ?5 WHERE id = ?6 AND deleted_at IS NULL",
                params![title, body, checklist, input.pinned as i64, now, id],
            )?;
            id
        }
        None => {
            conn.execute(
                "INSERT INTO notes (title, body, checklist, pinned, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
                params![title, body, checklist, input.pinned as i64, now],
            )?;
            conn.last_insert_rowid()
        }
    };
    conn.query_row(
        "SELECT id, title, body, checklist, pinned, updated_at FROM notes WHERE id = ?1",
        [id],
        row,
    )
}

#[tauri::command(async)]
pub fn notes_list(store: tauri::State<'_, Store>, query: Option<String>) -> Result<Vec<Note>, String> {
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    list(&conn, query.as_deref().filter(|q| !q.trim().is_empty())).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn notes_save<R: Runtime>(app: AppHandle<R>, store: tauri::State<'_, Store>, note: NoteInput) -> Result<Note, String> {
    let saved = {
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        save(&conn, &note, now_ms()).map_err(|_| "Couldn't save that note. Try again.".to_string())?
    };
    let _ = app.emit("notes://changed", ());
    Ok(saved)
}

/// Soft delete so an accidental delete can be undone.
#[tauri::command(async)]
pub fn notes_delete<R: Runtime>(app: AppHandle<R>, store: tauri::State<'_, Store>, id: i64, undo: Option<bool>) -> Result<(), String> {
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    let at: Option<i64> = if undo.unwrap_or(false) { None } else { Some(now_ms()) };
    conn.execute("UPDATE notes SET deleted_at = ?1 WHERE id = ?2", params![at, id])
        .map_err(|e| e.to_string())?;
    // Purge notes deleted more than 30 days ago.
    let _ = conn.execute("DELETE FROM notes WHERE deleted_at < ?1", [now_ms() - 30 * 86_400_000]);
    let exists: Option<i64> = conn.query_row("SELECT id FROM notes WHERE id = ?1", [id], |r| r.get(0)).optional().ok().flatten();
    drop(conn);
    if exists.is_some() {
        let _ = app.emit("notes://changed", ());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;

    fn input(id: Option<i64>, title: &str) -> NoteInput {
        NoteInput {
            id,
            title: title.into(),
            body: String::new(),
            checklist: vec![CheckItem { text: "Eggs".into(), done: false }],
            pinned: false,
        }
    }

    #[test]
    fn create_update_search() {
        let c = store::open_in_memory().unwrap();
        let n = save(&c, &input(None, "  Groceries "), 1).unwrap();
        assert_eq!(n.title, "Groceries");
        let mut upd = input(Some(n.id), "Groceries");
        upd.checklist[0].done = true;
        upd.pinned = true;
        let n2 = save(&c, &upd, 2).unwrap();
        assert!(n2.checklist[0].done && n2.pinned);
        save(&c, &input(None, "Weekend"), 3).unwrap();
        let all = list(&c, None).unwrap();
        assert_eq!(all[0].title, "Groceries", "pinned first");
        assert_eq!(list(&c, Some("eggs")).unwrap().len(), 2);
    }

    #[test]
    fn soft_deleted_notes_are_hidden() {
        let c = store::open_in_memory().unwrap();
        let n = save(&c, &input(None, "Temp"), 1).unwrap();
        c.execute("UPDATE notes SET deleted_at = 5 WHERE id = ?1", [n.id]).unwrap();
        assert!(list(&c, None).unwrap().is_empty());
    }
}
