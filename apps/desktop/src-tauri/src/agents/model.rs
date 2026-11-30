//! Agent session model: normalises hook events from every agent into one
//! status vocabulary and picks what each pet should show.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    Claude,
    Codex,
    Gemini,
    Antigravity,
}

impl Agent {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "claude" => Some(Self::Claude),
            "codex" => Some(Self::Codex),
            "gemini" => Some(Self::Gemini),
            "antigravity" => Some(Self::Antigravity),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Idle,
    Thinking,
    Reading,
    Searching,
    Running,
    Writing,
    NeedsYou,
    Done,
    Error,
}

impl Status {
    pub fn is_working(self) -> bool {
        matches!(self, Self::Thinking | Self::Reading | Self::Searching | Self::Running | Self::Writing)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Effort {
    Low,
    #[default]
    Medium,
    High,
    Xhigh,
    Max,
}

impl Effort {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "low" | "minimal" => Some(Self::Low),
            "medium" | "auto" => Some(Self::Medium),
            "high" => Some(Self::High),
            "xhigh" | "extra-high" | "extra_high" => Some(Self::Xhigh),
            "max" | "maximum" => Some(Self::Max),
            _ => None,
        }
    }
}

/// The sanitised event `cloudy-hook` sends (mirror of `cloudy_hook::Envelope`).
#[derive(Debug, Clone, Deserialize)]
pub struct Envelope {
    pub v: u8,
    pub agent: String,
    pub event: String,
    pub session_id: Option<String>,
    pub project: Option<String>,
    pub tool: Option<String>,
    pub transcript_path: Option<String>,
    pub notification: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub agent: Agent,
    pub id: String,
    pub project: Option<String>,
    pub status: Status,
    pub effort: Option<Effort>,
    pub model: Option<String>,
    pub tokens: u64,
    pub last_tool: Option<String>,
    /// UTC milliseconds.
    pub started_at: i64,
    pub updated_at: i64,
    #[serde(skip)]
    pub transcript_path: Option<String>,
}

/// What a hook event means for the session, or `None` to leave it unchanged.
pub enum Transition {
    To(Status),
    End,
    Keep,
}

pub fn transition(agent: Agent, event: &str, tool: Option<&str>, notification: Option<&str>) -> Transition {
    use Transition::*;
    let e = event.to_ascii_lowercase();
    match e.as_str() {
        "sessionstart" => To(Status::Idle),
        "sessionend" => End,
        "userpromptsubmit" | "preinvocation" | "beforeagent" | "beforemodel" | "precompact" | "postcompact" => To(Status::Thinking),
        "pretooluse" | "beforetool" => To(tool.map(tool_status).unwrap_or(Status::Thinking)),
        "posttooluse" | "aftertool" | "postinvocation" | "aftermodel" => To(Status::Thinking),
        "permissionrequest" => To(Status::NeedsYou),
        "notification" => match notification.unwrap_or("").to_ascii_lowercase().as_str() {
            n if n.contains("permission") || n.contains("toolpermission") || n.contains("elicitation") => To(Status::NeedsYou),
            // Claude's idle_prompt fires after it has already stopped; nothing new to show.
            n if n.contains("idle") => Keep,
            _ if agent == Agent::Gemini => To(Status::NeedsYou),
            _ => Keep,
        },
        "stop" | "afteragent" => To(Status::Done),
        "stopfailure" | "error" => To(Status::Error),
        _ => Keep,
    }
}

pub fn tool_status(tool: &str) -> Status {
    let t = tool.to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| t.contains(w));
    if has(&["websearch", "web_search", "webfetch", "web_fetch", "google", "search_web", "browse"]) {
        Status::Searching
    } else if has(&["edit", "write", "patch", "replace", "create", "notebook", "insert"]) {
        Status::Writing
    } else if has(&["bash", "shell", "exec", "command", "powershell", "terminal", "run"]) {
        Status::Running
    } else if has(&["read", "grep", "glob", "view", "list", "ls", "find", "search", "open", "cat"]) {
        Status::Reading
    } else {
        Status::Thinking
    }
}

