//! Requests from the native scenes that may take a moment. Each runs away from
//! the thread that draws; its answer comes back as an `answer://` event.

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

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
        "dock_icon" => value(crate::dock::apps::dock_icon(text("key")).await),
        "shelf_thumbnail" => value(crate::shelf::shelf_thumbnail(text("path"), args["size"].as_i64().unwrap_or(96) as i32).await),
        "shelf_open" => value(crate::shelf::shelf_open(app.clone(), text("path"))?),
        "shelf_reveal" => value(crate::shelf::shelf_reveal(app.clone(), text("path"))?),
        "system_copy_files" => value(crate::system::system_copy_files(serde_json::from_value(args["paths"].clone()).unwrap_or_default())?),
        "system_open_app" => value(crate::system::system_open_app(text("aumid"))?),
        "dock_launch" => value(crate::dock::dock_launch(text("target"))?),
        "dock_open_notifications" => {
            crate::dock::dock_open_notifications();
            Ok(Value::Null)
        }
        _ => Err(format!("unknown request {name}")),
    }
}
