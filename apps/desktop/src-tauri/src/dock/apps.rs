//! Running apps and pinned apps for the dock.
//!
//! Window events from `sys` mark the list dirty; a worker debounces them,
//! rebuilds the list with `EnumWindows` (well under a millisecond) and emits
//! `dock://apps` only when something visible changed. Icons are fetched on
//! demand through `dock_icon` and cached, so the app list stays tiny.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::Duration;

use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, Wry};

use crate::pet_window::Companion;
use crate::store::Store;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockWin {
    pub hwnd: i64,
    pub title: String,
    pub minimized: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DockApp {
    /// Stable id: `pin:<n>` for pinned apps, otherwise the app identity.
    pub id: String,
    pub name: String,
    /// Key for `dock_icon`.
    pub icon: String,
    pub pinned: bool,
    pub running: bool,
    pub active: bool,
    pub windows: Vec<DockWin>,
}

#[derive(Debug, Clone)]
pub struct Pin {
    pub id: i64,
    pub name: String,
    /// What to launch: a .lnk, an .exe, or `shell:AppsFolder\<AUMID>`.
    pub path: String,
    /// Lower-case exe path used to match running windows (may be empty).
    pub exe: String,
    /// AppUserModelID used to match running windows (may be empty).
    pub aumid: String,
}

/// A top-level window that belongs on the dock.
#[derive(Debug, Clone)]
pub struct RawWin {
    pub hwnd: isize,
    pub title: String,
    pub minimized: bool,
    pub exe: String,
    pub aumid: String,
}

pub const MIGRATION: &str = "CREATE TABLE dock_pins (
    id INTEGER PRIMARY KEY,
    pos INTEGER NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    exe TEXT NOT NULL DEFAULT '',
    aumid TEXT NOT NULL DEFAULT ''
 );
 CREATE INDEX dock_pins_pos ON dock_pins(pos);";

static DIRTY: Mutex<bool> = Mutex::new(false);
static WAKE: Condvar = Condvar::new();
static STARTED: AtomicBool = AtomicBool::new(false);
/// Last foreground window that isn't Cloudy's.
static LAST_FG: AtomicIsize = AtomicIsize::new(0);
static LIST: Mutex<Vec<DockApp>> = Mutex::new(Vec::new());
/// Launch target per dock id, for clicks.
static TARGETS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
static ICONS: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
/// First time each unpinned app was seen, so running apps keep their order.
static FIRST_SEEN: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);

/// Called from the window-event hook (on the sys thread). Must be cheap.
pub fn on_window_event(foreground: bool) {
    if foreground {
        let fg = platform::foreground();
        if fg != 0 {
            LAST_FG.store(fg, Ordering::Relaxed);
        }
    }
    mark_dirty();
}

pub fn mark_dirty() {
    if let Ok(mut d) = DIRTY.lock() {
        *d = true;
        WAKE.notify_one();
    }
}

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    if STARTED.swap(true, Ordering::SeqCst) {
        mark_dirty();
        return;
    }
    LAST_FG.store(platform::foreground(), Ordering::Relaxed);
    let app = app.clone();
    let _ = std::thread::Builder::new().name("cloudy-dock-apps".into()).spawn(move || {
        platform::init_com();
        refresh(&app);
        loop {
            {
                let mut d = DIRTY.lock().unwrap_or_else(|e| e.into_inner());
                while !*d {
                    d = WAKE.wait(d).unwrap_or_else(|e| e.into_inner());
                }
                *d = false;
            }
            // Coalesce bursts (a window opening fires several events).
            std::thread::sleep(Duration::from_millis(45));
            if let Ok(mut d) = DIRTY.lock() {
                *d = false;
            }
            refresh(&app);
        }
    });
}

fn refresh<R: Runtime>(app: &AppHandle<R>) {
    if !crate::dock::enabled() {
        return;
    }
    let pins = app.try_state::<Store>().and_then(|s| s.0.lock().ok().map(|c| list_pins(&c))).unwrap_or_default();
    let wins = platform::windows();
    crate::dock::genie::prune(&wins.iter().map(|w| w.hwnd).collect::<Vec<_>>());
    let fg = LAST_FG.load(Ordering::Relaxed);
    let (apps, targets) = build(&pins, &wins, fg);
    if let Ok(mut t) = TARGETS.lock() {
        *t = Some(targets);
    }
    let changed = LIST
        .lock()
        .map(|mut cur| {
            if *cur != apps {
                *cur = apps.clone();
                true
            } else {
                false
            }
        })
        .unwrap_or(false);
    if changed {
        let _ = app.emit("dock://apps", &apps);
    }
}

fn matches(pin: &Pin, w: &RawWin) -> bool {
    if !pin.aumid.is_empty() && pin.aumid.eq_ignore_ascii_case(&w.aumid) {
        return true;
    }
    // Same program. Browsers give windows per-profile ids that differ from the
    // shortcut's, so the exe decides unless the pin is a packaged (UWP) app.
    if !pin.exe.is_empty() && pin.exe == w.exe && !pin.aumid.contains('!') {
        return true;
    }
    // The File Explorer shortcut points at a shell folder, not at explorer.exe.
    pin.exe.is_empty() && pin.aumid.eq_ignore_ascii_case("Microsoft.Windows.Explorer") && w.exe.ends_with("\\explorer.exe")
}

/// Identity of an unpinned running app.
fn identity(w: &RawWin) -> String {
    if !w.aumid.is_empty() {
        format!("aumid:{}", w.aumid.to_lowercase())
    } else {
        format!("exe:{}", w.exe)
    }
}

