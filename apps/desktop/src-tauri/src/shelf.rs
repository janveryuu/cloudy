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

#[cfg(test)]
mod tests {
    #[test]
    fn only_existing_absolute_paths() {
        let here = std::env::current_dir().unwrap();
        assert!(super::valid(here.to_str().unwrap()).is_ok());
        assert!(super::valid("relative/file.txt").is_err());
        assert!(super::valid(here.join("no-such-file-xyz").to_str().unwrap()).is_err());
    }
}

/// A file's picture for the shelf and the screenshot popup (PNG data URL).
#[tauri::command]
pub async fn shelf_thumbnail(path: String, size: i32) -> Option<String> {
    if path.is_empty() || path.len() > 1024 || !std::path::Path::new(&path).is_file() {
        return None;
    }
    crate::dock::apps::thumbnail_of(path, size).await
}
