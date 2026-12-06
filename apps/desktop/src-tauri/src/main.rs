// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `cloudy --taskbar-watchdog <pid> <state>`: restores the taskbar if the
    // main Cloudy process dies while the dock has it hidden.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some(cloudy_lib::dock::taskbar::WATCHDOG_ARG) {
        cloudy_lib::dock::taskbar::run_watchdog(&args[1..]);
        return;
    }
    cloudy_lib::run()
}
