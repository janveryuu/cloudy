//! Cloudy dock: a themed, liquid-glass replacement for the Windows taskbar.
//!
//! One transparent window per monitor (`dock-<n>`) sits on the bottom edge and
//! reserves space as an AppBar. The window never moves or resizes to animate;
//! the UI animates inside it, so nothing flickers.

pub mod appbar;
pub mod popover;
pub mod brightness;
pub mod backdrop;
pub mod apps;
pub mod genie;
pub mod launcher;
pub mod player;
pub mod quick;
pub mod winkey;
pub mod start;
pub mod stats;
pub mod sys;
pub mod taskbar;
pub mod tray;
pub mod tray_apps;
pub mod wallpaper;

use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use crate::pet_window::Companion;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder, Wry};

/// Tag on keyboard input Cloudy injects itself, so its own hooks ignore it.
pub const INJECTED_TAG: usize = 0xC10_D0C;

/// Bar height plus the gap under it, plus room for the liquid bump: the
/// strip maximised windows never cover (CSS px).
pub(crate) const RESERVE_CSS: f64 = 64.0;
/// Full window height: bar, bump, tooltips and menus (CSS px). Everything
/// outside the visible shapes is click-through.
const WINDOW_CSS: f64 = 170.0;

static APP: OnceLock<AppHandle<Wry>> = OnceLock::new();
static ENABLED: AtomicBool = AtomicBool::new(false);
static WATCHDOG: Mutex<Option<Child>> = Mutex::new(None);
/// Serialises enable/disable/sync so overlapping triggers can't race.
static BUSY: Mutex<()> = Mutex::new(());

pub fn enabled() -> bool {
    ENABLED.load(Ordering::SeqCst)
}

pub fn is_dock_label(label: &str) -> bool {
    label.starts_with("dock-")
}

fn app() -> Option<&'static AppHandle<Wry>> {
    APP.get()
}

/// Win-key takeover follows the dock and its setting.
pub fn refresh_winkey(app: &AppHandle<Wry>) {
    winkey::set_active(enabled() && crate::settings::get(app, "dock.winkey") != "0");
}

/// "Visible in captures" off: dock windows are left out of screenshots,
/// recordings and screen sharing.
pub fn apply_capture_policy(hwnd: isize) {
    let hidden = app().map(|a| crate::settings::get(a, "dock.capture") == "0").unwrap_or(false);
    quick::set_capture_excluded(hwnd, hidden);
}

pub fn apply_page_capture_policy(w: &tauri::WebviewWindow) {
    if let Ok(h) = w.hwnd() {
        apply_capture_policy(h.0 as isize);
    }
}

/// Re-apply the capture policy to every dock-family window.
pub fn apply_capture_policy_all(app: &AppHandle<Wry>) {
    for (label, w) in app.webview_windows() {
        if is_dock_label(&label) || label == launcher::LABEL || label == player::LABEL {
            apply_page_capture_policy(&w);
        }
    }
    native_docks().iter().filter_map(Companion::hwnd).for_each(apply_capture_policy);
}

/// Docks the core draws itself.
fn native_docks() -> Vec<Companion<Wry>> {
    crate::native::labels().iter().filter(|l| is_dock_label(l)).filter_map(|l| crate::native::handle(l)).map(Companion::Native).collect()
}

/// Every open dock, however it is drawn.
pub fn docks(app: &AppHandle<Wry>) -> Vec<Companion<Wry>> {
    let mut all = native_docks();
    all.extend(app.webview_windows().into_iter().filter(|(l, _)| is_dock_label(l)).map(|(_, w)| Companion::Page(w)));
    all
}

/// All windows use the same flags and WebView2 data directory.
pub fn dock_webview<'a>(app: &'a AppHandle<Wry>, label: &str, url: WebviewUrl) -> WebviewWindowBuilder<'a, Wry, AppHandle<Wry>> {
    let mut b = WebviewWindowBuilder::new(app, label, url).additional_browser_args(crate::windows::BROWSER_ARGS);
    if let Ok(dir) = crate::windows::shared_profile(app) {
        b = b.data_directory(dir);
    }
    b
}

