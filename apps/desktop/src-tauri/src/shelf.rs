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
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    drag_out(tauri::Manager::app_handle(&window), hwnd, paths)
}

pub fn drag_out(app: &tauri::AppHandle, hwnd: isize, paths: Vec<String>) -> Result<(), String> {
    let paths: Vec<String> = paths.into_iter().take(64).filter(|p| valid(p).is_ok()).collect();
    if paths.is_empty() {
        return Err("Those files were moved or deleted.".into());
    }
    app.run_on_main_thread(move || platform::drag(hwnd, &paths)).map_err(|e| e.to_string())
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

/// Open Windows' share sheet for shelf items (Nearby Sharing, Mail, Teams...).
#[tauri::command]
pub async fn shelf_share(window: tauri::WebviewWindow, paths: Vec<String>) -> Result<(), String> {
    let paths: Vec<String> = paths.into_iter().take(64).filter(|p| valid(p).is_ok()).collect();
    if paths.is_empty() {
        return Err("Those files were moved or deleted.".into());
    }
    // Resolving files is async I/O: do it off the UI thread first.
    let items = tauri::async_runtime::spawn_blocking(move || share::items(&paths)).await.map_err(|e| e.to_string())??;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    // The share sheet only opens for the window in front; the island never takes focus on its own.
    let _ = window.set_focus();
    crate::dock::apps::force_foreground(hwnd);
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(share::show(hwnd, items));
        })
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(Err("Sharing didn't start.".into()))).await.map_err(|e| e.to_string())?
}

#[cfg(windows)]
mod share {
    use std::sync::Mutex;
    use windows::core::{Interface, HSTRING};
    use windows::ApplicationModel::DataTransfer::{DataRequestedEventArgs, DataTransferManager};
    use windows::Foundation::TypedEventHandler;
    use windows::Storage::{IStorageItem, StorageFile, StorageFolder};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::IDataTransferManagerInterop;

    /// The handler from the last share, removed before the next one is added.
    static LAST: Mutex<Option<(isize, i64)>> = Mutex::new(None);

    /// Storage items are agile WinRT objects: safe to hand to the UI thread.
    pub struct Items(Vec<IStorageItem>);
    // SAFETY: StorageFile and StorageFolder are agile (usable from any thread).
    unsafe impl Send for Items {}

    /// The list handed to the share request (a stock WinRT collection of agile items).
    struct List(windows_collections::IIterable<IStorageItem>);
    // SAFETY: the collection is free-threaded and only holds agile items.
    unsafe impl Send for List {}
    unsafe impl Sync for List {}
    impl List {
        fn get(&self) -> &windows_collections::IIterable<IStorageItem> {
            &self.0
        }
    }

    pub fn items(paths: &[String]) -> Result<Items, String> {
        use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
        // SAFETY: per-thread WinRT init.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let mut out = Vec::new();
        for p in paths {
            let h = HSTRING::from(p.as_str());
            let item: Option<IStorageItem> = if std::path::Path::new(p).is_dir() {
                StorageFolder::GetFolderFromPathAsync(&h).and_then(|op| op.get()).and_then(|f| f.cast()).ok()
            } else {
                StorageFile::GetFileFromPathAsync(&h).and_then(|op| op.get()).and_then(|f| f.cast()).ok()
            };
            if let Some(i) = item {
                out.push(i);
            }
        }
        if out.is_empty() {
            return Err("Windows couldn't open those files for sharing.".into());
        }
        Ok(Items(out))
    }

    pub fn show(hwnd: isize, items: Items) -> Result<(), String> {
        let hwnd = HWND(hwnd as *mut _);
        let count = items.0.len();
        let list = List(windows_collections::IIterable::<IStorageItem>::from(items.0.into_iter().map(Some).collect::<Vec<_>>()));
        let interop = windows::core::factory::<DataTransferManager, IDataTransferManagerInterop>().map_err(|_| "Sharing isn't available on this PC.".to_string())?;
        // SAFETY: interop calls with the island's own window handle.
        let dtm: DataTransferManager = unsafe { interop.GetForWindow(hwnd) }.map_err(|_| "Sharing isn't available here.".to_string())?;
        if let Ok(mut last) = LAST.lock() {
            if let Some((h, t)) = last.take() {
                if h == hwnd.0 as isize {
                    let _ = dtm.RemoveDataRequested(t);
                }
            }
        }
        let title = HSTRING::from(if count == 1 { "Share a file".to_string() } else { format!("Share {count} files") });
        let token = dtm
            .DataRequested(&TypedEventHandler::<DataTransferManager, DataRequestedEventArgs>::new(move |_, args| {
                if let Some(args) = args.as_ref() {
                    let data = args.Request()?.Data()?;
                    data.Properties()?.SetTitle(&title)?;
                    data.SetStorageItemsReadOnly(list.get())?;
                }
                Ok(())
            }))
            .map_err(|e| e.to_string())?;
        if let Ok(mut last) = LAST.lock() {
            *last = Some((hwnd.0 as isize, token));
        }
        // SAFETY: as above.
        unsafe { interop.ShowShareUIForWindow(hwnd) }.map_err(|_| "Windows couldn't open the share sheet.".to_string())
    }
}

#[cfg(not(windows))]
mod share {
    pub struct Items;
    pub fn items(_: &[String]) -> Result<Items, String> {
        Err("Not available on this platform.".into())
    }
    pub fn show(_: isize, _: Items) -> Result<(), String> {
        Err("Not available on this platform.".into())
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
