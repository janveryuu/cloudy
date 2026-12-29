//! Requests from the native scenes that may take a moment. Each runs away from
//! the thread that draws; its answer comes back as an `answer://` event.

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Wry};

use crate::dock;
use crate::pet_window::{companion, Companion};

/// `{ id, name, args }`. The answer: `{ id, value }`, or `{ id, error }`.
pub fn ask(app: &AppHandle, request: Value) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let name = request["name"].as_str().unwrap_or_default();
        let answer = match answer(&app, name, &request["args"]).await {
            Ok(value) => json!({ "id": request["id"], "value": value }),
            Err(error) => json!({ "id": request["id"], "error": error }),
        };
        if let Some(h) = crate::native::handle(crate::pet_window::PET_LABEL) {
            h.send("answer://", &answer);
        }
    });
}

fn value(v: impl Serialize) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

/// The dock a scene speaks for.
fn dock_in(app: &AppHandle, args: &Value) -> Result<Companion<Wry>, String> {
    args["n"].as_u64().and_then(|n| companion(app, &format!("dock-{n}"))).ok_or_else(|| "That dock is gone.".into())
}

/// Only what the scenes need; the same commands the pages call.
async fn answer(app: &AppHandle, name: &str, args: &Value) -> Result<Value, String> {
    let text = |key: &str| args[key].as_str().unwrap_or_default().to_owned();
    match name {
        "media_state" => value(crate::media::media_state(app.state())),
        "focus_state" => value(crate::focus::focus_state(app.state())),
        "gamemode_state" => value(crate::gamemode::gamemode_state()),
        "permission_list" => value(crate::agents::permissions::permission_list(app.state())),
        "island_sense_now" => value(crate::island_sense::island_sense_now(app.clone())),
        "weather_get" => value(crate::weather::weather_get(app.clone(), None).await),
        "lyrics_get" => value(crate::lyrics::lyrics_get(app.clone(), text("title"), text("artist"), text("album"), args["durationMs"].as_f64().unwrap_or(0.0).max(0.0) as u32).await),
        "sensors_watch" => value(crate::sensors::sensors_watch(text("id"), args["on"].as_bool().unwrap_or(false))),
        "dock_icon" => value(dock::apps::dock_icon(text("key")).await),
        "shelf_thumbnail" => value(crate::shelf::shelf_thumbnail(text("path"), args["size"].as_i64().unwrap_or(96) as i32).await),
        "shelf_open" => value(crate::shelf::shelf_open(app.clone(), text("path"))?),
        "shelf_reveal" => value(crate::shelf::shelf_reveal(app.clone(), text("path"))?),
        "system_copy_files" => value(crate::system::system_copy_files(serde_json::from_value(args["paths"].clone()).unwrap_or_default())?),
        "system_open_app" => value(crate::system::system_open_app(text("aumid"))?),
        "dock_launch" => value(dock::dock_launch(text("target"))?),
        "dock_open_notifications" => {
            dock::dock_open_notifications();
            Ok(Value::Null)
        }
        "net_wifi" => value(crate::net::net_wifi(false).await),
        "media_command" => value(crate::media::media_command(serde_json::from_value(args["command"].clone()).map_err(|e| e.to_string())?).await?),
        "settings_set" => value(crate::settings::settings_set(app.clone(), text("key"), text("value"))?),
        "dock_app_click" => {
            let icon = serde_json::from_value(args["icon"].clone()).ok();
            value(dock::apps::app_click(&dock_in(app, args)?, app, &text("id"), icon, args["genie"].as_bool().unwrap_or(false))?)
        }
        "dock_warm" => {
            match args["what"].as_str() {
                Some("launcher") => dock::launcher::warm(app)?,
                _ => dock::popover::warm(app)?,
            }
            Ok(Value::Null)
        }
        "dock_menu_open" => {
            let at = (args["x"].as_f64().unwrap_or(f64::NAN), args["y"].as_f64().unwrap_or(f64::NAN));
            value(dock::popover::open_menu(app, &dock_in(app, args)?, text("kind"), at, args["appId"].as_str().map(str::to_owned))?)
        }
        "dock_toggle_launcher" => value(dock::launcher::toggle(app, Some(&dock_in(app, args)?), args["x"].as_f64().zip(args["y"].as_f64()))?),
        "dock_pins_reorder" => value(dock::apps::dock_pins_reorder(app.clone(), serde_json::from_value(args["order"].clone()).unwrap_or_default())?),
        "dock_player_detach" => value(dock::player::dock_player_detach(app.clone(), args["grabX"].as_f64().unwrap_or(0.0), args["grabY"].as_f64().unwrap_or(0.0)).await?),
        "dock_volume" => value(dock::dock_volume(app.clone(), args["delta"].as_f64().map(|d| d as f32), None, args["toggleMute"].as_bool()).await?),
        "dock_show_desktop" => {
            dock::apps::dock_show_desktop();
            Ok(Value::Null)
        }
        _ => Err(format!("unknown request {name}")),
    }
}
