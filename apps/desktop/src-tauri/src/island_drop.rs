//! Files dropped on the island from File Explorer (or any app).
//!
//! wry registers its OLE drop target once, on the webview's child windows that
//! exist when the webview is built. WebView2 later recreates its browser-side
//! windows (a renderer restart, a reload), and the new ones carry no target:
//! Explorer's drop then lands on a window that refuses it. Here the core keeps
//! a target of its own registered on every window inside the island, checking
//! every couple of seconds and whenever a drag heads for the island, and tells
//! the page through `island://drop`.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::island::ISLAND_LABEL;

/// What the page hears: `enter` (with the paths), `leave`, or `drop` (with the paths).
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct DropEvent {
    pub kind: &'static str,
    pub paths: Vec<String>,
}

/// Keep only real, absolute file-system paths, at most 64, without duplicates.
pub fn clean_paths(paths: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for p in paths {
        let p = p.trim().to_owned();
        let absolute = std::path::Path::new(&p).is_absolute();
        if p.is_empty() || !absolute || out.iter().any(|o| o.eq_ignore_ascii_case(&p)) {
            continue;
        }
        out.push(p);
        if out.len() == 64 {
            break;
        }
    }
    out
}

fn emit(app: &AppHandle<Wry>, kind: &'static str, paths: Vec<String>) {
    let _ = app.emit_to(tauri::EventTarget::webview_window(ISLAND_LABEL), "island://drop", DropEvent { kind, paths });
}

/// Make sure every window inside the island takes drops. Cheap when nothing changed.
pub fn arm(app: &AppHandle<Wry>) {
    let Some(w) = app.get_webview_window(ISLAND_LABEL) else { return };
    let Ok(hwnd) = w.hwnd() else { return };
    let hwnd = hwnd.0 as isize;
    let app = app.clone();
    // OLE registration belongs on the window's own (OLE) thread.
    let _ = w.run_on_main_thread(move || platform::arm(&app, hwnd));
}

/// Drops on a window of our own, which has no page inside. Call on the thread that owns it.
#[cfg(windows)]
pub fn arm_own(app: &AppHandle<Wry>, hwnd: isize) {
    platform::arm_own(app, hwnd);
}

/// The page asks for a re-check (on load, and when a drag heads its way).
#[tauri::command(async)]
pub fn island_drop_arm(app: AppHandle) {
    arm(&app);
}

/// Re-check every two seconds for windows WebView2 created since.
pub fn spawn_watch(app: AppHandle<Wry>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(2));
        arm(&app);
    });
}

