//! Auto-update from GitHub Releases, signed with a minisign key.
//! Off unless the build sets CLOUDY_UPDATER_PUBKEY and CLOUDY_REPO.
//! Microsoft Store builds (CLOUDY_MSIX=1) never self-update.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

const PUBKEY: Option<&str> = option_env!("CLOUDY_UPDATER_PUBKEY");
const REPO: Option<&str> = option_env!("CLOUDY_REPO");
const MSIX: Option<&str> = option_env!("CLOUDY_MSIX");
const CHECK_EVERY: Duration = Duration::from_secs(24 * 3600);

#[derive(Default)]
pub struct UpdateState(Mutex<Option<Available>>);

#[derive(Clone, Serialize)]
pub struct Available {
    version: String,
    notes: Option<String>,
}

fn config() -> Option<(&'static str, String)> {
    if MSIX.is_some_and(|m| m == "1") {
        return None;
    }
    let key = PUBKEY.filter(|k| !k.is_empty())?;
    let repo = REPO.filter(|r| !r.is_empty())?;
    Some((key, format!("https://github.com/{repo}/releases/latest/download/latest.json")))
}

pub fn plugin<R: Runtime>() -> Option<tauri::plugin::TauriPlugin<R, tauri_plugin_updater::Config>> {
    let (key, _) = config()?;
    Some(tauri_plugin_updater::Builder::new().pubkey(key).build())
}

fn updater<R: Runtime>(app: &AppHandle<R>) -> Result<tauri_plugin_updater::Updater, String> {
    use tauri_plugin_updater::UpdaterExt;
    let (_, endpoint) = config().ok_or("Updates come from the Microsoft Store for this copy.")?;
    let url = endpoint.parse().map_err(|_| "Bad update address.".to_string())?;
    app.updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())
}

/// Quietly check at start-up and once a day; tell the UI if there's something new.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    if config().is_none() || cfg!(debug_assertions) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio_sleep(Duration::from_secs(60)).await;
        loop {
            if let Ok(u) = updater(&app) {
                match u.check().await {
                    Ok(Some(update)) => {
                        let a = Available { version: update.version.clone(), notes: update.body.clone() };
                        if let Some(s) = app.try_state::<UpdateState>() {
                            if let Ok(mut g) = s.0.lock() {
                                *g = Some(a.clone());
                            }
                        }
                        let _ = app.emit("update://available", a);
                    }
                    Ok(None) => {}
                    Err(e) => log::info!("update check: {e}"),
                }
            }
            tokio_sleep(CHECK_EVERY).await;
        }
    });
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

#[tauri::command(async)]
pub fn update_available(state: tauri::State<'_, UpdateState>) -> Option<Available> {
    state.0.lock().ok().and_then(|g| g.clone())
}

/// Download, verify the signature, install and restart. Asked for by the user.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let u = updater(&app)?;
    let update = u
        .check()
        .await
        .map_err(|_| "Couldn't check for updates. Try again later.".to_string())?
        .ok_or("You're on the latest version.")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|_| "The update didn't install. Your current version still works; try again later.".to_string())?;
    app.restart();
}