/// Called once from setup.
pub fn setup(app: &AppHandle<Wry>) {
    let _ = APP.set(app.clone());
    taskbar::install_panic_hook();
    // A previous run died with the taskbar hidden and no watchdog: put it back first.
    if crate::settings::get(app, "dock.taskbarHidden") == "1" {
        let saved: u32 = crate::settings::get(app, "dock.taskbarState").parse().unwrap_or(0);
        taskbar::restore_state(saved);
        let _ = crate::settings::set_value(app, "dock.taskbarHidden", "0");
    }
    sys::start();
    if crate::settings::get(app, "dock.enabled") == "1" {
        let app = app.clone();
        std::thread::spawn(move || enable(&app));
    }
}

/// React to `dock.enabled` / `dock.monitors` changes. Runs off the IPC thread.
pub fn apply(app: &AppHandle<Wry>) {
    if crate::settings::get(app, "dock.enabled") == "1" {
        enable(app);
    } else {
        disable(app);
    }
}

fn enable(app: &AppHandle<Wry>) {
    let _guard = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    ENABLED.store(true, Ordering::SeqCst);
    apps::seed_pins(app);
    apps::start(app);
    stats::start(app);
    if !taskbar::is_hidden() {
        let prev = taskbar::hide();
        let _ = crate::settings::set_value(app, "dock.taskbarState", &prev.to_string());
        let _ = crate::settings::set_value(app, "dock.taskbarHidden", "1");
        let mut wd = WATCHDOG.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut old) = wd.take() {
            let _ = old.kill();
        }
        *wd = taskbar::spawn_watchdog(prev);
    }
    sync_windows(app);
    player::restore(app);
    winkey::start(app.clone());
    refresh_winkey(app);
    genie::watch(app);
    tray::start(app);
    repark_pet(app);
}

/// Bring auto-hidden docks up for a moment (e.g. a window pouring into one).
pub fn reveal(app: &AppHandle<Wry>) {
    let _ = app.emit("dock://peek", ());
}

fn disable(app: &AppHandle<Wry>) {
    let _guard = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    ENABLED.store(false, Ordering::SeqCst);
    winkey::set_active(false);
    tray::stop();
    docks(app).iter().for_each(close_dock);
    player::close(app);
    if let Some(l) = app.get_webview_window(launcher::LABEL) {
        let _ = l.hide();
    }
    appbar::release_all();
    taskbar::restore();
    let _ = crate::settings::set_value(app, "dock.taskbarHidden", "0");
    if let Some(mut wd) = WATCHDOG.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = wd.kill();
    }
    // Give explorer a moment to re-reserve its space before re-parking the pet.
    let a = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(400));
        repark_pet(&a);
    });
}

/// Process is exiting: put the system back. Keeps `dock.enabled` as is.
pub fn shutdown() {
    appbar::release_all();
    taskbar::restore();
    if let Some(app) = app() {
        let _ = crate::settings::set_value(app, "dock.taskbarHidden", "0");
    }
    if let Some(mut wd) = WATCHDOG.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = wd.kill();
    }
}

fn close_dock(d: &Companion<Wry>) {
    genie::forget_rects(d.label());
    match d {
        Companion::Native(h) => crate::native::close_dock(&h.label),
        Companion::Page(w) => {
            if let Ok(h) = w.hwnd() {
                let hwnd = h.0 as isize;
                appbar::release(hwnd);
                let _ = w.run_on_main_thread(move || appbar::unsubclass(hwnd));
            }
            let _ = w.destroy();
        }
    }
}

/// The core stopped drawing docks itself: pages take their places.
pub fn resync(app: &AppHandle<Wry>) {
    let _guard = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    if enabled() {
        sync_windows(app);
    }
}

fn repark_pet(app: &AppHandle<Wry>) {
    let _ = crate::pet_window::place(app);
}

/// The screen edge the dock sits on (`dock.position`).
pub fn edge(app: &AppHandle<Wry>) -> appbar::Edge {
    appbar::Edge::from_setting(&crate::settings::get(app, "dock.position"))
}

/// Monitors the dock should be on, in a stable left-to-right order.
fn target_monitors(app: &AppHandle<Wry>) -> Vec<tauri::Monitor> {
    let mut mons = app.available_monitors().unwrap_or_default();
    if crate::settings::get(app, "dock.monitors") == "primary" {
        if let Ok(Some(p)) = app.primary_monitor() {
            mons = vec![p];
        }
    }
    mons.sort_by_key(|m| (m.position().x, m.position().y));
    mons
}

