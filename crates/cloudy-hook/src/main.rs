//! `cloudy-hook <agent>`: called by Claude Code, Codex, Gemini CLI or
//! Antigravity hooks. Reads the hook JSON on stdin, strips it down to an
//! [`cloudy_hook::Envelope`], and forwards it to the Cloudy app on localhost.
//!
//! Always exits 0 and prints nothing, so the agent behaves exactly as if no
//! hook were installed when Cloudy is closed or slow.

use std::time::Duration;

use cloudy_hook::{decision_output, load_bridge, permission_ask, post, read_stdin, sanitize, send, AGENTS};

/// How long a permission prompt waits on the island before falling back to
/// the agent's own prompt. Must stay under the hook timeout (60 s).
const PERMISSION_WAIT: Duration = Duration::from_secs(55);

fn main() {
    let agent = std::env::args().nth(1).unwrap_or_default();
    if !AGENTS.contains(&agent.as_str()) {
        return;
    }
    let raw = read_stdin();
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
