//! Custom Start-button image or GIF: picked with the system file dialog,
//! validated, copied into Cloudy's data folder and served back as bytes.

use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

const MAX_BYTES: u64 = 40 * 1024 * 1024;
/// The Start slot at its widest (260 css px) and its height (36), at 2× for sharp HiDPI.
const BOX_W: u32 = 520;
const BOX_H: u32 = 96;
/// Long GIFs are trimmed: past this the dock would hold too many frames in memory.
const MAX_FRAMES: usize = 240;
/// What we keep on disk after optimising.
const MAX_OUT: usize = 6 * 1024 * 1024;
/// Biggest picture Windows' decoder may hand back (pixels), so a huge file can't exhaust memory.
const MAX_PIXELS: u64 = 80_000_000;

fn folder(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("dock");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// What a picked file holds, judged by its content (a ".png" is often really
/// a JPEG or WebP saved from the web): "gif", "webp", "still" for anything
/// the built-in decoders read, or "system" to hand to Windows' own decoder
/// (HEIC, AVIF, JPEG XR, camera RAW... when their codecs are installed).
pub fn sniff(head: &[u8]) -> &'static str {
    use image::ImageFormat as F;
    match image::guess_format(head) {
        Ok(F::Gif) => "gif",
        Ok(F::WebP) => "webp",
        Ok(F::Png | F::Jpeg | F::Bmp | F::Ico | F::Tiff | F::Tga) => "still",
        _ => "system",
    }
}

fn validate(path: &std::path::Path) -> Result<&'static str, String> {
    let meta = std::fs::metadata(path).map_err(|_| "That file can't be opened.")?;
    if !meta.is_file() {
        return Err("Pick a file, not a folder.".into());
    }
    if meta.len() == 0 {
        return Err("That file is empty.".into());
    }
    if meta.len() > MAX_BYTES {
        return Err("That file is over 40 MB. Pick a smaller one.".into());
    }
    let mut head = vec![0u8; 64];
    use std::io::Read;
    let n = std::fs::File::open(path).and_then(|mut f| f.read(&mut head)).map_err(|_| "That file can't be read.")?;
    head.truncate(n);
    Ok(sniff(&head))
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
        "system" => None,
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
            let img = match image::load_from_memory(&data) {
                Ok(img) => img,
                // Not one the built-in decoders know: let Windows convert it.
                Err(_) => image::DynamicImage::ImageRgba8(system_decode(path).ok_or_else(|| {
                    "Cloudy can't read that file as a picture. Try a photo, image or GIF.".to_string()
                })?),
            };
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

/// Decode any picture Windows can read (WIC), as RGBA.
#[cfg(windows)]
fn system_decode(path: &std::path::Path) -> Option<image::RgbaImage> {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::GENERIC_READ;
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_WICPixelFormat32bppRGBA, IWICImagingFactory, WICConvertBitmapSource, WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    // SAFETY: COM objects are reference counted and dropped here; the pixel
    // buffer is sized to stride * height before CopyPixels writes into it.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let factory: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).ok()?;
        let decoder = factory.CreateDecoderFromFilename(&HSTRING::from(path.as_os_str()), None, GENERIC_READ, WICDecodeMetadataCacheOnDemand).ok()?;
        let frame = decoder.GetFrame(0).ok()?;
        let rgba = WICConvertBitmapSource(&GUID_WICPixelFormat32bppRGBA, &frame).ok()?;
        let (mut w, mut h) = (0u32, 0u32);
        rgba.GetSize(&mut w, &mut h).ok()?;
        if w == 0 || h == 0 || w as u64 * h as u64 > MAX_PIXELS {
            return None;
        }
        let mut buf = vec![0u8; w as usize * h as usize * 4];
        rgba.CopyPixels(std::ptr::null(), w * 4, &mut buf).ok()?;
        image::RgbaImage::from_raw(w, h, buf)
    }
}

#[cfg(not(windows))]
fn system_decode(_: &std::path::Path) -> Option<image::RgbaImage> {
    None
}

/// Open the picker; on success store the image and return its file name.
#[tauri::command]
pub async fn dock_pick_start_image(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .set_title("Choose a Start button image or GIF")
        .add_filter(
            "Pictures and GIFs",
            &["png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "ico", "tif", "tiff", "tga", "heic", "heif", "avif", "jxr", "wdp", "dng"],
        )
        .add_filter("All files", &["*"])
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
// Async: a screen read or image decode must not hold up the UI thread.
#[tauri::command(async)]
pub fn dock_start_image(app: AppHandle) -> Result<Response, String> {
    read(&app, &crate::settings::get(&app, "dock.startImage")).map(Response::new)
}

/// The stored picture with this file name.
pub fn read(app: &AppHandle, name: &str) -> Result<Vec<u8>, String> {
    if name.is_empty() || name.contains(['/', '\\', ':']) || name.contains("..") {
        return Err("No start image.".into());
    }
    std::fs::read(folder(app)?.join(name)).map_err(|_| "The start image is missing.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("cloudy-start-{}-{name}", std::process::id()))
    }

    #[test]
    fn type_comes_from_content_not_name() {
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\n...."), "still");
        assert_eq!(sniff(b"\xFF\xD8\xFF\xE0...."), "still");
        assert_eq!(sniff(b"GIF89a......"), "gif");
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBPVP8 "), "webp");
        assert_eq!(sniff(b"\0\0\0\x18ftypheic"), "system");
    }

    #[test]
    fn a_jpeg_named_png_is_accepted_and_shrunk() {
        let path = temp("photo.png");
        let img = image::RgbImage::from_fn(1200, 400, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 90]));
        img.save_with_format(&path, image::ImageFormat::Jpeg).unwrap();
        let kind = validate(&path).unwrap();
        assert_eq!(kind, "still");
        let (bytes, ext) = optimise(&path, kind).unwrap();
        assert_eq!(ext, "png");
        let out = image::load_from_memory(&bytes).unwrap();
        assert!(out.width() <= 1200 && out.height() >= BOX_H, "covers the slot: {}x{}", out.width(), out.height());
        let _ = std::fs::remove_file(path);
    }

    #[cfg(windows)]
    #[test]
    fn windows_decoder_reads_pictures() {
        let path = temp("wic.png");
        image::RgbaImage::from_pixel(40, 20, image::Rgba([10, 200, 30, 255])).save(&path).unwrap();
        let img = system_decode(&path).expect("WIC decodes a PNG");
        assert_eq!((img.width(), img.height()), (40, 20));
        assert_eq!(img.get_pixel(3, 3).0, [10, 200, 30, 255]);
        assert!(system_decode(&std::env::temp_dir()).is_none(), "a folder is not a picture");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn fit_covers_the_slot_and_never_upscales() {
        assert_eq!(fit(2000, 2000), (520, 520));
        assert_eq!(fit(4000, 400), (960, 96));
        assert_eq!(fit(100, 50), (100, 50));
    }
}
