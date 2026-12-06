//! Clipboard history. Local only, never synced.
//!
//! - Respects apps that opt out (password managers set
//!   `ExcludeClipboardContentFromMonitorProcessing` or
//!   `CanIncludeInClipboardHistory = 0`).
//! - Can be paused; keeps at most 200 items and nothing older than 7 days
//!   unless pinned.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::mpsc;
use std::thread;

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::agents::now_ms;
use crate::store::{self, Store};

const MAX_ITEMS: i64 = 200;
const MAX_AGE_MS: i64 = 7 * 24 * 60 * 60_000;
const MAX_TEXT: usize = 100_000;
const THUMB_MAX: u32 = 240;

#[derive(Default)]
pub struct ClipState {
    pub paused: AtomicBool,
    /// Ignore clipboard updates until this time (our own writes).
    pub ignore_until: AtomicI64,
    pub image_dir: std::sync::Mutex<Option<PathBuf>>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: i64,
    pub kind: String,
    pub text: Option<String>,
    pub thumb: Option<String>,
    pub pinned: bool,
    pub created_at: i64,
}

pub fn classify(text: &str) -> &'static str {
    let t = text.trim();
    let is_url = (t.starts_with("https://") || t.starts_with("http://")) && !t.contains(char::is_whitespace);
    if is_url {
        "link"
    } else {
        "text"
    }
}

/// Insert a text clip, folding an identical latest entry. Returns true if stored.
pub fn insert_text(conn: &Connection, text: &str, now: i64) -> rusqlite::Result<bool> {
    let text: String = text.chars().take(MAX_TEXT).collect();
    if text.trim().is_empty() {
        return Ok(false);
    }
    let latest: Option<(i64, Option<String>)> = conn
        .query_row("SELECT id, text FROM clips ORDER BY created_at DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    if let Some((id, Some(prev))) = latest {
        if prev == text {
            conn.execute("UPDATE clips SET created_at = ?1 WHERE id = ?2", params![now, id])?;
            return Ok(true);
        }
    }
    conn.execute(
        "INSERT INTO clips (kind, text, created_at) VALUES (?1, ?2, ?3)",
        params![classify(&text), text, now],
    )?;
    prune(conn, now)?;
    Ok(true)
}

pub fn prune(conn: &Connection, now: i64) -> rusqlite::Result<Vec<String>> {
    // Collect image files of rows we are about to drop so they can be deleted.
    let mut stmt = conn.prepare(
        "SELECT image_path FROM clips WHERE pinned = 0 AND image_path IS NOT NULL AND (
            created_at < ?1 OR id NOT IN (SELECT id FROM clips ORDER BY pinned DESC, created_at DESC LIMIT ?2))",
    )?;
    let files: Vec<String> = stmt
        .query_map(params![now - MAX_AGE_MS, MAX_ITEMS], |r| r.get(0))?
        .filter_map(Result::ok)
        .collect();
    conn.execute(
        "DELETE FROM clips WHERE pinned = 0 AND (
            created_at < ?1 OR id NOT IN (SELECT id FROM clips ORDER BY pinned DESC, created_at DESC LIMIT ?2))",
        params![now - MAX_AGE_MS, MAX_ITEMS],
    )?;
    for f in &files {
        let _ = std::fs::remove_file(f);
    }
    Ok(files)
}

pub fn list(conn: &Connection, query: Option<&str>) -> rusqlite::Result<Vec<Clip>> {
    let q = query.map(|q| format!("%{}%", q.replace('%', "\\%").replace('_', "\\_")));
    let mut stmt = conn.prepare(
        "SELECT id, kind, substr(text, 1, 600), thumb, pinned, created_at FROM clips
         WHERE (?1 IS NULL OR text LIKE ?1 ESCAPE '\\')
         ORDER BY pinned DESC, created_at DESC LIMIT 60",
    )?;
    let rows = stmt.query_map(params![q], |r| {
        Ok(Clip {
            id: r.get(0)?,
            kind: r.get(1)?,
            text: r.get(2)?,
            thumb: r.get(3)?,
            pinned: r.get::<_, i64>(4)? != 0,
            created_at: r.get(5)?,
        })
    })?;
    rows.collect()
}

