//! Overlay windows (pet, island): placement and pixel-accurate click-through.
//! Each window stays transparent to the mouse except inside the hitboxes its
//! UI reports in window-relative CSS pixels.

use std::collections::HashMap;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, Runtime, WebviewWindow};

pub const PET_LABEL: &str = "pet";

/// Hitbox in CSS pixels relative to the window's top-left corner.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Hitbox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Interactive regions per overlay window (pet body, open cards, island shape).
#[derive(Default)]
pub struct OverlayState {
    pub hitboxes: Mutex<HashMap<String, Vec<Hitbox>>>,
}

/// Overlay windows that are click-through outside their hitboxes.
pub const OVERLAYS: [&str; 2] = [PET_LABEL, "island"];

/// Fixed overlays plus one dock window per monitor and the floating player.
fn is_overlay(label: &str) -> bool {
    OVERLAYS.contains(&label) || crate::dock::is_dock_label(label) || label == "miniplayer"
}

/// Cursor position relative to an overlay window, in CSS pixels.
#[derive(Clone, Serialize)]
struct CursorEvent {
    x: f64,
    y: f64,
    inside: bool,
}

#[tauri::command]
pub fn set_hitboxes(window: tauri::Window, state: tauri::State<'_, OverlayState>, hitboxes: Vec<Hitbox>) {
    if let Ok(mut guard) = state.hitboxes.lock() {
        guard.insert(window.label().to_owned(), hitboxes.into_iter().take(16).collect());
    }
}

/// Place the pet just above the taskbar, near the right edge of the primary monitor.
pub fn place_on_taskbar<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<()> {
    let Some(monitor) = window.primary_monitor()? else {
        return Ok(());
    };
    let area = monitor.work_area();
    let size = window.outer_size()?;
    let scale = monitor.scale_factor();
    let margin = (24.0 * scale) as i32;
    let mut floor = area.position.y + area.size.height as i32;
    // Third-party docks float over the work area without reserving space.
    // Perch on top of the highest always-on-top bar hugging the bottom edge.
    let mon_bottom = monitor.position().y + monitor.size().height as i32;
    // Docks often include an invisible magnify area above the bar, so never
    // lift more than ~120 px above the screen edge.
    let band = monitor.size().height as i32 / 2;
    let max_lift = (120.0 * scale) as i32;
    if let Some(dock_top) = bottom_dock_top(monitor.position().x, mon_bottom, monitor.size().width as i32, band) {
        floor = floor.min(dock_top.max(mon_bottom - max_lift));
    } else if area.size.height >= monitor.size().height {
        // Auto-hidden taskbar: keep clear of where it pops up.
        floor -= (56.0 * scale) as i32;
    }
    let x = area.position.x + area.size.width as i32 - size.width as i32 - margin;
    let y = floor - size.height as i32;
    window.set_position(PhysicalPosition::new(x, y))?;
    Ok(())
}

