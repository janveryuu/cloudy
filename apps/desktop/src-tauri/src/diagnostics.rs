//! Logs, crash capture and bug reports. All local: nothing is sent anywhere
//! unless the user reads the report and chooses to share it.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, Runtime};

/// GitHub "owner/repo" for prefilled issues, set at build time.
const REPO: Option<&str> = option_env!("CLOUDY_REPO");
const LOG_NAME: &str = "cloudy";
const CRASH_FILE: &str = "last-crash.txt";

/// Log plugin: rotating file (5 × 1 MB) in the app's log folder, redacted.
pub fn log_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
    let mut targets = vec![Target::new(TargetKind::LogDir { file_name: Some(LOG_NAME.into()) })];
    if cfg!(debug_assertions) {
        targets.push(Target::new(TargetKind::Stdout));
    }
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .targets(targets)
        .level(log::LevelFilter::Info)
        .max_file_size(1_000_000)
        .rotation_strategy(RotationStrategy::KeepSome(5))
        .format(|out, message, record| {
            out.finish(format_args!(
                "{} {} [{}] {}",
                chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ"),
                record.level(),
                record.target(),
                redact(&message.to_string())
            ))
        })
        .build()
}

/// Write panics to a file so the next launch can offer a report.
pub fn install_panic_hook<R: Runtime>(app: &AppHandle<R>) {
    let Ok(dir) = app.path().app_log_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let file = dir.join(CRASH_FILE);
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let msg = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "unknown".into());
        let text = format!(
            "Cloudy {} crashed at {}\n{}\nat {}\n",
            env!("CARGO_PKG_VERSION"),
            chrono::Utc::now().to_rfc3339(),
            redact(&msg),
            location
        );
        let _ = std::fs::write(&file, text);
        log::error!("panic: {} at {location}", redact(&msg));
        previous(info);
    }));
}

/// Remove things that identify the person: home path, user name, long tokens.
pub fn redact(s: &str) -> String {
    let mut out = s.to_owned();
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let home = home.to_string_lossy().to_string();
        if !home.is_empty() {
            out = out.replace(&home, "~").replace(&home.replace('\\', "/"), "~").replace(&home.replace('\\', "\\\\"), "~");
        }
    }
    if let Some(user) = std::env::var_os("USERNAME").or_else(|| std::env::var_os("USER")) {
        let user = user.to_string_lossy().to_string();
        if user.len() >= 3 {
            out = out.replace(&user, "<user>");
        }
    }
    redact_tokens(&out)
}

/// Replace runs of 24+ token-like characters (keys, JWT parts, hashes).
fn redact_tokens(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut String| {
        if run.len() >= 24 && run.chars().any(|c| c.is_ascii_digit()) {
            out.push_str("<redacted>");
        } else {
            out.push_str(run);
        }
        run.clear();
    };
    for c in s.chars() {
        if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
            run.push(c);
        } else {
            flush(&mut run, &mut out);
            out.push(c);
        }
    }
    flush(&mut run, &mut out);
    out
}

fn log_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_log_dir().ok()
}

