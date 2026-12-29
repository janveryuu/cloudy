//! Optional Cloudy account (Supabase, free tier) and cloud save.
//!
//! Sign-in is GitHub or Google via OAuth PKCE through the system browser and
//! a one-shot loopback listener. Only the refresh token is kept, in Windows
//! Credential Manager. Save slots sync through PostgREST under RLS; the
//! server rejects stale versions, so two PCs can never silently overwrite
//! each other. Notes, clipboard and agent activity never leave the PC.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::backup;
use crate::store::{self, Store};

/// Build-time config. The publishable key is safe to ship; the service key never is.
const URL: Option<&str> = option_env!("CLOUDY_SUPABASE_URL");
const ANON_KEY: Option<&str> = option_env!("CLOUDY_SUPABASE_ANON_KEY");

/// Slots that sync. Notes stay on this PC.
pub const SYNC_SLOTS: &[&str] = &["game", "wardrobe", "farm", "settings"];
/// Loopback ports allowed as redirect URLs in Supabase Auth settings.
const PORTS: [u16; 3] = [47821, 47822, 47823];
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(180);
const SYNC_EVERY: Duration = Duration::from_secs(600);
/// Ledger rows older than this aren't needed elsewhere (totals live in progress).
const LEDGER_DAYS: i64 = 45;
const KEYRING_SERVICE: &str = "Cloudy";
const RELEASED: &str = "app.cloudy.desktop";
const KEYRING_USER: &str = "supabase-refresh";

#[derive(Clone)]
struct Session {
    access: String,
    refresh: String,
    expires: Instant,
    user_id: String,
    name: String,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    xp: i64,
    coins: i64,
    saved_at: Option<i64>,
}

#[derive(Clone)]
struct Conflict {
    remote: Vec<RemoteSave>,
    local: Totals,
    cloud: Totals,
}

#[derive(Default)]
pub struct AccountState {
    session: Mutex<Option<Session>>,
    conflict: Mutex<Option<Conflict>>,
    status: Mutex<StatusExtra>,
    busy: std::sync::atomic::AtomicBool,
}

