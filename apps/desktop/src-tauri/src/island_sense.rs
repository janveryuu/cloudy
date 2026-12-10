//! What the island notices about the PC, polled once a second on one thread:
//! which apps use the microphone or camera, charger and battery changes,
//! finished downloads, and (opt-in) Windows notifications. Each source only
//! runs while its island setting is on.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

use crate::island::ISLAND_LABEL;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Privacy {
    pub mic: Vec<String>,
    pub camera: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Power {
    pub has_battery: bool,
    pub plugged: bool,
    /// 0..=100, or None when Windows doesn't know.
    pub percent: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Download {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Toast {
    /// App User Model ID, for the app's icon.
    pub app: String,
    pub title: String,
    pub body: String,
}

/// Partial-download names browsers rename when they finish.
const PARTIAL: &[&str] = &[".crdownload", ".part", ".partial", ".download", ".tmp", ".opdownload"];

pub fn is_finished_download(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !name.starts_with('.') && !lower.starts_with("~$") && !lower.ends_with(".ini") && !PARTIAL.iter().any(|p| lower.ends_with(p))
}

/// "C:#Program Files#Zoom#bin#Zoom.exe" → "Zoom"; "Microsoft.WindowsCamera_8wekyb3d8bbwe" → "WindowsCamera".
pub fn app_from_key(key: &str) -> String {
    if key.contains('#') {
        let file = key.rsplit('#').next().unwrap_or(key);
        let stem = file.strip_suffix(".exe").or_else(|| file.strip_suffix(".EXE")).unwrap_or(file);
        return crate::mixer::pretty_name(stem);
    }
    let name = key.split('_').next().unwrap_or(key);
    name.rsplit('.').next().unwrap_or(name).to_owned()
}

/// Plain text of a toast payload: its <text> elements, entities decoded,
/// bidi marks dropped.
pub fn toast_texts(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<text") {
        rest = &rest[i + 5..];
        let Some(gt) = rest.find('>') else { break };
        if rest[..gt].ends_with('/') {
            rest = &rest[gt + 1..];
            continue;
        }
        rest = &rest[gt + 1..];
        let Some(end) = rest.find("</text>") else { break };
        let t = rest[..end]
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&amp;", "&")
            .chars()
            .filter(|c| !matches!(c, '\u{2068}' | '\u{2069}' | '\u{200e}' | '\u{200f}'))
            .collect::<String>();
        let t = t.trim();
        if !t.is_empty() {
            out.push(t.chars().take(160).collect());
        }
        rest = &rest[end + 7..];
    }
    out
}

fn on<R: Runtime>(app: &AppHandle<R>, key: &str) -> bool {
    crate::settings::get(app, key) == "1"
}

fn emit<R: Runtime, S: Serialize + Clone>(app: &AppHandle<R>, event: &str, payload: S) {
    let _ = app.emit_to(tauri::EventTarget::webview_window(ISLAND_LABEL), event, payload);
}

/// Current mic / camera users and power, for a freshly opened island.
#[tauri::command(async)]
pub fn island_sense_now(app: AppHandle) -> (Option<Privacy>, Option<Power>) {
    (on(&app, "island.privacy").then(platform::privacy), if on(&app, "island.power") { platform::power() } else { None })
}

/// Start the polling thread (once).
pub fn start<R: Runtime>(app: AppHandle<R>) {
    std::thread::Builder::new()
        .name("island-sense".into())
        .spawn(move || {
            let mut privacy: Option<Privacy> = None;
            let mut power: Option<Power> = None;
            let mut downloads = platform::Downloads::default();
            let mut toasts = platform::Toasts::default();
            loop {
                std::thread::sleep(std::time::Duration::from_secs(1));
                if crate::companions::QUITTING.load(std::sync::atomic::Ordering::Relaxed) {
                    return;
                }
                // The HUD only takes the volume keys while the island is there to show it.
                let shown = tauri::Manager::get_webview_window(&app, ISLAND_LABEL).is_some_and(|w| w.is_visible().unwrap_or(false));
                crate::island_hud::set_enabled(shown && on(&app, "island.hud"));
                let p = on(&app, "island.privacy").then(platform::privacy);
                if p != privacy {
                    emit(&app, "island://privacy", p.clone());
                    privacy = p;
                }
                let w = if on(&app, "island.power") { platform::power() } else { None };
                if w != power {
                    emit(&app, "island://power", w);
                    power = w;
                }
                if on(&app, "island.downloads") {
                    for d in downloads.poll() {
                        emit(&app, "island://download", d);
                    }
                } else {
                    downloads = Default::default();
                }
                if on(&app, "island.notifications") {
                    // Only the newest one: a burst would just flicker past.
                    if let Some(t) = toasts.poll().pop() {
                        emit(&app, "island://toast", t);
                    }
                } else {
                    toasts = Default::default();
                }
            }
        })
        .ok();
}

#[cfg(windows)]
mod platform {
    use super::{app_from_key, is_finished_download, toast_texts, Download, Power, Privacy, Toast};
    use std::collections::HashSet;
    use std::path::PathBuf;
    use std::time::SystemTime;
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
    };

    const CONSENT: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore";

    fn open(parent: HKEY, path: &str) -> Option<HKEY> {
        let mut k = HKEY::default();
        // SAFETY: plain registry read; the key is closed by the caller.
        unsafe { RegOpenKeyExW(parent, &HSTRING::from(path), None, KEY_READ, &mut k) }.is_ok().then_some(k)
    }

    fn subkeys(k: HKEY) -> Vec<String> {
        let mut out = Vec::new();
        for i in 0.. {
            let mut buf = [0u16; 512];
            let mut len = buf.len() as u32;
            // SAFETY: buf outlives the call; len is its capacity.
            let r = unsafe { RegEnumKeyExW(k, i, Some(PWSTR(buf.as_mut_ptr())), &mut len, None, None, None, None) };
            if r.is_err() {
                break;
            }
            out.push(String::from_utf16_lossy(&buf[..len as usize]));
        }
        out
    }

    fn qword(k: HKEY, name: &str) -> Option<u64> {
        let mut v = 0u64;
        let mut len = 8u32;
        // SAFETY: v is 8 bytes; len says so.
        unsafe { RegQueryValueExW(k, &HSTRING::from(name), None, None, Some(&mut v as *mut u64 as *mut u8), Some(&mut len)) }
            .is_ok()
            .then_some(v)
    }

    /// When Windows booted, as a FILETIME.
    fn boot_filetime() -> u64 {
        use windows::Win32::System::SystemInformation::{GetSystemTimeAsFileTime, GetTickCount64};
        // SAFETY: plain clock reads.
        unsafe {
            let now = GetSystemTimeAsFileTime();
            (((now.dwHighDateTime as u64) << 32) | now.dwLowDateTime as u64).saturating_sub(GetTickCount64() * 10_000)
        }
    }

    /// Exe names (lowercase) of every running process.
    fn running_exes() -> HashSet<String> {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
        let mut out = HashSet::new();
        // SAFETY: the snapshot handle is closed below; the entry is sized for the API.
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return out };
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut more = Process32FirstW(snap, &mut e).is_ok();
            while more {
                let len = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
                out.insert(String::from_utf16_lossy(&e.szExeFile[..len]).to_lowercase());
                more = Process32NextW(snap, &mut e).is_ok();
            }
            let _ = CloseHandle(snap);
        }
        out
    }

    /// Apps under one consent key that started using the device this boot
    /// and haven't stopped. A crashed app never writes its stop time, so a
    /// desktop app must also still be running to count.
    fn users(cap: &str) -> Vec<String> {
        let mut out = Vec::new();
        let Some(root) = open(HKEY_CURRENT_USER, &format!(r"{CONSENT}\{cap}")) else { return out };
        let boot = boot_filetime();
        let mut exes: Option<HashSet<String>> = None;
        let mut check = |parent: HKEY, name: &str| {
            if let Some(k) = open(parent, name) {
                let fresh = qword(k, "LastUsedTimeStart").unwrap_or(0) > boot && qword(k, "LastUsedTimeStop") == Some(0);
                let mut alive = || {
                    !name.contains('#') || exes.get_or_insert_with(running_exes).contains(&name.rsplit('#').next().unwrap_or("").to_lowercase())
                };
                if fresh && alive() {
                    let app = app_from_key(name);
                    if !out.contains(&app) {
                        out.push(app);
                    }
                }
                // SAFETY: opened above.
                unsafe {
                    let _ = RegCloseKey(k);
                }
            }
        };
        for name in subkeys(root) {
            if name == "NonPackaged" {
                if let Some(np) = open(root, &name) {
                    for n in subkeys(np) {
                        check(np, &n);
                    }
                    // SAFETY: opened above.
                    unsafe {
                        let _ = RegCloseKey(np);
                    }
                }
            } else {
                check(root, &name);
            }
        }
        // SAFETY: opened above.
        unsafe {
            let _ = RegCloseKey(root);
        }
        out.sort();
        out
    }

    /// Microphones: live recording sessions (every Windows build). Cameras:
    /// Windows' consent records, which some newer builds no longer update.
    pub fn privacy() -> Privacy {
        let mut mic = crate::mixer::recording_apps();
        for a in users("microphone") {
            if !mic.contains(&a) {
                mic.push(a);
            }
        }
        mic.sort();
        Privacy { mic, camera: users("webcam") }
    }

    pub fn power() -> Option<Power> {
        let mut s = SYSTEM_POWER_STATUS::default();
        // SAFETY: fills the struct.
        unsafe { GetSystemPowerStatus(&mut s) }.ok()?;
        // BatteryFlag 128 = no battery; 255 = unknown.
        let has_battery = s.BatteryFlag != 128 && s.BatteryFlag != 255;
        Some(Power { has_battery, plugged: s.ACLineStatus == 1, percent: (s.BatteryLifePercent <= 100).then_some(s.BatteryLifePercent) })
    }

    fn downloads_dir() -> Option<PathBuf> {
        use windows::Win32::System::Com::CoTaskMemFree;
        use windows::Win32::UI::Shell::{FOLDERID_Downloads, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
        // SAFETY: the returned string is freed after copying.
        unsafe {
            let p = SHGetKnownFolderPath(&FOLDERID_Downloads, KF_FLAG_DEFAULT, None).ok()?;
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as _));
            s.map(PathBuf::from)
        }
    }

    /// Finished downloads: names that appear in the Downloads folder.
    #[derive(Default)]
    pub struct Downloads {
        dir: Option<PathBuf>,
        stamp: Option<SystemTime>,
        seen: Option<HashSet<String>>,
    }

    impl Downloads {
        pub fn poll(&mut self) -> Vec<Download> {
            if self.dir.is_none() {
                self.dir = downloads_dir();
            }
            let Some(dir) = self.dir.clone() else { return vec![] };
            // Only rescan when the folder itself changed.
            let stamp = std::fs::metadata(&dir).and_then(|m| m.modified()).ok();
            if stamp.is_some() && stamp == self.stamp {
                return vec![];
            }
            self.stamp = stamp;
            let Ok(rd) = std::fs::read_dir(&dir) else { return vec![] };
            let now: HashSet<String> = rd.flatten().filter_map(|e| e.file_name().into_string().ok()).collect();
            let fresh = match &self.seen {
                // First look: everything already there is old news.
                None => vec![],
                Some(seen) => now
                    .iter()
                    .filter(|n| !seen.contains(*n) && is_finished_download(n) && dir.join(n).is_file())
                    .map(|n| Download { name: n.clone(), path: dir.join(n).to_string_lossy().into_owned() })
                    .collect(),
            };
            self.seen = Some(now);
            fresh
        }
    }

    /// Windows' own toast history (read-only), newer than the last one seen.
    #[derive(Default)]
    pub struct Toasts {
        last: Option<i64>,
    }

    impl Toasts {
        pub fn poll(&mut self) -> Vec<Toast> {
            let Some(base) = std::env::var_os("LOCALAPPDATA") else { return vec![] };
            let db = PathBuf::from(base).join(r"Microsoft\Windows\Notifications\wpndatabase.db");
            let Ok(c) = rusqlite::Connection::open_with_flags(&db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY) else { return vec![] };
            let Some(last) = self.last else {
                self.last = c.query_row("SELECT IFNULL(MAX(Id), 0) FROM Notification", [], |r| r.get(0)).ok();
                return vec![];
            };
            let Ok(mut q) = c.prepare(
                "SELECT n.Id, h.PrimaryId, n.Payload FROM Notification n JOIN NotificationHandler h ON h.RecordId = n.HandlerId
                 WHERE n.Id > ?1 AND n.Type = 'toast' ORDER BY n.Id LIMIT 20",
            ) else {
                return vec![];
            };
            let rows = q.query_map([last], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Vec<u8>>(2)?)));
            let mut out = Vec::new();
            for (id, app, payload) in rows.into_iter().flatten().flatten() {
                self.last = Some(id.max(self.last.unwrap_or(0)));
                let texts = toast_texts(&String::from_utf8_lossy(&payload));
                let Some(title) = texts.first().cloned() else { continue };
                out.push(Toast { app, title, body: texts.get(1..).unwrap_or_default().join(" · ") });
            }
            out
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{Download, Power, Privacy, Toast};
    pub fn privacy() -> Privacy {
        Privacy { mic: vec![], camera: vec![] }
    }
    pub fn power() -> Option<Power> {
        None
    }
    #[derive(Default)]
    pub struct Downloads;
    impl Downloads {
        pub fn poll(&mut self) -> Vec<Download> {
            vec![]
        }
    }
    #[derive(Default)]
    pub struct Toasts;
    impl Toasts {
        pub fn poll(&mut self) -> Vec<Toast> {
            vec![]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_downloads_are_skipped() {
        assert!(is_finished_download("report.pdf"));
        assert!(!is_finished_download("report.pdf.crdownload"));
        assert!(!is_finished_download("movie.mkv.part"));
        assert!(!is_finished_download("desktop.ini"));
        assert!(!is_finished_download(".hidden"));
    }

    #[test]
    fn app_names_from_consent_keys() {
        assert_eq!(app_from_key("C:#Program Files#Zoom#bin#Zoom.exe"), "Zoom");
        assert_eq!(app_from_key("C:#Users#me#AppData#Local#Discord#app-1.0#Discord.exe"), "Discord");
        assert_eq!(app_from_key("Microsoft.WindowsCamera_8wekyb3d8bbwe"), "WindowsCamera");
    }

    #[test]
    fn toast_text_is_plain() {
        let xml = "<toast><visual><binding template=\"ToastGeneric\"><text>\u{2068}Ana\u{2069} &amp; Bo</text><text/><text>Hi &lt;3</text></binding></visual></toast>";
        assert_eq!(toast_texts(xml), vec!["Ana & Bo".to_string(), "Hi <3".to_string()]);
    }
}
