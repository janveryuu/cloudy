//! Custom Start-button image or GIF: picked with the system file dialog,
//! validated, copied into Cloudy's data folder and served back as bytes.

use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

const MAX_BYTES: u64 = 20 * 1024 * 1024;
/// The Start slot at its widest (260 css px) and its height (36), at 2× for sharp HiDPI.
const BOX_W: u32 = 520;
const BOX_H: u32 = 96;
/// Long GIFs are trimmed: past this the dock would hold too many frames in memory.
const MAX_FRAMES: usize = 240;
/// What we keep on disk after optimising.
const MAX_OUT: usize = 6 * 1024 * 1024;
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
        return Err("That image is over 20 MB. Pick a smaller one.".into());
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

/// Scale so the image still covers the slot box (Fill crops it), never up.
fn fit(w: u32, h: u32) -> (u32, u32) {
    let s = (BOX_W as f64 / w.max(1) as f64).max(BOX_H as f64 / h.max(1) as f64).min(1.0);
    (((w as f64 * s).round() as u32).max(1), ((h as f64 * s).round() as u32).max(1))
}

/// Shrink a picked image to the Start slot. Animated GIF/WebP stay animated
/// (saved as GIF); stills become PNG. Returns the bytes and their extension.
fn optimise(path: &std::path::Path, kind: &str) -> Result<(Vec<u8>, &'static str), String> {
    use image::{codecs::gif::{GifDecoder, GifEncoder, Repeat}, imageops::FilterType, AnimationDecoder, Frame, ImageFormat};
    let bad = |_| "That image can't be read. Try another one.".to_string();
    let data = std::fs::read(path).map_err(|_| "That file can't be read.".to_string())?;
    let frames: Option<Vec<Frame>> = match kind {
        "gif" => Some(GifDecoder::new(std::io::Cursor::new(&data)).map_err(bad)?.into_frames().take(MAX_FRAMES).collect::<Result<_, _>>().map_err(bad)?),
        "webp" => {
            let d = image::codecs::webp::WebPDecoder::new(std::io::Cursor::new(&data)).map_err(bad)?;
            if d.has_animation() { Some(d.into_frames().take(MAX_FRAMES).collect::<Result<_, _>>().map_err(bad)?) } else { None }
        }
        _ => None,
    };
    let out = match frames.filter(|f| f.len() > 1) {
        Some(frames) => {
            let (w, h) = frames[0].buffer().dimensions();
            let (tw, th) = fit(w, h);
            let mut buf = Vec::new();
            {
                let mut enc = GifEncoder::new_with_speed(&mut buf, 10);
                enc.set_repeat(Repeat::Infinite).map_err(bad)?;
                for f in frames {
                    let delay = f.delay();
                    let img = if (tw, th) == (w, h) { f.into_buffer() } else { image::imageops::resize(f.buffer(), tw, th, FilterType::Triangle) };
                    enc.encode_frame(Frame::from_parts(img, 0, 0, delay)).map_err(bad)?;
                }
            }
            (buf, "gif")
        }
        None => {
            let img = image::load_from_memory(&data).map_err(bad)?;
            let (tw, th) = fit(img.width(), img.height());
            let img = if (tw, th) == (img.width(), img.height()) { img } else { img.resize_exact(tw, th, FilterType::Lanczos3) };
            let mut buf = std::io::Cursor::new(Vec::new());
            img.write_to(&mut buf, ImageFormat::Png).map_err(bad)?;
            (buf.into_inner(), "png")
        }
    };
    if out.0.len() > MAX_OUT {
        return Err("That GIF is too long for the Start button. Pick a shorter one.".into());
    }
    Ok(out)
}

/// Open the picker; on success store the image and return its file name.
#[tauri::command]
pub async fn dock_pick_start_image(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .set_title("Choose a Start button image or GIF")
        .add_filter("Images and GIFs", &["png", "jpg", "jpeg", "gif", "webp"])
        .blocking_pick_file();
    let Some(src) = picked else { return Ok(None) };
    let src = src.into_path().map_err(|_| "That file can't be opened.")?;
    let kind = validate(&src)?;
    let dir = folder(&app)?;
    // Decode, shrink to the slot and re-encode off the main thread.
    let (bytes, ext) = tauri::async_runtime::spawn_blocking(move || optimise(&src, kind))
        .await
        .map_err(|_| "Couldn't read that image.")??;
    let name = format!("start-{}.{ext}", crate::agents::now_ms());
    std::fs::write(dir.join(&name), bytes).map_err(|_| "Couldn't save that image.")?;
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

#[cfg(test)]
mod tests {
    use super::fit;

    #[test]
    fn fit_covers_the_slot_and_never_upscales() {
        assert_eq!(fit(2000, 2000), (520, 520));
        assert_eq!(fit(4000, 400), (960, 96));
        assert_eq!(fit(100, 50), (100, 50));
    }
}
