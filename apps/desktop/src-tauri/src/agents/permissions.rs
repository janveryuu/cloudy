//! Permission prompts answered from the island. The hook's HTTP request is
//! held open (on its own thread) until the user picks Allow or Deny, or until
//! it times out and the agent falls back to its normal prompt. Never
//! auto-allows.

use std::collections::HashMap;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::now_ms;

pub const WAIT: Duration = Duration::from_secs(52);
const MAX_PENDING: usize = 8;

#[derive(Debug, Clone, Deserialize)]
pub struct PermissionAsk {
    pub v: u8,
    pub agent: String,
    pub session_id: Option<String>,
    pub project: Option<String>,
    pub tool: Option<String>,
    pub preview: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionView {
    pub id: String,
    pub agent: String,
    pub session_id: Option<String>,
    pub project: Option<String>,
    pub tool: Option<String>,
    pub preview: Option<String>,
    /// UTC ms
    pub created_at: i64,
    pub expires_at: i64,
}

#[derive(Default)]
pub struct Permissions {
    pending: Mutex<HashMap<String, (PermissionView, Sender<String>)>>,
}

impl Permissions {
    pub fn list(&self) -> Vec<PermissionView> {
        let mut v: Vec<PermissionView> = self.pending.lock().map(|p| p.values().map(|x| x.0.clone()).collect()).unwrap_or_default();
        v.sort_by_key(|x| x.created_at);
        v
    }
}

fn emit<R: Runtime>(app: &AppHandle<R>) {
    let list = app.state::<Permissions>().list();
    let _ = app.emit("permission://changed", list);
}

/// Register a request and block the calling thread until it is answered.
/// Returns "allow", "deny" or "ask" (timeout / overflow).
pub fn wait_for_decision<R: Runtime>(app: &AppHandle<R>, ask: PermissionAsk) -> String {
    if ask.v != 1 {
        return "ask".into();
    }
    let now = now_ms();
    let id = format!("{now:x}-{}", std::process::id() as u64 ^ (now as u64).rotate_left(17));
    let (tx, rx) = channel::<String>();
    {
        let perms = app.state::<Permissions>();
        let Ok(mut p) = perms.pending.lock() else { return "ask".into() };
        if p.len() >= MAX_PENDING {
            return "ask".into();
        }
        p.insert(
            id.clone(),
            (
                PermissionView {
                    id: id.clone(),
                    agent: ask.agent,
                    session_id: ask.session_id,
                    project: ask.project,
                    tool: ask.tool,
                    preview: ask.preview,
                    created_at: now,
                    expires_at: now + WAIT.as_millis() as i64,
                },
                tx,
            ),
        );
    }
    emit(app);
    let decision = rx.recv_timeout(WAIT).unwrap_or_else(|_| "ask".into());
    if let Ok(mut p) = app.state::<Permissions>().pending.lock() {
        p.remove(&id);
    }
    emit(app);
    decision
}

#[tauri::command(async)]
pub fn permission_list(perms: tauri::State<'_, Permissions>) -> Vec<PermissionView> {
    perms.list()
}

/// decision: "allow" | "deny" | "ask" (hand back to the terminal)
#[tauri::command(async)]
pub fn permission_decide(perms: tauri::State<'_, Permissions>, id: String, decision: String) -> Result<(), String> {
    if !matches!(decision.as_str(), "allow" | "deny" | "ask") {
        return Err("Unknown decision.".into());
    }
    let p = perms.pending.lock().map_err(|e| e.to_string())?;
    let (_, tx) = p.get(&id).ok_or("That request already closed.")?;
    tx.send(decision).map_err(|_| "That request already closed.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::RecvTimeoutError;

    fn register(p: &Permissions, id: &str) -> std::sync::mpsc::Receiver<String> {
        let (tx, rx) = channel();
        let view = PermissionView {
            id: id.into(),
            agent: "claude".into(),
            session_id: None,
            project: None,
            tool: Some("Bash".into()),
            preview: Some("git push".into()),
            created_at: 0,
            expires_at: 1,
        };
        p.pending.lock().unwrap().insert(id.into(), (view, tx));
        rx
    }

    #[test]
    fn nothing_is_decided_without_the_user() {
        let p = Permissions::default();
        let rx = register(&p, "a");
        assert!(matches!(rx.recv_timeout(Duration::from_millis(50)), Err(RecvTimeoutError::Timeout)));
        // The bridge maps a timeout to "ask": the agent shows its own prompt.
        let d = rx.recv_timeout(Duration::from_millis(10)).unwrap_or_else(|_| "ask".into());
        assert_eq!(d, "ask");
    }

    #[test]
    fn decision_reaches_only_its_request() {
        let p = Permissions::default();
        let a = register(&p, "a");
        let b = register(&p, "b");
        let guard = p.pending.lock().unwrap();
        guard.get("a").unwrap().1.send("deny".into()).unwrap();
        drop(guard);
        assert_eq!(a.recv_timeout(Duration::from_millis(50)).unwrap(), "deny");
        assert!(b.recv_timeout(Duration::from_millis(20)).is_err());
        assert_eq!(p.list().len(), 2);
    }
}
