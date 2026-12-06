//! Detachable music player. Drag the music pill off the dock and it becomes
//! a small floating player you can put anywhere; drop it back on the dock to
//! re-attach it. The core moves the window while the button is held, so the
//! hand-off from the dock to the floating window never stutters.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, Wry};

pub const LABEL: &str = "miniplayer";
/// Window size in CSS px: a 300×64 card plus room for its shadow.
const W: f64 = 324.0;
const H: f64 = 92.0;
/// Card offset inside the window (CSS px).
const CARD_X: f64 = 12.0;
const CARD_Y: f64 = 12.0;

static DRAGGING: AtomicBool = AtomicBool::new(false);

fn ensure(app: &AppHandle<Wry>) -> Result<tauri::WebviewWindow, String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    let w = super::dock_webview(app, LABEL, WebviewUrl::App("index.html?window=miniplayer".into()))
        .title("Cloudy player")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .focusable(false)
        .visible(false)
        .inner_size(W, H)
        .build()
        .map_err(|e| e.to_string())?;
    super::apply_capture_policy(&w);
    Ok(w)
}

fn scale_at(app: &AppHandle<Wry>, x: f64, y: f64) -> f64 {
    app.monitor_from_point(x, y).ok().flatten().map(|m| m.scale_factor()).unwrap_or(1.0)
}

/// Keep at least most of the card on some screen.
fn clamp_on_screen(app: &AppHandle<Wry>, x: i32, y: i32, scale: f64) -> (i32, i32) {
    let (w, h) = ((W * scale) as i32, (H * scale) as i32);
    let mons = app.available_monitors().unwrap_or_default();
    let centre = (x + w / 2, y + h / 2);
    let inside = mons.iter().any(|m| {
        let (mx, my) = (m.position().x, m.position().y);
        centre.0 >= mx && centre.0 < mx + m.size().width as i32 && centre.1 >= my && centre.1 < my + m.size().height as i32
    });
    if inside {
        return (x, y);
    }
    match app.primary_monitor().ok().flatten() {
        Some(m) => {
            let a = m.work_area();
            (
                x.clamp(a.position.x, a.position.x + a.size.width as i32 - w),
                y.clamp(a.position.y, a.position.y + a.size.height as i32 - h),
            )
        }
        None => (x, y),
    }
}

/// Is this screen point over a dock bar (the reserved strip at the bottom of a dock's monitor)?
fn over_dock(app: &AppHandle<Wry>, x: f64, y: f64) -> bool {
    app.webview_windows().into_iter().filter(|(l, _)| super::is_dock_label(l)).any(|(_, d)| {
        match (d.outer_position(), d.outer_size(), d.scale_factor()) {
            (Ok(p), Ok(s), Ok(sc)) => {
                let bottom = (p.y + s.height as i32) as f64;
                let top = bottom - super::RESERVE_CSS * sc - 24.0 * sc;
                x >= p.x as f64 && x < (p.x + s.width as i32) as f64 && y >= top && y <= bottom
            }
            _ => false,
        }
    })
}

/// Follow the cursor until the button is released, then dock or park.
fn follow(app: AppHandle<Wry>, w: tauri::WebviewWindow, grab: (f64, f64)) {
    if DRAGGING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut last = (i32::MIN, i32::MIN);
        let mut over = false;
        // A drag that began elsewhere may still be "held" for a frame or two.
        while super::apps::button_held() || started.elapsed() < Duration::from_millis(60) {
            if let Some((cx, cy)) = super::apps::cursor() {
                let pos = ((cx - grab.0).round() as i32, (cy - grab.1).round() as i32);
                if pos != last {
                    last = pos;
                    super::apps::move_window_async(&w, pos.0, pos.1);
                }
                let now_over = over_dock(&app, cx, cy);
                if now_over != over {
                    over = now_over;
                    let _ = app.emit_to(LABEL, "miniplayer://over-dock", over);
                }
            }
            std::thread::sleep(Duration::from_millis(4));
        }
        DRAGGING.store(false, Ordering::SeqCst);
        if over {
            redock(&app);
        } else if let Ok(p) = w.outer_position() {
            let scale = w.scale_factor().unwrap_or(1.0);
            let (x, y) = clamp_on_screen(&app, p.x, p.y, scale);
            if (x, y) != (p.x, p.y) {
                let _ = w.set_position(PhysicalPosition::new(x, y));
            }
            let _ = crate::settings::set_value(&app, "dock.playerPos", &format!("{x},{y}"));
            let _ = app.emit_to(LABEL, "miniplayer://over-dock", false);
        }
    });
}