/// Create, move or remove dock windows so there's exactly one per monitor.
fn sync_windows(app: &AppHandle<Wry>) {
    let mons = target_monitors(app);
    let edge = edge(app);
    for (i, m) in mons.iter().enumerate() {
        let label = format!("dock-{i}");
        let scale = m.scale_factor();
        let mon = appbar::Rect {
            left: m.position().x,
            top: m.position().y,
            right: m.position().x + m.size().width as i32,
            bottom: m.position().y + m.size().height as i32,
        };
        // Bottom: full width, short. Left/right: full height, narrow.
        let depth = (WINDOW_CSS * scale).round() as u32;
        let (width, height) = if edge.vertical() { (depth, m.size().height) } else { (m.size().width, depth) };
        let (x, y) = appbar::place(mon, edge, width as i32, height as i32);
        // Auto-hide: keep a 1 px registration (for full-screen notices) and give
        // apps the whole screen; the dock slides in when the cursor reaches the edge.
        let autohide = crate::settings::get(app, "dock.autohide") == "1";
        let reserve = if autohide { 1 } else { (RESERVE_CSS * scale).round() as i32 };
        if app.get_webview_window(&label).is_none() && crate::native::handle(crate::pet_window::PET_LABEL).is_some() {
            match crate::native::open_dock(i, appbar::Rect { left: x, top: y, right: x + width as i32, bottom: y + height as i32 }) {
                Ok(h) => {
                    appbar::reserve(h.hwnd, mon, reserve, edge);
                    appbar::pin_to_edge(h.hwnd);
                    continue;
                }
                Err(e) => log::error!("native dock: {e}; using a page"),
            }
        }
        let window = match app.get_webview_window(&label) {
            Some(w) => w,
            None => {
                let url = WebviewUrl::App(format!("index.html?window=dock&mon={i}").into());
                let built = dock_webview(app, &label, url)
                    .title("Cloudy dock")
                    .transparent(true)
                    .decorations(false)
                    .always_on_top(true)
                    .skip_taskbar(true)
                    .resizable(false)
                    .shadow(false)
                    .focused(false)
                    .focusable(false)
                    .visible(false)
                    .position(x as f64 / scale, y as f64 / scale)
                    .inner_size(width as f64 / scale, height as f64 / scale)
                    .build();
                match built {
                    Ok(w) => {
                        apply_page_capture_policy(&w);
                        if let Ok(h) = w.hwnd() {
                            let hwnd = h.0 as isize;
                            let _ = w.run_on_main_thread(move || appbar::subclass(hwnd));
                        }
                        w
                    }
                    Err(e) => {
                        log::error!("dock window: {e}");
                        continue;
                    }
                }
            }
        };
        if let Ok(h) = window.hwnd() {
            appbar::reserve(h.0 as isize, mon, reserve, edge);
        }
        let _ = window.set_size(PhysicalSize::new(width, height));
        let _ = window.set_position(PhysicalPosition::new(x, y));
        if let Ok(h) = window.hwnd() {
            let hwnd = h.0 as isize;
            let _ = window.run_on_main_thread(move || appbar::pin_to_edge(hwnd));
        }
    }
    // Remove windows for monitors that went away.
    for d in docks(app) {
        if d.label().strip_prefix("dock-").and_then(|n| n.parse::<usize>().ok()).is_some_and(|n| n >= mons.len()) {
            close_dock(&d);
        }
    }
}

// ------------------------------------------------------- system callbacks

/// Ctrl+Alt+Shift+R: taskbar back, dock off. Always works.
pub fn on_restore_hotkey() {
    if let Some(app) = app() {
        let app = app.clone();
        std::thread::spawn(move || {
            let _ = crate::settings::set_value(&app, "dock.enabled", "0");
            disable(&app);
        });
    } else {
        taskbar::restore();
    }
}

pub fn on_explorer_restarted() {
    if enabled() {
        taskbar::enforce();
        appbar::reassert_all();
    }
}

