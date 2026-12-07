//! Agent bridge: receives hook events, tracks sessions, reads transcripts for
//! effort/tokens/limits, and pushes one snapshot to every window.

pub mod bridge;
pub mod installer;
pub mod model;
pub mod permissions;
pub mod transcripts;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use model::{focus_for, Agent, Effort, Envelope, PetFocus, Session, SessionStore};
use transcripts::{Tailer, UsageLimits};

pub const SNAPSHOT_EVENT: &str = "agent://snapshot";
/// Event name `hooks_test` sends through the real hook helper.
pub const PING_EVENT: &str = "CloudyPing";

/// Per agent: (last real event, last test ping), in ms.
static SIGNALS: Mutex<Option<HashMap<Agent, (i64, i64)>>> = Mutex::new(None);

pub fn note_signal(agent: &str, ping: bool) {
    let Some(a) = Agent::parse(agent) else { return };
    if let Ok(mut m) = SIGNALS.lock() {
        let e = m.get_or_insert_with(HashMap::new).entry(a).or_default();
        if ping { e.1 = now_ms() } else { e.0 = now_ms() }
    }
}

pub fn signal(agent: Agent) -> (i64, i64) {
    SIGNALS.lock().ok().and_then(|m| m.as_ref().and_then(|m| m.get(&agent).copied())).unwrap_or_default()
}
const ALL_AGENTS: [Agent; 4] = [Agent::Claude, Agent::Codex, Agent::Gemini, Agent::Antigravity];

