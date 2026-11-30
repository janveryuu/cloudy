//! Incremental readers for local agent session logs. They fill in what hooks
//! do not carry: live reasoning effort, model, token totals and plan usage
//! limits. Only numeric/enum fields are read; message text is never parsed
//! into memory beyond the JSON line being inspected.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use super::model::{Agent, Effort};

const FIRST_READ_WINDOW: u64 = 2 * 1024 * 1024;
const MAX_CHUNK: u64 = 8 * 1024 * 1024;

/// New facts learned from a transcript since the last read.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct TranscriptDelta {
    pub effort: Option<Effort>,
    pub model: Option<String>,
    /// Running total of tokens for the session, if the log reports one.
    pub total_tokens: Option<u64>,
    /// Tokens added by assistant turns in this chunk (Claude reports per turn).
    pub added_tokens: u64,
    pub limits: Option<UsageLimits>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    pub used_percent: f64,
    pub window_minutes: Option<u64>,
    /// Unix seconds.
    pub resets_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageLimits {
    pub agent: Agent,
    /// Short window (5 hours).
    pub session: Option<UsageWindow>,
    /// Long window (7 days).
    pub weekly: Option<UsageWindow>,
    pub plan: Option<String>,
    /// UTC milliseconds.
    pub captured_at: i64,
}

/// Remembers how far into each log file we have read.
#[derive(Default)]
pub struct Tailer {
    offsets: HashMap<PathBuf, u64>,
}

impl Tailer {
    /// Read complete new lines appended since last time.
    pub fn read_new_lines(&mut self, path: &Path) -> Vec<String> {
        let Ok(mut file) = File::open(path) else { return Vec::new() };
        let Ok(len) = file.metadata().map(|m| m.len()) else { return Vec::new() };
        let first = !self.offsets.contains_key(path);
        let mut start = *self.offsets.get(path).unwrap_or(&0);
        if len < start {
            start = 0; // file was truncated or replaced
        }
        if first && len > FIRST_READ_WINDOW {
            start = len - FIRST_READ_WINDOW;
        }
        let to_read = (len - start).min(MAX_CHUNK);
        if to_read == 0 {
            self.offsets.insert(path.to_path_buf(), start);
            return Vec::new();
        }
        if file.seek(SeekFrom::Start(start)).is_err() {
            return Vec::new();
        }
        let mut buf = Vec::with_capacity(to_read as usize);
        if file.take(to_read).read_to_end(&mut buf).is_err() {
            return Vec::new();
        }
        // Keep only complete lines; the tail is re-read next time.
        let Some(last_nl) = buf.iter().rposition(|b| *b == b'\n') else {
            if first {
                self.offsets.insert(path.to_path_buf(), start);
            }
            return Vec::new();
        };
        let complete = &buf[..=last_nl];
        self.offsets.insert(path.to_path_buf(), start + complete.len() as u64);
        let text = String::from_utf8_lossy(complete);
        let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
        if first && start > 0 && !lines.is_empty() {
            lines.remove(0); // probably cut mid-line
        }
        lines
    }
}

/// Claude Code transcript lines (`~/.claude/projects/*/<session>.jsonl`).
pub fn parse_claude(lines: &[String]) -> TranscriptDelta {
    let mut d = TranscriptDelta::default();
    for line in lines {
        if !line.contains("\"assistant\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        if v.get("type").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        if let Some(e) = v.get("effort").and_then(Value::as_str).and_then(Effort::parse) {
            d.effort = Some(e);
        }
        let msg = v.get("message");
        if let Some(m) = msg.and_then(|m| m.get("model")).and_then(Value::as_str) {
            d.model = Some(m.to_owned());
        }
        if let Some(u) = msg.and_then(|m| m.get("usage")) {
            let n = |k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
            d.added_tokens += n("input_tokens") + n("output_tokens") + n("cache_creation_input_tokens");
        }
    }
    d
}