#[cfg(windows)]
mod platform {
    use std::cell::{Cell, RefCell};
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    use tauri::{AppHandle, Wry};
    use windows::core::{implement, BOOL, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, POINTL};
    use windows::Win32::System::Com::{IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL};
    use windows::Win32::System::Ole::{
        IDropTarget, IDropTarget_Impl, OleInitialize, RegisterDragDrop, ReleaseStgMedium, RevokeDragDrop, CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE,
    };
    use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
    use windows::Win32::UI::Shell::{DragQueryFileW, IShellItemArray, SHCreateShellItemArrayFromDataObject, HDROP, SIGDN_FILESYSPATH};
    use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, GetPropW};

    thread_local! {
        /// Our target, one per process, created on the UI thread.
        static TARGET: RefCell<Option<IDropTarget>> = const { RefCell::new(None) };
    }

    #[implement(IDropTarget)]
    struct Target {
        app: AppHandle<Wry>,
        /// The drag over us carries files.
        valid: Cell<bool>,
    }

    /// Paths in a drop: CF_HDROP, or the shell item array when Explorer can't
    /// build one (paths of 260+ characters).
    unsafe fn paths(data: Option<&IDataObject>) -> Vec<String> {
        let Some(data) = data else { return Vec::new() };
        let fmt = FORMATETC { cfFormat: CF_HDROP.0, ptd: std::ptr::null_mut(), dwAspect: DVASPECT_CONTENT.0, lindex: -1, tymed: TYMED_HGLOBAL.0 as u32 };
        let mut out = Vec::new();
        // SAFETY: the medium is released after reading; buffers are sized by DragQueryFileW.
        unsafe {
            if let Ok(mut medium) = data.GetData(&fmt) {
                let hdrop = HDROP(medium.u.hGlobal.0 as _);
                let n = DragQueryFileW(hdrop, u32::MAX, None);
                for i in 0..n {
                    let len = DragQueryFileW(hdrop, i, None) as usize;
                    let mut buf = vec![0u16; len + 1];
                    DragQueryFileW(hdrop, i, Some(&mut buf));
                    out.push(OsString::from_wide(&buf[..len]).to_string_lossy().into_owned());
                }
                ReleaseStgMedium(&mut medium);
            } else if let Ok(items) = SHCreateShellItemArrayFromDataObject::<_, IShellItemArray>(data) {
                for i in 0..items.GetCount().unwrap_or(0) {
                    let Ok(item) = items.GetItemAt(i) else { continue };
                    let Ok(name) = item.GetDisplayName(SIGDN_FILESYSPATH) else { continue };
                    out.push(name.to_string().unwrap_or_default());
                    windows::Win32::System::Com::CoTaskMemFree(Some(name.0 as _));
                }
            }
        }
        super::clean_paths(out)
    }

    impl IDropTarget_Impl for Target_Impl {
        fn DragEnter(&self, data: windows_core::Ref<'_, IDataObject>, _keys: MODIFIERKEYS_FLAGS, _pt: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
            // SAFETY: OLE hands us a valid data object and effect pointer for the call.
            let found = unsafe { paths(data.as_ref()) };
            self.valid.set(!found.is_empty());
            unsafe { *effect = if found.is_empty() { DROPEFFECT_NONE } else { DROPEFFECT_COPY } };
            if !found.is_empty() {
                super::emit(&self.app, "enter", found);
            }
            Ok(())
        }

        fn DragOver(&self, _keys: MODIFIERKEYS_FLAGS, _pt: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
            // SAFETY: valid for the call.
            unsafe { *effect = if self.valid.get() { DROPEFFECT_COPY } else { DROPEFFECT_NONE } };
            Ok(())
        }

        fn DragLeave(&self) -> windows::core::Result<()> {
            if self.valid.replace(false) {
                super::emit(&self.app, "leave", Vec::new());
            }
            Ok(())
        }

        fn Drop(&self, data: windows_core::Ref<'_, IDataObject>, _keys: MODIFIERKEYS_FLAGS, _pt: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
            let found = if self.valid.replace(false) { unsafe { paths(data.as_ref()) } } else { Vec::new() };
            // Copy: the shelf only remembers where the files are, it never moves them.
            unsafe { *effect = if found.is_empty() { DROPEFFECT_NONE } else { DROPEFFECT_COPY } };
            if found.is_empty() {
                super::emit(&self.app, "leave", Vec::new());
            } else {
                super::emit(&self.app, "drop", found);
            }
            Ok(())
        }
    }

    fn has_target(h: HWND) -> bool {
        // SAFETY: reads a window property by name.
        unsafe { !GetPropW(h, PCWSTR(windows::core::w!("OleDropTargetInterface").as_ptr())).is_invalid() }
    }

    /// This thread's target.
    fn target(app: &AppHandle<Wry>) -> IDropTarget {
        TARGET.with(|t| {
            t.borrow_mut()
                .get_or_insert_with(|| Target { app: app.clone(), valid: Cell::new(false) }.into())
                .clone()
        })
    }

    pub fn arm_own(app: &AppHandle<Wry>, hwnd: isize) {
        // SAFETY: called on the window's own thread, which stays an OLE thread from here on.
        let done = unsafe { OleInitialize(None).and_then(|()| RegisterDragDrop(HWND(hwnd as *mut _), &target(app))) };
        if let Err(e) = done {
            log::warn!("native island takes no drops: {e}");
        }
    }

    /// Register on every descendant of the island's window that lacks a target.
    pub fn arm(app: &AppHandle<Wry>, hwnd: isize) {
        let target = target(app);
        let mut kids: Vec<HWND> = Vec::new();
        unsafe extern "system" fn collect(h: HWND, l: LPARAM) -> BOOL {
            // SAFETY: l points at the Vec below for the duration of EnumChildWindows.
            unsafe { (*(l.0 as *mut Vec<HWND>)).push(h) };
            true.into()
        }
        // SAFETY: the callback only pushes into `kids`, which outlives the call.
        unsafe {
            let _ = EnumChildWindows(Some(HWND(hwnd as *mut _)), Some(collect), LPARAM(&mut kids as *mut _ as isize));
        }
        for h in kids.into_iter().filter(|h| !has_target(*h)) {
            // SAFETY: RegisterDragDrop on this OLE thread; a stale registration is revoked first.
            unsafe {
                let _ = RevokeDragDrop(h);
                let _ = RegisterDragDrop(h, &target);
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn arm(_: &tauri::AppHandle<tauri::Wry>, _: isize) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_real_absolute_paths_once() {
        let got = clean_paths(vec![
            r"C:\Users\me\a.png".into(),
            r"c:\users\me\A.PNG".into(),
            "relative.txt".into(),
            "   ".into(),
            r"  D:\b.zip ".into(),
        ]);
        #[cfg(windows)]
        assert_eq!(got, vec![r"C:\Users\me\a.png".to_owned(), r"D:\b.zip".to_owned()]);
        #[cfg(not(windows))]
        assert!(got.is_empty());
    }

    #[test]
    fn caps_a_huge_drop() {
        let many: Vec<String> = (0..200).map(|i| format!(r"C:\f\{i}.txt")).collect();
        #[cfg(windows)]
        assert_eq!(clean_paths(many).len(), 64);
        #[cfg(not(windows))]
        let _ = many;
    }
}
