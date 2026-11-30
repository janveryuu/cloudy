//! Sanitising and forwarding logic for `cloudy-hook`, split from `main` so it
//! can be unit-tested.
//!
//! Privacy contract: only the fields listed in [`Envelope`] ever leave this
//! process. Prompts, replies, tool inputs, tool outputs and notification text
//! are dropped here, before anything is sent anywhere.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const AGENTS: [&str; 4] = ["claude", "codex", "gemini", "antigravity"];
const MAX_STDIN: u64 = 4 * 1024 * 1024;

/// What Cloudy receives about one hook event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Envelope {
    pub v: u8,
    pub agent: String,
    pub event: String,
    pub session_id: Option<String>,
    /// Last path component of the working directory (the project folder name).
    pub project: Option<String>,
    pub tool: Option<String>,
    /// Local transcript path, used by the app to read effort and token counts.
    pub transcript_path: Option<String>,
    /// Notification category only (e.g. "permission_prompt", "idle_prompt").
    pub notification: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct Bridge {
    pub port: u16,
    pub token: String,
}

/// Build the envelope from a raw hook payload, keeping only safe fields.
pub fn sanitize(agent: &str, raw: &Value) -> Envelope {
    let s = |k: &str| raw.get(k).and_then(Value::as_str).map(str::to_owned);
    let event = s("hook_event_name")
        .or_else(|| s("hookEventName"))
        .or_else(|| s("event"))
        .unwrap_or_else(|| "unknown".into());
    let session_id = s("session_id").or_else(|| s("sessionId")).or_else(|| s("conversationId"));
    let project = s("cwd").or_else(|| s("workspace")).as_deref().and_then(folder_name);
    let tool = s("tool_name").or_else(|| s("toolName"));
    let transcript_path = s("transcript_path").or_else(|| s("transcriptPath"));
    let notification = s("notification_type")
        .or_else(|| s("notificationType"))
        .or_else(|| s("matcher"))
        .map(|n| n.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(40).collect());

    Envelope {
        v: 1,
        agent: agent.to_owned(),
        event: truncate(&event, 40),
        session_id: session_id.map(|v| truncate(&v, 80)),
        project,
        tool: tool.map(|t| truncate(&t, 60)),
        transcript_path,
        notification,
    }
}

fn folder_name(path: &str) -> Option<String> {
    let trimmed = path.trim_end_matches(['/', '\\']);
    let name = trimmed.rsplit(['/', '\\']).next()?;
    (!name.is_empty()).then(|| truncate(name, 80))
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

pub fn read_stdin() -> Value {
    let mut buf = String::new();
    let _ = std::io::stdin().take(MAX_STDIN).read_to_string(&mut buf);
    serde_json::from_str(&buf).unwrap_or(Value::Null)
}

/// `%APPDATA%\Cloudy\bridge.json` (or `~/.config/cloudy/bridge.json`).
pub fn bridge_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(Path::new(&appdata).join("Cloudy").join("bridge.json"));
    }
    std::env::var_os("HOME").map(|h| Path::new(&h).join(".config").join("cloudy").join("bridge.json"))
}

pub fn load_bridge() -> Option<Bridge> {
    let text = std::fs::read_to_string(bridge_path()?).ok()?;
    serde_json::from_str(&text).ok()
}

/// POST the envelope to the app. Any failure is swallowed: the agent must never wait on us.
pub fn send(bridge: &Bridge, envelope: &Envelope, timeout: Duration) -> Option<String> {
    let body = serde_json::to_string(envelope).ok()?;
    let addr = SocketAddr::from(([127, 0, 0, 1], bridge.port));
    let mut stream = TcpStream::connect_timeout(&addr, timeout).ok()?;
    stream.set_write_timeout(Some(timeout)).ok()?;
    stream.set_read_timeout(Some(timeout)).ok()?;
    let request = format!(
        "POST /event HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nX-Cloudy-Token: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        bridge.token,
        body.len(),
        body
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut response = String::new();
    let _ = stream.take(64 * 1024).read_to_string(&mut response);
    response.split("\r\n\r\n").nth(1).map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn drops_prompt_and_tool_input() {
        let raw = json!({
            "hook_event_name": "UserPromptSubmit",
            "session_id": "abc",
            "cwd": "C:\\Users\\me\\Documents\\my-app",
            "prompt": "SECRET PROMPT",
            "tool_input": {"command": "rm -rf secret"},
            "message": "Claude needs your permission to use Bash"
        });
        let env = sanitize("claude", &raw);
        let out = serde_json::to_string(&env).unwrap();
        assert!(!out.contains("SECRET"));
        assert!(!out.contains("rm -rf"));
        assert!(!out.contains("permission to use"));
        assert!(!out.contains("Users"));
        assert_eq!(env.project.as_deref(), Some("my-app"));
        assert_eq!(env.event, "UserPromptSubmit");
    }

    #[test]
    fn handles_unix_paths_and_camel_case() {
        let raw = json!({"hookEventName": "Stop", "sessionId": "s1", "cwd": "/home/me/api-server/"});
        let env = sanitize("codex", &raw);
        assert_eq!(env.project.as_deref(), Some("api-server"));
        assert_eq!(env.session_id.as_deref(), Some("s1"));
    }

    #[test]
    fn garbage_input_still_produces_an_envelope() {
        let env = sanitize("gemini", &Value::Null);
        assert_eq!(env.event, "unknown");
        assert!(env.session_id.is_none());
    }

    #[test]
    fn notification_type_is_sanitised() {
        let raw = json!({"hook_event_name": "Notification", "notification_type": "permission_prompt; DROP TABLE"});
        let env = sanitize("claude", &raw);
        assert_eq!(env.notification.as_deref(), Some("permission_promptDROPTABLE"));
    }
}
