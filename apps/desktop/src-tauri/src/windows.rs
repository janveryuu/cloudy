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
    Spec { label: "welcome", title: "Welcome to Cloudy", size: (560.0, 620.0), min: None, overlay: false, center: true, focus: true },
    Spec { label: "store", title: "Cloudy rewards and store", size: (960.0, 640.0), min: Some((760.0, 520.0)), overlay: false, center: true, focus: true },
    Spec { label: "farm", title: "Cloudy farm", size: (960.0, 640.0), min: Some((760.0, 560.0)), overlay: false, center: true, focus: true },
    Spec { label: "lab", title: "Cloudy pet lab", size: (1180.0, 820.0), min: None, overlay: false, center: true, focus: true },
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
    if spec.overlay || spec.label == "welcome" {
        b = b.transparent(true).decorations(false).shadow(false).resizable(false);
    }
    if spec.overlay {
        b = b.always_on_top(true).skip_taskbar(true);
    }
    b.build().map_err(|e| e.to_string())
}

/// Build if needed, then show and focus.
pub fn show<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<WebviewWindow<R>, String> {
    let w = ensure(app, label)?;
    w.show().map_err(|e| e.to_string())?;
    let _ = w.set_focus();
    Ok(w)
}

/// Close the calling window for good (welcome when finished, etc.).
#[tauri::command]
pub fn window_close_self(window: WebviewWindow) {
    if is_on_demand(window.label()) {
        let _ = window.destroy();
    } else {
        let _ = window.hide();
    }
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