/// Put the player back into the dock.
pub fn redock(app: &AppHandle<Wry>) {
    let _ = crate::settings::set_value(app, "dock.playerDetached", "0");
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = app.emit_to(LABEL, "miniplayer://leave", ());
        // Let the card shrink away before the window goes.
        let w = w.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(160));
            let _ = w.hide();
        });
    }
}

/// The pill was dragged off the dock: float it under the cursor.
/// `grab_x/grab_y`: where inside the pill the pointer is (CSS px).
#[tauri::command]
pub async fn dock_player_detach(app: AppHandle, grab_x: f64, grab_y: f64) -> Result<(), String> {
    let (cx, cy) = super::apps::cursor().ok_or("No cursor.")?;
    let w = ensure(&app)?;
    let scale = scale_at(&app, cx, cy);
    let grab = ((grab_x + CARD_X) * scale, (grab_y + CARD_Y) * scale);
    let _ = w.set_position(PhysicalPosition::new((cx - grab.0) as i32, (cy - grab.1) as i32));
    crate::settings::set_value(&app, "dock.playerDetached", "1")?;
    let _ = app.emit_to(LABEL, "miniplayer://enter", ());
    let _ = w.show();
    follow(app, w, grab);
    Ok(())
}

/// Pointer pressed on the floating card: move it with the cursor.
#[tauri::command]
pub async fn miniplayer_drag_start(app: AppHandle) -> Result<(), String> {
    let w = app.get_webview_window(LABEL).ok_or("No player.")?;
    let (cx, cy) = super::apps::cursor().ok_or("No cursor.")?;
    let p = w.outer_position().map_err(|e| e.to_string())?;
    follow(app, w, (cx - p.x as f64, cy - p.y as f64));
    Ok(())
}

#[tauri::command]
pub async fn miniplayer_redock(app: AppHandle) {
    redock(&app);
}

/// Media appeared or went away while detached: show or hide the window.
#[tauri::command]
pub async fn miniplayer_set_visible(app: AppHandle, visible: bool) {
    if let Some(w) = app.get_webview_window(LABEL) {
        if DRAGGING.load(Ordering::SeqCst) {
            return;
        }
        let _ = if visible { w.show() } else { w.hide() };
    }
}

/// Startup / dock enabled: bring back a detached player where it was left.
pub fn restore(app: &AppHandle<Wry>) {
    if crate::settings::get(app, "dock.playerDetached") != "1" {
        return;
    }
    let Ok(w) = ensure(app) else { return };
    let pos = crate::settings::get(app, "dock.playerPos");
    let parsed: Vec<i32> = pos.split(',').filter_map(|n| n.trim().parse().ok()).collect();
    let (x, y) = match parsed.as_slice() {
        [x, y] => (*x, *y),
        _ => match app.primary_monitor().ok().flatten() {
            Some(m) => {
                let s = m.scale_factor();
                let a = m.work_area();
                (a.position.x + a.size.width as i32 - ((W + 24.0) * s) as i32, a.position.y + ((24.0) * s) as i32)
            }
            None => (100, 100),
        },
    };
    let scale = scale_at(app, x as f64, y as f64);
    let (x, y) = clamp_on_screen(app, x, y, scale);
    let _ = w.set_position(PhysicalPosition::new(x, y));
    // The window shows itself once it knows something is playing.
}

pub fn close(app: &AppHandle<Wry>) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}
