//! The optional "Cloudy Sensors" helper (crates/cloudy-sensors): FPS and CPU
//! temperature for game mode, which Windows only lets administrators read.
//!
//! Turning it on asks Windows for admin rights once (UAC). The helper then
//! copies itself into Program Files and starts at sign-in. It writes
//! `sensors-helper.json` in Cloudy's data folder every second; Cloudy reads
//! that file and never sends the helper anything.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const EXE: &str = "cloudy-sensors.exe";
/// Readings older than this mean the helper isn't running.
const STALE_MS: i64 = 4000;
/// The helper version bundled with this Cloudy (crates/cloudy-sensors/Cargo.toml).
pub const BUNDLED_VERSION: &str = "0.0.3";

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub at: i64,
    #[serde(default)]
    pub fps: HashMap<String, f64>,
    pub cpu_temp: Option<f64>,
    #[serde(default)]
    pub etw: bool,
    #[serde(default)]
    pub version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperStatus {
    pub installed: bool,
    pub running: bool,
    /// Frame counting works (admin trace started).
    pub fps: bool,
    pub cpu_temp: bool,
    /// The running helper is older than the one bundled: offer an update.
    pub outdated: bool,
}

fn reading_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("sensors-helper.json"))
}

fn installed_path() -> PathBuf {
    PathBuf::from(std::env::var_os("ProgramFiles").unwrap_or_else(|| "C:\\Program Files".into())).join("Cloudy Sensors").join(EXE)
}

static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

/// The latest reading from anywhere in the core (after `init`).
pub fn read_any() -> Option<Reading> {
    read(APP.get()?)
}

/// The latest reading, if fresh.
pub fn read(app: &AppHandle) -> Option<Reading> {
    let body = std::fs::read_to_string(reading_path(app)?).ok()?;
    parse(&body, crate::agents::now_ms())
}

pub fn parse(body: &str, now: i64) -> Option<Reading> {
    let r: Reading = serde_json::from_str(body).ok()?;
    (now - r.at < STALE_MS && r.at <= now + 2000).then_some(r)
}

/// Frames per second of one process (the game in front).
pub fn fps_of(r: &Reading, pid: u32) -> Option<f64> {
    r.fps.get(&pid.to_string()).copied()
}

#[tauri::command]
pub fn helper_status(app: AppHandle) -> HelperStatus {
    let r = read(&app);
    HelperStatus {
        installed: installed_path().is_file(),
        running: r.is_some(),
        fps: r.as_ref().is_some_and(|r| r.etw),
        cpu_temp: r.as_ref().is_some_and(|r| r.cpu_temp.is_some()),
        outdated: r.as_ref().is_some_and(|r| r.version != BUNDLED_VERSION),
    }
}

/// The helper bundled with this copy of Cloudy.
fn bundled(app: &AppHandle) -> Option<PathBuf> {
    let mut c: Vec<PathBuf> = Vec::new();
    // Dev builds: the freshly built helper beats the copy left in the resource folder.
    if cfg!(debug_assertions) {
        c.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../crates/cloudy-sensors/target/release").join(EXE));
    }
    if let Ok(res) = app.path().resource_dir() {
        c.push(res.join(EXE));
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
        c.push(dir.join(EXE));
    }
    c.into_iter().find(|p| p.is_file())
}

/// Turn the helper on: Windows asks for admin rights once.
#[tauri::command]
pub async fn helper_install(app: AppHandle) -> Result<HelperStatus, String> {
    let src = bundled(&app).ok_or("The sensors helper is missing from this install. Please reinstall Cloudy.")?;
    tauri::async_runtime::spawn_blocking(move || platform::run_elevated(&src, "--install")).await.map_err(|e| e.to_string())??;
    // Give it a moment to write its first reading.
    for _ in 0..12 {
        if read(&app).is_some() {
            break;
        }
        tokio_sleep(Duration::from_millis(500)).await;
    }
    Ok(helper_status(app))
}

/// Turn it off and remove it (asks for admin rights again).
#[tauri::command]
pub async fn helper_remove(app: AppHandle) -> Result<HelperStatus, String> {
    let exe = if installed_path().is_file() { installed_path() } else { bundled(&app).ok_or("Nothing to remove.")? };
    // Run the uninstaller from a temp copy so the installed file can be deleted.
    let tmp = std::env::temp_dir().join("cloudy-sensors-remove.exe");
    std::fs::copy(&exe, &tmp).map_err(|e| e.to_string())?;
    let t = tmp.clone();
    let result = tauri::async_runtime::spawn_blocking(move || platform::run_elevated(&t, "--uninstall")).await.map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&tmp);
    result?;
    Ok(helper_status(app))
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

#[cfg(windows)]
mod platform {
    use std::path::Path;
    use windows::core::{w, HSTRING};
    use windows::Win32::Foundation::{CloseHandle, ERROR_CANCELLED, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
    use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;

    /// Run `exe args` with admin rights (UAC prompt) and wait for it.
    pub fn run_elevated(exe: &Path, args: &str) -> Result<(), String> {
        let file = HSTRING::from(exe.as_os_str());
        let params = HSTRING::from(args);
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS,
            lpVerb: w!("runas"),
            lpFile: windows::core::PCWSTR(file.as_ptr()),
            lpParameters: windows::core::PCWSTR(params.as_ptr()),
            nShow: SW_HIDE.0,
            ..Default::default()
        };
        // SAFETY: strings outlive the call; the process handle is closed below.
        unsafe {
            if let Err(e) = ShellExecuteExW(&mut info) {
                return Err(if e.code() == ERROR_CANCELLED.to_hresult() { "Windows asked for permission and it wasn't given.".into() } else { "Windows couldn't start the helper.".into() });
            }
            if info.hProcess.is_invalid() {
                return Ok(());
            }
            let waited = WaitForSingleObject(info.hProcess, 60_000) == WAIT_OBJECT_0;
            let mut code = 1u32;
            let _ = GetExitCodeProcess(info.hProcess, &mut code);
            let _ = CloseHandle(info.hProcess);
            if !waited {
                return Err("The helper took too long to set up.".into());
            }
            if code != 0 {
                return Err("The helper couldn't finish setting up.".into());
            }
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn run_elevated(_: &std::path::Path, _: &str) -> Result<(), String> {
        Err("Not available on this platform.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::{fps_of, parse};

    #[test]
    fn reads_fresh_readings_only() {
        let body = r#"{"at":10000,"fps":{"4242":143.6},"cpuTemp":71.5,"etw":true}"#;
        let r = parse(body, 11000).unwrap();
        assert_eq!(fps_of(&r, 4242), Some(143.6));
        assert_eq!(fps_of(&r, 1), None);
        assert_eq!(r.cpu_temp, Some(71.5));
        // Stale: the helper stopped.
        assert!(parse(body, 20000).is_none());
        // Garbage or a clock far in the future is ignored.
        assert!(parse("nope", 0).is_none());
        assert!(parse(body, 1000).is_none());
    }
}