fn now_seq() -> u64 {
    use std::sync::atomic::AtomicU64;
    static SEQ: AtomicU64 = AtomicU64::new(0);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

/// Pure: merge pins with running windows into the ordered dock list.
pub fn build(pins: &[Pin], wins: &[RawWin], fg: isize) -> (Vec<DockApp>, HashMap<String, String>) {
    let mut out = Vec::new();
    let mut targets = HashMap::new();
    let mut used = vec![false; wins.len()];

    for p in pins {
        let mut ws = Vec::new();
        for (i, w) in wins.iter().enumerate() {
            if !used[i] && matches(p, w) {
                used[i] = true;
                ws.push(w);
            }
        }
        let id = format!("pin:{}", p.id);
        targets.insert(id.clone(), p.path.clone());
        out.push(DockApp {
            id,
            name: p.name.clone(),
            icon: p.path.clone(),
            pinned: true,
            running: !ws.is_empty(),
            active: ws.iter().any(|w| w.hwnd == fg),
            windows: ws.iter().map(|w| DockWin { hwnd: w.hwnd as i64, title: w.title.clone(), minimized: w.minimized }).collect(),
        });
    }

    // Unpinned running apps, grouped by identity, in first-seen order.
    let mut groups: Vec<(String, Vec<&RawWin>)> = Vec::new();
    for (i, w) in wins.iter().enumerate() {
        if used[i] {
            continue;
        }
        let key = identity(w);
        match groups.iter_mut().find(|(k, _)| *k == key) {
            Some((_, v)) => v.push(w),
            None => groups.push((key, vec![w])),
        }
    }
    {
        let mut seen = FIRST_SEEN.lock().unwrap_or_else(|e| e.into_inner());
        let map = seen.get_or_insert_with(HashMap::new);
        for (k, _) in &groups {
            map.entry(k.clone()).or_insert_with(now_seq);
        }
        map.retain(|k, _| groups.iter().any(|(g, _)| g == k));
        groups.sort_by_key(|(k, _)| map.get(k).copied().unwrap_or(u64::MAX));
    }
    for (key, ws) in groups {
        let first = ws[0];
        let launch = launch_target(first);
        targets.insert(key.clone(), launch.clone());
        out.push(DockApp {
            id: key,
            name: platform::app_name(first),
            icon: launch,
            pinned: false,
            running: true,
            active: ws.iter().any(|w| w.hwnd == fg),
            windows: ws.iter().map(|w| DockWin { hwnd: w.hwnd as i64, title: w.title.clone(), minimized: w.minimized }).collect(),
        });
    }
    (out, targets)
}

/// How to start another instance of a running app.
fn launch_target(w: &RawWin) -> String {
    let host = w.exe.ends_with("\\applicationframehost.exe") || w.exe.ends_with("\\wwahost.exe") || w.exe.is_empty();
    if !w.aumid.is_empty() && (host || w.exe.contains("\\windowsapps\\")) {
        format!("shell:AppsFolder\\{}", w.aumid)
    } else {
        w.exe.clone()
    }
}

// ------------------------------------------------------------------ pins

pub fn list_pins(conn: &Connection) -> Vec<Pin> {
    let Ok(mut st) = conn.prepare("SELECT id, name, path, exe, aumid FROM dock_pins ORDER BY pos, id") else {
        return Vec::new();
    };
    st.query_map([], |r| {
        Ok(Pin { id: r.get(0)?, name: r.get(1)?, path: r.get(2)?, exe: r.get(3)?, aumid: r.get(4)? })
    })
    .map(|rows| rows.filter_map(Result::ok).collect())
    .unwrap_or_default()
}

fn insert_pin(conn: &Connection, name: &str, path: &str, exe: &str, aumid: &str) -> rusqlite::Result<()> {
    // Already on the dock (same shortcut, or same packaged app): nothing to add.
    let dup: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM dock_pins WHERE lower(path) = lower(?1) OR (?2 <> '' AND lower(aumid) = lower(?2)))",
        rusqlite::params![path, aumid],
        |r| r.get(0),
    )?;
    if dup {
        return Ok(());
    }
    let pos: i64 = conn.query_row("SELECT COALESCE(MAX(pos), -1) + 1 FROM dock_pins", [], |r| r.get(0))?;
    conn.execute(
        "INSERT INTO dock_pins (pos, name, path, exe, aumid) VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![pos, name, path, exe, aumid],
    )?;
    Ok(())
}

/// Drop repeated pins (same shortcut), keeping the first of each.
fn dedupe_pins(conn: &Connection) -> rusqlite::Result<usize> {
    conn.execute("DELETE FROM dock_pins WHERE id NOT IN (SELECT MIN(id) FROM dock_pins GROUP BY lower(path))", [])
}

/// First run: copy the user's current taskbar pins so the dock feels like home.
pub fn seed_pins<R: Runtime>(app: &AppHandle<R>) {
    let Some(store) = app.try_state::<Store>() else { return };
    let Ok(conn) = store.0.lock() else { return };
    let _ = dedupe_pins(&conn);
    let has_pins = conn.query_row("SELECT EXISTS(SELECT 1 FROM dock_pins)", [], |r| r.get::<_, bool>(0)).unwrap_or(true);
    // Seed once, and never on top of pins the user already has (the flag can be lost with settings).
    if has_pins || crate::store::get_setting(&conn, "dock.seeded").as_deref() == Some("1") {
        let _ = crate::store::set_setting(&conn, "dock.seeded", "1");
        return;
    }
    let mut pins = platform::taskbar_pins();
    if pins.is_empty() {
        pins = platform::default_pins();
    }
    for p in pins {
        let _ = insert_pin(&conn, &p.name, &p.path, &p.exe, &p.aumid);
    }
    let _ = crate::store::set_setting(&conn, "dock.seeded", "1");
}