#[derive(Default)]
pub struct Hub {
    store: Mutex<SessionStore>,
    tailer: Mutex<Tailer>,
    usage: Mutex<HashMap<Agent, UsageLimits>>,
    defaults: Mutex<HashMap<Agent, Effort>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub sessions: Vec<Session>,
    pub focus: Vec<PetFocus>,
    pub usage: Vec<UsageLimits>,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl Hub {
    pub fn snapshot(&self) -> Snapshot {
        let sessions = self.store.lock().map(|s| s.snapshot()).unwrap_or_default();
        let defaults = self.defaults.lock().map(|d| d.clone()).unwrap_or_default();
        let focus = ALL_AGENTS
            .iter()
            .map(|a| focus_for(*a, &sessions, defaults.get(a).copied().unwrap_or_default()))
            .collect();
        let usage = self.usage.lock().map(|u| u.values().cloned().collect()).unwrap_or_default();
        Snapshot { sessions, focus, usage }
    }

    /// Apply a hook event. Returns (changed, finished-turn reference).
    pub fn apply(&self, env: &Envelope) -> (bool, Option<String>) {
        let Ok(mut s) = self.store.lock() else { return (false, None) };
        let key = model::Agent::parse(&env.agent).map(|a| (a, env.session_id.clone().unwrap_or_else(|| "default".into())));
        let before = key.as_ref().and_then(|k| s.sessions.get(k)).map(|x| x.status);
        let now = now_ms();
        let changed = s.apply(env, now);
        let after = key.as_ref().and_then(|k| s.sessions.get(k)).map(|x| x.status);
        let finished = (after == Some(model::Status::Done) && before != Some(model::Status::Done))
            .then(|| key.map(|(a, id)| format!("agent:{a:?}:{id}:{now}")))
            .flatten();
        (changed, finished)
    }

    pub fn set_usage(&self, limits: UsageLimits) -> bool {
        let Ok(mut u) = self.usage.lock() else { return false };
        let changed = u.get(&limits.agent).map(|old| old.session != limits.session || old.weekly != limits.weekly).unwrap_or(true);
        u.insert(limits.agent, limits);
        changed
    }

    pub fn set_session_effort(&self, agent: Agent, effort: Effort) -> bool {
        let Ok(mut st) = self.store.lock() else { return false };
        let mut changed = false;
        // Statusline does not say which session; apply to the most recent one.
        if let Some(s) = st
            .sessions
            .values_mut()
            .filter(|s| s.agent == agent)
            .max_by_key(|s| s.updated_at)
        {
            changed = s.effort != Some(effort);
            s.effort = Some(effort);
        }
        changed
    }

    /// One maintenance pass: age states and read new transcript lines.
    fn poll(&self, codex_files: &[PathBuf]) -> bool {
        let now = now_ms();
        let mut changed = self.store.lock().map(|mut s| s.sweep(now)).unwrap_or(false);

        // Work out which file belongs to which session without holding the lock while reading.
        let targets: Vec<((Agent, String), PathBuf)> = self
            .store
            .lock()
            .map(|s| {
                s.sessions
                    .iter()
                    .filter_map(|(k, sess)| {
                        let path = sess
                            .transcript_path
                            .as_ref()
                            .map(PathBuf::from)
                            .or_else(|| match sess.agent {
                                Agent::Codex => transcripts::codex_rollout_for(&sess.id, codex_files),
                                _ => None,
                            })?;
                        Some((k.clone(), path))
                    })
                    .collect()
            })
            .unwrap_or_default();

        for (key, path) in targets {
            let lines = self.tailer.lock().map(|mut t| t.read_new_lines(&path)).unwrap_or_default();
            if lines.is_empty() {
                continue;
            }
            let delta = match key.0 {
                Agent::Claude => transcripts::parse_claude(&lines),
                Agent::Codex => transcripts::parse_codex(&lines, now),
                _ => continue,
            };
            if let Some(limits) = delta.limits.clone() {
                changed |= self.set_usage(limits);
            }
            if let Ok(mut st) = self.store.lock() {
                if let Some(s) = st.sessions.get_mut(&key) {
                    if delta.effort.is_some() && s.effort != delta.effort {
                        s.effort = delta.effort;
                        changed = true;
                    }
                    if delta.model.is_some() {
                        s.model = delta.model.clone();
                    }
                    let tokens = delta.total_tokens.unwrap_or(s.tokens + delta.added_tokens);
                    if tokens != s.tokens {
                        s.tokens = tokens;
                        changed = true;
                    }
                }
            }
        }
        changed
    }

    /// Latest Codex limits even when no Codex hook has fired yet.
    fn scan_codex_usage(&self, codex_files: &[PathBuf], tailer: &mut Tailer) -> bool {
        let Some(newest) = codex_files.first() else { return false };
        let lines = tailer.read_new_lines(newest);
        match transcripts::parse_codex(&lines, now_ms()).limits {
            Some(l) => self.set_usage(l),
            None => false,
        }
    }

    fn refresh_defaults(&self) -> bool {
        let Ok(mut d) = self.defaults.lock() else { return false };
        let mut changed = false;
        for a in [Agent::Claude, Agent::Codex] {
            if let Some(e) = transcripts::default_effort(a) {
                changed |= d.insert(a, e) != Some(e);
            }
        }
        changed
    }
}

pub fn emit_snapshot<R: Runtime>(app: &AppHandle<R>) {
    let snap = app.state::<Hub>().snapshot();
    let _ = app.emit(SNAPSHOT_EVENT, snap);
}

#[tauri::command(async)]
pub fn agents_snapshot(hub: tauri::State<'_, Hub>) -> Snapshot {
    hub.snapshot()
}

/// Start the hook server and the background poller.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Hub::default());
    app.manage(permissions::Permissions::default());
    if let Err(e) = bridge::start(app.clone()) {
        log::error!("agent bridge failed to start: {e}");
    }

    let app = app.clone();
    thread::Builder::new()
        .name("cloudy-agents-poll".into())
        .spawn(move || {
            let hub = app.state::<Hub>();
            let mut usage_tailer = Tailer::default();
            let mut codex_files = Vec::new();
            let mut tick: u64 = 0;
            loop {
                let mut changed = false;
                if tick % 20 == 0 {
                    changed |= hub.refresh_defaults();
                }
                if tick % 7 == 0 {
                    codex_files = transcripts::recent_codex_rollouts();
                    changed |= hub.scan_codex_usage(&codex_files, &mut usage_tailer);
                }
                changed |= hub.poll(&codex_files);
                if changed || tick % 10 == 0 {
                    emit_snapshot(&app);
                }
                tick += 1;
                thread::sleep(Duration::from_millis(1500));
            }
        })
        .ok();
}
