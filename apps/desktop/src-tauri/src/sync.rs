//! Sync through a folder the user already syncs (OneDrive, Google Drive,
//! Dropbox). No accounts and no server: Cloudy writes `cloudy-sync.json`
//! into that folder and every PC merges it slot by slot. A slot changed on
//! two PCs since the last sync is never overwritten silently; the user picks.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::account::{self, Plan, Totals, SYNC_SLOTS};
use crate::backup;
use crate::store::{self, Store};

const FILE: &str = "cloudy-sync.json";
const FORMAT: &str = "cloudy-sync";
const VERSION: u64 = 1;
const CHECK_EVERY: Duration = Duration::from_secs(60);
const SYNC_EVERY: Duration = Duration::from_secs(600);
const KEY_FOLDER: &str = "sync.folder.path";

#[derive(Default)]
pub struct SyncState {
    busy: std::sync::atomic::AtomicBool,
    inner: Mutex<Inner>,
}

#[derive(Default, Clone)]
struct Inner {
    last_sync: Option<i64>,
    error: Option<String>,
    conflict: Option<Conflict>,
}

#[derive(Clone)]
struct Conflict {
    remote: Map<String, Value>,
    local: Totals,
    cloud: Totals,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    folder: Option<String>,
    /// Paused because a Cloudy account is syncing instead.
    paused_by_account: bool,
    suggested: Option<String>,
    syncing: bool,
    last_sync: Option<i64>,
    error: Option<String>,
    conflict: Option<ConflictView>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConflictView {
    local: Totals,
    cloud: Totals,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// ------------------------------------------------------------ settings

fn conn_do<R: Runtime, T>(app: &AppHandle<R>, f: impl FnOnce(&rusqlite::Connection) -> Result<T, String>) -> Result<T, String> {
    let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    f(&conn)
}

fn setting<R: Runtime>(app: &AppHandle<R>, key: &str) -> Option<String> {
    conn_do(app, |c| Ok(store::get_setting(c, key))).ok().flatten().filter(|v| !v.is_empty())
}

fn set_setting<R: Runtime>(app: &AppHandle<R>, key: &str, value: &str) {
    let _ = conn_do(app, |c| store::set_setting(c, key, value).map_err(|e| e.to_string()));
}

fn folder<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    setting(app, KEY_FOLDER).map(PathBuf::from)
}

fn mark<R: Runtime>(app: &AppHandle<R>, slot: &str, version: i64) {
    if let Ok(now) = account::local_payloads(app) {
        if let Some(p) = now.get(slot) {
            set_setting(app, &format!("sync.folder.{slot}.hash"), &account::hash(p));
        }
    }
    set_setting(app, &format!("sync.folder.{slot}.version"), &version.to_string());
}

fn forget_marks<R: Runtime>(app: &AppHandle<R>) {
    let _ = conn_do(app, |c| {
        c.execute("DELETE FROM settings WHERE key LIKE 'sync.folder.%' AND key <> ?1", [KEY_FOLDER])
            .map(|_| ())
            .map_err(|e| e.to_string())
    });
}

/// OneDrive's folder, if this PC has it: the easy default to offer.
fn suggested_folder() -> Option<String> {
    ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]
        .iter()
        .find_map(std::env::var_os)
        .map(|p| Path::new(&p).join("Cloudy").display().to_string())
}

// ---------------------------------------------------------------- file

/// The shared file: { format, version, slots: { slot: { version, device, updatedAt, payload } } }.
pub fn read_file(path: &Path) -> Result<Map<String, Value>, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(_) => return Err("Couldn't read the sync file. Is the folder still there?".into()),
    };
    let doc: Value = serde_json::from_str(&text).map_err(|_| "The sync file is damaged. Cloudy won't touch it; pick another folder or delete cloudy-sync.json.".to_string())?;
    if doc["format"].as_str() != Some(FORMAT) {
        return Err("That folder has a file Cloudy doesn't recognise.".into());
    }
    if doc["version"].as_u64().unwrap_or(0) > VERSION {
        return Err("The sync file comes from a newer Cloudy. Update Cloudy on this PC.".into());
    }
    Ok(doc["slots"].as_object().cloned().unwrap_or_default())
}

/// Write atomically so a half-written file is never synced to other PCs.
pub fn write_file(path: &Path, slots: &Map<String, Value>) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|_| "Couldn't create the sync folder.".to_string())?;
    }
    let doc = serde_json::json!({ "format": FORMAT, "version": VERSION, "slots": slots });
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(&doc).map_err(|e| e.to_string())?)
        .map_err(|_| "Couldn't write to the sync folder. Is it read-only?".to_string())?;
    std::fs::rename(&tmp, path).map_err(|_| "Couldn't save the sync file. Try again in a moment.".to_string())
}