#[derive(Clone, Default)]
struct StatusExtra {
    /// Sign-in options switched on in Supabase; None until known.
    providers: Option<Vec<String>>,
    last_sync: Option<i64>,
    error: Option<String>,
    signing_in: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountStatus {
    configured: bool,
    signed_in: bool,
    signing_in: bool,
    syncing: bool,
    name: Option<String>,
    last_sync: Option<i64>,
    error: Option<String>,
    conflict: Option<ConflictView>,
    providers: Option<Vec<String>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictView {
    local: Totals,
    cloud: Totals,
}

#[derive(Clone, Deserialize)]
struct RemoteSave {
    slot: String,
    payload: Value,
    version: i64,
    updated_at: Option<String>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: String,
    expires_in: u64,
    user: Value,
}

fn configured() -> Option<(&'static str, &'static str)> {
    match (URL, ANON_KEY) {
        (Some(u), Some(k)) if !u.is_empty() && !k.is_empty() => Some((u.trim_end_matches('/'), k)),
        _ => None,
    }
}

const NOT_CONFIGURED: &str = "Accounts aren't set up in this build of Cloudy yet.";
const OFFLINE: &str = "Couldn't reach Cloudy's servers. Check your internet and try again.";

// ----------------------------------------------------------- pure helpers

/// What to do with one slot, from the last synced state on this PC.
#[derive(Debug, PartialEq, Eq)]
pub enum Plan {
    Nothing,
    Push,
    Pull,
    Conflict,
}

pub fn plan(local_hash: &str, synced_hash: Option<&str>, remote_version: Option<i64>, synced_version: i64) -> Plan {
    let local_changed = synced_hash != Some(local_hash);
    let remote_changed = remote_version.unwrap_or(0) > synced_version;
    match (local_changed, remote_changed) {
        (false, false) => Plan::Nothing,
        (true, false) => Plan::Push,
        (false, true) => Plan::Pull,
        (true, true) => Plan::Conflict,
    }
}

pub fn hash(v: &Value) -> String {
    let s = serde_json::to_string(v).unwrap_or_default();
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn pkce_pair() -> (String, String) {
    let mut bytes = [0u8; 32];
    let _ = getrandom::fill(&mut bytes);
    let verifier = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

fn display_name(user: &Value) -> String {
    let meta = &user["user_metadata"];
    ["full_name", "name", "user_name", "preferred_username"]
        .iter()
        .find_map(|k| meta[k].as_str().filter(|s| !s.trim().is_empty()))
        .map(|s| s.chars().take(40).collect())
        .unwrap_or_else(|| "Cloudy friend".into())
}

fn totals_of(slot_game: Option<&Value>) -> Totals {
    let row = slot_game.and_then(|g| g.get("progress")).and_then(|p| p.get(0));
    Totals {
        xp: row.and_then(|r| r["xp_total"].as_i64()).unwrap_or(0),
        coins: row.and_then(|r| r["coins"].as_i64()).unwrap_or(0),
        saved_at: None,
    }
}

fn parse_utc_ms(s: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp_millis())
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// ------------------------------------------------------------- local data

fn conn_do<R: Runtime, T>(app: &AppHandle<R>, f: impl FnOnce(&rusqlite::Connection) -> Result<T, String>) -> Result<T, String> {
    let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    f(&conn)
}

/// Current payload per sync slot, with the ledger trimmed to recent days.
fn local_payloads<R: Runtime>(app: &AppHandle<R>) -> Result<Map<String, Value>, String> {
    let mut data = conn_do(app, |c| backup::snapshot(c, SYNC_SLOTS).map_err(|e| e.to_string()))?;
    let cutoff = now_ms() - LEDGER_DAYS * 86_400_000;
    if let Some(rows) = data.get_mut("game").and_then(|g| g.get_mut("ledger")).and_then(Value::as_array_mut) {
        rows.retain(|r| r["created_at"].as_i64().unwrap_or(0) >= cutoff);
    }
    Ok(data)
}

fn setting<R: Runtime>(app: &AppHandle<R>, key: &str) -> Option<String> {
    conn_do(app, |c| Ok(store::get_setting(c, key))).ok().flatten()
}

fn set_setting<R: Runtime>(app: &AppHandle<R>, key: &str, value: &str) {
    let _ = conn_do(app, |c| store::set_setting(c, key, value).map_err(|e| e.to_string()));
}

fn device_id<R: Runtime>(app: &AppHandle<R>) -> String {
    if let Some(id) = setting(app, "device.id") {
        return id;
    }
    let mut b = [0u8; 12];
    let _ = getrandom::fill(&mut b);
    let id: String = b.iter().map(|x| format!("{x:02x}")).collect();
    set_setting(app, "device.id", &id);
    id
}

fn mark_synced<R: Runtime>(app: &AppHandle<R>, slot: &str, version: i64) {
    // Hash what is now on disk so the next round compares like with like.
    if let Ok(now) = local_payloads(app) {
        if let Some(p) = now.get(slot) {
            set_setting(app, &format!("sync.{slot}.hash"), &hash(p));
        }
    }
    set_setting(app, &format!("sync.{slot}.version"), &version.to_string());
}

fn forget_sync_marks<R: Runtime>(app: &AppHandle<R>) {
    let _ = conn_do(app, |c| c.execute("DELETE FROM settings WHERE key LIKE 'sync.%'", []).map(|_| ()).map_err(|e| e.to_string()));
}

// ------------------------------------------------------------------- http

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(Duration::from_secs(20)).build()
}

fn http_err(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(401, _) | ureq::Error::Status(403, _) => "Please sign in again.".into(),
        ureq::Error::Status(429, _) => "Too many requests. Cloudy will try again in a few minutes.".into(),
        ureq::Error::Status(code, r) => {
            log::warn!("account http {code}: {}", r.into_string().unwrap_or_default().chars().take(300).collect::<String>());
            "Cloud save had a hiccup. Cloudy will try again soon.".into()
        }
        ureq::Error::Transport(_) => OFFLINE.into(),
    }
}

fn token_request(grant: &str, body: Value) -> Result<TokenResponse, String> {
    let (url, key) = configured().ok_or(NOT_CONFIGURED)?;
    agent()
        .post(&format!("{url}/auth/v1/token?grant_type={grant}"))
        .set("apikey", key)
        .send_json(body)
        .map_err(http_err)?
        .into_json::<TokenResponse>()
        .map_err(|_| "Sign-in answer was unreadable. Please try again.".to_string())
}

fn session_from(t: TokenResponse) -> Session {
    Session {
        access: t.access_token,
        refresh: t.refresh_token,
        expires: Instant::now() + Duration::from_secs(t.expires_in.saturating_sub(60)),
        user_id: t.user["id"].as_str().unwrap_or_default().to_owned(),
        name: display_name(&t.user),
    }
}

/// Refresh tokens work once, so two builds sharing one would sign each other
/// out. Only the released app uses the plain name; test builds get their own.
fn keyring_service(identifier: &str) -> String {
    if identifier == RELEASED {
        KEYRING_SERVICE.to_owned()
    } else {
        format!("{KEYRING_SERVICE} ({identifier})")
    }
}

fn keyring_entry<R: Runtime>(app: &AppHandle<R>) -> Option<keyring::Entry> {
    keyring::Entry::new(&keyring_service(&app.config().identifier), KEYRING_USER).ok()
}

fn store_refresh<R: Runtime>(app: &AppHandle<R>, token: &str) {
    if let Some(e) = keyring_entry(app) {
        if let Err(err) = e.set_password(token) {
            log::warn!("credential store: {err}");
        }
    }
}

/// A valid session, refreshing the access token when it's about to expire.
fn live_session<R: Runtime>(app: &AppHandle<R>) -> Result<Session, String> {
    let state = app.state::<AccountState>();
    let current = state.session.lock().map_err(|e| e.to_string())?.clone();
    let refresh = match &current {
        Some(s) if s.expires > Instant::now() => return Ok(s.clone()),
        Some(s) => s.refresh.clone(),
        None => keyring_entry(app).and_then(|e| e.get_password().ok()).ok_or("Not signed in.")?,
    };
    match token_request("refresh_token", serde_json::json!({ "refresh_token": refresh })) {
        Ok(t) => {
            let s = session_from(t);
            store_refresh(app, &s.refresh);
            *state.session.lock().map_err(|e| e.to_string())? = Some(s.clone());
            Ok(s)
        }
        Err(e) if e.starts_with("Please sign in") => {
            clear_session(app);
            Err(e)
        }
        Err(e) => Err(e),
    }
}

pub fn clear_session<R: Runtime>(app: &AppHandle<R>) {
    if let Some(e) = keyring_entry(app) {
        let _ = e.delete_credential();
    }
    let state = app.state::<AccountState>();
    if let Ok(mut s) = state.session.lock() {
        *s = None;
    }
    if let Ok(mut c) = state.conflict.lock() {
        *c = None;
    }
    forget_sync_marks(app);
}

fn fetch_remote(s: &Session) -> Result<Vec<RemoteSave>, String> {
    let (url, key) = configured().ok_or(NOT_CONFIGURED)?;
    agent()
        .get(&format!("{url}/rest/v1/saves?select=slot,payload,version,updated_at"))
        .set("apikey", key)
        .set("Authorization", &format!("Bearer {}", s.access))
        .call()
        .map_err(http_err)?
        .into_json()
        .map_err(|_| "Cloud save answer was unreadable.".to_string())
}

fn push(s: &Session, device: &str, slot: &str, payload: &Value, version: i64) -> Result<(), String> {
    let (url, key) = configured().ok_or(NOT_CONFIGURED)?;
    agent()
        .post(&format!("{url}/rest/v1/saves?on_conflict=user_id,slot"))
        .set("apikey", key)
        .set("Authorization", &format!("Bearer {}", s.access))
        .set("Prefer", "resolution=merge-duplicates,return=minimal")
        .send_json(serde_json::json!({
            "user_id": s.user_id,
            "slot": slot,
            "payload": payload,
            "version": version,
            "device_id": device,
        }))
        .map_err(http_err)?;
    Ok(())
}

// ------------------------------------------------------------------- sync

fn emit_status<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit("account://changed", status_of(app));
}

fn status_of<R: Runtime>(app: &AppHandle<R>) -> AccountStatus {
    let state = app.state::<AccountState>();
    let extra = state.status.lock().map(|s| s.clone()).unwrap_or_default();
    let session = state.session.lock().ok().and_then(|s| s.clone());
    let conflict = state.conflict.lock().ok().and_then(|c| c.clone());
    AccountStatus {
        configured: configured().is_some(),
        signed_in: session.is_some(),
        signing_in: extra.signing_in,
        syncing: state.busy.load(std::sync::atomic::Ordering::SeqCst),
        name: session.map(|s| s.name),
        last_sync: extra.last_sync,
        error: extra.error,
        conflict: conflict.map(|c| ConflictView { local: c.local, cloud: c.cloud }),
        providers: extra.providers,
    }
}

/// Which of GitHub/Google are switched on, from the public auth settings.
fn fetch_providers() -> Option<Vec<String>> {
    let (url, key) = configured()?;
    let v: Value = agent().get(&format!("{url}/auth/v1/settings")).set("apikey", key).call().ok()?.into_json().ok()?;
    Some(
        ["github", "google"]
            .iter()
            .filter(|p| v["external"][**p].as_bool() == Some(true))
            .map(|p| p.to_string())
            .collect(),
    )
}

fn set_extra<R: Runtime>(app: &AppHandle<R>, f: impl FnOnce(&mut StatusExtra)) {
    if let Ok(mut s) = app.state::<AccountState>().status.lock() {
        f(&mut s);
    }
    emit_status(app);
}

/// One sync round. Returns true if local data was replaced.
fn sync_once<R: Runtime>(app: &AppHandle<R>) -> Result<bool, String> {
    let s = live_session(app)?;
    let remote = fetch_remote(&s)?;
    let local = local_payloads(app)?;
    let device = device_id(app);
    let mut pulled = Map::new();
    let mut conflicts = false;
    let mut actions = Vec::new();

    for slot in SYNC_SLOTS {
        let Some(payload) = local.get(*slot) else { continue };
        let r = remote.iter().find(|r| r.slot == *slot);
        let synced_hash = setting(app, &format!("sync.{slot}.hash"));
        let synced_version = setting(app, &format!("sync.{slot}.version")).and_then(|v| v.parse().ok()).unwrap_or(0);
        let p = plan(&hash(payload), synced_hash.as_deref(), r.map(|r| r.version), synced_version);
        // Nothing in the cloud yet: this PC's data simply goes up.
        let p = if p == Plan::Conflict && r.is_none() { Plan::Push } else { p };
        actions.push((*slot, p, r.cloned()));
    }

    if actions.iter().any(|(_, p, _)| *p == Plan::Conflict) {
        conflicts = true;
        let cloud_game = remote.iter().find(|r| r.slot == "game");
        let mut cloud = totals_of(cloud_game.map(|r| &r.payload));
        cloud.saved_at = cloud_game.and_then(|r| r.updated_at.as_deref()).and_then(parse_utc_ms);
        let conflict = Conflict { remote: remote.clone(), local: totals_of(local.get("game")), cloud };
        *app.state::<AccountState>().conflict.lock().map_err(|e| e.to_string())? = Some(conflict);
    }

    for (slot, p, r) in actions {
        match p {
            Plan::Push if !conflicts => {
                let next = r.as_ref().map_or(1, |r| r.version + 1);
                push(&s, &device, slot, &local[slot], next)?;
                mark_synced(app, slot, next);
            }
            Plan::Pull if !conflicts => {
                if let Some(r) = r {
                    pulled.insert(slot.to_owned(), r.payload.clone());
                    set_setting(app, &format!("sync.{slot}.version"), &r.version.to_string());
                }
            }
            Plan::Nothing => {
                if let Some(r) = r {
                    set_setting(app, &format!("sync.{slot}.version"), &r.version.to_string());
                }
            }
            _ => {}
        }
    }

    let replaced = !pulled.is_empty();
    if replaced {
        conn_do(app, |c| backup::restore(c, &pulled))?;
        for slot in pulled.keys() {
            let v = setting(app, &format!("sync.{slot}.version")).and_then(|v| v.parse().ok()).unwrap_or(0);
            mark_synced(app, slot, v);
        }
    }
    Ok(replaced)
}

/// Run a sync round in the background unless one is already running.
fn sync_in_background<R: Runtime>(app: &AppHandle<R>) {
    use std::sync::atomic::Ordering;
    let state = app.state::<AccountState>();
    if configured().is_none() || state.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    emit_status(app);
    let app = app.clone();
    std::thread::spawn(move || {
        let result = sync_once(&app);
        app.state::<AccountState>().busy.store(false, Ordering::SeqCst);
        match result {
            Ok(replaced) => {
                set_extra(&app, |s| {
                    s.last_sync = Some(now_ms());
                    s.error = None;
                });
                if replaced {
                    backup::reload_all(&app);
                }
            }
            Err(e) if e == "Not signed in." => emit_status(&app),
            Err(e) => set_extra(&app, |s| s.error = Some(e)),
        }
    });
}

/// Restore the session from Credential Manager and sync every 10 minutes.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    if configured().is_none() {
        return;
    }
    let probe = app.clone();
    std::thread::spawn(move || {
        if let Some(p) = fetch_providers() {
            set_extra(&probe, |s| s.providers = Some(p));
        }
    });
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        loop {
            let signed_in = app.state::<AccountState>().session.lock().map(|s| s.is_some()).unwrap_or(false)
                || keyring_entry(&app).is_some_and(|e| e.get_password().is_ok());
            if signed_in {
                sync_in_background(&app);
            }
            std::thread::sleep(SYNC_EVERY);
        }
    });
}