// ------------------------------------------------------------- commands

fn emit_changed<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit("clipboard://changed", ());
}

#[tauri::command(async)]
pub fn clipboard_list(store: tauri::State<'_, Store>, query: Option<String>) -> Result<Vec<Clip>, String> {
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    list(&conn, query.as_deref().filter(|q| !q.trim().is_empty())).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn clipboard_copy(
    store: tauri::State<'_, Store>,
    clips: tauri::State<'_, ClipState>,
    id: i64,
) -> Result<(), String> {
    let (text, image): (Option<String>, Option<String>) = {
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        conn.query_row("SELECT text, image_path FROM clips WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|_| "That item is gone.".to_string())?
    };
    clips.ignore_until.store(now_ms() + 800, Ordering::Relaxed);
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    if let Some(t) = text {
        cb.set_text(t).map_err(|e| e.to_string())?;
    } else if let Some(p) = image {
        let file = std::fs::File::open(&p).map_err(|_| "The image file is missing.".to_string())?;
        let decoder = png::Decoder::new(std::io::BufReader::new(file));
        let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
        let mut buf = vec![0; reader.output_buffer_size().ok_or("image too large")?];
        let info = reader.next_frame(&mut buf).map_err(|e| e.to_string())?;
        buf.truncate(info.buffer_size());
        cb.set_image(arboard::ImageData {
            width: info.width as usize,
            height: info.height as usize,
            bytes: buf.into(),
        })
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn clipboard_delete<R: Runtime>(app: AppHandle<R>, store: tauri::State<'_, Store>, id: i64) -> Result<(), String> {
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    let path: Option<String> = conn
        .query_row("SELECT image_path FROM clips WHERE id = ?1", [id], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?
        .flatten();
    conn.execute("DELETE FROM clips WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
    if let Some(p) = path {
        let _ = std::fs::remove_file(p);
    }
    drop(conn);
    emit_changed(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn clipboard_pin<R: Runtime>(app: AppHandle<R>, store: tauri::State<'_, Store>, id: i64, pinned: bool) -> Result<(), String> {
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    conn.execute("UPDATE clips SET pinned = ?1 WHERE id = ?2", params![pinned as i64, id])
        .map_err(|e| e.to_string())?;
    drop(conn);
    emit_changed(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn clipboard_clear<R: Runtime>(app: AppHandle<R>, store: tauri::State<'_, Store>) -> Result<(), String> {
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT image_path FROM clips WHERE pinned = 0 AND image_path IS NOT NULL")
        .map_err(|e| e.to_string())?;
    let files: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();
    drop(stmt);
    conn.execute("DELETE FROM clips WHERE pinned = 0", []).map_err(|e| e.to_string())?;
    for f in files {
        let _ = std::fs::remove_file(f);
    }
    drop(conn);
    emit_changed(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn clipboard_set_paused(store: tauri::State<'_, Store>, clips: tauri::State<'_, ClipState>, paused: bool) -> bool {
    clips.paused.store(paused, Ordering::Relaxed);
    if let Ok(conn) = store.0.lock() {
        let _ = store::set_setting(&conn, "clipboard.paused", if paused { "1" } else { "0" });
    }
    paused
}

#[tauri::command(async)]
pub fn clipboard_paused(clips: tauri::State<'_, ClipState>) -> bool {
    clips.paused.load(Ordering::Relaxed)
}

// ------------------------------------------------------------- capture

fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, width, height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut w = enc.write_header().ok()?;
        w.write_image_data(rgba).ok()?;
    }
    Some(out)
}

/// Nearest-neighbour downscale so the thumbnail stays small.
fn thumbnail(width: u32, height: u32, rgba: &[u8]) -> Option<String> {
    let scale = (THUMB_MAX as f32 / width.max(height) as f32).min(1.0);
    let tw = ((width as f32 * scale).round() as u32).max(1);
    let th = ((height as f32 * scale).round() as u32).max(1);
    let mut small = Vec::with_capacity((tw * th * 4) as usize);
    for y in 0..th {
        let sy = ((y as f32 / scale) as u32).min(height - 1);
        for x in 0..tw {
            let sx = ((x as f32 / scale) as u32).min(width - 1);
            let i = ((sy * width + sx) * 4) as usize;
            small.extend_from_slice(rgba.get(i..i + 4)?);
        }
    }
    let png = encode_png(tw, th, &small)?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
}

fn capture<R: Runtime>(app: &AppHandle<R>) {
    let state = app.state::<ClipState>();
    if state.paused.load(Ordering::Relaxed) || now_ms() < state.ignore_until.load(Ordering::Relaxed) {
        return;
    }
    if platform::excluded() {
        return;
    }
    let Ok(mut cb) = arboard::Clipboard::new() else { return };
    let now = now_ms();
    let store = app.state::<Store>();
    let stored = if let Ok(text) = cb.get_text() {
        store.0.lock().ok().and_then(|c| insert_text(&c, &text, now).ok()).unwrap_or(false)
    } else if let Ok(img) = cb.get_image() {
        let (w, h) = (img.width as u32, img.height as u32);
        let dir = state.image_dir.lock().ok().and_then(|d| d.clone());
        match (dir, encode_png(w, h, &img.bytes), thumbnail(w, h, &img.bytes)) {
            (Some(dir), Some(png), Some(thumb)) => {
                let path = dir.join(format!("{now}.png"));
                if std::fs::create_dir_all(&dir).is_ok() && std::fs::write(&path, png).is_ok() {
                    store
                        .0
                        .lock()
                        .ok()
                        .map(|c| {
                            c.execute(
                                "INSERT INTO clips (kind, image_path, thumb, created_at) VALUES ('image', ?1, ?2, ?3)",
                                params![path.to_string_lossy(), thumb, now],
                            )
                            .is_ok()
                                && prune(&c, now).is_ok()
                        })
                        .unwrap_or(false)
                } else {
                    false
                }
            }
            _ => false,
        }
    } else {
        false
    };
    if stored {
        emit_changed(app);
    }
}

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let state = ClipState::default();
    if let Ok(dir) = app.path().app_data_dir() {
        if let Ok(mut d) = state.image_dir.lock() {
            *d = Some(dir.join("clips"));
        }
    }
    if let Ok(conn) = app.state::<Store>().0.lock() {
        state
            .paused
            .store(store::get_setting(&conn, "clipboard.paused").as_deref() == Some("1"), Ordering::Relaxed);
        let _ = prune(&conn, now_ms());
    }
    app.manage(state);

    let (tx, rx) = mpsc::channel::<()>();
    platform::listen(tx);
    let app = app.clone();
    thread::Builder::new()
        .name("cloudy-clipboard".into())
        .spawn(move || {
            while rx.recv().is_ok() {
                // Let the source app finish writing every format first.
                thread::sleep(std::time::Duration::from_millis(60));
                while rx.try_recv().is_ok() {}
                capture(&app);
            }
        })
        .ok();
}

#[cfg(windows)]
mod platform {
    use std::sync::mpsc::Sender;
    use std::sync::OnceLock;

    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::DataExchange::{
        AddClipboardFormatListener, CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        RegisterClipboardFormatW,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW, HWND_MESSAGE, MSG,
        WINDOW_EX_STYLE, WINDOW_STYLE, WM_CLIPBOARDUPDATE, WNDCLASSW,
    };

    static TX: OnceLock<Sender<()>> = OnceLock::new();

    pub fn listen(tx: Sender<()>) {
        let _ = TX.set(tx);
        std::thread::Builder::new()
            .name("cloudy-clipboard-listen".into())
            .spawn(|| unsafe {
                let Ok(instance) = GetModuleHandleW(None) else { return };
                let class = w!("CloudyClipboard");
                let wc = WNDCLASSW {
                    lpfnWndProc: Some(wndproc),
                    hInstance: instance.into(),
                    lpszClassName: class,
                    ..Default::default()
                };
                RegisterClassW(&wc);
                let Ok(hwnd) = CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    class,
                    w!("Cloudy clipboard"),
                    WINDOW_STYLE(0),
                    0,
                    0,
                    0,
                    0,
                    Some(HWND_MESSAGE),
                    None,
                    Some(instance.into()),
                    None,
                ) else {
                    return;
                };
                if AddClipboardFormatListener(hwnd).is_err() {
                    return;
                }
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    DispatchMessageW(&msg);
                }
            })
            .ok();
    }

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if msg == WM_CLIPBOARDUPDATE {
            if let Some(tx) = TX.get() {
                let _ = tx.send(());
            }
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    /// True when the source app asked clipboard managers to stay away.
    pub fn excluded() -> bool {
        unsafe {
            let exclude = RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"));
            if exclude != 0 && IsClipboardFormatAvailable(exclude).is_ok() {
                return true;
            }
            let viewer_ignore = RegisterClipboardFormatW(w!("Clipboard Viewer Ignore"));
            if viewer_ignore != 0 && IsClipboardFormatAvailable(viewer_ignore).is_ok() {
                return true;
            }
            let can_include = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
            if can_include != 0 && IsClipboardFormatAvailable(can_include).is_ok() && OpenClipboard(None).is_ok() {
                // The format holds a DWORD; 0 means "do not keep in history".
                let mut deny = false;
                if let Ok(h) = GetClipboardData(can_include) {
                    let p = windows::Win32::System::Memory::GlobalLock(windows::Win32::Foundation::HGLOBAL(h.0));
                    if !p.is_null() {
                        deny = *(p as *const u32) == 0;
                        let _ = windows::Win32::System::Memory::GlobalUnlock(windows::Win32::Foundation::HGLOBAL(h.0));
                    }
                }
                let _ = CloseClipboard();
                return deny;
            }
            false
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn listen(_: std::sync::mpsc::Sender<()>) {}
    pub fn excluded() -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_links() {
        assert_eq!(classify(" https://navisle.com "), "link");
        assert_eq!(classify("see https://x.com now"), "text");
        assert_eq!(classify("hello"), "text");
    }

    #[test]
    fn dedupes_and_searches() {
        let c = store::open_in_memory().unwrap();
        assert!(insert_text(&c, "alpha", 1).unwrap());
        assert!(insert_text(&c, "alpha", 2).unwrap());
        assert!(insert_text(&c, "https://example.com", 3).unwrap());
        assert!(!insert_text(&c, "   ", 4).unwrap());
        let all = list(&c, None).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].kind, "link");
        assert_eq!(list(&c, Some("alp")).unwrap().len(), 1);
        assert_eq!(list(&c, Some("100%")).unwrap().len(), 0);
    }

    #[test]
    fn prunes_old_and_overflow_but_keeps_pinned() {
        let c = store::open_in_memory().unwrap();
        insert_text(&c, "old pinned", 0).unwrap();
        c.execute("UPDATE clips SET pinned = 1", []).unwrap();
        insert_text(&c, "old", 1).unwrap();
        let now = MAX_AGE_MS + 10;
        for i in 0..(MAX_ITEMS + 5) {
            insert_text(&c, &format!("item {i}"), now + i).unwrap();
        }
        let n: i64 = c.query_row("SELECT COUNT(*) FROM clips", [], |r| r.get(0)).unwrap();
        assert_eq!(n, MAX_ITEMS);
        let pinned: i64 = c.query_row("SELECT COUNT(*) FROM clips WHERE pinned = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(pinned, 1);
        let old: i64 = c.query_row("SELECT COUNT(*) FROM clips WHERE text = 'old'", [], |r| r.get(0)).unwrap();
        assert_eq!(old, 0);
    }

    #[test]
    fn thumbnail_downscales() {
        let rgba = vec![255u8; 1000 * 500 * 4];
        let t = thumbnail(1000, 500, &rgba).unwrap();
        assert!(t.starts_with("data:image/png;base64,"));
    }
}
