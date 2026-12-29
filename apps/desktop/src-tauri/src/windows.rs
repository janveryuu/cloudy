//! Startup and on-demand windows share the existing accelerated island/dock
//! profile. Only the upgrade splash may use the legacy profile, once.

use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Must match `additionalBrowserArgs` in tauri.conf.json: every window shares
/// one WebView2 environment, and mismatched flags make window creation fail.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-background-networking --disable-component-update --disable-sync --no-pings --renderer-process-limit=2";

pub fn shared_profile<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<std::path::PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("EBWebView-dock"))
}

pub fn create_startup(app: &AppHandle) -> tauri::Result<()> {
    let profile = shared_profile(app)?;
    let legacy = app.path().app_local_data_dir()?.join("EBWebView/Default/Local Storage").exists()
        && crate::settings::get(app, "migrated.sharedProfile") != "1";
    for spec in &app.config().app.windows {
        if spec.create || spec.label == crate::pet_window::PET_LABEL {
            continue;
        }
        let mut config = spec.clone();
        let migrate = legacy && spec.label == "splash";
        if migrate {
            config.url = WebviewUrl::App("index.html?window=splash&legacy=1".into());
        }
        let mut builder = WebviewWindowBuilder::from_config(app, &config)?;
        if !migrate {
            builder = builder.data_directory(profile.clone());
        }
        builder.build()?;
    }
    Ok(())
}

/// Brings up the pet and the island, hidden: without a browser, unless the
/// setting says otherwise or they can't start. Call once everything they ask
/// about (agents, music, the focus timer) is ready.
pub fn start_companions(app: &AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    if crate::settings::get(app, "perf.native") == "1" {
        match crate::native::start(app) {
            Ok(()) => return Ok(()),
            Err(e) => log::error!("native: {e}; using pages"),
        }
    }
    open_pet_page(app, false);
    crate::island::open_page(app)
}

/// The pet drawn by a page. Also takes over from a native pet that stopped working.
pub fn open_pet_page(app: &AppHandle, visible: bool) {
    let Some(config) = app.config().app.windows.iter().find(|w| w.label == crate::pet_window::PET_LABEL) else { return };
    let made = shared_profile(app).and_then(|p| WebviewWindowBuilder::from_config(app, config)?.data_directory(p).build());
    match made {
        Ok(w) => {
            let _ = crate::pet_window::place(app);
            if visible {
                let _ = w.show();
            }
        }
        Err(e) => log::error!("pet page: {e}"),
    }
}

/// When a page was last shown, hidden or asked for ahead of time.
static USED: std::sync::Mutex<Vec<(String, std::time::Instant)>> = std::sync::Mutex::new(Vec::new());

/// Starts the wait before a hidden page is released anew.
pub fn used(label: &str) {
    let mut all = USED.lock().unwrap_or_else(|e| e.into_inner());
    all.retain(|(l, _)| l != label);
    all.push((label.to_owned(), std::time::Instant::now()));
}

fn unused_for(label: &str) -> Option<std::time::Duration> {
    USED.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|(l, _)| l == label).map(|(_, at)| at.elapsed())
}

/// Keep recent menus for fast repeat clicks, but never keep an unused
/// renderer alive for the rest of the day. Home and editors are excluded.
pub fn release_idle_menus(app: AppHandle) {
    use std::time::{Duration, Instant};
    std::thread::spawn(move || {
        let mut hidden_since = std::collections::HashMap::new();
        loop {
            std::thread::sleep(Duration::from_secs(10));
            for label in ["menu", crate::island_panel::releasable(), crate::pet_cards::LABEL, crate::dock::popover::LABEL, crate::dock::launcher::LABEL] {
                let hidden = app.get_webview_window(label).is_some_and(|w| matches!(w.is_visible(), Ok(false)));
                if !hidden {
                    hidden_since.remove(label);
                    continue;
                }
                // A menu opened and closed between two looks counts as used too.
                let hidden = hidden_since.entry(label).or_insert_with(Instant::now).elapsed();
                if unused_for(label).map_or(hidden, |u| u.min(hidden)) < Duration::from_secs(30) {
                    continue;
                }
                hidden_since.remove(label);
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if let Some(w) = handle.get_webview_window(label) {
                        if matches!(w.is_visible(), Ok(false)) {
                            let _ = w.destroy();
                        }
                    }
                });
            }
        }
    });
}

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
    Spec { label: "menu", title: "Cloudy menu", size: (320.0, 600.0), min: None, overlay: true, center: false, focus: true },
    Spec { label: "petcards", title: "Cloudy cards", size: (660.0, 250.0), min: None, overlay: true, center: false, focus: false },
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
    let home = spec.label == crate::companions::HOME_LABEL;
    let mut b = WebviewWindowBuilder::new(app, spec.label, url)
        .title(spec.title)
        .inner_size(spec.size.0, spec.size.1)
        .visible(false)
        .data_directory(shared_profile(app).map_err(|e| e.to_string())?)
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
    // Cloudy Home paints its own title bar over real Windows Acrylic (see
    // `home_set_glass`). Transparent so the blur shows through; Windows 11
    // draws the rounded corners and shadow.
    if home {
        b = b.decorations(false).shadow(true).resizable(true).transparent(true);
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
/// on Windows versions without Acrylic. Only the pet menu and the dock's
/// menus may ask.
#[tauri::command]
pub async fn menu_set_glass<R: Runtime>(window: WebviewWindow<R>, on: bool, dark: bool) -> bool {
    if !matches!(window.label(), "menu" | "launcher" | "dockmenu") {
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

/// Real Acrylic behind Cloudy Home. Returns false (and the page falls back to
/// its painted glass) when Windows transparency effects are off, on Battery
/// saver, or on Windows versions without Acrylic.
#[tauri::command]
pub async fn home_set_glass<R: Runtime>(window: WebviewWindow<R>, dark: bool) -> bool {
    if window.label() != crate::companions::HOME_LABEL {
        return false;
    }
    let on = glass::transparency_allowed();
    let (tx, rx) = std::sync::mpsc::channel();
    let w = window.clone();
    if window
        .run_on_main_thread(move || {
            let _ = tx.send(glass::apply(&w, on, dark));
        })
        .is_err()
    {
        return false;
    }
    let ok = rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false);
    // apply(off) drops the shadow; Home always keeps its frame.
    let _ = window.set_shadow(true);
    glass::round_corners(&window);
    ok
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

    /// Windows "Transparency effects" on and not on Battery saver.
    pub fn transparency_allowed() -> bool {
        use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
        use windows::core::w;
        use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
        let mut v: u32 = 1;
        let mut len = size_of::<u32>() as u32;
        // SAFETY: out-pointer/size describe a u32; missing value leaves v = 1.
        let _ = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
                w!("EnableTransparency"),
                RRF_RT_REG_DWORD,
                None,
                Some((&mut v as *mut u32).cast()),
                Some(&mut len),
            )
        };
        let enabled = v != 0;
        let mut ps = SYSTEM_POWER_STATUS::default();
        // SAFETY: plain out-struct.
        let saver = unsafe { GetSystemPowerStatus(&mut ps) }.is_ok() && ps.SystemStatusFlag == 1;
        enabled && !saver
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

    pub fn transparency_allowed() -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn browser_args_match_config() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for w in conf["app"]["windows"].as_array().unwrap() {
            assert_eq!(w["create"], false, "startup must set the profile before building");
            assert_eq!(w["additionalBrowserArgs"].as_str(), Some(super::BROWSER_ARGS), "{}", w["label"]);
        }
    }
}
