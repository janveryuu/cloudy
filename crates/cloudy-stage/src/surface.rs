//! A transparent, always-on-top window painted from a bitmap in memory.

use windows::core::{Error, Result, HSTRING};
use windows::Win32::Foundation::{HWND, POINT, RECT, SIZE};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::*;

/// A 32-bit bitmap Direct2D and the window manager can both use.
pub struct Bitmap {
    dc: HDC,
    bitmap: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u8,
    pub w: i32,
    pub h: i32,
}

impl Bitmap {
    pub fn new(w: i32, h: i32) -> Result<Self> {
        let (w, h) = (w.max(1), h.max(1));
        // SAFETY: the bitmap stays selected in its own memory DC until Drop.
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.is_invalid() {
                return Err(Error::from_win32());
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            match CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(bitmap) => {
                    let old = SelectObject(dc, bitmap.into());
                    Ok(Self { dc, bitmap, old, bits: bits.cast(), w, h })
                }
                Err(e) => {
                    let _ = DeleteDC(dc);
                    Err(e)
                }
            }
        }
    }

    pub fn dc(&self) -> HDC {
        self.dc
    }

    /// Premultiplied BGRA rows, top to bottom.
    pub fn pixels(&self) -> Vec<u8> {
        // SAFETY: the section holds exactly w * h * 4 bytes for as long as self lives.
        unsafe {
            let _ = GdiFlush();
            std::slice::from_raw_parts(self.bits, (self.w * self.h * 4) as usize).to_vec()
        }
    }

    /// The same, to draw into: 0xAARRGGBB.
    pub fn pixels_mut(&mut self) -> &mut [u32] {
        // SAFETY: as above; bitmaps are aligned to four bytes, and `self` is borrowed for as long.
        unsafe {
            let _ = GdiFlush();
            std::slice::from_raw_parts_mut(self.bits.cast(), (self.w * self.h) as usize)
        }
    }
}

impl Drop for Bitmap {
    fn drop(&mut self) {
        // SAFETY: created in `new`, released once.
        unsafe {
            SelectObject(self.dc, self.old);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

/// Sends `dirty` (left, top, right, bottom) of the bitmap to a layered window.
pub fn show(hwnd: HWND, bitmap: &Bitmap, dirty: [i32; 4]) -> Result<()> {
    let size = SIZE { cx: bitmap.w, cy: bitmap.h };
    let from = POINT::default();
    let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
    let rc = RECT { left: dirty[0], top: dirty[1], right: dirty[2], bottom: dirty[3] };
    let info = UPDATELAYEREDWINDOWINFO {
        cbSize: size_of::<UPDATELAYEREDWINDOWINFO>() as u32,
        psize: &size,
        hdcSrc: bitmap.dc,
        pptSrc: &from,
        pblend: &blend,
        dwFlags: ULW_ALPHA,
        prcDirty: &rc,
        ..Default::default()
    };
    // SAFETY: every pointer refers to a local that outlives the call.
    unsafe { UpdateLayeredWindowIndirect(hwnd, &info) }.ok()
}

/// What a screen reader calls the window.
pub fn set_name(hwnd: HWND, name: &str) {
    // SAFETY: the string outlives the call.
    unsafe {
        let _ = SetWindowTextW(hwnd, &HSTRING::from(name));
    }
}