/// Poll the cursor and flip click-through per overlay window when it enters
/// or leaves that window's hitboxes. Also forwards cursor movement so pets
/// can follow it even while their window ignores mouse events.
pub fn spawn_click_through_loop<R: Runtime>(app: AppHandle<R>) {
    thread::spawn(move || {
        let mut ignoring: HashMap<String, bool> = HashMap::new();
        let mut last_cursor: HashMap<String, (f64, f64)> = HashMap::new();
        let mut was_down = false;
        loop {
            thread::sleep(Duration::from_millis(16));
            let Some(cursor) = cursor_position(&app) else { continue };
            // A fresh mouse press anywhere: docks close menus when it's outside them.
            let down = mouse_down();
            let press = down && !was_down;
            was_down = down;
            for (label, window) in app.webview_windows() {
                if !is_overlay(&label) || !window.is_visible().unwrap_or(false) {
                    continue;
                }
                let (Ok(origin), Ok(scale)) = (window.outer_position(), window.scale_factor()) else {
                    continue;
                };
                let rel_x = (cursor.0 - origin.x as f64) / scale;
                let rel_y = (cursor.1 - origin.y as f64) / scale;

                let inside = app
                    .state::<OverlayState>()
                    .hitboxes
                    .lock()
                    .map(|all| {
                        all.get(&label).is_some_and(|boxes| {
                            boxes.iter().any(|h| {
                                rel_x >= h.x && rel_x <= h.x + h.width && rel_y >= h.y && rel_y <= h.y + h.height
                            })
                        })
                    })
                    .unwrap_or(false);

                if ignoring.get(&label) != Some(&!inside) && window.set_ignore_cursor_events(!inside).is_ok() {
                    ignoring.insert(label.clone(), !inside);
                }

                if press && (crate::dock::is_dock_label(&label) || label == "miniplayer") {
                    let _ = app.emit_to(EventTarget::webview_window(&label), "overlay://press", CursorEvent { x: rel_x, y: rel_y, inside });
                }

                // Docks only care about the cursor near them; don't wake every
                // monitor's dock for movement on the other side of the desk.
                if crate::dock::is_dock_label(&label) {
                    let near = window
                        .outer_size()
                        .map(|s| rel_x >= -40.0 && rel_y >= -40.0 && rel_x <= s.width as f64 / scale + 40.0 && rel_y <= s.height as f64 / scale + 40.0)
                        .unwrap_or(true);
                    let was_near = last_cursor.get(&label).is_some_and(|p| p.0 != f64::MAX);
                    if !near {
                        if was_near {
                            last_cursor.insert(label.clone(), (f64::MAX, f64::MAX));
                            let _ = app.emit_to(EventTarget::webview_window(&label), "overlay://cursor", CursorEvent { x: -9999.0, y: -9999.0, inside: false });
                        }
                        continue;
                    }
                }

                let last = last_cursor.get(&label).copied().unwrap_or((f64::MAX, f64::MAX));
                if (rel_x - last.0).abs() > 0.5 || (rel_y - last.1).abs() > 0.5 {
                    last_cursor.insert(label.clone(), (rel_x, rel_y));
                    let _ = app.emit_to(
                        EventTarget::webview_window(&label),
                        "overlay://cursor",
                        CursorEvent { x: rel_x, y: rel_y, inside },
                    );
                }
            }
            // Forget windows that were closed (monitor unplugged, dock off).
            ignoring.retain(|l, _| app.get_webview_window(l).is_some());
            last_cursor.retain(|l, _| app.get_webview_window(l).is_some());
        }
    });
}

/// Whether the left or right mouse button is held.
#[cfg(windows)]
fn mouse_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    // SAFETY: reads global key state only.
    unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 || (GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16 & 0x8000) != 0 }
}

#[cfg(not(windows))]
fn mouse_down() -> bool {
    false
}

/// Physical cursor position in screen coordinates.
#[cfg(windows)]
fn cursor_position<R: Runtime>(_app: &AppHandle<R>) -> Option<(f64, f64)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut p = POINT::default();
    // SAFETY: GetCursorPos only writes into the provided POINT.
    unsafe { GetCursorPos(&mut p) }.ok()?;
    Some((p.x as f64, p.y as f64))
}

#[cfg(not(windows))]
fn cursor_position<R: Runtime>(app: &AppHandle<R>) -> Option<(f64, f64)> {
    app.cursor_position().ok().map(|p| (p.x, p.y))
}

/// Top edge of the highest visible always-on-top window that spans part of
/// the bottom band of the monitor (a dock or an auto-hide taskbar), if any.
#[cfg(windows)]
fn bottom_dock_top(mon_x: i32, mon_bottom: i32, mon_width: i32, band: i32) -> Option<i32> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible, GWL_EXSTYLE,
        WS_EX_TOPMOST,
    };

    struct Ctx {
        mon_x: i32,
        mon_bottom: i32,
        mon_width: i32,
        band: i32,
        own_pid: u32,
        best: Option<i32>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == ctx.own_pid {
            return BOOL(1);
        }
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TOPMOST.0 == 0 {
            return BOOL(1);
        }
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return BOOL(1);
        }
        let width = r.right - r.left;
        let height = r.bottom - r.top;
        let hugs_bottom = r.bottom >= ctx.mon_bottom - 4 && r.bottom <= ctx.mon_bottom + 4;
        let dock_like = width >= ctx.mon_width / 4 && height > 16 && height <= ctx.band;
        let on_monitor = r.right > ctx.mon_x && r.left < ctx.mon_x + ctx.mon_width;
        if hugs_bottom && dock_like && on_monitor {
            ctx.best = Some(ctx.best.map_or(r.top, |b| b.min(r.top)));
        }
        BOOL(1)
    }

    let mut ctx = Ctx { mon_x, mon_bottom, mon_width, band, own_pid: std::process::id(), best: None };
    // SAFETY: ctx outlives the synchronous EnumWindows call.
    unsafe {
        let _ = EnumWindows(Some(visit), LPARAM(&mut ctx as *mut Ctx as isize));
    }
    ctx.best
}

#[cfg(not(windows))]
fn bottom_dock_top(_: i32, _: i32, _: i32, _: i32) -> Option<i32> {
    None
}
