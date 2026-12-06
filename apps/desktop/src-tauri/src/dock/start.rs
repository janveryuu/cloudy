//! Custom Start-button image or GIF: picked with the system file dialog,
//! validated, copied into Cloudy's data folder and served back as bytes.

use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

const MAX_BYTES: u64 = 8 * 1024 * 1024;
const KINDS: &[(&str, &[u8])] = &[
    ("png", b"\x89PNG"),
    ("gif", b"GIF8"),
    ("jpg", b"\xFF\xD8\xFF"),
    ("jpeg", b"\xFF\xD8\xFF"),
    ("webp", b"RIFF"),
];

fn folder(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("dock");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Check type by content, not just the extension.
fn validate(path: &std::path::Path) -> Result<&'static str, String> {
    let ext = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    let (kind, magic) = KINDS.iter().find(|(k, _)| *k == ext).ok_or("Pick a PNG, JPG, GIF or WebP image.")?;
    let meta = std::fs::metadata(path).map_err(|_| "That file can't be opened.")?;
    if meta.len() == 0 {
        return Err("That file is empty.".into());
    }
    if meta.len() > MAX_BYTES {
        return Err("That image is over 8 MB. Pick a smaller one.".into());
    }
    let mut head = [0u8; 12];
    use std::io::Read;
    std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut head)).map_err(|_| "That file can't be read.")?;
    let ok = head.starts_with(magic) && (*kind != "webp" || &head[8..12] == b"WEBP");
    if !ok {
        return Err("That file isn't a valid image.".into());
    }
    Ok(if *kind == "jpeg" { "jpg" } else { kind })
}

/// Open the picker; on success store the image and return its file name.
#[tauri::command]
pub async fn dock_pick_start_image(app: AppHandle, window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    let picked = tauri::async_runtime::spawn_blocking(move || platform::pick(owner)).await.map_err(|e| e.to_string())?;
    let Some(src) = picked else { return Ok(None) };
    let kind = validate(&src)?;
    let dir = folder(&app)?;
    let name = format!("start-{}.{kind}", crate::agents::now_ms());
    std::fs::copy(&src, dir.join(&name)).map_err(|_| "Couldn't save that image.")?;
    // Remove older images so only the current one is kept.
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            if n.starts_with("start-") && n != name {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    crate::settings::set_value(&app, "dock.startImage", &name)?;
    Ok(Some(name))
}

/// Bytes of the current start image.
#[tauri::command]
pub fn dock_start_image(app: AppHandle) -> Result<Response, String> {
    let name = crate::settings::get(&app, "dock.startImage");
    if name.is_empty() || name.contains(['/', '\\']) || name.contains("..") {
        return Err("No start image.".into());
    }
    let bytes = std::fs::read(folder(&app)?.join(name)).map_err(|_| "The start image is missing.")?;
    Ok(Response::new(bytes))
}

#[cfg(windows)]
mod platform {
    use std::path::PathBuf;
    use windows::core::{w, HSTRING};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{FileOpenDialog, IFileOpenDialog, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, SIGDN_FILESYSPATH};

    pub fn pick(owner: isize) -> Option<PathBuf> {
        // SAFETY: standard IFileOpenDialog usage on an STA thread.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let dlg: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
            let filters = [
                COMDLG_FILTERSPEC { pszName: w!("Images and GIFs"), pszSpec: w!("*.png;*.jpg;*.jpeg;*.gif;*.webp") },
            ];
            let _ = dlg.SetFileTypes(&filters);
            let _ = dlg.SetTitle(&HSTRING::from("Choose a Start button image or GIF"));
            let opts = dlg.GetOptions().ok()?;
            let _ = dlg.SetOptions(opts | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM);
            let parent = (owner != 0).then_some(HWND(owner as *mut _));
            dlg.Show(parent).ok()?;
            let item = dlg.GetResult().ok()?;
            let p = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
            let s = p.to_string().ok();
            CoTaskMemFree(Some(p.0 as _));
            s.map(PathBuf::from)
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn pick(_: isize) -> Option<std::path::PathBuf> {
        None
    }
}
