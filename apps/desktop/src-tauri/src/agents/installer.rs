//! Installs and removes Cloudy's hook entries in each agent's config.
//!
//! Safety rules:
//! - Agents that are not installed (no config folder) are never touched.
//! - A config that is not valid JSON is refused, never rewritten.
//! - Only entries whose command runs `cloudy-hook` are ours; everything else
//!   (for example other tools' hooks) is preserved in place and order.
//! - The original file is backed up before the first write, and the write is
//!   atomic (temp file + rename) and re-validated.
//! - Uninstall restores the backup byte-for-byte when the file is unchanged
//!   since we wrote it; otherwise it removes only our entries.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::model::Agent;
use super::transcripts::home;

pub const HOOK_MARKER: &str = "cloudy-hook";

/// Where each agent keeps its user-level hook config.
pub fn config_path(agent: Agent) -> Option<PathBuf> {
    let h = home()?;
    match agent {
        Agent::Claude => Some(h.join(".claude").join("settings.json")),
        Agent::Codex => Some(h.join(".codex").join("hooks.json")),
        Agent::Gemini => Some(h.join(".gemini").join("settings.json")),
        // Antigravity's global hooks file (shared by the App, CLI and IDE).
        Agent::Antigravity => Some(h.join(".gemini").join("config").join("hooks.json")),
    }
}

struct Spec {
    events: &'static [(&'static str, Option<&'static str>)],
    timeout: u64,
}

fn spec(agent: Agent) -> Option<Spec> {
    match agent {
        Agent::Claude => Some(Spec {
            events: &[
                ("SessionStart", None),
                ("SessionEnd", None),
                ("UserPromptSubmit", None),
                ("PreToolUse", Some("*")),
                ("PostToolUse", Some("*")),
                ("Notification", None),
                ("PermissionRequest", Some("*")),
                ("PreCompact", None),
                ("Stop", None),
            ],
            timeout: 5,
        }),
        Agent::Codex => Some(Spec {
            events: &[
                ("SessionStart", None),
                ("SessionEnd", None),
                ("UserPromptSubmit", None),
                ("PreToolUse", Some(".*")),
                ("PostToolUse", Some(".*")),
                ("PermissionRequest", Some(".*")),
                ("Stop", None),
            ],
            timeout: 5,
        }),
        Agent::Gemini => Some(Spec {
            events: &[
                ("SessionStart", None),
                ("SessionEnd", None),
                ("BeforeAgent", None),
                ("BeforeTool", Some("*")),
                ("AfterTool", Some("*")),
                ("AfterAgent", None),
                ("Notification", None),
            ],
            // Gemini CLI hook timeouts are in milliseconds.
            timeout: 5000,
        }),
        // Antigravity uses named hook groups instead; see `merge_antigravity`.
        Agent::Antigravity => None,
    }
}

/// Our named group in Antigravity's hooks.json.
const AG_GROUP: &str = "cloudy";
const AG_TOOL_EVENTS: [&str; 2] = ["PreToolUse", "PostToolUse"];
const AG_PLAIN_EVENTS: [&str; 4] = ["SessionStart", "PreInvocation", "PostInvocation", "Stop"];

/// Antigravity's payload doesn't name the event, so each handler passes it.
fn merge_antigravity(config: &mut Value, command: &str) -> Result<(), String> {
    let obj = config.as_object_mut().ok_or("config root is not a JSON object")?;
    if obj.get(AG_GROUP).is_some_and(|g| !g.to_string().contains(HOOK_MARKER)) {
        return Err("A hook group named \"cloudy\" already exists and isn't Cloudy's.".into());
    }
    let handler = |event: &str| json!({ "type": "command", "command": format!("{command} {event}"), "timeout": 5 });
    let mut group = Map::new();
    for e in AG_TOOL_EVENTS {
        group.insert(e.into(), json!([{ "matcher": "*", "hooks": [handler(e)] }]));
    }
    for e in AG_PLAIN_EVENTS {
        group.insert(e.into(), json!([handler(e)]));
    }
    obj.insert(AG_GROUP.into(), Value::Object(group));
    Ok(())
}

