//! Tray apps from Windows' own record, for when apps keep reporting their
//! notification icons to Explorer instead of to Cloudy's tray host.
//!
//! Windows 11 lists every app that ever showed a tray icon under
//! `HKCU\Control Panel\NotifyIconSettings\<id>` (`ExecutablePath`, sometimes
//! prefixed with a Known Folder GUID, and `InitialTooltip`). An entry counts
//! while its program is running. Clicking one brings the app's window back,
//! or starts the program again (single-instance tray apps then show their
//! window). Read-only: no other process is touched.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use super::tray::TrayItem;

/// Key prefix for entries from this list (tray host entries use their own keys).
pub const PREFIX: &str = "app:";

/// Programs that live in the tray but are part of Windows' own shell.
const SHELL: &[&str] = &["explorer.exe", "cloudy.exe", "shellexperiencehost.exe", "startmenuexperiencehost.exe", "searchhost.exe"];

#[derive(Clone, Debug, PartialEq)]
pub struct Recorded {
    /// Full path, known folder expanded.
    pub path: String,
    pub tip: String,
}

/// Icons are slow to extract: keep them per path for the session.
static ICONS: Mutex<Option<HashMap<String, Option<String>>>> = Mutex::new(None);
/// Paths behind the keys handed out last, for clicks.
static PATHS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// "{GUID}\rest" → (GUID, rest).
pub fn split_known_folder(path: &str) -> Option<(u128, &str)> {
    let rest = path.strip_prefix('{')?;
    let end = rest.find('}')?;
    let hex: String = rest[..end].chars().filter(|c| *c != '-').collect();
    if hex.len() != 32 {
        return None;
    }
    let id = u128::from_str_radix(&hex, 16).ok()?;
    Some((id, rest[end + 1..].trim_start_matches('\\')))
}

/// File name, lowercase: "C:\\A\\Discord.exe" → "discord.exe".
pub fn exe_name(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_lowercase()
}

/// Running, not part of the shell, one entry per program (the first wins).
pub fn live(recorded: Vec<Recorded>, running: &HashSet<String>) -> Vec<Recorded> {
    let mut seen = HashSet::new();
    recorded
        .into_iter()
        .filter(|r| {
            let name = exe_name(&r.path);
            !name.is_empty() && running.contains(&name) && !SHELL.contains(&name.as_str()) && seen.insert(name)
        })
        .collect()
}

/// A readable name when the app gave no tooltip: "discord.exe" → "Discord".
pub fn fallback_name(path: &str) -> String {
    let name = exe_name(path);
    let stem = name.strip_suffix(".exe").unwrap_or(&name);
    crate::mixer::pretty_name(stem)
}

/// The tray apps running now, with icons. Call off the UI thread: icons use COM.
pub fn items() -> Vec<TrayItem> {
    let apps = live(platform::recorded(), &platform::running());
    super::apps::init_sta();
    let mut icons = ICONS.lock().ok();
    let cache = icons.as_mut().map(|g| g.get_or_insert_with(HashMap::new));
    let mut out = Vec::new();
    let mut paths = HashMap::new();
    let mut cache = cache;
    for r in apps {
        let key = format!("{PREFIX}{}", exe_name(&r.path));
        let icon = match cache.as_mut() {
            Some(c) => c.entry(r.path.clone()).or_insert_with(|| super::apps::icon_of(&r.path)).clone(),
            None => super::apps::icon_of(&r.path),
        };
        let tip = if r.tip.trim().is_empty() { fallback_name(&r.path) } else { r.tip.clone() };
        paths.insert(key.clone(), r.path.clone());
        out.push(TrayItem { key, tip, icon });
    }
    if let Ok(mut p) = PATHS.lock() {
        *p = Some(paths);
    }
    out
}

/// Open the app behind `key`: its window if it has one, else start it again.
pub fn open(key: &str) -> Result<(), String> {
    let path = PATHS.lock().ok().and_then(|p| p.as_ref().and_then(|m| m.get(key).cloned())).ok_or("That app has closed.")?;
    let want = path.to_lowercase();
    if let Some(w) = super::apps::top_windows().into_iter().find(|w| w.exe == want) {
        super::apps::activate(w.hwnd);
        return Ok(());
    }
    super::apps::launch(&path)
}

