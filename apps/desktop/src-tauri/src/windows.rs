//! On-demand windows. Only the pet and the island live all the time; every
//! other window is built when needed and destroyed when done, so idle Cloudy
//! runs two web views instead of nine.

use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Must match `additionalBrowserArgs` in tauri.conf.json: every window shares
/// one WebView2 environment, and mismatched flags make window creation fail.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-background-networking --disable-component-update --disable-sync --no-pings --renderer-process-limit=2 --disable-gpu";

struct Spec {
    label: &'static str,
    title: &'static str,
    size: (f64, f64),
    min: Option<(f64, f64)>,
    /// Transparent, undecorated, always-on-top overlay.
    overlay: bool,
    center: bool,
    focus: bool,
}

const SPECS: &[Spec] = &[
    Spec { label: "menu", title: "Cloudy menu", size: (320.0, 500.0), min: None, overlay: true, center: false, focus: true },
    Spec { label: "cutin", title: "Cloudy reminder", size: (1280.0, 720.0), min: None, overlay: true, center: false, focus: false },
    Spec { label: "home", title: "Cloudy", size: (1240.0, 800.0), min: Some((960.0, 640.0)), overlay: false, center: true, focus: true },
];

pub fn is_on_demand(label: &str) -> bool {
    SPECS.iter().any(|s| s.label == label)
}

/// The window if it exists, otherwise build it (hidden). Safe from any thread
/// except inside a synchronous command, so commands that call this are async.
pub fn ensure<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<WebviewWindow<R>, String> {
    if let Some(w) = app.get_webview_window(label) {
        return Ok(w);
    }
    let spec = SPECS.iter().find(|s| s.label == label).ok_or("unknown window")?;
    let url = WebviewUrl::App(format!("index.html?window={label}").into());
    let mut b = WebviewWindowBuilder::new(app, spec.label, url)
        .title(spec.title)
        .inner_size(spec.size.0, spec.size.1)
        .visible(false)
        .additional_browser_args(BROWSER_ARGS)
        .focused(spec.focus);
    if let Some((w, h)) = spec.min {
        b = b.min_inner_size(w, h);
    }
    if spec.center {
        b = b.center();
    }
    if spec.overlay {
        b = b.transparent(true).decorations(false).shadow(false).resizable(false);
    }
    // Cloudy Home paints its own title bar. It is opaque on purpose: a
    // transparent window costs a full-window alpha blend on every frame in
    // software rendering. Windows 11 draws the rounded corners and shadow.
    let home = spec.label == crate::companions::HOME_LABEL;
    if home {
        let dark = crate::settings::get(app, "home.look") == "dark";
        let bg = if dark { tauri::window::Color(0x22, 0x10, 0x1b, 0xff) } else { tauri::window::Color(0xfd, 0xe6, 0xee, 0xff) };
        b = b.decorations(false).shadow(true).resizable(true).background_color(bg);
    }
    if spec.overlay {
        b = b.always_on_top(true).skip_taskbar(true);
    }
    let w = b.build().map_err(|e| e.to_string())?;
    if home {
        glass::round_corners(&w);
    }
    Ok(w)
}

/// Build if needed, then show and focus.
pub fn show<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<WebviewWindow<R>, String> {
    let w = ensure(app, label)?;
    w.show().map_err(|e| e.to_string())?;
    let _ = w.set_focus();
    Ok(w)
}

/// Close the calling window for good.
#[tauri::command(async)]
pub fn window_close_self(window: WebviewWindow) {
    if is_on_demand(window.label()) {
        let _ = window.destroy();
    } else {
        let _ = window.hide();
    }
}

/// Real Windows Acrylic behind the pet menu for the glass themes. Returns
/// whether the effect is on, so the menu can fall back to its painted aurora
/// on Windows versions without Acrylic. Only the menu window may ask.
#[tauri::command]
pub async fn menu_set_glass<R: Runtime>(window: WebviewWindow<R>, on: bool, dark: bool) -> bool {
    if window.label() != "menu" {
        return false;
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let w = window.clone();
    // DWM calls belong on the thread that owns the window.
    if window
        .run_on_main_thread(move || {
            let _ = tx.send(glass::apply(&w, on, dark));
        })
        .is_err()
    {
        return false;
    }
    rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false)
}

#[cfg(windows)]
mod glass {
    use tauri::{Runtime, WebviewWindow};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DEFAULT,
        DWMWCP_ROUND, DWM_WINDOW_CORNER_PREFERENCE,
    };

    fn hwnd<R: Runtime>(w: &WebviewWindow<R>) -> Option<HWND> {
        w.hwnd().ok().map(|h| HWND(h.0 as _))
    }

    /// Acrylic on: Windows draws the blur, rounded corners and shadow, and
    /// tints the blur light or dark. Off: back to a plain transparent window
    /// that paints its own card. Failures are non-fatal (older Windows).
    pub fn apply<R: Runtime>(w: &WebviewWindow<R>, on: bool, dark: bool) -> bool {
        let Some(h) = hwnd(w) else { return false };
        if !on {
            let _ = window_vibrancy::clear_acrylic(w);
            let _ = w.set_shadow(false);
            set_corners(h, DWMWCP_DEFAULT);
            return false;
        }
        // The acrylic tint follows the window's dark-mode flag on Windows 11.
        // Set on the window only: the web view keeps following Windows, so
        // the Auto theme still sees the real system light/dark.
        let flag: u32 = dark.into();
        // SAFETY: valid HWND owned by this process; pointer/size describe a u32.
        let _ = unsafe {
            DwmSetWindowAttribute(h, DWMWA_USE_IMMERSIVE_DARK_MODE, (&flag as *const u32).cast(), size_of::<u32>() as u32)
        };
        if window_vibrancy::apply_acrylic(w, None).is_err() {
            let _ = w.set_shadow(false);
            return false;
        }
        // Undecorated windows need the DWM frame for the shadow and rounding.
        let _ = w.set_shadow(true);
        set_corners(h, DWMWCP_ROUND);
        true
    }

    /// Native rounded corners for an undecorated window (Windows 11; no-op on 10).
    pub fn round_corners<R: Runtime>(w: &WebviewWindow<R>) {
        if let Some(h) = hwnd(w) {
            set_corners(h, DWMWCP_ROUND);
        }
    }

    fn set_corners(h: HWND, pref: DWM_WINDOW_CORNER_PREFERENCE) {
        // SAFETY: as above; Windows 10 ignores this attribute and returns an error.
        let _ = unsafe {
            DwmSetWindowAttribute(
                h,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                (&pref as *const DWM_WINDOW_CORNER_PREFERENCE).cast(),
                size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32,
            )
        };
    }
}

#[cfg(not(windows))]
mod glass {
    pub fn apply<R: tauri::Runtime>(_: &tauri::WebviewWindow<R>, _on: bool, _dark: bool) -> bool {
        false
    }

    pub fn round_corners<R: tauri::Runtime>(_: &tauri::WebviewWindow<R>) {}
}

#[cfg(test)]
mod tests {
    #[test]
    fn browser_args_match_config() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for w in conf["app"]["windows"].as_array().unwrap() {
            assert_eq!(w["additionalBrowserArgs"].as_str(), Some(super::BROWSER_ARGS), "{}", w["label"]);
        }
    }
}