// ---------------------------------------------------------------- sign-in

fn wait_for_code(server: &tiny_http::Server) -> Result<String, String> {
    let deadline = Instant::now() + SIGN_IN_TIMEOUT;
    while Instant::now() < deadline {
        let Ok(Some(req)) = server.recv_timeout(Duration::from_millis(500)) else { continue };
        let url = req.url().to_owned();
        if !url.starts_with("/callback") {
            let _ = req.respond(tiny_http::Response::empty(404));
            continue;
        }
        let query = url.split_once('?').map(|(_, q)| q).unwrap_or("");
        let param = |name: &str| {
            query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                (k == name).then(|| percent_decode(v))
            })
        };
        let (title, body, result) = match (param("code"), param("error_description")) {
            (Some(code), _) => ("You're signed in", "You can close this tab and go back to Cloudy.", Ok(code)),
            (None, Some(_)) | (None, None) => (
                "Sign-in didn't finish",
                "Nothing changed. Close this tab and try again from Cloudy.",
                Err("Sign-in was cancelled.".to_string()),
            ),
        };
        let html = format!(
            "<!doctype html><meta charset=utf-8><title>Cloudy</title><body style=\"font-family:system-ui;background:#f3eee5;color:#2a2018;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h1 style=\"font-size:1.4rem\">{title}</h1><p>{body}</p></div>"
        );
        let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"text/html; charset=utf-8"[..]).ok();
        let mut resp = tiny_http::Response::from_string(html);
        if let Some(h) = header {
            resp = resp.with_header(h);
        }
        let _ = req.respond(resp);
        return result;
    }
    Err("Sign-in timed out. Please try again.".into())
}