/// Codex rollout lines (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`).
pub fn parse_codex(lines: &[String], now_ms: i64) -> TranscriptDelta {
    let mut d = TranscriptDelta::default();
    for line in lines {
        let is_ctx = line.contains("\"turn_context\"");
        let is_tokens = line.contains("\"token_count\"");
        if !is_ctx && !is_tokens {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let p = v.get("payload").unwrap_or(&Value::Null);
        match v.get("type").and_then(Value::as_str) {
            Some("turn_context") => {
                if let Some(e) = p.get("effort").and_then(Value::as_str).and_then(Effort::parse) {
                    d.effort = Some(e);
                }
                if let Some(m) = p.get("model").and_then(Value::as_str) {
                    d.model = Some(m.to_owned());
                }
            }
            Some("event_msg") if p.get("type").and_then(Value::as_str) == Some("token_count") => {
                if let Some(t) = p
                    .pointer("/info/total_token_usage/total_tokens")
                    .and_then(Value::as_u64)
                {
                    d.total_tokens = Some(t);
                }
                if let Some(rl) = p.get("rate_limits").filter(|r| r.is_object()) {
                    d.limits = Some(UsageLimits {
                        agent: Agent::Codex,
                        session: window(rl.get("primary")),
                        weekly: window(rl.get("secondary")),
                        plan: rl.get("plan_type").and_then(Value::as_str).map(str::to_owned),
                        captured_at: now_ms,
                    });
                }
            }
            _ => {}
        }
    }
    d
}

fn window(v: Option<&Value>) -> Option<UsageWindow> {
    let v = v?;
    Some(UsageWindow {
        used_percent: v.get("used_percent").and_then(Value::as_f64)?,
        window_minutes: v.get("window_minutes").and_then(Value::as_u64),
        resets_at: v.get("resets_at").and_then(Value::as_i64),
    })
}

/// Claude Code statusLine JSON `rate_limits` (subscriber-only; may be absent).
pub fn parse_claude_statusline(v: &Value, now_ms: i64) -> (Option<Effort>, Option<UsageLimits>) {
    let effort = v
        .pointer("/effort/level")
        .and_then(Value::as_str)
        .and_then(Effort::parse);
    let rl = v.get("rate_limits");
    let w = |k: &str| {
        let x = rl?.get(k)?;
        Some(UsageWindow {
            used_percent: x.get("used_percentage").and_then(Value::as_f64)?,
            window_minutes: None,
            resets_at: x.get("resets_at").and_then(Value::as_i64),
        })
    };
    let session = w("five_hour");
    let weekly = w("seven_day");
    let limits = (session.is_some() || weekly.is_some()).then(|| UsageLimits {
        agent: Agent::Claude,
        session,
        weekly,
        plan: None,
        captured_at: now_ms,
    });
    (effort, limits)
}

pub fn home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

/// Default effort from the agent's own config, used before any turn is seen.
pub fn default_effort(agent: Agent) -> Option<Effort> {
    let home = home()?;
    match agent {
        Agent::Claude => {
            let text = std::fs::read_to_string(home.join(".claude").join("settings.json")).ok()?;
            let v: Value = serde_json::from_str(&text).ok()?;
            v.get("effortLevel").and_then(Value::as_str).and_then(Effort::parse)
        }
        Agent::Codex => {
            let text = std::fs::read_to_string(home.join(".codex").join("config.toml")).ok()?;
            text.lines()
                .map(str::trim)
                .find(|l| l.starts_with("model_reasoning_effort"))
                .and_then(|l| l.split('=').nth(1))
                .map(|v| v.trim().trim_matches('"'))
                .and_then(Effort::parse)
        }
        _ => None,
    }
}

/// Newest Codex rollout files (today and the previous two days), newest first.
pub fn recent_codex_rollouts() -> Vec<PathBuf> {
    let Some(root) = home().map(|h| h.join(".codex").join("sessions")) else { return Vec::new() };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    // Walk YYYY/MM/DD, newest directories first, stop after three day-folders.
    let mut days_seen = 0;
    for year in sorted_dirs_desc(&root) {
        for month in sorted_dirs_desc(&year) {
            for day in sorted_dirs_desc(&month) {
                if days_seen >= 3 {
                    break;
                }
                days_seen += 1;
                if let Ok(rd) = std::fs::read_dir(&day) {
                    for e in rd.flatten() {
                        let p = e.path();
                        if p.extension().is_some_and(|x| x == "jsonl") {
                            if let Ok(m) = e.metadata().and_then(|m| m.modified()) {
                                files.push((m, p));
                            }
                        }
                    }
                }
            }
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files.into_iter().map(|(_, p)| p).collect()
}

fn sorted_dirs_desc(p: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(p)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect())
        .unwrap_or_default();
    v.sort();
    v.reverse();
    v
}

/// Codex session id appears at the end of its rollout file name.
pub fn codex_rollout_for(session_id: &str, candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates
        .iter()
        .find(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.contains(session_id)))
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn claude_effort_model_tokens() {
        let lines = vec![
            r#"{"type":"user","message":{"content":"secret"}}"#.to_string(),
            r#"{"type":"assistant","effort":"xhigh","message":{"model":"claude-opus-5-5","usage":{"input_tokens":2,"output_tokens":10,"cache_creation_input_tokens":100}}}"#.to_string(),
            r#"{"type":"assistant","effort":"max","message":{"usage":{"input_tokens":1,"output_tokens":1}}}"#.to_string(),
        ];
        let d = parse_claude(&lines);
        assert_eq!(d.effort, Some(Effort::Max));
        assert_eq!(d.model.as_deref(), Some("claude-opus-5-5"));
        assert_eq!(d.added_tokens, 114);
    }

    #[test]
    fn codex_rate_limits() {
        let lines = vec![
            r#"{"type":"turn_context","payload":{"effort":"high","model":"gpt-6.2"}}"#.to_string(),
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":5000}},"rate_limits":{"primary":{"used_percent":92.0,"window_minutes":300,"resets_at":1796037577},"secondary":{"used_percent":50.0,"window_minutes":10080,"resets_at":1796314887},"plan_type":"plus"}}}"#.to_string(),
        ];
        let d = parse_codex(&lines, 7);
        assert_eq!(d.effort, Some(Effort::High));
        assert_eq!(d.total_tokens, Some(5000));
        let l = d.limits.unwrap();
        assert_eq!(l.session.unwrap().used_percent, 92.0);
        assert_eq!(l.weekly.unwrap().window_minutes, Some(10080));
        assert_eq!(l.plan.as_deref(), Some("plus"));
    }

    #[test]
    fn statusline_missing_limits_is_none() {
        let v: Value = serde_json::from_str(r#"{"effort":{"level":"high"}}"#).unwrap();
        let (e, l) = parse_claude_statusline(&v, 0);
        assert_eq!(e, Some(Effort::High));
        assert!(l.is_none());
        let v: Value = serde_json::from_str(r#"{"rate_limits":{"five_hour":{"used_percentage":32,"resets_at":100}}}"#).unwrap();
        let (_, l) = parse_claude_statusline(&v, 0);
        assert_eq!(l.unwrap().session.unwrap().used_percent, 32.0);
    }

    #[test]
    fn tailer_reads_only_complete_new_lines() {
        let dir = std::env::temp_dir().join(format!("cloudy-tail-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.jsonl");
        let mut f = File::create(&path).unwrap();
        write!(f, "one\ntwo\npart").unwrap();
        f.flush().unwrap();
        let mut t = Tailer::default();
        assert_eq!(t.read_new_lines(&path), vec!["one", "two"]);
        write!(f, "ial\nthree\n").unwrap();
        f.flush().unwrap();
        assert_eq!(t.read_new_lines(&path), vec!["partial", "three"]);
        assert!(t.read_new_lines(&path).is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn finds_codex_rollout_by_id() {
        let c = vec![PathBuf::from("rollout-2026-11-30T16-07-18-01a22b7e-76d4.jsonl")];
        assert!(codex_rollout_for("01a22b7e-76d4", &c).is_some());
        assert!(codex_rollout_for("nope", &c).is_none());
    }
}