fn slot_version(slots: &Map<String, Value>, slot: &str) -> Option<i64> {
    slots.get(slot).and_then(|s| s["version"].as_i64())
}

fn slot_payload(slots: &Map<String, Value>, slot: &str) -> Option<Value> {
    slots.get(slot).map(|s| s["payload"].clone())
}

fn slot_entry(payload: &Value, version: i64, device: &str) -> Value {
    serde_json::json!({ "version": version, "device": device, "updatedAt": now_ms(), "payload": payload })
}

// ---------------------------------------------------------------- sync

/// One round. Returns true if data on this PC was replaced.
fn sync_once<R: Runtime>(app: &AppHandle<R>) -> Result<bool, String> {
    let dir = folder(app).ok_or("Pick a sync folder first.")?;
    let path = dir.join(FILE);
    let mut remote = read_file(&path)?;
    let local = account::local_payloads(app)?;
    let device = account::device_id(app);

    // A fresh install that has never synced simply takes the synced progress.
    let never_synced = SYNC_SLOTS.iter().all(|s| setting(app, &format!("sync.folder.{s}.version")).is_none());
    let t = account::totals_of(local.get("game"));
    let fresh = never_synced && t.xp == 0 && t.coins == 0;

    let mut plans = Vec::new();
    for slot in SYNC_SLOTS {
        let Some(payload) = local.get(*slot) else { continue };
        let synced_hash = setting(app, &format!("sync.folder.{slot}.hash"));
        let synced_version = setting(app, &format!("sync.folder.{slot}.version")).and_then(|v| v.parse().ok()).unwrap_or(0);
        let rv = slot_version(&remote, slot);
        let p = account::plan(&account::hash(payload), synced_hash.as_deref(), rv, synced_version);
        let p = match p {
            Plan::Conflict if rv.is_none() => Plan::Push,
            Plan::Conflict if fresh => Plan::Pull,
            other => other,
        };
        plans.push((*slot, p, rv));
    }

    if plans.iter().any(|(_, p, _)| *p == Plan::Conflict) {
        let mut cloud = account::totals_of(slot_payload(&remote, "game").as_ref());
        cloud.saved_at = remote.get("game").and_then(|s| s["updatedAt"].as_i64());
        let conflict = Conflict { remote: remote.clone(), local: account::totals_of(local.get("game")), cloud };
        app.state::<SyncState>().inner.lock().map_err(|e| e.to_string())?.conflict = Some(conflict);
        return Ok(false);
    }

    let mut pulled = Map::new();
    let mut wrote = false;
    for (slot, p, rv) in &plans {
        match p {
            Plan::Push => {
                let next = rv.unwrap_or(0) + 1;
                remote.insert(slot.to_string(), slot_entry(&local[*slot], next, &device));
                wrote = true;
            }
            Plan::Pull => {
                if let Some(payload) = slot_payload(&remote, slot) {
                    pulled.insert(slot.to_string(), payload);
                }
            }
            _ => {}
        }
    }
    if wrote {
        write_file(&path, &remote)?;
    }
    for (slot, p, rv) in &plans {
        if *p == Plan::Push {
            mark(app, slot, rv.unwrap_or(0) + 1);
        }
    }
    let replaced = !pulled.is_empty();
    if replaced {
        conn_do(app, |c| backup::restore(c, &pulled))?;
        for slot in pulled.keys() {
            mark(app, slot, slot_version(&remote, slot).unwrap_or(0));
        }
    }
    for (slot, p, rv) in &plans {
        if *p == Plan::Nothing {
            if let Some(v) = rv {
                set_setting(app, &format!("sync.folder.{slot}.version"), &v.to_string());
            }
        }
    }
    Ok(replaced)
}

fn status_of<R: Runtime>(app: &AppHandle<R>) -> SyncStatus {
    let state = app.state::<SyncState>();
    let inner = state.inner.lock().map(|i| i.clone()).unwrap_or_default();
    SyncStatus {
        folder: folder(app).map(|p| p.display().to_string()),
        paused_by_account: account::is_signed_in(app),
        suggested: suggested_folder(),
        syncing: state.busy.load(std::sync::atomic::Ordering::SeqCst),
        last_sync: inner.last_sync,
        error: inner.error,
        conflict: inner.conflict.map(|c| ConflictView { local: c.local, cloud: c.cloud }),
    }
}

fn emit<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit("sync://changed", status_of(app));
}

fn update<R: Runtime>(app: &AppHandle<R>, f: impl FnOnce(&mut Inner)) {
    if let Ok(mut i) = app.state::<SyncState>().inner.lock() {
        f(&mut i);
    }
    emit(app);
}