fn percent_decode(s: &str) -> String {
    let bytes = s.replace('+', " ").into_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(b) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or(""), 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn sign_in_flow<R: Runtime>(app: &AppHandle<R>, provider: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let (url, _) = configured().ok_or(NOT_CONFIGURED)?;
    let (server, port) = PORTS
        .iter()
        .find_map(|p| tiny_http::Server::http(("127.0.0.1", *p)).ok().map(|s| (s, *p)))
        .ok_or("Couldn't start sign-in. Close other Cloudy windows and try again.")?;
    let (verifier, challenge) = pkce_pair();
    let redirect = format!("http://127.0.0.1:{port}/callback");
    let auth_url = format!(
        "{url}/auth/v1/authorize?provider={provider}&redirect_to={}&code_challenge={challenge}&code_challenge_method=s256",
        urlencode(&redirect)
    );
    app.opener().open_url(auth_url, None::<&str>).map_err(|_| "Couldn't open your browser.".to_string())?;
    let code = wait_for_code(&server)?;
    let t = token_request("pkce", serde_json::json!({ "auth_code": code, "code_verifier": verifier }))?;
    let s = session_from(t);
    store_refresh(app, &s.refresh);
    // A different account than last time starts from a clean sync state.
    if setting(app, "sync.user").as_deref() != Some(s.user_id.as_str()) {
        forget_sync_marks(app);
        set_setting(app, "sync.user", &s.user_id);
    }
    *app.state::<AccountState>().session.lock().map_err(|e| e.to_string())? = Some(s);
    Ok(())
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

// --------------------------------------------------------------- commands

#[tauri::command(async)]
pub fn account_status(app: AppHandle) -> AccountStatus {
    status_of(&app)
}

#[tauri::command]
pub async fn account_sign_in(app: AppHandle, provider: String) -> Result<(), String> {
    if !matches!(provider.as_str(), "github" | "google") {
        return Err("Unknown sign-in option.".into());
    }
    {
        let state = app.state::<AccountState>();
        let mut extra = state.status.lock().map_err(|e| e.to_string())?;
        if extra.signing_in {
            return Ok(());
        }
        extra.signing_in = true;
        extra.error = None;
    }
    emit_status(&app);
    let result = sign_in_flow(&app, &provider);
    set_extra(&app, |s| {
        s.signing_in = false;
        s.error = result.as_ref().err().cloned();
    });
    if result.is_ok() {
        sync_in_background(&app);
    }
    result
}

#[tauri::command(async)]
pub fn account_sync(app: AppHandle) {
    sync_in_background(&app);
}

/// Settle a conflict: keep this PC's progress (push) or the cloud's (pull).
#[tauri::command]
pub async fn account_resolve(app: AppHandle, keep: String) -> Result<(), String> {
    let conflict = app.state::<AccountState>().conflict.lock().map_err(|e| e.to_string())?.take();
    let Some(conflict) = conflict else { return Ok(()) };
    let result = (|| -> Result<(), String> {
        let s = live_session(&app)?;
        match keep.as_str() {
            "local" => {
                let local = local_payloads(&app)?;
                let device = device_id(&app);
                for slot in SYNC_SLOTS {
                    let Some(p) = local.get(*slot) else { continue };
                    let next = conflict.remote.iter().find(|r| r.slot == *slot).map_or(1, |r| r.version + 1);
                    push(&s, &device, slot, p, next)?;
                    mark_synced(&app, slot, next);
                }
                Ok(())
            }
            "cloud" => {
                let pulled: Map<String, Value> = conflict.remote.iter().map(|r| (r.slot.clone(), r.payload.clone())).collect();
                conn_do(&app, |c| backup::restore(c, &pulled))?;
                for r in &conflict.remote {
                    mark_synced(&app, &r.slot, r.version);
                }
                backup::reload_all(&app);
                Ok(())
            }
            _ => Err("Unknown choice.".into()),
        }
    })();
    if result.is_err() {
        // Put it back so the user can try again.
        *app.state::<AccountState>().conflict.lock().map_err(|e| e.to_string())? = Some(conflict);
    }
    set_extra(&app, |s| {
        s.error = result.as_ref().err().cloned();
        if result.is_ok() {
            s.last_sync = Some(now_ms());
        }
    });
    result
}

#[tauri::command]
pub async fn account_sign_out(app: AppHandle) -> Result<(), String> {
    if let (Ok(s), Some((url, key))) = (live_session(&app), configured()) {
        let _ = agent()
            .post(&format!("{url}/auth/v1/logout"))
            .set("apikey", key)
            .set("Authorization", &format!("Bearer {}", s.access))
            .call();
    }
    clear_session(&app);
    set_extra(&app, |s| {
        s.error = None;
        s.last_sync = None;
    });
    Ok(())
}

/// Delete the account and its cloud saves. Progress on this PC stays.
#[tauri::command]
pub async fn account_delete(app: AppHandle) -> Result<(), String> {
    let s = live_session(&app)?;
    let (url, key) = configured().ok_or(NOT_CONFIGURED)?;
    agent()
        .post(&format!("{url}/functions/v1/delete-account"))
        .set("apikey", key)
        .set("Authorization", &format!("Bearer {}", s.access))
        .send_json(serde_json::json!({}))
        .map_err(http_err)?;
    clear_session(&app);
    set_setting(&app, "sync.user", "");
    set_extra(&app, |s| {
        s.error = None;
        s.last_sync = None;
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_test_build_never_shares_the_released_sign_in() {
        assert_eq!(keyring_service(RELEASED), "Cloudy");
        assert_ne!(keyring_service("app.cloudy.v8test"), "Cloudy");
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], RELEASED);
    }

    #[test]
    fn plan_covers_every_case() {
        assert_eq!(plan("a", Some("a"), Some(3), 3), Plan::Nothing);
        assert_eq!(plan("b", Some("a"), Some(3), 3), Plan::Push);
        assert_eq!(plan("a", Some("a"), Some(4), 3), Plan::Pull);
        assert_eq!(plan("b", Some("a"), Some(4), 3), Plan::Conflict);
        // Never synced, nothing in the cloud: push.
        assert_eq!(plan("a", None, None, 0), Plan::Push);
        // Never synced on this PC but the cloud has data: ask.
        assert_eq!(plan("a", None, Some(1), 0), Plan::Conflict);
    }

    #[test]
    fn pkce_challenge_matches_verifier() {
        let (v, c) = pkce_pair();
        assert!(v.len() >= 43);
        let expect = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(v.as_bytes()));
        assert_eq!(c, expect);
    }

    #[test]
    fn names_fall_back_kindly() {
        assert_eq!(display_name(&serde_json::json!({"user_metadata": {"full_name": "Siobhán O'Brien"}})), "Siobhán O'Brien");
        assert_eq!(display_name(&serde_json::json!({"user_metadata": {"user_name": "jan"}})), "jan");
        assert_eq!(display_name(&serde_json::json!({})), "Cloudy friend");
    }

    #[test]
    fn decodes_query_values() {
        assert_eq!(percent_decode("a%2Fb+c"), "a/b c");
        assert_eq!(percent_decode("abc%"), "abc%");
        assert_eq!(urlencode("http://127.0.0.1:1/cb"), "http%3A%2F%2F127.0.0.1%3A1%2Fcb");
    }

    #[test]
    fn totals_read_progress_row() {
        let g = serde_json::json!({"progress": [{"xp_total": 10, "coins": 4}]});
        let t = totals_of(Some(&g));
        assert_eq!((t.xp, t.coins), (10, 4));
    }
}