#[cfg(windows)]
mod platform {
    use super::{split_known_folder, Recorded};
    use std::collections::HashSet;
    use windows::core::{GUID, HSTRING, PWSTR};
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows::Win32::System::Registry::{RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ};
    use windows::Win32::UI::Shell::{SHGetKnownFolderPath, KF_FLAG_DEFAULT};

    const SETTINGS: &str = r"Control Panel\NotifyIconSettings";

    fn string(k: HKEY, name: &str) -> Option<String> {
        let mut buf = vec![0u16; 1024];
        let mut len = (buf.len() * 2) as u32;
        // SAFETY: the buffer and its byte length are passed together.
        unsafe { RegQueryValueExW(k, &HSTRING::from(name), None, None, Some(buf.as_mut_ptr() as *mut u8), Some(&mut len)) }.ok().ok()?;
        let n = (len as usize / 2).min(buf.len());
        let end = buf[..n].iter().position(|c| *c == 0).unwrap_or(n);
        Some(String::from_utf16_lossy(&buf[..end]))
    }

    fn known_folder(id: u128) -> Option<String> {
        // SAFETY: the returned string is freed with CoTaskMemFree.
        unsafe {
            let p: PWSTR = SHGetKnownFolderPath(&GUID::from_u128(id), KF_FLAG_DEFAULT, None).ok()?;
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as *const _));
            s
        }
    }

    pub fn recorded() -> Vec<Recorded> {
        let mut out = Vec::new();
        // SAFETY: registry handles are closed before returning; buffers are sized for the calls.
        unsafe {
            let mut root = HKEY::default();
            if RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(SETTINGS), None, KEY_READ, &mut root).is_err() {
                return out;
            }
            let mut i = 0;
            loop {
                let mut name = [0u16; 256];
                let mut len = name.len() as u32;
                if RegEnumKeyExW(root, i, Some(PWSTR(name.as_mut_ptr())), &mut len, None, None, None, None).is_err() {
                    break;
                }
                i += 1;
                let sub = String::from_utf16_lossy(&name[..len as usize]);
                let mut k = HKEY::default();
                if RegOpenKeyExW(root, &HSTRING::from(sub), None, KEY_READ, &mut k).is_err() {
                    continue;
                }
                if let Some(raw) = string(k, "ExecutablePath") {
                    let path = match split_known_folder(&raw) {
                        Some((id, rest)) => known_folder(id).map(|base| format!("{base}\\{rest}")),
                        None => Some(raw),
                    };
                    if let Some(path) = path {
                        out.push(Recorded { path, tip: string(k, "InitialTooltip").unwrap_or_default() });
                    }
                }
                let _ = RegCloseKey(k);
            }
            let _ = RegCloseKey(root);
        }
        out
    }

    /// Exe names (lowercase) of every running process.
    pub fn running() -> HashSet<String> {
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
}

#[cfg(not(windows))]
mod platform {
    use super::Recorded;
    use std::collections::HashSet;
    pub fn recorded() -> Vec<Recorded> {
        Vec::new()
    }
    pub fn running() -> HashSet<String> {
        HashSet::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_folder_prefix_splits() {
        let (id, rest) = split_known_folder(r"{6D809377-6AF0-444B-8957-A3773F02200E}\Discord\app.exe").unwrap();
        assert_eq!(id, 0x6D809377_6AF0_444B_8957_A3773F02200E);
        assert_eq!(rest, r"Discord\app.exe");
        assert!(split_known_folder(r"C:\x.exe").is_none());
    }

    #[test]
    fn only_running_non_shell_apps_once() {
        let rec = |p: &str| Recorded { path: p.into(), tip: String::new() };
        let running: HashSet<String> = ["discord.exe", "explorer.exe", "steam.exe"].iter().map(|s| s.to_string()).collect();
        let got = live(vec![rec(r"C:\D\Discord.exe"), rec(r"C:\W\explorer.exe"), rec(r"C:\D2\discord.exe"), rec(r"C:\Z\zoom.exe"), rec(r"C:\S\steam.exe")], &running);
        let names: Vec<String> = got.iter().map(|r| exe_name(&r.path)).collect();
        assert_eq!(names, ["discord.exe", "steam.exe"]);
    }
}
