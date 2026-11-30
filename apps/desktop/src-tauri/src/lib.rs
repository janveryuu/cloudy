mod activity;
mod agents;
mod focus;
mod island;
mod media;
mod mixer;
mod pet_window;

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager,
};

use pet_window::{OverlayState, PET_LABEL};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(OverlayState::default())
        .invoke_handler(tauri::generate_handler![
            pet_window::set_hitboxes,
            agents::agents_snapshot,
            agents::installer::hooks_status,
            agents::installer::hooks_install,
            agents::installer::hooks_uninstall,
            focus::focus_state,
            focus::focus_command,
            island::island_set_mode,
            island::open_window,
            island::app_quit,
            media::media_state,
            media::media_command,
            mixer::mixer_state,
            mixer::mixer_set
        ])
        .setup(|app| {
            if let Some(pet) = app.get_webview_window(PET_LABEL) {
                pet_window::place_on_taskbar(&pet)?;
                pet.show()?;
            }
            pet_window::spawn_click_through_loop(app.handle().clone());
            let counters = activity::start(app.handle().clone());
            app.manage(counters);
            agents::start(app.handle());
            focus::start(app.handle());
            media::start(app.handle());
            if let Some(island) = app.get_webview_window(island::ISLAND_LABEL) {
                island::place_notch(&island)?;
                island.show()?;
            }
            build_tray(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Cloudy");
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let lab = MenuItem::with_id(app, "lab", "Open pet lab", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "Hide pet", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Cloudy", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&lab, &toggle, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("Cloudy")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "lab" => {
                if let Some(w) = app.get_webview_window("lab") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "toggle" => {
                if let Some(w) = app.get_webview_window(PET_LABEL) {
                    let visible = w.is_visible().unwrap_or(true);
                    let _ = if visible { w.hide() } else { w.show() };
                    let _ = toggle.set_text(if visible { "Show pet" } else { "Hide pet" });
                }
            }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}
