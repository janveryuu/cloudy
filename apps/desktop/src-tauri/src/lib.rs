mod account;
mod activity;
mod agents;
mod backup;
mod boot;
mod farm;
mod focus;
mod game;
mod island;
mod island_drop;
mod island_hud;
mod island_sense;
mod shelf;
mod media;
mod mixer;
mod clipboard;
mod companions;
mod diagnostics;
pub mod dock;
mod notes;
mod reminders;
mod settings;
mod shop;
mod store;
mod updates;
mod windows;
mod pet_window;
mod pet_cards;
#[cfg(windows)]
mod native;
#[cfg(windows)]
mod native_ask;
#[cfg(windows)]
mod native_glass;
mod sensors;
mod net;
mod audio_out;
mod system;
mod island_popups;
mod island_panel;
mod handoff;
mod lyrics;
mod weather;
mod helper;
mod gamemode;

use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager,
};

use pet_window::OverlayState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default().plugin(diagnostics::log_plugin());
    if let Some(updater) = updates::plugin() {
        builder = builder.plugin(updater);
    }
    builder
        // Opening Cloudy again brings up Cloudy Home of the running Cloudy.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let app = app.clone();
            std::thread::spawn(move || {
                let _ = companions::open(&app, None);
            });
        }))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(account::AccountState::default())
        .manage(updates::UpdateState::default())
        .manage(OverlayState::default())
        .manage(boot::Boot::default())
        .invoke_handler(tauri::generate_handler![
            boot::boot_ready,
            boot::boot_state,
            pet_window::set_hitboxes,
            pet_window::pet_drag_start,
            pet_window::pet_position_import,
            pet_cards::pet_cards_state,
            pet_cards::pet_cards_closed,
            agents::agents_snapshot,
            agents::permissions::permission_list,
            agents::permissions::permission_decide,
            agents::installer::hooks_status,
            agents::installer::hooks_install,
            agents::installer::hooks_uninstall,
            agents::installer::hooks_test,
            windows::home_set_glass,
            focus::focus_state,
            focus::focus_command,
            island::island_set_mode,
            island::island_drag,
            island::island_backdrop_stop,
            island::island_mode_import,
            island_panel::island_panel_request,
            island_panel::island_panel_ready,
            island_panel::island_panel_closed,
            island_sense::island_sense_now,
            shelf::shelf_check,
            shelf::shelf_open,
            shelf::shelf_reveal,
            shelf::shelf_drag_out,
            island_drop::island_drop_arm,
            island::open_window,
            island::app_quit,
            island::menu_open,
            island::pet_hide,
            reminders::cutin_take,
            windows::window_close_self,
            windows::menu_set_glass,
            media::media_state,
            media::media_command,
            mixer::mixer_state,
            mixer::mixer_set,
            sensors::sensors_watch,
            net::net_wifi,
            net::net_wifi_connect,
            net::net_wifi_disconnect,
            audio_out::audio_outputs,
            audio_out::audio_output_set,
            system::system_state,
            system::system_keep_awake,
            system::system_set_dark,
            system::system_set_airplane,
            system::system_open_app,
            system::system_copy_files,
            island_popups::island_devices,
            shelf::shelf_thumbnail,
            shelf::shelf_info,
            shelf::shelf_zip,
            shelf::shelf_share,
            handoff::storage_handoff_put,
            handoff::storage_handoff_take,
            lyrics::lyrics_get,
            weather::weather_get,
            weather::weather_search,
            weather::weather_set_place,
            weather::weather_locate,
            helper::helper_status,
            helper::helper_install,
            helper::helper_remove,
            gamemode::gamemode_state,
            clipboard::clipboard_list,
            clipboard::clipboard_copy,
            clipboard::clipboard_delete,
            clipboard::clipboard_pin,
            clipboard::clipboard_clear,
            clipboard::clipboard_set_paused,
            clipboard::clipboard_paused,
            notes::notes_list,
            notes::notes_save,
            notes::notes_delete,
            reminders::reminders_get,
            reminders::reminders_set,
            reminders::reminder_respond,
            reminders::reminder_preview,
            reminders::cutin_done,
            game::game_state,
            game::game_claim,
            game::game_event,
            shop::shop_state,
            shop::shop_buy,
            shop::shop_equip,
            settings::settings_get,
            settings::settings_set,
            farm::farm_state,
            farm::farm_plant,
            farm::farm_water,
            farm::farm_harvest,
            farm::farm_sell,
            backup::backup_export,
            backup::backup_pick,
            backup::backup_restore,
            backup::backup_folder,
            backup::data_reset_progress,
            backup::data_delete_all,
            account::account_status,
            account::account_sign_in,
            account::account_sync,
            account::account_resolve,
            account::account_sign_out,
            account::account_delete,
            diagnostics::diagnostics_report,
            diagnostics::diagnostics_take_crash,
            diagnostics::diagnostics_can_file_issue,
            diagnostics::diagnostics_file_issue,
            diagnostics::diagnostics_log,
            updates::update_available,
            updates::update_install,
            companions::home_open,
            companions::home_take_section,
            companions::companions_state,
            companions::companions_launch,
            dock::dock_ready,
            dock::dock_restore_quit,
            dock::dock_launch,
            dock::dock_volume,
            dock::apps::dock_apps,
            dock::apps::dock_app_click,
            dock::apps::dock_window_focus,
            dock::apps::dock_app_action,
            dock::apps::dock_pins_reorder,
            dock::apps::dock_icon,
            dock::apps::dock_show_desktop,
            dock::stats::dock_stats,
            dock::wallpaper::dock_wallpaper,
            dock::backdrop::dock_backdrop,
            dock::apps::dock_pinned_targets,
            dock::apps::dock_pin_toggle,
            dock::apps::dock_pin_pick,
            dock::backdrop::dock_backdrop_stop,
            dock::wallpaper::dock_wallpaper_image,
            dock::start::dock_pick_start_image,
            dock::start::dock_start_image,
            dock::dock_open_notifications,
            dock::launcher::dock_toggle_launcher,
            dock::launcher::dock_start_anchor,
            dock::popover::dock_menu_open,
            dock::popover::dock_menu_fit,
            dock::popover::dock_menu_hide,
            dock::popover::dock_menu_pending,
            dock::launcher::launcher_hide,
            dock::launcher::dock_app_index,
            dock::launcher::dock_user_name,
            dock::player::dock_player_detach,
            dock::player::miniplayer_drag_start,
            dock::player::miniplayer_redock,
            dock::player::miniplayer_set_visible,
            dock::quick::dock_radios,
            dock::brightness::dock_brightness,
            dock::brightness::dock_brightness_set,
            dock::quick::dock_radio_set,
            dock::quick::dock_power,
            dock::genie::power_saver_changed,
            dock::genie::dock_icon_rects,
            dock::tray::dock_tray_icons,
            dock::tray::dock_tray_click
        ])
        // Closing Cloudy Home (however it's closed) brings out the companions.
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Focused(_)) {
                windows::used(window.label());
            }
            if window.label() == companions::HOME_LABEL && matches!(event, tauri::WindowEvent::Destroyed) {
                companions::launch(window.app_handle());
            }
        })
        .setup(|app| {
            diagnostics::install_panic_hook(app.handle());
            log::info!("Cloudy {} starting", env!("CARGO_PKG_VERSION"));
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let conn = store::open(&data_dir.join("cloudy.db"))
                .map_err(|e| Box::<dyn std::error::Error>::from(format!("database: {e}")))?;
            app.manage(store::Store(std::sync::Mutex::new(conn)));
            settings::migrate(app.handle());
            windows::create_startup(app.handle())?;
            windows::release_idle_menus(app.handle().clone());
            pet_window::spawn_click_through_loop(app.handle().clone());
            let counters = activity::start(app.handle().clone());
            app.manage(counters);
            agents::start(app.handle());
            {
                let h = app.handle().clone();
                std::thread::spawn(move || agents::installer::repair(&h));
            }
            focus::start(app.handle());
            media::start(app.handle());
            clipboard::start(app.handle());
            reminders::start(app.handle());
            backup::start(app.handle());
            account::start(app.handle());
            updates::start(app.handle());
            // Shown later, once Cloudy Home is closed or skipped.
            windows::start_companions(app.handle())?;
            island_drop::spawn_watch(app.handle().clone());
            build_tray(app)?;
            dock::setup(app.handle());
            island_sense::start(app.handle().clone());
            helper::init(app.handle());
            sensors::start(app.handle());
            gamemode::start(app.handle().clone());
            island_popups::start(app.handle().clone());
            island_hud::start(app.handle().clone());

            // Start with Windows (release builds only, so dev builds never register).
            #[cfg(not(debug_assertions))]
            {
                use tauri_plugin_autostart::ManagerExt;
                if settings::get(app.handle(), "autostart") == "1" {
                    let _ = app.autolaunch().enable();
                }
            }

            // Splash while everything warms up, then Cloudy Home (first run, or
            // when the user keeps it on) or straight to the companions.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                boot::wait(&handle);
                let onboarded = settings::get(&handle, "onboarded") == "1";
                let crashed = onboarded && diagnostics::has_crash(&handle);
                let home = !onboarded || crashed || settings::get(&handle, "home.onLaunch") == "1";
                let opened = home && companions::open(&handle, crashed.then_some("help")).is_ok();
                if !opened {
                    companions::launch(&handle);
                }
                boot::close(&handle);
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Cloudy")
        .run(|_app, event| match event {
            // Cloudy rests with no page open at all, so the last page closing
            // is not the end. Quitting always names an exit code.
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } => api.prevent_exit(),
            // Whatever ends the process, the Windows taskbar comes back.
            tauri::RunEvent::Exit => dock::shutdown(),
            _ => {}
        });
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let home = MenuItem::with_id(app, "home", "Open Cloudy Home", true, None::<&str>)?;
    let lab = MenuItem::with_id(app, "lab", "Open pet lab", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "Show / hide pet", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Cloudy", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&home, &lab, &toggle, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("Cloudy")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                let _ = island::toggle_menu(tray.app_handle().clone());
            }
        })
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "home" | "lab" => {
                let app = app.clone();
                let section = (event.id.as_ref() == "lab").then_some("lab");
                std::thread::spawn(move || {
                    let _ = companions::open(&app, section);
                });
            }
            "toggle" => {
                if let Some(pet) = pet_window::pet(app) {
                    pet.show(!pet.is_visible());
                }
            }
            "quit" => island::quit(app),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}