fn ours_antigravity(config: &Value) -> bool {
    config.get(AG_GROUP).is_some_and(|g| g.to_string().contains(HOOK_MARKER))
}

pub fn agent_name(agent: Agent) -> &'static str {
    match agent {
        Agent::Claude => "claude",
        Agent::Codex => "codex",
        Agent::Gemini => "gemini",
        Agent::Antigravity => "antigravity",
    }
}

pub fn hook_command(exe: &Path, agent: Agent) -> String {
    let p = exe.to_string_lossy().replace('\\', "/");
    format!("\"{p}\" {}", agent_name(agent))
}

fn is_ours(handler: &Value) -> bool {
    handler
        .get("command")
        .and_then(Value::as_str)
        .is_some_and(|c| c.contains(HOOK_MARKER))
}

/// Remove every Cloudy handler; drop groups and events that become empty
/// only if they contained nothing but ours.
pub fn remove_ours(config: &mut Value) {
    if ours_antigravity(config) {
        if let Some(obj) = config.as_object_mut() {
            obj.remove(AG_GROUP);
        }
    }
    let Some(hooks) = config.get_mut("hooks").and_then(Value::as_object_mut) else { return };
    let mut empty_events = Vec::new();
    for (event, groups) in hooks.iter_mut() {
        let Some(groups) = groups.as_array_mut() else { continue };
        groups.retain_mut(|group| {
            let Some(handlers) = group.get_mut("hooks").and_then(Value::as_array_mut) else { return true };
            let before = handlers.len();
            handlers.retain(|h| !is_ours(h));
            !(before > 0 && handlers.is_empty())
        });
        if groups.is_empty() {
            empty_events.push(event.clone());
        }
    }
    for e in empty_events {
        hooks.remove(&e);
    }
    if hooks.is_empty() {
        if let Some(obj) = config.as_object_mut() {
            obj.remove("hooks");
        }
    }
}

/// Add Cloudy's handlers (idempotent: removes old ones first).
pub fn merge_ours(config: &mut Value, agent: Agent, command: &str) -> Result<(), String> {
    if agent == Agent::Antigravity {
        if !config.is_object() {
            return Err("config root is not a JSON object".into());
        }
        remove_ours(config);
        return merge_antigravity(config, command);
    }
    let spec = spec(agent).ok_or("this agent has no global hook file")?;
    if !config.is_object() {
        return Err("config root is not a JSON object".into());
    }
    remove_ours(config);
    let obj = config.as_object_mut().ok_or("config root is not a JSON object")?;
    let hooks = obj.entry("hooks").or_insert_with(|| Value::Object(Map::new()));
    let hooks = hooks.as_object_mut().ok_or("\"hooks\" is not an object")?;
    for (event, matcher) in spec.events {
        let list = hooks.entry(*event).or_insert_with(|| Value::Array(Vec::new()));
        let list = list.as_array_mut().ok_or_else(|| format!("hooks.{event} is not a list"))?;
        // Permission prompts wait for an answer on the island, so they need longer.
        let timeout = if *event == "PermissionRequest" { spec.timeout * 12 } else { spec.timeout };
        let mut group = json!({
            "hooks": [{ "type": "command", "command": command, "timeout": timeout }]
        });
        if let Some(m) = matcher {
            group.as_object_mut().unwrap().insert("matcher".into(), json!(m));
            // Keep "matcher" first for readability.
            let g = group.as_object().unwrap().clone();
            let mut ordered = Map::new();
            ordered.insert("matcher".into(), g["matcher"].clone());
            ordered.insert("hooks".into(), g["hooks"].clone());
            group = Value::Object(ordered);
        }
        list.push(group);
    }
    Ok(())
}

/// Point Claude's statusLine at our wrapper. Returns the user's previous
/// statusLine (to save and chain to), if it wasn't already ours.
pub fn wrap_statusline(config: &mut Value, our_cmd: &str) -> Option<Value> {
    let obj = config.as_object_mut()?;
    let previous = obj.get("statusLine").cloned().filter(|v| !is_ours(v));
    obj.insert("statusLine".into(), json!({ "type": "command", "command": our_cmd, "padding": 0 }));
    previous
}

