//! Game mode for the island: notice a game (or follow the user's switch) and
//! stream its frame rate.
//!
//! Auto: the app in front fills its screen AND is a game Windows knows (the
//! Game Bar's list) or keeps the GPU busy for 5 seconds. Browsers and video
//! players watching full-screen video never count. While a game runs, the
//! island shows a small HUD, holds non-urgent popups, and the sensors sample
//! every second.

use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GameState {
    pub active: bool,
    /// Switched on by hand rather than detected.
    pub manual: bool,
    /// The game's name ("Valorant"), when known.
    pub app: String,
    pub pid: u32,
    /// UTC ms when this session began.
    pub since: i64,
    /// From the sensors helper; None without it.
    pub fps: Option<f64>,
}

static STATE: Mutex<Option<GameState>> = Mutex::new(None);

#[tauri::command]
pub fn gamemode_state() -> GameState {
    STATE.lock().ok().and_then(|s| s.clone()).unwrap_or_default()
}

/// Apps that go full screen for video, not games.
const NOT_GAMES: &[&str] = &[
    "chrome", "msedge", "firefox", "opera", "brave", "vivaldi", "arc", "vlc", "mpv", "potplayermini64", "potplayer", "mpc-hc64", "mpc-be64", "wmplayer", "video.ui", "microsoft.media.player", "netflix", "explorer", "applicationframehost",
    "powerpnt", "cloudy", "msedgewebview2", "obs64", "zoom", "teams", "ms-teams", "discord", "spotify",
];

pub fn is_excluded(stem: &str) -> bool {
    let s = stem.to_ascii_lowercase();
    NOT_GAMES.contains(&s.as_str())
}

/// Decide from what's in front: (is it a game, by which rule).
pub fn looks_like_game(fullscreen: bool, stem: &str, known: bool, gpu_busy_for: Duration) -> bool {
    fullscreen && !is_excluded(stem) && (known || gpu_busy_for >= Duration::from_secs(5))
}

fn on<R: Runtime>(app: &AppHandle<R>) -> String {
    crate::settings::get(app, "island.game")
}

pub fn start<R: Runtime>(app: AppHandle<R>) {
    // Ctrl+Alt+G: show or hide the game panel in the island (hover never opens it mid-game).
    let hk = app.clone();
    let _ = std::thread::Builder::new().name("cloudy-game-hotkey".into()).spawn(move || platform::hotkey(move || {
        let _ = hk.emit("gamemode://hotkey", ());
    }));
    let _ = std::thread::Builder::new().name("cloudy-game".into()).spawn(move || {
        let mut known: HashSet<String> = HashSet::new();
        let mut known_at = Instant::now() - Duration::from_secs(3600);
        let mut busy_since: Option<(u32, Instant)> = None;
        let mut last: Option<GameState> = None;
        loop {
            std::thread::sleep(Duration::from_millis(1000));
            if crate::companions::QUITTING.load(Ordering::Relaxed) {
                return;
            }
            let mode = on(&app);
            let fg = platform::foreground();
            if known_at.elapsed() > Duration::from_secs(600) {
                known = platform::known_games();
                known_at = Instant::now();
            }
            let next = match (&mode[..], &fg) {
                ("off", _) => None,
                ("on", f) => Some((f.as_ref().map(|f| (f.name.clone(), f.pid)).unwrap_or_default(), true)),
                (_, Some(f)) => {
                    // Has this app kept the GPU busy (over 35%) for a while?
                    let busy = crate::sensors::gpu_of(f.pid) > 35.0;
                    match (&busy_since, busy) {
                        (Some((p, _)), true) if *p == f.pid => {}
                        (_, true) => busy_since = Some((f.pid, Instant::now())),
                        (_, false) => busy_since = None,
                    }
                    let busy_for = busy_since.filter(|(p, _)| *p == f.pid).map(|(_, t)| t.elapsed()).unwrap_or_default();
                    let is_known = known.contains(&f.path.to_ascii_lowercase());
                    // Stay in game mode while the same game is in front, even between full-screen flickers.
                    let same = last.as_ref().is_some_and(|l| l.active && !l.manual && l.pid == f.pid);
                    (same || looks_like_game(f.fullscreen, &f.stem, is_known, busy_for)).then(|| ((f.name.clone(), f.pid), false))
                }
                _ => None,
            };
            let state = match next {
                Some(((name, pid), manual)) => {
                    let since = last.as_ref().filter(|l| l.active && l.pid == pid).map(|l| l.since).unwrap_or_else(crate::agents::now_ms);
                    let fps = crate::helper::read_any().and_then(|r| crate::helper::fps_of(&r, pid));
                    GameState { active: true, manual, app: name, pid, since, fps }
                }
                None => GameState::default(),
            };
            crate::sensors::GAME_ACTIVE.store(state.active, Ordering::Relaxed);
            if last.as_ref() != Some(&state) {
                if let Ok(mut s) = STATE.lock() {
                    *s = Some(state.clone());
                }
                let _ = app.emit("gamemode://state", state.clone());
                last = Some(state);
            }
        }
    });
}

