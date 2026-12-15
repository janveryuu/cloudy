//! Drop shelf: files dropped on the island wait there until dragged out to
//! any app. Only paths are kept (by the island UI); nothing is copied or moved.

use std::path::Path;

/// A shelf path must be absolute and still exist.
fn valid(path: &str) -> Result<&Path, String> {
    let p = Path::new(path);
    if p.is_absolute() && p.exists() {
        Ok(p)
    } else {
        Err("That file was moved or deleted.".into())
    }
}

/// Which shelf paths still exist.
#[tauri::command(async)]
pub fn shelf_check(paths: Vec<String>) -> Vec<bool> {
    paths.iter().take(64).map(|p| valid(p).is_ok()).collect()
}

#[derive(Debug, Clone, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub exists: bool,
    pub dir: bool,
    /// Bytes (folders: 0).
    pub size: u64,
}

/// Size and kind of each shelf path (for the tile labels).
#[tauri::command(async)]
pub fn shelf_info(paths: Vec<String>) -> Vec<FileInfo> {
    paths
        .iter()
        .take(64)
        .map(|p| match std::fs::metadata(p) {
            Ok(m) if Path::new(p).is_absolute() => FileInfo { exists: true, dir: m.is_dir(), size: if m.is_dir() { 0 } else { m.len() } },
            _ => FileInfo { exists: false, dir: false, size: 0 },
        })
        .collect()
}

/// A name for a new zip that doesn't clash: "Shelf 2026-12-16.zip", then " (2)"...
pub fn zip_name(dir: &Path, stem: &str) -> std::path::PathBuf {
    let first = dir.join(format!("{stem}.zip"));
    if !first.exists() {
        return first;
    }
    (2..1000).map(|n| dir.join(format!("{stem} ({n}).zip"))).find(|p| !p.exists()).unwrap_or(first)
}

/// Zip shelf items into one file beside the first, with Windows' own tar.
#[tauri::command(async)]
pub fn shelf_zip(paths: Vec<String>) -> Result<String, String> {
    let paths: Vec<&Path> = paths.iter().take(64).map(|p| Path::new(p.as_str())).filter(|p| p.is_absolute() && p.exists()).collect();
    let first = paths.first().ok_or("Those files were moved or deleted.")?;
    let dir = first.parent().ok_or("That file has no folder.")?;
    let stem = if paths.len() == 1 {
        first.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Shelf".into())
    } else {
        format!("Shelf {}", chrono::Local::now().format("%Y-%m-%d"))
    };
    let out = zip_name(dir, &stem);
    // tar -a picks zip from the extension; -C keeps paths relative to each item's folder.
    let mut cmd = std::process::Command::new("tar.exe");
    cmd.arg("-a").arg("-c").arg("-f").arg(&out);
    for p in &paths {
        let (Some(parent), Some(name)) = (p.parent(), p.file_name()) else { continue };
        cmd.arg("-C").arg(parent).arg(name);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let ok = cmd.status().map(|s| s.success()).unwrap_or(false);
    if ok && out.exists() {
        Ok(out.to_string_lossy().into_owned())
    } else {
        let _ = std::fs::remove_file(&out);
        Err("Couldn't make the zip. Is the folder read-only?".into())
    }
}

#[tauri::command(async)]
pub fn shelf_open(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    valid(&path)?;
    app.opener().open_path(path, None::<&str>).map_err(|_| "Windows couldn't open that file.".to_string())
}

#[tauri::command(async)]
pub fn shelf_reveal(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    valid(&path)?;
    app.opener().reveal_item_in_dir(path).map_err(|_| "Windows couldn't show that file.".to_string())
}

/// Start a real Windows drag of these files (copy or move, the target app
/// decides). Runs on the UI thread, which owns OLE, while the button is held.
#[tauri::command]
pub fn shelf_drag_out(window: tauri::WebviewWindow, paths: Vec<String>) -> Result<(), String> {
    let paths: Vec<String> = paths.into_iter().take(64).filter(|p| valid(p).is_ok()).collect();
    if paths.is_empty() {
        return Err("Those files were moved or deleted.".into());
    }
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    window.run_on_main_thread(move || platform::drag(hwnd, &paths)).map_err(|e| e.to_string())
}

#[cfg(windows)]
mod platform {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{IBindCtx, IDataObject};
    use windows::Win32::System::Ole::{DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE};
    use windows::Win32::UI::Shell::{BHID_DataObject, ILCreateFromPathW, ILFree, SHCreateShellItemArrayFromIDLists, SHDoDragDrop};

    pub fn drag(hwnd: isize, paths: &[String]) {
        // SAFETY: the ID lists are freed after the item array copies them; the
        // drag runs a modal loop on this (OLE) thread until the drop.
        unsafe {
            let pidls: Vec<_> = paths.iter().map(|p| ILCreateFromPathW(&HSTRING::from(p.as_str()))).filter(|p| !p.is_null()).collect();
            let consts: Vec<_> = pidls.iter().map(|p| *p as *const _).collect();
            let items = SHCreateShellItemArrayFromIDLists(&consts);
            for p in pidls {
                ILFree(Some(p));
            }
            let Ok(items) = items else { return };
            let Ok(data) = items.BindToHandler::<_, IDataObject>(None::<&IBindCtx>, &BHID_DataObject) else { return };
            let _ = SHDoDragDrop(Some(HWND(hwnd as *mut _)), &data, None, DROPEFFECT_COPY | DROPEFFECT_MOVE | DROPEFFECT_LINK);
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn drag(_: isize, _: &[String]) {}
}

/// A file's picture for the shelf and the screenshot popup (PNG data URL).
#[tauri::command]
pub async fn shelf_thumbnail(path: String, size: i32) -> Option<String> {
    if path.is_empty() || path.len() > 1024 || !std::path::Path::new(&path).is_file() {
        return None;
    }
    crate::dock::apps::thumbnail_of(path, size).await
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_existing_absolute_paths() {
        let here = std::env::current_dir().unwrap();
        assert!(super::valid(here.to_str().unwrap()).is_ok());
        assert!(super::valid("relative/file.txt").is_err());
        assert!(super::valid(here.join("no-such-file-xyz").to_str().unwrap()).is_err());
    }
    #[test]
    fn zip_names_never_clash() {
        let dir = std::env::temp_dir().join(format!("cloudy-zip-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(super::zip_name(&dir, "Shelf"), dir.join("Shelf.zip"));
        std::fs::write(dir.join("Shelf.zip"), b"x").unwrap();
        assert_eq!(super::zip_name(&dir, "Shelf"), dir.join("Shelf (2).zip"));
        let a = dir.join("a.txt");
        std::fs::write(&a, b"hello").unwrap();
        let out = super::shelf_zip(vec![a.to_string_lossy().into_owned()]).unwrap();
        assert!(out.ends_with("a.zip") && std::fs::metadata(&out).unwrap().len() > 0);
        let info = super::shelf_info(vec![a.to_string_lossy().into_owned(), "C:/nope/x".into()]);
        assert_eq!(info[0].size, 5);
        assert!(!info[1].exists);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
