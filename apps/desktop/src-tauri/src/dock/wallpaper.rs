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

/// The wallpaper behind part of a window (left, top, width, height in its
/// pixels), `step` times smaller, as BGRA rows from the top. None: no wallpaper to read.
#[cfg(windows)]
pub fn behind(hwnd: isize, at: [i32; 4], step: i32) -> Option<(u32, u32, Vec<u8>)> {
    let (x, y) = crate::pet_window::window_corner(hwnd)?;
    let (left, top) = (x + at[0], y + at[1]);
    if at[2] <= 0 || at[3] <= 0 || at[2] > 16384 || at[3] > 16384 {
        return None;
    }
    let (info, path) = platform::info((left + at[2] / 2, top + at[3] / 2))?;
    let picture = path
        .filter(|p| std::fs::metadata(p).is_ok_and(|m| m.len() <= MAX_BYTES))
        .and_then(|p| image::ImageReader::open(p).ok()?.with_guessed_format().ok()?.decode().ok())
        .map(|p| p.to_rgb8());
    let size = ((at[2] / step).max(1) as u32, (at[3] / step).max(1) as u32);
    Some((size.0, size.1, strip(&info, picture.as_ref(), (left, top), size, step)))
}

/// Where a wallpaper picture lies on screen: left, top, width, height in pixels.
fn frame(position: &str, monitor: [i32; 4], image: (u32, u32)) -> [f64; 4] {
    let [mx, my, mw, mh] = monitor.map(f64::from);
    let (iw, ih) = (image.0 as f64, image.1 as f64);
    let middle = |w: f64, h: f64| [mx + (mw - w) / 2.0, my + (mh - h) / 2.0, w, h];
    match position {
        "stretch" => [mx, my, mw, mh],
        "center" => middle(iw, ih),
        "tile" => [mx, my, iw, ih],
        "fit" => {
            let s = (mw / iw).min(mh / ih);
            middle(iw * s, ih * s)
        }
        _ => {
            let s = (mw / iw).max(mh / ih);
            middle(iw * s, ih * s)
        }
    }
}

fn strip(info: &Wallpaper, picture: Option<&image::RgbImage>, (left, top): (i32, i32), (w, h): (u32, u32), step: i32) -> Vec<u8> {
    let plain = u32::from_str_radix(info.color.trim_start_matches('#'), 16).unwrap_or(0x808080);
    let plain = [(plain >> 16) as u8, (plain >> 8) as u8, plain as u8];
    let lies = picture.map(|p| (p, frame(&info.position, info.monitor, p.dimensions())));
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    // Each point averages a few of the picture's, so fine detail doesn't sparkle.
    const PER_SIDE: i32 = 3;
    for row in 0..h as i32 {
        for col in 0..w as i32 {
            let mut sum = [0u32; 3];
            for i in 0..PER_SIDE * PER_SIDE {
                let part = |n: i32| (n as f64 + 0.5) / PER_SIDE as f64;
                let x = left as f64 + (col as f64 + part(i % PER_SIDE)) * step as f64;
                let y = top as f64 + (row as f64 + part(i / PER_SIDE)) * step as f64;
                let c = lies.map_or(plain, |(p, [fx, fy, fw, fh])| {
                    let (mut u, mut v) = ((x - fx) / fw, (y - fy) / fh);
                    if info.position == "tile" {
                        (u, v) = (u.rem_euclid(1.0), v.rem_euclid(1.0));
                    }
                    if !(0.0..1.0).contains(&u) || !(0.0..1.0).contains(&v) {
                        return plain;
                    }
                    p.get_pixel((u * p.width() as f64) as u32, (v * p.height() as f64) as u32).0
                });
                (0..3).for_each(|k| sum[k] += c[k] as u32);
            }
            let [r, g, b] = sum.map(|s| (s / (PER_SIDE * PER_SIDE) as u32) as u8);
            out.extend([b, g, r, 255]);
        }
    }
    out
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

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: [i32; 4] = [0, 0, 200, 100];

    #[test]
    fn pictures_lie_where_windows_puts_them() {
        assert_eq!(frame("fill", SCREEN, (100, 100)), [0.0, -50.0, 200.0, 200.0]);
        assert_eq!(frame("fit", SCREEN, (100, 100)), [50.0, 0.0, 100.0, 100.0]);
        assert_eq!(frame("center", SCREEN, (20, 10)), [90.0, 45.0, 20.0, 10.0]);
        assert_eq!(frame("stretch", SCREEN, (3, 7)), [0.0, 0.0, 200.0, 100.0]);
        assert_eq!(frame("tile", [50, 0, 200, 100], (20, 10)), [50.0, 0.0, 20.0, 10.0]);
    }

    #[test]
    fn a_strip_shows_the_picture_and_the_desktop_colour_around_it() {
        // Left half red, right half blue.
        let p = image::RgbImage::from_fn(100, 100, |x, _| image::Rgb(if x < 50 { [255, 0, 0] } else { [0, 0, 255] }));
        let info = |position: &str| Wallpaper { has_image: true, position: position.into(), color: "#00ff00".into(), monitor: SCREEN, version: String::new() };
        let px = |s: &[u8], x: usize| [s[x * 4], s[x * 4 + 1], s[x * 4 + 2]];
        let s = strip(&info("fill"), Some(&p), (0, 80), (100, 5), 2);
        assert_eq!((s.len(), px(&s, 2), px(&s, 97)), (2000, [0, 0, 255], [255, 0, 0]));
        let s = strip(&info("fit"), Some(&p), (0, 80), (100, 5), 2);
        assert_eq!((px(&s, 2), px(&s, 30)), ([0, 255, 0], [0, 0, 255]));
        let s = strip(&info("fill"), None, (0, 80), (100, 5), 2);
        assert_eq!(px(&s, 50), [0, 255, 0]);
    }
}