// -------------------------------------------------------------- commands

fn with_conn<R: Runtime, T>(app: &AppHandle<R>, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T, String> {
    let s = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
    let conn = s.0.lock().map_err(|e| e.to_string())?;
    f(&conn).map_err(|e| e.to_string())
}

/// The dock app that owns window `hwnd`.
pub fn app_for_hwnd(hwnd: isize) -> Option<String> {
    LIST.lock().ok()?.iter().find(|a| a.windows.iter().any(|w| w.hwnd as isize == hwnd)).map(|a| a.id.clone())
}

#[tauri::command]
pub fn dock_apps() -> Vec<DockApp> {
    LIST.lock().map(|l| l.clone()).unwrap_or_default()
}

/// Click on an app: launch it, bring it forward, or minimise it.
/// `icon` is the icon's rect in the dock window (CSS px) for the genie effect.
// Async: building a webview inside a sync (main-thread) command deadlocks WebView2.
#[tauri::command(async)]
pub fn dock_app_click(window: tauri::WebviewWindow, id: String, icon: Option<[f64; 4]>, genie: Option<bool>) -> Result<(), String> {
    let app = window.app_handle().clone();
    app_click(&Companion::Page(window), &app, &id, icon, genie.unwrap_or(false))
}

/// The same for a dock drawn either way.
pub fn app_click(window: &Companion<Wry>, handle: &AppHandle<Wry>, id: &str, icon: Option<[f64; 4]>, genie: bool) -> Result<(), String> {
    let app = LIST.lock().ok().and_then(|l| l.iter().find(|a| a.id == id).cloned()).ok_or("That app is no longer on the dock.")?;
    if app.windows.is_empty() {
        let target = TARGETS.lock().ok().and_then(|t| t.as_ref().and_then(|m| m.get(id).cloned())).ok_or("Nothing to open.")?;
        return platform::launch(&target);
    }
    let target = icon.filter(|_| genie).and_then(|r| {
        let ((left, top, ..), s) = window.rect().zip(window.scale())?;
        Some(crate::dock::genie::Target { x: left as f64 + r[0] * s, y: top as f64 + r[1] * s, w: r[2] * s, h: r[3] * s })
    });
    let bring = |h: isize, minimized: bool| {
        let animated = minimized && target.is_some_and(|t| crate::dock::genie::restore(handle, h, t));
        if !animated {
            platform::activate(h);
        }
    };
    let fg = LAST_FG.load(Ordering::Relaxed);
    let hwnds: Vec<isize> = app.windows.iter().map(|w| w.hwnd as isize).collect();
    match hwnds.iter().position(|h| *h == fg) {
        // Focused and alone: minimise. Focused among several: cycle to the next.
        Some(i) if hwnds.len() == 1 && !app.windows[i].minimized => {
            let animated = target.is_some_and(|t| crate::dock::genie::minimize(handle, hwnds[i], t));
            if !animated {
                platform::minimize(hwnds[i]);
            }
        }
        Some(i) => {
            let n = (i + 1) % hwnds.len();
            bring(hwnds[n], app.windows[n].minimized);
        }
        None => bring(hwnds[0], app.windows[0].minimized),
    }
    mark_dirty();
    Ok(())
}

/// Bring one specific window forward (window list).
#[tauri::command]
pub fn dock_window_focus(hwnd: i64) {
    platform::activate(hwnd as isize);
    mark_dirty();
}

#[tauri::command]
pub fn dock_app_action(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let entry = LIST.lock().ok().and_then(|l| l.iter().find(|a| a.id == id).cloned()).ok_or("That app is no longer on the dock.")?;
    match action.as_str() {
        "new" => {
            let target = TARGETS.lock().ok().and_then(|t| t.as_ref().and_then(|m| m.get(&id).cloned())).ok_or("Nothing to open.")?;
            platform::launch(&target)?;
        }
        "close" => {
            for w in &entry.windows {
                platform::close(w.hwnd as isize);
            }
        }
        "pin" if !entry.pinned => {
            let w = platform::windows().into_iter().find(|w| entry.windows.iter().any(|d| d.hwnd as isize == w.hwnd));
            let target = TARGETS.lock().ok().and_then(|t| t.as_ref().and_then(|m| m.get(&id).cloned())).unwrap_or_default();
            if target.is_empty() {
                return Err("This app can't be pinned.".into());
            }
            let (exe, aumid) = w.map(|w| (w.exe, w.aumid)).unwrap_or_default();
            with_conn(&app, |c| insert_pin(c, &entry.name, &target, &exe, &aumid))?;
        }
        "unpin" if entry.pinned => {
            let pin_id: i64 = id.trim_start_matches("pin:").parse().map_err(|_| "Unknown pin.")?;
            with_conn(&app, |c| c.execute("DELETE FROM dock_pins WHERE id = ?1", [pin_id]))?;
        }
        _ => return Err("Unknown action.".into()),
    }
    mark_dirty();
    Ok(())
}

/// Launch targets and lower-case names of the current pins (for the app picker's
/// ticks; pins copied from the taskbar are shortcuts, so they match by name).
#[tauri::command]
pub fn dock_pinned_targets(app: AppHandle) -> Vec<String> {
    let pins = app.try_state::<Store>().and_then(|s| s.0.lock().ok().map(|c| list_pins(&c))).unwrap_or_default();
    pins.into_iter().flat_map(|p| [p.path, p.name.to_lowercase()]).collect()
}

/// Pin or unpin an installed app from the picker. Returns whether it is now pinned.
#[tauri::command]
pub async fn dock_pin_toggle(app: AppHandle, target: String) -> Result<bool, String> {
    // Fills the index cache, so only targets Cloudy itself listed are accepted.
    let index = super::launcher::dock_app_index().await;
    let entry = index.into_iter().find(|a| a.target == target).ok_or("That app isn't installed.")?;
    let pinned = with_conn(&app, |c| {
        let n = c.execute("DELETE FROM dock_pins WHERE path = ?1 OR lower(name) = lower(?2)", [&target, &entry.name])?;
        if n == 0 {
            // AppsFolder ids are the app's identity (AUMID), which is how running windows match pins.
            let aumid = target.strip_prefix("shell:AppsFolder\\").unwrap_or("");
            insert_pin(c, &entry.name, &target, "", aumid)?;
        }
        Ok(n == 0)
    })?;
    mark_dirty();
    Ok(pinned)
}

/// "Browse…": pin any program, shortcut or file the user picks.
#[tauri::command]
pub async fn dock_pin_pick(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app.dialog().file().set_title("Add to Dock").add_filter("Apps and shortcuts", &["exe", "lnk", "url", "bat", "cmd"]).add_filter("Any file", &["*"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| "That file can't be opened.")?;
    if !path.is_file() {
        return Err("That file can't be opened.".into());
    }
    let p = path.to_string_lossy().into_owned();
    let lower = p.to_lowercase();
    #[cfg(windows)]
    let resolved = if lower.ends_with(".lnk") { tauri::async_runtime::spawn_blocking({ let p = p.clone(); move || { platform::init_sta(); platform::resolve_lnk(&p) } }).await.ok().flatten() } else { None };
    #[cfg(not(windows))]
    let resolved: Option<Pin> = None;
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| p.clone());
    let (name, exe, aumid) = match &resolved {
        Some(r) => (r.name.clone(), r.exe.clone(), r.aumid.clone()),
        None => (stem, if lower.ends_with(".exe") { lower.clone() } else { String::new() }, String::new()),
    };
    let added = with_conn(&app, |c| {
        let exists: i64 = c.query_row("SELECT COUNT(*) FROM dock_pins WHERE path = ?1", [&p], |r| r.get(0))?;
        if exists == 0 {
            insert_pin(c, &name, &p, &exe, &aumid)?;
        }
        Ok(exists == 0)
    })?;
    mark_dirty();
    if !added {
        return Err(format!("{name} is already on the dock."));
    }
    Ok(Some(name))
}

/// Reorder pins: `order` is the full list of pinned dock ids in their new order.
#[tauri::command]
pub fn dock_pins_reorder(app: AppHandle, order: Vec<String>) -> Result<(), String> {
    with_conn(&app, |c| {
        let tx = c.unchecked_transaction()?;
        for (pos, id) in order.iter().take(200).enumerate() {
            if let Ok(pin_id) = id.trim_start_matches("pin:").parse::<i64>() {
                tx.execute("UPDATE dock_pins SET pos = ?1 WHERE id = ?2", rusqlite::params![pos as i64, pin_id])?;
            }
        }
        tx.commit()
    })?;
    mark_dirty();
    Ok(())
}

/// Icon for an app as a PNG data URL (cached).
#[tauri::command]
pub async fn dock_icon(key: String) -> Option<String> {
    let cache = ICONS.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(hit) = cache.lock().ok().and_then(|c| c.get(&key).cloned()) {
        return hit;
    }
    let k = key.clone();
    let icon = on_shell_thread(move || platform::icon(&k)).await.flatten();
    if let Ok(mut c) = cache.lock() {
        if c.len() > 400 {
            c.clear();
        }
        c.insert(key, icon.clone());
    }
    icon
}

#[tauri::command]
pub fn dock_show_desktop() {
    platform::show_desktop();
}

/// Give one of Cloudy's own windows keyboard focus even though the click
/// came through the non-activating dock.
pub fn force_foreground(hwnd: isize) {
    platform::activate(hwnd);
}

/// Let process `pid` take the foreground (e.g. a tray app opening its menu)
/// even though the dock, which got the click, never activates.
pub fn grant_foreground(pid: u32) {
    platform::grant_foreground(pid);
}

/// Primary mouse button held (respects swapped buttons).
pub fn button_held() -> bool {
    platform::button_held()
}

/// Cursor position in physical screen pixels.
pub fn cursor() -> Option<(f64, f64)> {
    platform::cursor()
}

/// Move a window without activating it; never blocks on the UI thread.
pub fn move_window_async(w: &tauri::WebviewWindow, x: i32, y: i32) {
    match w.hwnd() {
        Ok(h) => platform::move_async(h.0 as isize, x, y),
        Err(_) => {
            let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        }
    }
}

pub fn open_notifications() {
    platform::win_combo(platform::VK_N_KEY);
}

/// Launch anything the dock knows how to start (used by search too).
pub fn launch(target: &str) -> Result<(), String> {
    platform::launch(target)
}

/// Visible top-level windows with their app identity.
pub fn top_windows() -> Vec<RawWin> {
    platform::windows()
}

/// Restore and focus a window.
pub fn activate(hwnd: isize) {
    platform::activate(hwnd)
}

/// A file's or app's icon as a PNG data URL (needs COM on the calling thread: see `init_sta`).
pub fn icon_of(key: &str) -> Option<String> {
    platform::icon(key)
}

/// A file's thumbnail as a PNG data URL, at most `size` px.
pub async fn thumbnail_of(path: String, size: i32) -> Option<String> {
    on_shell_thread(move || platform::thumbnail(&path, size.clamp(32, 512))).await.flatten()
}

type ShellJob = Box<dyn FnOnce() + Send>;
static SHELL: OnceLock<Mutex<std::sync::mpsc::Sender<ShellJob>>> = OnceLock::new();

/// Run shell picture work (icons, thumbnails) on one long-lived STA thread.
///
/// Explorer's thumbnail and icon handlers expect a single-threaded COM
/// apartment. The blocking pool's threads may already be multithreaded
/// (Core Audio, WinRT radios), and there those handlers fail at random.
pub async fn on_shell_thread<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let tx = SHELL.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<ShellJob>();
        let _ = std::thread::Builder::new().name("cloudy-shell".into()).spawn(move || {
            platform::init_sta();
            while let Ok(job) = rx.recv() {
                job();
            }
        });
        Mutex::new(tx)
    });
    let (done_tx, done_rx) = reply_channel();
    let job: ShellJob = Box::new(move || {
        let _ = done_tx.send(f());
    });
    tx.lock().ok()?.send(job).ok()?;
    tauri::async_runtime::spawn_blocking(move || done_rx.recv().ok()).await.ok().flatten()
}

