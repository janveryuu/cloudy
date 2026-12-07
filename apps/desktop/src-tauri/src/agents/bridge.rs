//! Localhost HTTP endpoint that `cloudy-hook` and the statusline wrapper post to.
//!
//! - Binds 127.0.0.1 on a random port; never reachable from the network.
//! - Every request must carry the 256-bit token from `bridge.json`.
//! - Bodies over 64 KB and non-JSON requests are rejected.
//! - Port and token are rewritten on every launch.

use std::io::Read;
use std::path::PathBuf;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};
use tiny_http::{Header, Method, Response, Server};

use super::model::{Agent, Envelope};
use super::{emit_snapshot, now_ms, transcripts, Hub};

const MAX_BODY: u64 = 64 * 1024;
const MAX_REQ_PER_SEC: u32 = 200;

pub fn bridge_file() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("Cloudy").join("bridge.json"));
    }
    transcripts::home().map(|h| h.join(".config").join("cloudy").join("bridge.json"))
}

fn new_token() -> String {
    let mut bytes = [0u8; 32];
    if getrandom::fill(&mut bytes).is_err() {
        // Extremely unlikely; fall back to time+pid so the bridge still has a secret.
        let seed = format!("{:?}{}", Instant::now(), std::process::id());
        return seed.bytes().map(|b| format!("{b:02x}")).collect();
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn start<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let server = Server::http("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = server
        .server_addr()
        .to_ip()
        .map(|a| a.port())
        .ok_or("no port")?;
    let token = new_token();

    let path = bridge_file().ok_or("no app data dir")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, json!({ "port": port, "token": token }).to_string()).map_err(|e| e.to_string())?;

    thread::Builder::new()
        .name("cloudy-bridge".into())
        .spawn(move || {
            let mut window_start = Instant::now();
            let mut count = 0u32;
            for mut req in server.incoming_requests() {
                if window_start.elapsed() > Duration::from_secs(1) {
                    window_start = Instant::now();
                    count = 0;
                }
                count += 1;
                if count > MAX_REQ_PER_SEC {
                    let _ = req.respond(Response::from_string("slow down").with_status_code(429));
                    continue;
                }

                let authed = req
                    .headers()
                    .iter()
                    .any(|h| h.field.equiv("X-Cloudy-Token") && h.value.as_str() == token);
                if !authed || *req.method() != Method::Post {
                    let _ = req.respond(Response::from_string("forbidden").with_status_code(403));
                    continue;
                }
                let mut body = String::new();
                if req.as_reader().take(MAX_BODY + 1).read_to_string(&mut body).is_err() || body.len() as u64 > MAX_BODY {
                    let _ = req.respond(Response::from_string("too large").with_status_code(413));
                    continue;
                }

                let url = req.url().to_owned();
                if url == "/permission" {
                    // Hold this request open on its own thread until answered.
                    let app2 = app.clone();
                    let parsed = serde_json::from_str::<super::permissions::PermissionAsk>(&body);
                    thread::spawn(move || {
                        let decision = match parsed {
                            Ok(ask) => super::permissions::wait_for_decision(&app2, ask),
                            Err(_) => "ask".into(),
                        };
                        let _ = req.respond(Response::from_string(json!({ "decision": decision }).to_string()));
                    });
                    continue;
                }
                let hub = app.state::<Hub>();
                let changed = match url.as_str() {
                    "/event" => match serde_json::from_str::<Envelope>(&body) {
                        Ok(env) if env.event == super::PING_EVENT => {
                            super::note_signal(&env.agent, true);
                            false
                        }
                        Ok(env) => {
                            super::note_signal(&env.agent, false);
                            let (changed, finished) = hub.apply(&env);
                            if let Some(reference) = finished {
                                crate::game::record(&app, "agent_done", Some(&reference));
                            }
                            changed
                        }
                        Err(_) => false,
                    },
                    "/statusline" => match serde_json::from_str::<Value>(&body) {
                        Ok(v) => {
                            let (effort, limits) = transcripts::parse_claude_statusline(&v, now_ms());
                            let mut c = false;
                            if let Some(e) = effort {
                                c |= hub.set_session_effort(Agent::Claude, e);
                            }
                            if let Some(l) = limits {
                                c |= hub.set_usage(l);
                            }
                            c
                        }
                        Err(_) => false,
                    },
                    #[cfg(debug_assertions)]
                    u if u.starts_with("/debug/open/") => {
                        if let Some(w) = app.get_webview_window(u.trim_start_matches("/debug/open/")) {
                            let _ = w.show();
                        }
                        false
                    }
                    #[cfg(debug_assertions)]
                    "/debug/menu" => {
                        let _ = crate::island::toggle_menu(app.clone());
                        false
                    }
                    // Debug builds only: trigger reminders for manual testing.
                    #[cfg(debug_assertions)]
                    u if u.starts_with("/debug/reminder/") => {
                        let kind = u.trim_start_matches("/debug/reminder/");
                        if let Ok(k) = serde_json::from_value::<crate::reminders::Kind>(Value::String(kind.into())) {
                            crate::reminders::reminder_preview(app.clone(), k);
                        }
                        false
                    }
                    _ => {
                        let _ = req.respond(Response::from_string("not found").with_status_code(404));
                        continue;
                    }
                };
                let json_header = Header::from_bytes("Content-Type", "application/json").ok();
                let mut resp = Response::from_string("{}");
                if let Some(h) = json_header {
                    resp = resp.with_header(h);
                }
                let _ = req.respond(resp);
                if changed {
                    emit_snapshot(&app);
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}
