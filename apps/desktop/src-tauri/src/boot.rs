//! Launch progress: each window reports when its page is up, the splash shows
//! it, and closes once everything it covers is ready.

use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

const SPLASH: &str = "splash";
/// Long enough to see Cloudy land once, short enough to never feel slow.
const MIN: Duration = Duration::from_millis(1200);
/// A window that never reports must not keep the splash up.
const MAX: Duration = Duration::from_secs(6);
/// Cloudy's exit jump and the fade (SplashWindow.tsx).
const EXIT: Duration = Duration::from_millis(750);

#[derive(Default)]
pub struct Boot {
    ready: Mutex<HashSet<String>>,
}

#[derive(Clone, Serialize, PartialEq, Debug)]
pub struct Progress {
    done: usize,
    total: usize,
    leaving: bool,
}

/// Windows the splash waits for: the ones on screen right after launch.
fn waits_for(label: &str) -> bool {
    label == crate::pet_window::PET_LABEL || label == "island" || crate::dock::is_dock_label(label)
}

/// `present`: windows that exist now. The splash itself counts as the first step.
fn progress(present: &[String], ready: &HashSet<String>, leaving: bool) -> Progress {
    let wanted: Vec<_> = present.iter().filter(|l| waits_for(l)).collect();
    let done = wanted.iter().filter(|l| ready.contains(**l)).count();
    Progress { done: done + 1, total: wanted.len() + 1, leaving }
}

fn current<R: Runtime>(app: &AppHandle<R>, leaving: bool) -> Progress {
    let mut present: Vec<String> = app.webview_windows().into_keys().collect();
    if crate::pet_window::pet(app).is_some() && !present.iter().any(|l| l == crate::pet_window::PET_LABEL) {
        present.push(crate::pet_window::PET_LABEL.to_owned());
    }
    let state = app.state::<Boot>();
    let ready = state.ready.lock().map(|r| r.clone()).unwrap_or_default();
    progress(&present, &ready, leaving)
}

#[tauri::command(async)]
pub fn boot_ready(app: AppHandle, window: tauri::Window) {
    mark(&app, window.label());
}

/// This window is up.
pub fn mark<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Ok(mut r) = app.state::<Boot>().ready.lock() {
        r.insert(label.to_owned());
    }
    let _ = app.emit_to(SPLASH, "boot://progress", current(app, false));
}

#[tauri::command(async)]
pub fn boot_state(app: AppHandle) -> Progress {
    current(&app, false)
}

/// Block (on a worker thread) until everything is up. The minimum counts from
/// the moment the splash itself is on screen, so the hop is always seen.
pub fn wait<R: Runtime>(app: &AppHandle<R>) {
    let start = Instant::now();
    let mut seen: Option<Instant> = None;
    loop {
        std::thread::sleep(Duration::from_millis(50));
        let state = app.state::<Boot>();
        if seen.is_none() && state.ready.lock().is_ok_and(|r| r.contains(SPLASH)) {
            seen = Some(Instant::now());
        }
        let p = current(app, false);
        if start.elapsed() >= MAX || (seen.is_some_and(|s| s.elapsed() >= MIN) && p.done >= p.total) {
            return;
        }
    }
}

/// Play Cloudy's exit over whatever just opened, then remove the splash.
pub fn close<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit_to(SPLASH, "boot://progress", current(app, true));
    std::thread::sleep(EXIT);
    if let Some(s) = app.get_webview_window(SPLASH) {
        let _ = s.destroy();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_only_for_windows_on_screen() {
        let present: Vec<String> = ["splash", "menu", "pet", "island", "dock-0"].map(String::from).to_vec();
        let mut ready = HashSet::new();
        assert_eq!(progress(&present, &ready, false), Progress { done: 1, total: 4, leaving: false });
        ready.extend(["pet", "island", "dock-0", "menu"].map(String::from));
        assert_eq!(progress(&present, &ready, false), Progress { done: 4, total: 4, leaving: false });
    }

    #[test]
    fn a_missing_dock_is_not_waited_for() {
        let present: Vec<String> = ["splash", "pet", "island"].map(String::from).to_vec();
        assert_eq!(progress(&present, &HashSet::new(), false).total, 3);
    }
}