fn reply_channel<T>() -> (std::sync::mpsc::SyncSender<T>, std::sync::mpsc::Receiver<T>) {
    std::sync::mpsc::sync_channel(1)
}

/// Initialise COM (STA) on the calling thread, for `icon_of`.
pub fn init_sta() {
    platform::init_sta()
}

#[cfg(windows)]
mod platform {
    use super::{Pin, RawWin};
    use windows::core::{Interface, BOOL, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, PROPERTYKEY, SIZE, WPARAM};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
    use windows::Win32::System::Com::StructuredStorage::PropVariantToStringAlloc;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
        COINIT_MULTITHREADED, STGM_READ,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_D, VK_LWIN, VK_MENU,
    };
    use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
    use windows::Win32::UI::Shell::{
        IShellItem, IShellItemImageFactory, IShellLinkW, SHCreateItemFromParsingName, ShellExecuteW, ShellLink,
        SIGDN_NORMALDISPLAY, SIIGBF, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY, SIIGBF_THUMBNAILONLY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetForegroundWindow, GetWindow, GetWindowLongPtrW, GetWindowTextLengthW,
        GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, PostMessageW, SetForegroundWindow,
        ShowWindow, GWL_EXSTYLE, GW_OWNER, SW_MINIMIZE, SW_RESTORE, SW_SHOWNORMAL, WM_CLOSE, WS_EX_APPWINDOW,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    const PKEY_APPUSERMODEL_ID: PROPERTYKEY = PROPERTYKEY {
        fmtid: windows::core::GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
        pid: 5,
    };

    pub fn init_com() {
        // SAFETY: per-thread COM init; repeated calls are harmless.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
    }

    pub fn init_sta() {
        // SAFETY: as above; shell icon extraction prefers an STA.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        }
    }

    fn own_pid() -> u32 {
        std::process::id()
    }

    pub fn foreground() -> isize {
        // SAFETY: plain query.
        let h = unsafe { GetForegroundWindow() };
        let mut pid = 0u32;
        // SAFETY: writes the owning pid.
        unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
        if pid == own_pid() {
            0
        } else {
            h.0 as isize
        }
    }

    fn class_of(h: HWND) -> String {
        let mut buf = [0u16; 128];
        // SAFETY: buffer valid for its length.
        let n = unsafe { GetClassNameW(h, &mut buf) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn title_of(h: HWND) -> String {
        // SAFETY: buffer sized from the reported length.
        unsafe {
            let len = GetWindowTextLengthW(h);
            if len <= 0 {
                return String::new();
            }
            let mut buf = vec![0u16; len as usize + 1];
            let n = GetWindowTextW(h, &mut buf);
            String::from_utf16_lossy(&buf[..n.max(0) as usize])
        }
    }

    fn exe_of(pid: u32) -> String {
        // SAFETY: handle closed below.
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return String::new() };
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(h);
            if ok {
                String::from_utf16_lossy(&buf[..len as usize]).to_lowercase()
            } else {
                String::new()
            }
        }
    }

    fn prop_string(store: &IPropertyStore, key: &PROPERTYKEY) -> String {
        // SAFETY: COM calls on a valid store; the allocated string is freed.
        unsafe {
            let Ok(v) = store.GetValue(key) else { return String::new() };
            let Ok(p) = PropVariantToStringAlloc(&v) else { return String::new() };
            let s = p.to_string().unwrap_or_default();
            CoTaskMemFree(Some(p.0 as _));
            s
        }
    }

    fn aumid_of(h: HWND) -> String {
        // SAFETY: property store for a live window.
        match unsafe { SHGetPropertyStoreForWindow::<IPropertyStore>(h) } {
            Ok(store) => prop_string(&store, &PKEY_APPUSERMODEL_ID),
            Err(_) => String::new(),
        }
    }

    fn cloaked(h: HWND) -> bool {
        let mut v = 0u32;
        // SAFETY: DWMWA_CLOAKED writes a u32.
        unsafe { DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut v as *mut u32 as _, 4) }.is_ok() && v != 0
    }

    pub fn windows() -> Vec<RawWin> {
        unsafe extern "system" fn visit(h: HWND, lparam: LPARAM) -> BOOL {
            let out = &mut *(lparam.0 as *mut Vec<RawWin>);
            if !IsWindowVisible(h).as_bool() {
                return BOOL(1);
            }
            let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
            let app_window = ex & WS_EX_APPWINDOW.0 != 0;
            let owned = GetWindow(h, GW_OWNER).map(|o| !o.is_invalid()).unwrap_or(false);
            if !app_window && (owned || ex & WS_EX_TOOLWINDOW.0 != 0 || ex & WS_EX_NOACTIVATE.0 != 0) {
                return BOOL(1);
            }
            let class = class_of(h);
            if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "Windows.UI.Core.CoreWindow") {
                return BOOL(1);
            }
            if cloaked(h) {
                return BOOL(1);
            }
            let title = title_of(h);
            if title.is_empty() {
                return BOOL(1);
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, Some(&mut pid));
            if pid == own_pid() {
                return BOOL(1);
            }
            out.push(RawWin {
                hwnd: h.0 as isize,
                title: title.chars().take(160).collect(),
                minimized: IsIconic(h).as_bool(),
                exe: exe_of(pid),
                aumid: aumid_of(h),
            });
            BOOL(1)
        }
        let mut out: Vec<RawWin> = Vec::new();
        // SAFETY: `out` outlives the synchronous enumeration.
        unsafe {
            let _ = EnumWindows(Some(visit), LPARAM(&mut out as *mut Vec<RawWin> as isize));
        }
        // EnumWindows is top-to-bottom z-order; keep oldest-first for stable cycling.
        out.reverse();
        out
    }

    fn version_string(exe: &str, field: &str) -> Option<String> {
        // SAFETY: buffers sized by the API; pointers stay inside `data`.
        unsafe {
            let path = HSTRING::from(exe);
            let size = GetFileVersionInfoSizeW(&path, None);
            if size == 0 {
                return None;
            }
            let mut data = vec![0u8; size as usize];
            GetFileVersionInfoW(&path, None, size, data.as_mut_ptr() as _).ok()?;
            let mut ptr: *mut core::ffi::c_void = std::ptr::null_mut();
            let mut len = 0u32;
            let langs = if VerQueryValueW(data.as_ptr() as _, &HSTRING::from("\\VarFileInfo\\Translation"), &mut ptr, &mut len).as_bool() && len >= 4 {
                let p = ptr as *const u16;
                vec![(*p, *p.add(1))]
            } else {
                vec![]
            };
            for (lang, cp) in langs.into_iter().chain([(0x0409, 0x04b0), (0x0409, 0x04e4)]) {
                let q = format!("\\StringFileInfo\\{lang:04x}{cp:04x}\\{field}");
                if VerQueryValueW(data.as_ptr() as _, &HSTRING::from(q), &mut ptr, &mut len).as_bool() && len > 1 {
                    let s = String::from_utf16_lossy(std::slice::from_raw_parts(ptr as *const u16, len as usize - 1));
                    let s = s.trim().to_owned();
                    if !s.is_empty() {
                        return Some(s);
                    }
                }
            }
            None
        }
    }

    fn display_name(parsing: &str) -> Option<String> {
        // SAFETY: COM shell item; the returned string is freed.
        unsafe {
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(parsing), None).ok()?;
            let p = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as _));
            s
        }
    }

    pub fn app_name(w: &RawWin) -> String {
        if w.exe.ends_with("\\explorer.exe") {
            return "File Explorer".into();
        }
        if !w.aumid.is_empty() {
            if let Some(n) = display_name(&format!("shell:AppsFolder\\{}", w.aumid)) {
                if !n.contains('!') && !n.contains('\\') {
                    return n;
                }
            }
        }
        if let Some(desc) = version_string(&w.exe, "FileDescription") {
            if desc.len() <= 40 {
                return desc;
            }
        }
        let stem = w.exe.rsplit('\\').next().unwrap_or("").trim_end_matches(".exe");
        crate::mixer::pretty_name(stem)
    }

    /// Icon as a PNG data URL, from any parsing name (exe, lnk, shell:AppsFolder\AUMID).
    pub fn icon(key: &str) -> Option<String> {
        image(key, 64, SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK)
    }

    /// A file's picture as Explorer draws it (a photo, a video frame, a PDF page), or its icon.
    pub fn thumbnail(path: &str, size: i32) -> Option<String> {
        image(path, size, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK).or_else(|| image(path, size, SIIGBF_BIGGERSIZEOK))
    }

    fn image(key: &str, size: i32, flags: SIIGBF) -> Option<String> {
        // SAFETY: COM + GDI calls; every handle is released.
        unsafe {
            let item: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(key), None).ok()?;
            let hbm = item.GetImage(SIZE { cx: size, cy: size }, flags).ok()?;
            let mut bm = BITMAP::default();
            GetObjectW(HGDIOBJ(hbm.0), std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut BITMAP as _));
            let (w, h) = (bm.bmWidth.max(1), bm.bmHeight.max(1));
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut px = vec![0u8; (w * h * 4) as usize];
            let dc = GetDC(None);
            let lines = GetDIBits(dc, hbm, 0, h as u32, Some(px.as_mut_ptr() as _), &mut info, DIB_RGB_COLORS);
            ReleaseDC(None, dc);
            let _ = DeleteObject(HGDIOBJ(hbm.0));
            if lines == 0 {
                return None;
            }
            let rgba = to_rgba(&mut px);
            let png = super::encode_png(&rgba, w as u32, h as u32)?;
            use base64::Engine;
            Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
        }
    }

    /// BGRA (maybe premultiplied, maybe without alpha) to straight RGBA.
    fn to_rgba(px: &mut [u8]) -> Vec<u8> {
        let has_alpha = px.chunks_exact(4).any(|p| p[3] != 0);
        let premultiplied = has_alpha && px.chunks_exact(4).all(|p| p[0] <= p[3] && p[1] <= p[3] && p[2] <= p[3]);
        let mut out = Vec::with_capacity(px.len());
        for p in px.chunks_exact(4) {
            let a = if has_alpha { p[3] } else { 255 };
            let un = |c: u8| -> u8 {
                if premultiplied && a > 0 && a < 255 {
                    ((c as u32 * 255 + a as u32 / 2) / a as u32).min(255) as u8
                } else {
                    c
                }
            };
            out.extend_from_slice(&[un(p[2]), un(p[1]), un(p[0]), a]);
        }
        out
    }

    pub fn launch(target: &str) -> Result<(), String> {
        let target = target.to_owned();
        std::thread::spawn(move || {
            init_sta();
            // SAFETY: ShellExecute with owned, null-terminated strings.
            unsafe {
                ShellExecuteW(None, &HSTRING::from("open"), &HSTRING::from(target.as_str()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
            }
        });
        Ok(())
    }

    fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: vk, dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() }, dwExtraInfo: crate::dock::INJECTED_TAG, ..Default::default() },
            },
        }
    }

    pub fn grant_foreground(pid: u32) {
        use windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow;
        // A masked Alt tap (Alt + an unassigned key) makes this process the last
        // to receive input, which is what Windows requires before it may pass the
        // foreground on; the unassigned key keeps apps' menu bars from lighting up.
        let mask = VIRTUAL_KEY(0xE8);
        // SAFETY: synthetic key events tagged as ours, then a plain permission call.
        unsafe {
            SendInput(&[key(VK_MENU, false), key(mask, false), key(mask, true), key(VK_MENU, true)], std::mem::size_of::<INPUT>() as i32);
            let _ = AllowSetForegroundWindow(pid);
        }
    }

    pub fn activate(hwnd: isize) {
        let h = HWND(hwnd as *mut _);
        // SAFETY: window calls on a handle that may have gone away; all fail safely.
        unsafe {
            if IsIconic(h).as_bool() {
                let _ = ShowWindow(h, SW_RESTORE);
            }
            if !SetForegroundWindow(h).as_bool() {
                // Foreground lock: a synthetic Alt tap grants this process the right.
                SendInput(&[key(VK_MENU, false), key(VK_MENU, true)], std::mem::size_of::<INPUT>() as i32);
                let _ = SetForegroundWindow(h);
            }
        }
    }

    pub fn button_held() -> bool {
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};
        // SAFETY: plain state queries.
        unsafe {
            let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
            (GetAsyncKeyState(key.0 as i32) as u16 & 0x8000) != 0
        }
    }

    pub fn cursor() -> Option<(f64, f64)> {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
        let mut p = POINT::default();
        // SAFETY: writes into the POINT only.
        unsafe { GetCursorPos(&mut p) }.ok()?;
        Some((p.x as f64, p.y as f64))
    }

    pub fn move_async(hwnd: isize, x: i32, y: i32) {
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER};
        // SAFETY: our own window; keeps size and z-order.
        unsafe {
            let _ = SetWindowPos(HWND(hwnd as *mut _), None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
        }
    }

    pub fn minimize(hwnd: isize) {
        // SAFETY: as above.
        unsafe {
            let _ = ShowWindow(HWND(hwnd as *mut _), SW_MINIMIZE);
        }
    }

    pub fn close(hwnd: isize) {
        // SAFETY: asks the window to close itself.
        unsafe {
            let _ = PostMessageW(Some(HWND(hwnd as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
    }

    pub fn show_desktop() {
        win_combo(VK_D);
    }

    pub const VK_N_KEY: VIRTUAL_KEY = VIRTUAL_KEY(0x4E);

    /// Win+<key>, tagged so Cloudy's own Win-key hook ignores it.
    pub fn win_combo(k: VIRTUAL_KEY) {
        // SAFETY: synthetic key events only.
        unsafe {
            SendInput(&[key(VK_LWIN, false), key(k, false), key(k, true), key(VK_LWIN, true)], std::mem::size_of::<INPUT>() as i32);
        }
    }

    pub fn resolve_lnk(path: &str) -> Option<Pin> {
        // SAFETY: COM objects released on drop.
        unsafe {
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
            let file: IPersistFile = link.cast().ok()?;
            file.Load(&HSTRING::from(path), STGM_READ).ok()?;
            let mut buf = [0u16; 1024];
            let _ = link.GetPath(&mut buf, std::ptr::null_mut(), 0);
            let end = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
            let exe = String::from_utf16_lossy(&buf[..end]).to_lowercase();
            let aumid = link.cast::<IPropertyStore>().map(|s| prop_string(&s, &PKEY_APPUSERMODEL_ID)).unwrap_or_default();
            let name = std::path::Path::new(path).file_stem()?.to_string_lossy().into_owned();
            Some(Pin { id: 0, name, path: path.to_owned(), exe: if exe.ends_with(".exe") { exe } else { String::new() }, aumid })
        }
    }

    pub fn taskbar_pins() -> Vec<Pin> {
        init_sta();
        let Some(appdata) = std::env::var_os("APPDATA") else { return Vec::new() };
        let dir = std::path::Path::new(&appdata).join("Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar");
        let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
        let mut files: Vec<_> = rd.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk"))).collect();
        files.sort();
        files.iter().take(24).filter_map(|p| resolve_lnk(&p.to_string_lossy())).collect()
    }

    pub fn default_pins() -> Vec<Pin> {
        let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into());
        vec![Pin {
            id: 0,
            name: "File Explorer".into(),
            path: format!("{windir}\\explorer.exe"),
            exe: format!("{windir}\\explorer.exe").to_lowercase(),
            aumid: "Microsoft.Windows.Explorer".into(),
        }]
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{Pin, RawWin};
    pub fn init_com() {}
    pub fn init_sta() {}
    pub fn foreground() -> isize {
        0
    }
    pub fn windows() -> Vec<RawWin> {
        Vec::new()
    }
    pub fn app_name(_: &RawWin) -> String {
        String::new()
    }
    pub fn thumbnail(_: &str, _: i32) -> Option<String> {
        None
    }

    pub fn icon(_: &str) -> Option<String> {
        None
    }
    pub fn launch(_: &str) -> Result<(), String> {
        Err("The dock is only available on Windows.".into())
    }
    pub fn activate(_: isize) {}
    pub fn grant_foreground(_: u32) {}
    pub fn button_held() -> bool {
        false
    }
    pub fn cursor() -> Option<(f64, f64)> {
        None
    }
    pub fn move_async(_: isize, _: i32, _: i32) {}
    pub fn minimize(_: isize) {}
    pub fn close(_: isize) {}
    pub fn show_desktop() {}
    pub const VK_N_KEY: u16 = 0x4E;
    pub fn win_combo(_: u16) {}
    pub fn taskbar_pins() -> Vec<Pin> {
        Vec::new()
    }
    pub fn default_pins() -> Vec<Pin> {
        Vec::new()
    }
}

pub fn encode_png(rgba: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pins_never_repeat() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(MIGRATION).unwrap();
        for _ in 0..3 {
            for (n, p, a) in [("Explorer", "x/File Explorer.lnk", "Microsoft.Windows.Explorer"), ("Chrome", "x/Google Chrome.lnk", "Chrome")] {
                c.execute("INSERT INTO dock_pins (pos, name, path, aumid) VALUES (0, ?1, ?2, ?3)", rusqlite::params![n, p, a]).unwrap();
            }
        }
        assert_eq!(dedupe_pins(&c).unwrap(), 4);
        insert_pin(&c, "Chrome", "X/GOOGLE CHROME.lnk", "", "").unwrap();
        insert_pin(&c, "Chrome 2", "y.lnk", "", "chrome").unwrap();
        insert_pin(&c, "Code", "code.lnk", "", "").unwrap();
        let names: Vec<String> = list_pins(&c).into_iter().map(|p| p.name).collect();
        assert_eq!(names, ["Explorer", "Chrome", "Code"]);
    }

    fn win(h: isize, exe: &str, aumid: &str) -> RawWin {
        RawWin { hwnd: h, title: format!("w{h}"), minimized: false, exe: exe.into(), aumid: aumid.into() }
    }

    #[test]
    fn pins_absorb_matching_windows_and_rest_follow() {
        let pins = vec![Pin { id: 7, name: "Edge".into(), path: "edge.lnk".into(), exe: "c:\\edge.exe".into(), aumid: "MSEdge".into() }];
        let wins = vec![win(1, "c:\\edge.exe", "MSEdge"), win(2, "c:\\code.exe", ""), win(3, "c:\\code.exe", "")];
        let (apps, targets) = build(&pins, &wins, 3);
        assert_eq!(apps.len(), 2);
        assert_eq!(apps[0].id, "pin:7");
        assert!(apps[0].running && !apps[0].active);
        assert_eq!(apps[1].windows.len(), 2);
        assert!(apps[1].active);
        assert_eq!(targets.get("exe:c:\\code.exe").map(String::as_str), Some("c:\\code.exe"));
    }

    #[test]
    fn browser_profile_windows_and_explorer_join_their_pins() {
        let pins = vec![
            Pin { id: 1, name: "Chrome".into(), path: "chrome.lnk".into(), exe: "c:\\chrome.exe".into(), aumid: "Chrome".into() },
            Pin { id: 2, name: "File Explorer".into(), path: "fe.lnk".into(), exe: String::new(), aumid: "Microsoft.Windows.Explorer".into() },
        ];
        let wins = vec![win(1, "c:\\chrome.exe", "Chrome.UserData.Default"), win(2, "c:\\windows\\explorer.exe", "")];
        let (apps, _) = build(&pins, &wins, 0);
        assert_eq!(apps.len(), 2);
        assert!(apps.iter().all(|a| a.pinned && a.running));
    }

    #[test]
    fn idle_pin_is_not_running() {
        let pins = vec![Pin { id: 1, name: "X".into(), path: "x.exe".into(), exe: "c:\\x.exe".into(), aumid: String::new() }];
        let (apps, _) = build(&pins, &[], 0);
        assert!(!apps[0].running && apps[0].windows.is_empty());
    }

    #[test]
    fn uwp_window_launches_through_apps_folder() {
        let w = win(1, "c:\\windows\\system32\\applicationframehost.exe", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App");
        assert_eq!(launch_target(&w), "shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App");
    }
}