fn tail_log<R: Runtime>(app: &AppHandle<R>, lines: usize) -> String {
    let Some(path) = log_dir(app).map(|d| d.join(format!("{LOG_NAME}.log"))) else { return String::new() };
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let all: Vec<&str> = text.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

#[cfg(windows)]
fn windows_version() -> String {
    use windows::Win32::System::SystemInformation::{GetVersionExW, OSVERSIONINFOW};
    let mut v = OSVERSIONINFOW { dwOSVersionInfoSize: std::mem::size_of::<OSVERSIONINFOW>() as u32, ..Default::default() };
    // SAFETY: v is a properly sized OSVERSIONINFOW.
    #[allow(deprecated)]
    if unsafe { GetVersionExW(&mut v) }.is_ok() {
        format!("Windows {}.{} build {}", v.dwMajorVersion, v.dwMinorVersion, v.dwBuildNumber)
    } else {
        "Windows".into()
    }
}

#[cfg(not(windows))]
fn windows_version() -> String {
    std::env::consts::OS.into()
}

/// Plain-text report the user reviews before sharing. Counts, never content.
#[tauri::command(async)]
pub fn diagnostics_report(app: AppHandle) -> String {
    let monitors = app
        .get_webview_window(crate::pet_window::PET_LABEL)
        .and_then(|w| w.available_monitors().ok())
        .map(|ms| ms.iter().map(|m| format!("{}x{} @{:.0}%", m.size().width, m.size().height, m.scale_factor() * 100.0)).collect::<Vec<_>>().join(", "))
        .unwrap_or_default();
    let agents = crate::agents::installer::hooks_status()
        .iter()
        .map(|h| format!("{:?}: {}", h.agent, if h.installed { "connected" } else if h.available { "found" } else { "not found" }))
        .collect::<Vec<_>>()
        .join(", ");
    let crash = log_dir(&app).and_then(|d| std::fs::read_to_string(d.join(CRASH_FILE)).ok()).unwrap_or_else(|| "none".into());
    redact(&format!(
        "Cloudy {}\n{}\nMonitors: {}\nAgents: {}\nPet: {} · typing along: {}\nLast crash: {}\n\n--- recent log ---\n{}",
        env!("CARGO_PKG_VERSION"),
        windows_version(),
        monitors,
        agents,
        crate::settings::get(&app, "pet.main"),
        crate::settings::get(&app, "activity.enabled") == "1",
        crash.trim(),
        tail_log(&app, 200)
    ))
}

pub fn has_crash<R: Runtime>(app: &AppHandle<R>) -> bool {
    log_dir(app).is_some_and(|d| d.join(CRASH_FILE).exists())
}

/// The crash note from last time, if any. Reading it clears it.
#[tauri::command(async)]
pub fn diagnostics_take_crash(app: AppHandle) -> Option<String> {
    let path = log_dir(&app)?.join(CRASH_FILE);
    let text = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(path);
    Some(text)
}

#[tauri::command(async)]
pub fn diagnostics_can_file_issue() -> bool {
    REPO.is_some_and(|r| !r.is_empty())
}

/// Open a prefilled GitHub issue with the (already reviewed) report.
#[tauri::command(async)]
pub fn diagnostics_file_issue(app: AppHandle, what: String, report: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let repo = REPO.filter(|r| !r.is_empty()).ok_or("Bug reports aren't set up in this build. Copy the report instead.")?;
    let what: String = what.chars().take(1500).collect();
    // Keep the URL under browser limits: trim the log first.
    let report: String = report.chars().take(5000).collect();
    let body = format!("**What happened**\n{what}\n\n<details><summary>Diagnostics</summary>\n\n```\n{report}\n```\n</details>\n");
    let title = format!("Bug: {}", what.lines().next().unwrap_or("").chars().take(60).collect::<String>());
    let url = format!(
        "https://github.com/{repo}/issues/new?labels=bug&title={}&body={}",
        encode(&title),
        encode(&body)
    );
    app.opener().open_url(url, None::<&str>).map_err(|_| "Couldn't open your browser.".to_string())
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_tokens_but_keeps_words() {
        let s = redact_tokens("token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 ok build 26300");
        assert!(s.contains("<redacted>"));
        assert!(s.contains("ok build 26300"));
        assert!(!s.contains("eyJhbGci"));
    }

    #[test]
    fn redacts_home_path() {
        if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
            let p = format!("{}\\x.json", home.to_string_lossy());
            assert!(redact(&p).starts_with('~'));
        }
    }
}

/// UI errors go to the same redacted log file instead of the console.
#[tauri::command(async)]
pub fn diagnostics_log(window: tauri::Window, message: String) {
    let message: String = message.chars().take(2000).collect();
    log::error!("[{}] {}", window.label(), redact(&message));
}