pub fn on_displays_changed() {
    static PENDING: AtomicBool = AtomicBool::new(false);
    if !enabled() || PENDING.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(app) = app() {
        let app = app.clone();
        std::thread::spawn(move || {
            // Displays settle over a few hundred ms; sync once at the end.
            std::thread::sleep(std::time::Duration::from_millis(700));
            PENDING.store(false, Ordering::SeqCst);
            if enabled() {
                let _guard = BUSY.lock().unwrap_or_else(|e| e.into_inner());
                sync_windows(&app);
            }
            let _ = app.emit("dock://wallpaper", ());
        });
    }
}

pub fn on_wallpaper_changed() {
    if let Some(app) = app() {
        let _ = app.emit("dock://wallpaper", ());
    }
}

/// A full-screen app took over (or left) the monitor of dock window `hwnd`.
pub fn on_fullscreen(hwnd: isize, entering: bool) {
    let Some(app) = app() else { return };
    // Native docks hear this on the thread that draws them: only their own are looked at there.
    if crate::native::is_dock(hwnd) {
        native_docks().iter().filter(|d| !entering || d.hwnd() == Some(hwnd)).for_each(|d| d.show(!entering));
    } else {
        docks(app).iter().filter(|d| !entering || d.hwnd() == Some(hwnd)).for_each(|d| d.show(!entering));
    }
    if entering {
        watch_fullscreen(hwnd);
    }
}

/// Windows doesn't always say when a full-screen app leaves (it closed,
/// lost focus): bring the dock back as soon as nothing covers its monitor.
fn watch_fullscreen(hwnd: isize) {
    static WATCHING: AtomicBool = AtomicBool::new(false);
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        while enabled() && appbar::fullscreen_over(hwnd) {
            std::thread::sleep(std::time::Duration::from_millis(700));
        }
        WATCHING.store(false, Ordering::SeqCst);
        if let Some(app) = app() {
            docks(app).iter().filter(|d| enabled() && d.hwnd() == Some(hwnd)).for_each(|d| d.show(true));
        }
    });
}

// ---------------------------------------------------------------- commands

/// The dock painted its first frame: show it now (no white flash).
#[cfg(test)]
mod tests {
    #[test]
    fn dock_keeps_lean_flags_but_enables_the_gpu() {
        let args = crate::windows::BROWSER_ARGS;
        assert!(!args.contains("--disable-gpu"));
        assert!(args.contains("--renderer-process-limit=2"));
    }
}

#[tauri::command]
pub fn dock_ready(window: tauri::WebviewWindow) {
    if enabled() && is_dock_label(window.label()) {
        let _ = window.show();
    }
}

/// Right-click → "Restore taskbar and quit".
#[tauri::command]
pub fn dock_restore_quit(app: AppHandle) {
    std::thread::spawn(move || {
        let _ = crate::settings::set_value(&app, "dock.enabled", "0");
        disable(&app);
        app.exit(0);
    });
}

/// Launch something the launcher listed (search result, settings page).
/// Arbitrary paths from the UI are refused.
#[tauri::command]
pub fn dock_launch(target: String) -> Result<(), String> {
    if target.is_empty() || target.len() > 1024 || !launcher::is_known_target(&target) {
        return Err("That can't be opened from here.".into());
    }
    apps::launch(&target)?;
    launcher::launcher_hide(app().cloned().ok_or("Cloudy is still starting up.")?);
    Ok(())
}

/// Clock click: Windows' notification centre and calendar.
#[tauri::command]
pub fn dock_open_notifications() {
    apps::open_notifications();
}

/// Change master volume: step it (`delta`), set it (`set`, 0..1) or toggle mute.
#[tauri::command]
pub async fn dock_volume(app: AppHandle, delta: Option<f32>, set: Option<f32>, toggle_mute: Option<bool>) -> Result<(), String> {
    if set.is_some_and(|v| !v.is_finite()) || delta.is_some_and(|v| !v.is_finite()) {
        return Err("Bad volume.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let (cur, muted) = crate::mixer::master().ok_or("No speakers or headphones found.")?;
        let change = crate::mixer::MixerChange::Master {
            volume: set.or(delta.map(|d| cur + d)).map(|v| v.clamp(0.0, 1.0)),
            // Dragging the slider up from mute turns the sound back on, like macOS.
            muted: toggle_mute.filter(|t| *t).map(|_| !muted).or(set.filter(|v| *v > 0.0 && muted).map(|_| false)),
        };
        crate::mixer::apply(change)?;
        stats::poke_volume(&app);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
