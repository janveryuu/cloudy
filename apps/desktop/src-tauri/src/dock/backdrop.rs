//! Live backdrop for the Liquid Glass dock: grabs the screen strip behind the
//! dock window (live wallpapers, windows, anything) so the shader can refract
//! it. The dock window is excluded from capture while glass is on, so it never
//! sees itself. Captured at half resolution: the glass blurs it anyway, and it
//! keeps the readback tiny.

use tauri::ipc::Response;

/// Downscale factor for the captured strip.
const STEP: i32 = 2;

/// Capture what's behind `window`. Body: width u32 LE, height u32 LE, then RGBA rows.
// Async: a screen read or image decode must not hold up the UI thread.
#[tauri::command(async)]
pub fn dock_backdrop(window: tauri::WebviewWindow) -> Result<Response, String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    platform::capture(hwnd).map(Response::new).ok_or_else(|| "Couldn't read the screen.".into())
}

/// Glass is off: go back to the user's own capture choice for the dock.
#[tauri::command]
pub fn dock_backdrop_stop(window: tauri::WebviewWindow) {
    super::apply_capture_policy(&window);
}

/// BGRA (top-down) → header + RGBA, opaque.
fn pack(bgra: &[u8], w: u32, h: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + bgra.len());
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    for px in bgra.chunks_exact(4) {
        out.extend_from_slice(&[px[2], px[1], px[0], 255]);
    }
    out
}

#[cfg(windows)]
pub use platform::part;

#[cfg(windows)]
mod platform {
    use super::{pack, STEP};
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, COLORONCOLOR, DIB_RGB_COLORS, HGDIOBJ, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowRect, IsWindowVisible, SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE};

    pub fn capture(hwnd: isize) -> Option<Vec<u8>> {
        let h = HWND(hwnd as *mut _);
        // SAFETY: a plain query. Native visibility can change before the webview
        // receives its visibility event: an empty frame means wait, not failure.
        if !unsafe { IsWindowVisible(h) }.as_bool() {
            return Some(Vec::new());
        }
        let mut r = RECT::default();
        // SAFETY: fills the RECT.
        unsafe { GetWindowRect(h, &mut r) }.ok()?;
        let (w, h, bgra) = part(hwnd, [0, 0, r.right - r.left, r.bottom - r.top], STEP)?;
        Some(pack(&bgra, w, h))
    }

    /// What is behind part of a window (left, top, width, height in its pixels),
    /// `step` times smaller. BGRA rows, top to bottom.
    pub fn part(hwnd: isize, at: [i32; 4], step: i32) -> Option<(u32, u32, Vec<u8>)> {
        // SAFETY: GDI objects are created and released in this scope; the DIB
        // bits are only read while the bitmap is alive.
        unsafe {
            let h = HWND(hwnd as *mut _);
            if !IsWindowVisible(h).as_bool() {
                return None;
            }
            // Idempotent; without it the capture would contain the dock itself.
            SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE).ok()?;
            let mut r = RECT::default();
            GetWindowRect(h, &mut r).ok()?;
            let (left, top, sw, sh) = (r.left + at[0], r.top + at[1], at[2], at[3]);
            if sw <= 0 || sh <= 0 || sw > 16384 || sh > 4096 {
                return None;
            }
            let (w, hgt) = ((sw / step).max(1), (sh / step).max(1));
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -hgt,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            let mut out = None;
            if let Ok(bmp) = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
                let old = SelectObject(dc, HGDIOBJ(bmp.0));
                SetStretchBltMode(dc, COLORONCOLOR);
                if StretchBlt(dc, 0, 0, w, hgt, Some(screen), left, top, sw, sh, SRCCOPY).as_bool() && !bits.is_null() {
                    let src = std::slice::from_raw_parts(bits as *const u8, (w * hgt * 4) as usize);
                    out = Some((w as u32, hgt as u32, src.to_vec()));
                }
                SelectObject(dc, old);
                let _ = DeleteObject(HGDIOBJ(bmp.0));
            }
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
            out
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn capture(_: isize) -> Option<Vec<u8>> {
        None
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn pack_swaps_to_rgba_with_header() {
        let out = super::pack(&[1, 2, 3, 0, 4, 5, 6, 9], 2, 1);
        assert_eq!(&out[..8], &[2, 0, 0, 0, 1, 0, 0, 0]);
        assert_eq!(&out[8..], &[3, 2, 1, 255, 6, 5, 4, 255]);
    }
}
