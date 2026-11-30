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

/// A permission prompt shown on the island. `preview` is the command, path
/// or URL being approved, shown locally so the user knows what they allow.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PermissionAsk {
    pub v: u8,
    pub agent: String,
    pub session_id: Option<String>,
    pub project: Option<String>,
    pub tool: Option<String>,
    pub preview: Option<String>,
}

/// Pull a short, human-readable summary out of a tool input.
pub fn preview_of(tool_input: &Value) -> Option<String> {
    let pick = ["command", "cmd", "file_path", "path", "url", "pattern", "query", "description"];
    let text = pick
        .iter()
        .find_map(|k| tool_input.get(*k).and_then(Value::as_str).map(str::to_owned))
        .or_else(|| tool_input.as_str().map(str::to_owned))
        .or_else(|| match tool_input {
            Value::Array(parts) => Some(parts.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")),
            _ => None,
        })?;
    let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!one_line.is_empty()).then(|| truncate(&one_line, 160))
}

pub fn permission_ask(agent: &str, raw: &Value) -> PermissionAsk {
    let env = sanitize(agent, raw);
    let input = raw.get("tool_input").or_else(|| raw.get("toolInput")).or_else(|| raw.get("input")).unwrap_or(&Value::Null);
    PermissionAsk { v: 1, agent: env.agent, session_id: env.session_id, project: env.project, tool: env.tool, preview: preview_of(input) }
}

/// The JSON an agent expects back from a PermissionRequest hook.
pub fn decision_output(decision: &str) -> Option<String> {
    let behavior = match decision {
        "allow" => "allow",
        "deny" => "deny",
        _ => return None, // "ask" or timeout: let the agent show its own prompt
    };
    let mut d = serde_json::json!({ "behavior": behavior });
    if behavior == "deny" {
        d["message"] = Value::String("Denied from the Cloudy island.".into());
    }
    Some(serde_json::json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": d } }).to_string())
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
    let project = s("cwd")
        .or_else(|| s("workspace"))
        .or_else(|| raw.pointer("/workspacePaths/0").and_then(Value::as_str).map(str::to_owned))
        .as_deref()
        .and_then(folder_name);
    let tool = s("tool_name")
        .or_else(|| s("toolName"))
        .or_else(|| raw.pointer("/toolCall/name").and_then(Value::as_str).map(str::to_owned));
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

/// Where the installer saved the user's own statusLine command (if any).
pub fn original_statusline() -> Option<String> {
    let path = bridge_path()?.with_file_name("statusline-original.json");
    let v: Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    v.get("command").and_then(Value::as_str).map(str::to_owned)
}

/// A compact default status line when the user had none:
/// "Opus 5.5 · xhigh · 5h 32% · week 49%".
pub fn default_statusline(v: &Value) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(m) = v.pointer("/model/display_name").and_then(Value::as_str) {
        parts.push(m.to_owned());
    }
    if let Some(e) = v.pointer("/effort/level").and_then(Value::as_str) {
        parts.push(e.to_owned());
    }
    if let Some(p) = v.pointer("/rate_limits/five_hour/used_percentage").and_then(Value::as_f64) {
        parts.push(format!("5h {}%", p.round()));
    }
    if let Some(p) = v.pointer("/rate_limits/seven_day/used_percentage").and_then(Value::as_f64) {
        parts.push(format!("week {}%", p.round()));
    }
    parts.join(" · ")
}

pub fn load_bridge() -> Option<Bridge> {
    let text = std::fs::read_to_string(bridge_path()?).ok()?;
    serde_json::from_str(&text).ok()
}

/// POST the envelope to the app. Any failure is swallowed: the agent must never wait on us.
pub fn send(bridge: &Bridge, envelope: &Envelope, timeout: Duration) -> Option<String> {
    post(bridge, "/event", &serde_json::to_string(envelope).ok()?, timeout, timeout)
}

/// POST and wait up to `wait` for the reply (used for permission prompts).
pub fn post(bridge: &Bridge, path: &str, body: &str, connect: Duration, wait: Duration) -> Option<String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], bridge.port));
    let mut stream = TcpStream::connect_timeout(&addr, connect).ok()?;
    stream.set_write_timeout(Some(connect)).ok()?;
    stream.set_read_timeout(Some(wait)).ok()?;
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nX-Cloudy-Token: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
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
    fn antigravity_payload_maps_without_leaking_input() {
        let raw = json!({
            "hook_event_name": "PreToolUse",
            "conversationId": "ec33",
            "workspacePaths": ["C:/code/site"],
            "lastUserInput": "SECRET PROMPT",
            "toolCall": {"name": "run_command", "args": {"CommandLine": "secret"}}
        });
        let e = sanitize("antigravity", &raw);
        assert_eq!(e.session_id.as_deref(), Some("ec33"));
        assert_eq!(e.tool.as_deref(), Some("run_command"));
        assert_eq!(e.project.as_deref(), Some("site"));
        let out = serde_json::to_string(&e).unwrap();
        assert!(!out.contains("SECRET") && !out.contains("secret"));
    }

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
    fn previews_commands_and_paths() {
        assert_eq!(preview_of(&json!({"command": "npm   test
 -- --watch"})).as_deref(), Some("npm test -- --watch"));
        assert_eq!(preview_of(&json!({"file_path": "src/app.ts", "content": "SECRET"})).as_deref(), Some("src/app.ts"));
        assert_eq!(preview_of(&json!(["git", "push"])).as_deref(), Some("git push"));
        assert!(preview_of(&json!({"content": "x"})).is_none());
        let long = "a".repeat(500);
        assert_eq!(preview_of(&json!({"command": long})).unwrap().len(), 160);
    }

    #[test]
    fn default_statusline_text() {
        let v = json!({"model": {"display_name": "Opus 5.5"}, "effort": {"level": "xhigh"},
            "rate_limits": {"five_hour": {"used_percentage": 31.6}}});
        assert_eq!(default_statusline(&v), "Opus 5.5 · xhigh · 5h 32%");
        assert_eq!(default_statusline(&Value::Null), "");
    }

    #[test]
    fn decision_json() {
        let allow = decision_output("allow").unwrap();
        assert!(allow.contains("\"behavior\":\"allow\"") && allow.contains("PermissionRequest"));
        assert!(decision_output("deny").unwrap().contains("\"deny\""));
        assert!(decision_output("ask").is_none());
        assert!(decision_output("").is_none());
    }

    #[test]
    fn notification_type_is_sanitised() {
        let raw = json!({"hook_event_name": "Notification", "notification_type": "permission_prompt; DROP TABLE"});
        let env = sanitize("claude", &raw);
        assert_eq!(env.notification.as_deref(), Some("permission_promptDROPTABLE"));
    }
}
