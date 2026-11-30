//! `cloudy-hook <agent>`: called by Claude Code, Codex, Gemini CLI or
//! Antigravity hooks. Reads the hook JSON on stdin, strips it down to an
//! [`cloudy_hook::Envelope`], and forwards it to the Cloudy app on localhost.
//!
//! Always exits 0 and prints nothing, so the agent behaves exactly as if no
//! hook were installed when Cloudy is closed or slow.

use std::time::Duration;

use cloudy_hook::{load_bridge, read_stdin, sanitize, send, AGENTS};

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
    let _ = send(&bridge, &envelope, Duration::from_millis(150));
}
