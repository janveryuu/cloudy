//! `cloudy-hook <agent>`: called by Claude Code, Codex, Gemini CLI or
//! Antigravity hooks. Reads the hook JSON on stdin, strips it down to an
//! [`cloudy_hook::Envelope`], and forwards it to the Cloudy app on localhost.
//!
//! Always exits 0 and prints nothing, so the agent behaves exactly as if no
//! hook were installed when Cloudy is closed or slow.

use std::time::Duration;

use std::io::{Read, Write};
use std::process::{Command, Stdio};

use cloudy_hook::{
    decision_output, default_statusline, load_bridge, original_statusline, permission_ask, post, read_stdin, sanitize, send,
    AGENTS,
};

/// How long a permission prompt waits on the island before falling back to
/// the agent's own prompt. Must stay under the hook timeout (60 s).
const PERMISSION_WAIT: Duration = Duration::from_secs(55);

/// `cloudy-hook statusline`: Claude Code's statusLine command. Forwards the
/// status JSON (effort, rate limits) to Cloudy, then prints the user's own
/// status line if they had one, or a compact default.
fn statusline() {
    let mut raw = String::new();
    let _ = std::io::stdin().take(1024 * 1024).read_to_string(&mut raw);
    if let Some(bridge) = load_bridge() {
        let _ = post(&bridge, "/statusline", &raw, Duration::from_millis(120), Duration::from_millis(120));
    }
    if let Some(cmd) = original_statusline() {
        let shell = if cfg!(windows) { ("bash", "-c") } else { ("sh", "-c") };
        let child = Command::new(shell.0)
            .args([shell.1, &cmd])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .or_else(|_| {
                Command::new("cmd").args(["/C", &cmd]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()
            });
        if let Ok(mut child) = child {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(raw.as_bytes());
            }
            if let Ok(out) = child.wait_with_output() {
                let _ = std::io::stdout().write_all(&out.stdout);
                return;
            }
        }
    }
    let v = serde_json::from_str(&raw).unwrap_or(serde_json::Value::Null);
    println!("{}", default_statusline(&v));
}

fn main() {
    let agent = std::env::args().nth(1).unwrap_or_default();
    if agent == "statusline" {
        statusline();
        return;
    }
    if !AGENTS.contains(&agent.as_str()) {
        return;
    }
    let mut raw = read_stdin();
    // Antigravity doesn't name the event in its payload, so its hook command
    // passes it as a second argument: `cloudy-hook antigravity PreToolUse`.
    if let (Some(event), Some(obj)) = (std::env::args().nth(2), raw.as_object_mut()) {
        obj.entry("hook_event_name").or_insert(serde_json::Value::String(event));
    }
    let Some(bridge) = load_bridge() else {
        return;
    };
    let envelope = sanitize(&agent, &raw);
    if envelope.event.eq_ignore_ascii_case("PermissionRequest") {
        // Show the state change, then wait for an answer from the island.
        let _ = send(&bridge, &envelope, Duration::from_millis(150));
        let ask = permission_ask(&agent, &raw);
        let Ok(body) = serde_json::to_string(&ask) else { return };
        let reply = post(&bridge, "/permission", &body, Duration::from_millis(150), PERMISSION_WAIT);
        let decision = reply
            .and_then(|r| serde_json::from_str::<serde_json::Value>(&r).ok())
            .and_then(|v| v.get("decision").and_then(|d| d.as_str()).map(str::to_owned))
            .unwrap_or_default();
        if let Some(out) = decision_output(&decision) {
            println!("{out}");
        }
        return;
    }
    let _ = send(&bridge, &envelope, Duration::from_millis(150));
}
