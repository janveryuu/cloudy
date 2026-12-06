//! Per-monitor wallpaper for the liquid-glass dock. The dock window can't see
//! the desktop behind it, so it draws the same wallpaper slice itself and
//! refracts that. Bytes go over IPC as a binary response (no base64).

use serde::Serialize;
use tauri::ipc::Response;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Wallpaper {
    /// False when the desktop is a solid colour (or the file is unreadable).
    pub has_image: bool,
    /// "fill" | "fit" | "stretch" | "tile" | "center" | "span"
    pub position: String,
    /// Desktop background colour, `#rrggbb`.
    pub color: String,
    /// Monitor rectangle in physical pixels (the wallpaper's frame).
    pub monitor: [i32; 4],
    /// Changes whenever the image or its placement changes.
    pub version: String,
}

const MAX_BYTES: u64 = 48 * 1024 * 1024;

fn center_of(window: &tauri::WebviewWindow) -> (i32, i32) {
    match (window.outer_position(), window.outer_size()) {
        (Ok(p), Ok(s)) => (p.x + s.width as i32 / 2, p.y + s.height as i32 / 2),
        _ => (0, 0),
    }
}

#[tauri::command]
pub async fn dock_wallpaper(window: tauri::WebviewWindow) -> Wallpaper {
    let c = center_of(&window);
    tauri::async_runtime::spawn_blocking(move || platform::info(c).map(|(w, _)| w).unwrap_or_default())
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn dock_wallpaper_image(window: tauri::WebviewWindow) -> Result<Response, String> {
    let c = center_of(&window);
    let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let (_, path) = platform::info(c).ok_or("No wallpaper found.")?;
        let path = path.ok_or("The desktop uses a solid colour.")?;
        let meta = std::fs::metadata(&path).map_err(|_| "The wallpaper file can't be read.")?;
        if meta.len() > MAX_BYTES {
            return Err("The wallpaper file is too large.".into());
        }
        std::fs::read(&path).map_err(|_| "The wallpaper file can't be read.".into())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

#[cfg(windows)]
mod platform {
    use super::Wallpaper;
    use std::path::PathBuf;
    use windows::core::PCWSTR;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED};
    use windows::Win32::UI::Shell::{
        DesktopWallpaper, IDesktopWallpaper, DWPOS_CENTER, DWPOS_FIT, DWPOS_SPAN, DWPOS_STRETCH, DWPOS_TILE,
    };

    fn transcoded() -> Option<PathBuf> {
        let appdata = std::env::var_os("APPDATA")?;
        let p = PathBuf::from(appdata).join("Microsoft\\Windows\\Themes\\TranscodedWallpaper");
        p.is_file().then_some(p)
    }

    /// Wallpaper of the monitor containing `point` (physical px).
    pub fn info(point: (i32, i32)) -> Option<(Wallpaper, Option<PathBuf>)> {
        // SAFETY: COM calls; strings returned by the API are freed.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let dw: IDesktopWallpaper = CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL).ok()?;
            let count = dw.GetMonitorDevicePathCount().ok()?;
            let mut chosen = None;
            for i in 0..count {
                let Ok(id) = dw.GetMonitorDevicePathAt(i) else { continue };
                let rect = dw.GetMonitorRECT(PCWSTR(id.0)).ok();
                let inside = rect.is_some_and(|r| point.0 >= r.left && point.0 < r.right && point.1 >= r.top && point.1 < r.bottom);
                if inside || (chosen.is_none() && i + 1 == count) {
                    let file = dw.GetWallpaper(PCWSTR(id.0)).ok().map(|p| {
                        let s = p.to_string().unwrap_or_default();
                        CoTaskMemFree(Some(p.0 as _));
                        s
                    });
                    chosen = Some((rect.unwrap_or_default(), file.unwrap_or_default()));
                }
                CoTaskMemFree(Some(id.0 as _));
                if inside {
                    break;
                }
            }
            let (rect, file) = chosen?;
            let pos = dw.GetPosition().ok();
            let position = match pos {
                Some(p) if p == DWPOS_CENTER => "center",
                Some(p) if p == DWPOS_TILE => "tile",
                Some(p) if p == DWPOS_STRETCH => "stretch",
                Some(p) if p == DWPOS_FIT => "fit",
                Some(p) if p == DWPOS_SPAN => "span",
                _ => "fill",
            };
            let c = dw.GetBackgroundColor().map(|c| c.0).unwrap_or(0);
            let color = format!("#{:02x}{:02x}{:02x}", c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff);
            let mut path = Some(PathBuf::from(&file)).filter(|p| !file.is_empty() && p.is_file());
            if path.is_none() && !file.is_empty() {
                path = transcoded();
            }
            let stamp = path
                .as_ref()
                .and_then(|p| std::fs::metadata(p).ok())
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let version = format!("{file}|{position}|{color}|{stamp}");
            Some((
                Wallpaper {
                    has_image: path.is_some(),
                    position: position.into(),
                    color,
                    monitor: [rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top],
                    version,
                },
                path,
            ))
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Wallpaper;
    pub fn info(_: (i32, i32)) -> Option<(Wallpaper, Option<std::path::PathBuf>)> {
        None
    }
}