/// Undo [`wrap_statusline`]: restore the saved original, or remove ours.
pub fn unwrap_statusline(config: &mut Value, original: Option<Value>) {
    let Some(obj) = config.as_object_mut() else { return };
    if obj.get("statusLine").is_some_and(is_ours) {
        match original {
            Some(o) => {
                obj.insert("statusLine".into(), o);
            }
            None => {
                obj.remove("statusLine");
            }
        }
    }
}

fn statusline_file() -> Option<PathBuf> {
    super::bridge::bridge_file().map(|p| p.with_file_name("statusline-original.json"))
}

pub fn is_installed(config: &Value) -> bool {
    ours_antigravity(config)
        || config
        .get("hooks")
        .and_then(Value::as_object)
        .is_some_and(|h| {
            h.values().filter_map(Value::as_array).flatten().any(|g| {
                g.get("hooks").and_then(Value::as_array).is_some_and(|hs| hs.iter().any(is_ours))
            })
        })
}

// ------------------------------------------------------------------ files

#[derive(Default, Serialize, Deserialize)]
struct InstallRecord {
    backup: Option<PathBuf>,
    written_hash: u64,
}

#[derive(Default, Serialize, Deserialize)]
struct InstallState {
    agents: HashMap<String, InstallRecord>,
}

fn state_path() -> Option<PathBuf> {
    super::bridge::bridge_file().map(|p| p.with_file_name("hooks-state.json"))
}

fn load_state() -> InstallState {
    state_path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save_state(s: &InstallState) -> Result<(), String> {
    let p = state_path().ok_or("no app data dir")?;
    std::fs::write(p, serde_json::to_string_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// FNV-1a: only used to tell whether a file changed since we wrote it.
fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf29ce484222325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3))
}

fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    let tmp = path.with_extension("cloudy-tmp");
    std::fs::write(&tmp, content).map_err(|e| e.to_string())?;
    serde_json::from_str::<Value>(&std::fs::read_to_string(&tmp).map_err(|e| e.to_string())?)
        .map_err(|e| format!("verification failed: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Antigravity's config folder may not exist until a hook is added, so look
/// for its data folders instead.
fn agent_present(agent: Agent, path: &Path) -> bool {
    if agent == Agent::Antigravity {
        let Some(g) = home().map(|h| h.join(".gemini")) else { return false };
        return ["antigravity", "antigravity-cli", "antigravity-ide"].iter().any(|d| g.join(d).exists());
    }
    path.parent().is_some_and(Path::exists)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HookStatus {
    pub agent: Agent,
    /// The agent seems to be installed on this PC.
    pub available: bool,
    pub installed: bool,
    pub error: Option<String>,
    /// Last real hook event this run (ms since epoch, 0 = none yet).
    pub last_signal: i64,
}

pub fn status(agent: Agent) -> HookStatus {
    let Some(path) = config_path(agent) else {
        return HookStatus { agent, available: false, installed: false, error: None, last_signal: 0 };
    };
    let available = agent_present(agent, &path);
    let (installed, error) = match std::fs::read_to_string(&path) {
        Ok(t) => match serde_json::from_str::<Value>(&t) {
            Ok(v) => (is_installed(&v), None),
            Err(_) => (false, Some("Config file is not valid JSON.".into())),
        },
        Err(_) => (false, None),
    };
    HookStatus { agent, available, installed, error, last_signal: super::signal(agent).0 }
}

pub fn install(agent: Agent, hook_exe: &Path) -> Result<HookStatus, String> {
    let path = config_path(agent).ok_or("This agent can't be connected automatically yet.")?;
    if !agent_present(agent, &path) {
        return Err(format!("{} doesn't seem to be installed on this PC.", agent_name(agent)));
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let original = std::fs::read_to_string(&path).ok();
    let mut config: Value = match &original {
        Some(t) if !t.trim().is_empty() => serde_json::from_str(t)
            .map_err(|_| "Your config file has a syntax error, so Cloudy left it untouched.".to_string())?,
        _ => json!({}),
    };
    merge_ours(&mut config, agent, &hook_command(hook_exe, agent))?;
    if agent == Agent::Claude {
        // Route Claude's status line through us for effort and plan limits,
        // chaining to the user's own status line if they had one.
        let ours = format!("\"{}\" statusline", hook_exe.to_string_lossy().replace('\\', "/"));
        if let Some(prev) = wrap_statusline(&mut config, &ours) {
            if let Some(f) = statusline_file() {
                let command = prev.get("command").and_then(Value::as_str).unwrap_or_default().to_owned();
                std::fs::write(f, json!({ "command": command, "value": prev }).to_string()).map_err(|e| e.to_string())?;
            }
        }
    }
    let text = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())? + "\n";

    let mut state = load_state();
    let rec = state.agents.entry(agent_name(agent).into()).or_default();
    if rec.backup.is_none() {
        if let Some(orig) = &original {
            let backup = path.with_extension(format!("json.cloudy-backup-{}", super::now_ms()));
            std::fs::write(&backup, orig).map_err(|e| e.to_string())?;
            rec.backup = Some(backup);
        }
    }
    atomic_write(&path, &text)?;
    rec.written_hash = fnv(text.as_bytes());
    save_state(&state)?;
    Ok(status(agent))
}

pub fn uninstall(agent: Agent) -> Result<HookStatus, String> {
    let path = config_path(agent).ok_or("Nothing to remove.")?;
    let Ok(current) = std::fs::read_to_string(&path) else { return Ok(status(agent)) };
    let mut state = load_state();
    let rec = state.agents.remove(agent_name(agent));

    // Unchanged since we wrote it: put the original back exactly.
    if let Some(InstallRecord { backup: Some(b), written_hash }) = &rec {
        if fnv(current.as_bytes()) == *written_hash {
            if let Ok(orig) = std::fs::read_to_string(b) {
                atomic_write(&path, &orig)?;
                let _ = std::fs::remove_file(b);
                save_state(&state)?;
                return Ok(status(agent));
            }
        }
    }
    let mut config: Value = serde_json::from_str(&current)
        .map_err(|_| "Your config file has a syntax error, so Cloudy left it untouched.".to_string())?;
    remove_ours(&mut config);
    if agent == Agent::Claude {
        let saved = statusline_file()
            .and_then(|f| std::fs::read_to_string(f).ok())
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.get("value").cloned());
        unwrap_statusline(&mut config, saved);
    }
    atomic_write(&path, &(serde_json::to_string_pretty(&config).map_err(|e| e.to_string())? + "\n"))?;
    save_state(&state)?;
    Ok(status(agent))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn existing() -> Value {
        serde_json::from_str(
            r#"{
              "effortLevel": "xhigh",
              "hooks": {
                "Stop": [{ "hooks": [{ "type": "command", "command": "impeccable hook", "timeout": 30 }] }],
                "PostToolUse": [{ "matcher": "Edit|Write", "hooks": [{ "type": "command", "command": "impeccable hook" }] }]
              }
            }"#,
        )
        .unwrap()
    }

    #[test]
    fn merge_keeps_other_hooks_and_is_idempotent() {
        let mut c = existing();
        merge_ours(&mut c, Agent::Claude, "\"C:/x/cloudy-hook.exe\" claude").unwrap();
        merge_ours(&mut c, Agent::Claude, "\"C:/x/cloudy-hook.exe\" claude").unwrap();
        let stop = c["hooks"]["Stop"].as_array().unwrap();
        assert_eq!(stop.len(), 2, "impeccable + one cloudy group");
        assert_eq!(stop[0]["hooks"][0]["command"], "impeccable hook");
        assert_eq!(c["hooks"]["PreToolUse"][0]["matcher"], "*");
        assert_eq!(c["effortLevel"], "xhigh");
        assert!(is_installed(&c));
    }

    #[test]
    fn remove_restores_structure() {
        let original = existing();
        let mut c = original.clone();
        merge_ours(&mut c, Agent::Claude, "\"C:/x/cloudy-hook.exe\" claude").unwrap();
        remove_ours(&mut c);
        assert_eq!(c, original);
        assert!(!is_installed(&c));
    }

    #[test]
    fn remove_drops_hooks_key_we_created() {
        let mut c = json!({ "model": "x" });
        merge_ours(&mut c, Agent::Codex, "cloudy-hook codex").unwrap();
        assert_eq!(c["hooks"]["PreToolUse"][0]["matcher"], ".*");
        remove_ours(&mut c);
        assert_eq!(c, json!({ "model": "x" }));
    }

    #[test]
    fn shared_group_keeps_foreign_handler() {
        let mut c = json!({ "hooks": { "Stop": [{ "hooks": [
            { "type": "command", "command": "other" },
            { "type": "command", "command": "\"C:/x/cloudy-hook.exe\" claude" }
        ] }] } });
        remove_ours(&mut c);
        assert_eq!(c["hooks"]["Stop"][0]["hooks"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn rejects_non_object_config() {
        let mut c = json!([1, 2]);
        assert!(merge_ours(&mut c, Agent::Claude, "cloudy-hook claude").is_err());
    }

    #[test]
    fn permission_hook_gets_a_long_timeout() {
        let mut c = json!({});
        merge_ours(&mut c, Agent::Claude, "cloudy-hook claude").unwrap();
        assert_eq!(c["hooks"]["PermissionRequest"][0]["hooks"][0]["timeout"], 60);
        assert_eq!(c["hooks"]["Stop"][0]["hooks"][0]["timeout"], 5);
    }

    #[test]
    fn statusline_wrap_and_restore() {
        let mut c = json!({ "statusLine": { "type": "command", "command": "~/my-line.sh", "padding": 1 } });
        let prev = wrap_statusline(&mut c, "\"C:/x/cloudy-hook.exe\" statusline").unwrap();
        assert!(c["statusLine"]["command"].as_str().unwrap().contains("cloudy-hook"));
        // Re-wrapping does not lose the original.
        assert!(wrap_statusline(&mut c, "\"C:/x/cloudy-hook.exe\" statusline").is_none());
        unwrap_statusline(&mut c, Some(prev));
        assert_eq!(c["statusLine"]["command"], "~/my-line.sh");
        assert_eq!(c["statusLine"]["padding"], 1);

        let mut none = json!({});
        assert!(wrap_statusline(&mut none, "cloudy-hook statusline").is_none());
        unwrap_statusline(&mut none, None);
        assert!(none.get("statusLine").is_none());
    }

    #[test]
    fn gemini_uses_millisecond_timeouts() {
        let mut c = json!({});
        merge_ours(&mut c, Agent::Gemini, "cloudy-hook gemini").unwrap();
        assert_eq!(c["hooks"]["AfterAgent"][0]["hooks"][0]["timeout"], 5000);
    }

    #[test]
    fn antigravity_named_group_round_trip() {
        let original = json!({ "my-linter": { "PostToolUse": [{ "matcher": "run_command", "hooks": [{ "command": "lint" }] }] } });
        let mut c = original.clone();
        merge_ours(&mut c, Agent::Antigravity, "\"C:/x/cloudy-hook.exe\" antigravity").unwrap();
        merge_ours(&mut c, Agent::Antigravity, "\"C:/x/cloudy-hook.exe\" antigravity").unwrap();
        assert!(is_installed(&c));
        assert_eq!(c["cloudy"]["Stop"][0]["command"], "\"C:/x/cloudy-hook.exe\" antigravity Stop");
        assert_eq!(c["cloudy"]["PreToolUse"][0]["hooks"][0]["command"], "\"C:/x/cloudy-hook.exe\" antigravity PreToolUse");
        remove_ours(&mut c);
        assert_eq!(c, original);
    }

    #[test]
    fn antigravity_refuses_foreign_cloudy_group() {
        let mut c = json!({ "cloudy": { "Stop": [{ "command": "someone-else" }] } });
        assert!(merge_ours(&mut c, Agent::Antigravity, "cloudy-hook antigravity").is_err());
        remove_ours(&mut c);
        assert!(c.get("cloudy").is_some());
    }

    #[test]
    fn command_uses_forward_slashes_and_quotes() {
        let cmd = hook_command(Path::new("C:\\Users\\A B\\cloudy-hook.exe"), Agent::Codex);
        assert_eq!(cmd, "\"C:/Users/A B/cloudy-hook.exe\" codex");
    }
}

// ------------------------------------------------------------- commands

/// Copy the hook binary to a stable per-user path that survives app updates.
pub fn provision_hook_exe<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    use tauri::Manager;
    let dest_dir = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| home().map(|h| h.join(".local").join("share")))
        .ok_or("no local app data dir")?
        .join("Cloudy")
        .join("bin");
    let exe_name = if cfg!(windows) { "cloudy-hook.exe" } else { "cloudy-hook" };
    let dest = dest_dir.join(exe_name);

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join(exe_name));
    }
    if let Ok(cur) = std::env::current_exe() {
        if let Some(dir) = cur.parent() {
            candidates.push(dir.join(exe_name));
        }
    }
    if cfg!(debug_assertions) {
        candidates.push(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../../crates/cloudy-hook/target/release")
                .join(exe_name),
        );
    }
    let src = candidates
        .into_iter()
        .find(|p| p.is_file())
        .ok_or("The hook helper is missing from this install. Please reinstall Cloudy.")?;

    let same = std::fs::metadata(&dest)
        .ok()
        .zip(std::fs::metadata(&src).ok())
        .is_some_and(|(a, b)| a.len() == b.len());
    if !same {
        std::fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
        std::fs::copy(&src, &dest).map_err(|e| format!("Couldn't copy the hook helper: {e}"))?;
    }
    Ok(dest)
}