fn sync_in_background<R: Runtime>(app: &AppHandle<R>) {
    use std::sync::atomic::Ordering;
    // A Cloudy account already syncs everything; two syncs would fight.
    if folder(app).is_none() || account::is_signed_in(app) || app.state::<SyncState>().busy.swap(true, Ordering::SeqCst) {
        return;
    }
    emit(app);
    let app = app.clone();
    std::thread::spawn(move || {
        let result = sync_once(&app);
        app.state::<SyncState>().busy.store(false, Ordering::SeqCst);
        match result {
            Ok(replaced) => {
                update(&app, |i| {
                    i.error = None;
                    if i.conflict.is_none() {
                        i.last_sync = Some(now_ms());
                    }
                });
                if replaced {
                    backup::reload_all(&app);
                }
            }
            Err(e) => update(&app, |i| i.error = Some(e)),
        }
    });
}

fn file_mtime<R: Runtime>(app: &AppHandle<R>) -> Option<SystemTime> {
    std::fs::metadata(folder(app)?.join(FILE)).ok()?.modified().ok()
}

/// Sync at start-up, every 10 minutes, and soon after another PC changes the file.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(8));
        let mut seen = file_mtime(&app);
        let mut last_round = std::time::Instant::now() - SYNC_EVERY;
        loop {
            let now = file_mtime(&app);
            if now != seen || last_round.elapsed() >= SYNC_EVERY {
                seen = now;
                last_round = std::time::Instant::now();
                sync_in_background(&app);
            }
            std::thread::sleep(CHECK_EVERY);
        }
    });
}

// ------------------------------------------------------------ commands

#[tauri::command]
pub fn sync_status(app: AppHandle) -> SyncStatus {
    status_of(&app)
}

/// Pick a folder (or use the suggested OneDrive one) and sync right away.
#[tauri::command]
pub async fn sync_choose_folder(app: AppHandle, use_suggested: bool) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let chosen = if use_suggested {
        suggested_folder().map(PathBuf::from)
    } else {
        app.dialog()
            .file()
            .set_title("Pick a folder that syncs between your PCs")
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok())
    };
    let Some(dir) = chosen else { return Ok(None) };
    std::fs::create_dir_all(&dir).map_err(|_| "Couldn't use that folder. Pick another one.".to_string())?;
    // Fail early if the folder isn't writable or holds a foreign file.
    read_file(&dir.join(FILE))?;
    let probe = dir.join(".cloudy-write-test");
    std::fs::write(&probe, b"ok").map_err(|_| "Cloudy can't write to that folder. Pick another one.".to_string())?;
    let _ = std::fs::remove_file(probe);
    forget_marks(&app);
    set_setting(&app, KEY_FOLDER, &dir.display().to_string());
    update(&app, |i| {
        i.error = None;
        i.conflict = None;
        i.last_sync = None;
    });
    sync_in_background(&app);
    Ok(Some(dir.display().to_string()))
}

#[tauri::command]
pub fn sync_now(app: AppHandle) {
    sync_in_background(&app);
}

/// Stop syncing on this PC. The file in the folder stays for other PCs.
#[tauri::command]
pub fn sync_stop(app: AppHandle) {
    forget_marks(&app);
    set_setting(&app, KEY_FOLDER, "");
    update(&app, |i| *i = Inner::default());
}

/// Settle a conflict by keeping this PC's progress or the synced copy.
#[tauri::command]
pub async fn sync_resolve(app: AppHandle, keep: String) -> Result<(), String> {
    sync_resolve_inner(&app, &keep).await
}

async fn sync_resolve_inner<R: Runtime>(app: &AppHandle<R>, keep: &str) -> Result<(), String> {
    let app = app.clone();
    let conflict = app.state::<SyncState>().inner.lock().map_err(|e| e.to_string())?.conflict.take();
    let Some(conflict) = conflict else { return Ok(()) };
    let result = (|| -> Result<(), String> {
        let dir = folder(&app).ok_or("Pick a sync folder first.")?;
        let path = dir.join(FILE);
        match keep {
            "local" => {
                let mut remote = read_file(&path)?;
                let local = account::local_payloads(&app)?;
                let device = account::device_id(&app);
                let mut versions = Vec::new();
                for slot in SYNC_SLOTS {
                    let Some(p) = local.get(*slot) else { continue };
                    let next = slot_version(&remote, slot).unwrap_or(0) + 1;
                    remote.insert(slot.to_string(), slot_entry(p, next, &device));
                    versions.push((*slot, next));
                }
                write_file(&path, &remote)?;
                for (slot, v) in versions {
                    mark(&app, slot, v);
                }
                Ok(())
            }
            "cloud" => {
                let pulled: Map<String, Value> =
                    SYNC_SLOTS.iter().filter_map(|s| slot_payload(&conflict.remote, s).map(|p| (s.to_string(), p))).collect();
                local_safety_copy(&app);
                conn_do(&app, |c| backup::restore(c, &pulled))?;
                for slot in pulled.keys() {
                    mark(&app, slot, slot_version(&conflict.remote, slot).unwrap_or(0));
                }
                backup::reload_all(&app);
                Ok(())
            }
            _ => Err("Unknown choice.".into()),
        }
    })();
    update(&app, |i| {
        if let Err(e) = &result {
            i.error = Some(e.clone());
            i.conflict = Some(conflict.clone());
        } else {
            i.error = None;
            i.last_sync = Some(now_ms());
        }
    });
    result
}