pub struct Foreground {
    pub pid: u32,
    pub path: String,
    pub stem: String,
    pub name: String,
    pub fullscreen: bool,
}

#[cfg(windows)]
mod platform {
    use super::Foreground;
    use std::collections::HashSet;
    use windows::core::{w, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, RECT};
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::System::Registry::{RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ, RRF_RT_REG_SZ};
    use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId};

    pub fn foreground() -> Option<Foreground> {
        // SAFETY: read-only window and process queries; the handle is closed.
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.0.is_null() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == std::process::id() {
                return None;
            }
            let mut r = RECT::default();
            GetWindowRect(hwnd, &mut r).ok()?;
            let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            let fullscreen = GetMonitorInfoW(mon, &mut mi).as_bool() && r.left <= mi.rcMonitor.left && r.top <= mi.rcMonitor.top && r.right >= mi.rcMonitor.right && r.bottom >= mi.rcMonitor.bottom;
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 520];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(h);
            if !ok {
                return None;
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            let stem = path.rsplit('\\').next().unwrap_or(&path).trim_end_matches(".exe").trim_end_matches(".EXE").to_string();
            Some(Foreground { pid, name: crate::mixer::pretty_name(&stem), stem, path, fullscreen })
        }
    }

    /// Wait for Ctrl+Alt+G on this thread's message queue; call `on` each press.
    pub fn hotkey(on: impl Fn()) {
        use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT};
        use windows::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY};
        // SAFETY: a thread-owned hotkey and its message loop.
        unsafe {
            if RegisterHotKey(None, 0x4347, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, u32::from(b'G')).is_err() {
                return; // another app owns the shortcut
            }
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                if msg.message == WM_HOTKEY {
                    on();
                }
            }
        }
    }

    /// Exe paths Windows' Game Bar has seen as games.
    pub fn known_games() -> HashSet<String> {
        let mut out = HashSet::new();
        // SAFETY: registry enumeration with fixed buffers; the key is closed.
        unsafe {
            let mut root = HKEY::default();
            if RegOpenKeyExW(HKEY_CURRENT_USER, w!("System\\GameConfigStore\\Children"), None, KEY_READ, &mut root).is_err() {
                return out;
            }
            let mut i = 0u32;
            loop {
                let mut name = [0u16; 128];
                let mut nlen = name.len() as u32;
                if RegEnumKeyExW(root, i, Some(PWSTR(name.as_mut_ptr())), &mut nlen, None, None, None, None).is_err() {
                    break;
                }
                i += 1;
                let mut val = [0u16; 520];
                let mut size = (val.len() * 2) as u32;
                let sub: Vec<u16> = name[..nlen as usize].iter().copied().chain(Some(0)).collect();
                if RegGetValueW(root, windows::core::PCWSTR(sub.as_ptr()), w!("MatchedExeFullPath"), RRF_RT_REG_SZ, None, Some(val.as_mut_ptr() as *mut _), Some(&mut size)).is_ok() {
                    let s = String::from_utf16_lossy(&val[..(size as usize / 2).saturating_sub(1)]);
                    if !s.is_empty() {
                        out.insert(s.to_ascii_lowercase());
                    }
                }
            }
            let _ = RegCloseKey(root);
        }
        out
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Foreground;
    pub fn foreground() -> Option<Foreground> {
        None
    }
    pub fn known_games() -> std::collections::HashSet<String> {
        Default::default()
    }
    pub fn hotkey(_: impl Fn()) {}
}

#[cfg(test)]
mod tests {
    use super::looks_like_game;
    use std::time::Duration;

    #[test]
    fn games_are_fullscreen_known_or_gpu_heavy_and_never_video() {
        let s = Duration::from_secs;
        assert!(looks_like_game(true, "VALORANT-Win64-Shipping", true, s(0)));
        assert!(looks_like_game(true, "indie", false, s(6)));
        assert!(!looks_like_game(true, "indie", false, s(2)));
        assert!(!looks_like_game(false, "VALORANT-Win64-Shipping", true, s(60)));
        // Full-screen YouTube keeps the GPU busy but is not a game.
        assert!(!looks_like_game(true, "chrome", false, s(60)));
        assert!(!looks_like_game(true, "vlc", true, s(60)));
    }

    #[test]
    fn reads_the_game_bar_list_without_crashing() {
        let _ = super::platform::known_games();
        let _ = super::platform::foreground();
    }
}