#[tauri::command(async)]
pub fn hooks_status() -> Vec<HookStatus> {
    [Agent::Claude, Agent::Codex, Agent::Gemini, Agent::Antigravity]
        .into_iter()
        .map(status)
        .collect()
}

#[tauri::command(async)]
pub fn hooks_install(app: tauri::AppHandle, agent: Agent) -> Result<HookStatus, String> {
    let exe = provision_hook_exe(&app)?;
    install(agent, &exe)
}

/// Send a test event through the real hook helper and wait for the core to
/// receive it. Proves the whole path: helper exe, bridge file, token, port.
#[tauri::command(async)]
pub fn hooks_test(app: tauri::AppHandle, agent: Agent) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let st = status(agent);
    if !st.installed {
        return Err(format!("{} isn't connected yet. Turn it on first.", agent_name_label(agent)));
    }
    let exe = provision_hook_exe(&app)?;
    let before = super::signal(agent).1;
    let mut cmd = Command::new(&exe);
    cmd.arg(agent_name(agent)).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|_| "Cloudy couldn't start its hook helper. Try reinstalling Cloudy.".to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(format!("{{\"hook_event_name\":\"{}\"}}", super::PING_EVENT).as_bytes());
    }
    let _ = child.wait();
    for _ in 0..20 {
        if super::signal(agent).1 > before {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Err("The test signal didn't arrive. Restart Cloudy, then try again.".into())
}

fn agent_name_label(agent: Agent) -> &'static str {
    match agent {
        Agent::Claude => "Claude",
        Agent::Codex => "Codex",
        Agent::Gemini => "Gemini",
        Agent::Antigravity => "Antigravity",
    }
}

/// On startup: re-point any connected agent whose entry no longer names the
/// current hook helper (for example after the install folder moved).
pub fn repair<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    // Only the real Cloudy owns the agents' hooks: a side-by-side test build
    // (another identifier) must never point them at itself.
    if app.config().identifier != "app.cloudy.desktop" {
        return;
    }
    let Ok(exe) = provision_hook_exe(app) else { return };
    let want = exe.to_string_lossy().replace('\\', "/");
    for agent in [Agent::Claude, Agent::Codex, Agent::Gemini, Agent::Antigravity] {
        let Some(path) = config_path(agent) else { continue };
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        if status(agent).installed && !text.contains(&want) {
            match install(agent, &exe) {
                Ok(_) => log::info!("repaired {} hook", agent_name(agent)),
                Err(e) => log::warn!("hook repair failed for {}: {e}", agent_name(agent)),
            }
        }
    }
}

#[tauri::command(async)]
pub fn hooks_uninstall(agent: Agent) -> Result<HookStatus, String> {
    uninstall(agent)
}