/// How urgent a status is when several sessions compete for one pet.
fn urgency(s: Status) -> u8 {
    match s {
        Status::NeedsYou => 6,
        Status::Error => 5,
        Status::Done => 4,
        Status::Writing | Status::Running | Status::Searching | Status::Reading | Status::Thinking => 3,
        Status::Idle => 1,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PetFocus {
    pub agent: Agent,
    pub status: Status,
    pub effort: Effort,
    pub session_id: Option<String>,
    pub project: Option<String>,
    pub working_count: usize,
}

/// Pick the session a pet should react to: most urgent, then most recent.
pub fn focus_for(agent: Agent, sessions: &[Session], default_effort: Effort) -> PetFocus {
    let best = sessions
        .iter()
        .filter(|s| s.agent == agent)
        .max_by_key(|s| (urgency(s.status), s.updated_at));
    PetFocus {
        agent,
        status: best.map(|s| s.status).unwrap_or(Status::Idle),
        effort: best.and_then(|s| s.effort).unwrap_or(default_effort),
        session_id: best.map(|s| s.id.clone()),
        project: best.and_then(|s| s.project.clone()),
        working_count: sessions.iter().filter(|s| s.agent == agent && s.status.is_working()).count(),
    }
}

#[derive(Default)]
pub struct SessionStore {
    pub sessions: HashMap<(Agent, String), Session>,
}

pub const DONE_HOLD_MS: i64 = 6_000;
pub const STALE_WORKING_MS: i64 = 10 * 60_000;
pub const FORGET_MS: i64 = 6 * 60 * 60_000;

impl SessionStore {
    /// Apply one hook event. Returns true when anything visible changed.
    pub fn apply(&mut self, env: &Envelope, now: i64) -> bool {
        if env.v != 1 {
            return false;
        }
        let Some(agent) = Agent::parse(&env.agent) else { return false };
        let id = env.session_id.clone().unwrap_or_else(|| "default".into());
        let key = (agent, id.clone());
        match transition(agent, &env.event, env.tool.as_deref(), env.notification.as_deref()) {
            Transition::End => self.sessions.remove(&key).is_some(),
            Transition::Keep => {
                if let Some(s) = self.sessions.get_mut(&key) {
                    s.updated_at = now;
                }
                false
            }
            Transition::To(status) => {
                let s = self.sessions.entry(key).or_insert_with(|| Session {
                    agent,
                    id,
                    project: None,
                    status: Status::Idle,
                    effort: None,
                    model: None,
                    tokens: 0,
                    last_tool: None,
                    started_at: now,
                    updated_at: now,
                    transcript_path: None,
                });
                if env.project.is_some() {
                    s.project = env.project.clone();
                }
                if env.transcript_path.is_some() {
                    s.transcript_path = env.transcript_path.clone();
                }
                if env.tool.is_some() {
                    s.last_tool = env.tool.clone();
                }
                s.status = status;
                s.updated_at = now;
                true
            }
        }
    }

    /// Age out states: done → idle, silent working → idle, very old → forgotten.
    pub fn sweep(&mut self, now: i64) -> bool {
        let mut changed = false;
        self.sessions.retain(|_, s| {
            if now - s.updated_at > FORGET_MS {
                changed = true;
                return false;
            }
            if s.status == Status::Done && now - s.updated_at > DONE_HOLD_MS {
                s.status = Status::Idle;
                changed = true;
            }
            if s.status.is_working() && now - s.updated_at > STALE_WORKING_MS {
                s.status = Status::Idle;
                changed = true;
            }
            true
        });
        changed
    }

    pub fn snapshot(&self) -> Vec<Session> {
        let mut v: Vec<Session> = self.sessions.values().cloned().collect();
        v.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        v
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(agent: &str, event: &str, tool: Option<&str>, note: Option<&str>) -> Envelope {
        Envelope {
            v: 1,
            agent: agent.into(),
            event: event.into(),
            session_id: Some("s1".into()),
            project: Some("my-app".into()),
            tool: tool.map(Into::into),
            transcript_path: None,
            notification: note.map(Into::into),
        }
    }

    #[test]
    fn tools_map_to_statuses() {
        assert_eq!(tool_status("Read"), Status::Reading);
        assert_eq!(tool_status("Grep"), Status::Reading);
        assert_eq!(tool_status("WebSearch"), Status::Searching);
        assert_eq!(tool_status("Bash"), Status::Running);
        assert_eq!(tool_status("shell"), Status::Running);
        assert_eq!(tool_status("Edit"), Status::Writing);
        assert_eq!(tool_status("apply_patch"), Status::Writing);
        assert_eq!(tool_status("write_file"), Status::Writing);
        assert_eq!(tool_status("Task"), Status::Thinking);
    }

    #[test]
    fn claude_lifecycle() {
        let mut st = SessionStore::default();
        st.apply(&env("claude", "UserPromptSubmit", None, None), 0);
        st.apply(&env("claude", "PreToolUse", Some("Edit"), None), 1);
        assert_eq!(st.snapshot()[0].status, Status::Writing);
        st.apply(&env("claude", "Notification", None, Some("permission_prompt")), 2);
        assert_eq!(st.snapshot()[0].status, Status::NeedsYou);
        st.apply(&env("claude", "Stop", None, None), 3);
        assert_eq!(st.snapshot()[0].status, Status::Done);
        assert!(st.sweep(3 + DONE_HOLD_MS + 1));
        assert_eq!(st.snapshot()[0].status, Status::Idle);
        st.apply(&env("claude", "SessionEnd", None, None), 10_000);
        assert!(st.snapshot().is_empty());
    }

    #[test]
    fn idle_prompt_does_not_change_status() {
        let mut st = SessionStore::default();
        st.apply(&env("claude", "Stop", None, None), 0);
        assert!(!st.apply(&env("claude", "Notification", None, Some("idle_prompt")), 1));
        assert_eq!(st.snapshot()[0].status, Status::Done);
    }

    #[test]
    fn gemini_events() {
        let mut st = SessionStore::default();
        st.apply(&env("gemini", "BeforeTool", Some("run_shell_command"), None), 0);
        assert_eq!(st.snapshot()[0].status, Status::Running);
        st.apply(&env("gemini", "AfterAgent", None, None), 1);
        assert_eq!(st.snapshot()[0].status, Status::Done);
    }

    #[test]
    fn unknown_agent_ignored() {
        let mut st = SessionStore::default();
        assert!(!st.apply(&env("cursor", "Stop", None, None), 0));
    }

    #[test]
    fn focus_prefers_needs_you_over_recent_work() {
        let mut st = SessionStore::default();
        let mut a = env("claude", "Notification", None, Some("permission_prompt"));
        a.session_id = Some("a".into());
        st.apply(&a, 0);
        let mut b = env("claude", "PreToolUse", Some("Bash"), None);
        b.session_id = Some("b".into());
        st.apply(&b, 100);
        let f = focus_for(Agent::Claude, &st.snapshot(), Effort::High);
        assert_eq!(f.status, Status::NeedsYou);
        assert_eq!(f.session_id.as_deref(), Some("a"));
        assert_eq!(f.working_count, 1);
        assert_eq!(f.effort, Effort::High);
    }

    #[test]
    fn stale_work_goes_idle() {
        let mut st = SessionStore::default();
        st.apply(&env("codex", "PreToolUse", Some("shell"), None), 0);
        assert!(st.sweep(STALE_WORKING_MS + 1));
        assert_eq!(st.snapshot()[0].status, Status::Idle);
    }

    #[test]
    fn effort_parsing() {
        assert_eq!(Effort::parse("xhigh"), Some(Effort::Xhigh));
        assert_eq!(Effort::parse(" MAX "), Some(Effort::Max));
        assert_eq!(Effort::parse("minimal"), Some(Effort::Low));
        assert_eq!(Effort::parse("bogus"), None);
    }
}