fn local_safety_copy<R: Runtime>(app: &AppHandle<R>) {
    if let Err(e) = backup::safety_copy(app, "before-sync") {
        log::warn!("safety copy before sync: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("cloudy-sync-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn missing_file_is_empty() {
        assert!(read_file(&tmp("missing").join(FILE)).unwrap().is_empty());
    }

    #[test]
    fn write_then_read_round_trips() {
        let path = tmp("rt").join(FILE);
        let mut slots = Map::new();
        slots.insert("game".into(), slot_entry(&serde_json::json!({"progress": [{"coins": 5}]}), 3, "pc1"));
        write_file(&path, &slots).unwrap();
        let back = read_file(&path).unwrap();
        assert_eq!(slot_version(&back, "game"), Some(3));
        assert_eq!(slot_payload(&back, "game").unwrap()["progress"][0]["coins"], 5);
        assert!(!path.with_extension("json.tmp").exists());
    }

    #[test]
    fn foreign_or_damaged_files_are_refused() {
        let dir = tmp("bad");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE);
        std::fs::write(&path, "{not json").unwrap();
        assert!(read_file(&path).unwrap_err().contains("damaged"));
        std::fs::write(&path, r#"{"format":"other"}"#).unwrap();
        assert!(read_file(&path).unwrap_err().contains("recognise"));
        std::fs::write(&path, r#"{"format":"cloudy-sync","version":99}"#).unwrap();
        assert!(read_file(&path).unwrap_err().contains("newer"));
    }

    // Two "PCs" (mock apps with their own database) sharing one folder.
    fn pc(folder: &Path) -> tauri::App<tauri::test::MockRuntime> {
        let app = tauri::test::mock_builder()
            .manage(Store(Mutex::new(crate::store::open_in_memory().unwrap())))
            .manage(SyncState::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        set_setting(app.handle(), KEY_FOLDER, &folder.display().to_string());
        app
    }

    fn coins(app: &tauri::App<tauri::test::MockRuntime>) -> i64 {
        conn_do(app.handle(), |c| c.query_row("SELECT coins FROM progress", [], |r| r.get(0)).map_err(|e| e.to_string())).unwrap()
    }

    fn set_coins(app: &tauri::App<tauri::test::MockRuntime>, n: i64) {
        conn_do(app.handle(), |c| c.execute("UPDATE progress SET coins = ?1", [n]).map(|_| ()).map_err(|e| e.to_string())).unwrap();
    }

    fn has_conflict(app: &tauri::App<tauri::test::MockRuntime>) -> bool {
        app.state::<SyncState>().inner.lock().unwrap().conflict.is_some()
    }

    #[test]
    fn two_pcs_converge_and_conflicts_ask() {
        let dir = tmp("twopc");
        let a = pc(&dir);
        let b = pc(&dir);

        // A starts with progress and syncs first: it goes up.
        set_coins(&a, 50);
        assert!(!sync_once(a.handle()).unwrap());

        // B is a fresh install: it takes the synced progress without asking.
        assert!(sync_once(b.handle()).unwrap());
        assert!(!has_conflict(&b));
        assert_eq!(coins(&b), 50);

        // B earns coins; A picks them up without being asked.
        set_coins(&b, 70);
        sync_once(b.handle()).unwrap();
        assert!(sync_once(a.handle()).unwrap());
        assert_eq!(coins(&a), 70);
        assert!(!has_conflict(&a));

        // Nothing changed: nothing happens.
        assert!(!sync_once(a.handle()).unwrap());

        // Both change before syncing: the second one is asked, nothing is lost.
        set_coins(&a, 80);
        set_coins(&b, 90);
        sync_once(a.handle()).unwrap();
        sync_once(b.handle()).unwrap();
        assert!(has_conflict(&b));
        assert_eq!(coins(&b), 90);
        tauri::async_runtime::block_on(sync_resolve_inner(b.handle(), "local")).unwrap();
        assert!(sync_once(a.handle()).unwrap());
        assert_eq!(coins(&a), 90);

        // A PC with its own progress joining an existing folder is asked; keeping the folder's copy works.
        let c = pc(&dir);
        set_coins(&c, 5);
        assert!(!sync_once(c.handle()).unwrap());
        assert!(has_conflict(&c));
        tauri::async_runtime::block_on(sync_resolve_inner(c.handle(), "cloud")).unwrap();
        assert_eq!(coins(&c), 90);
    }
}
