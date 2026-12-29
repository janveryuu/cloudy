//! The pet, the resting island and the docks without a browser. One thread owns
//! their windows, the scene scripts and the painter (crates/cloudy-stage);
//! everything else reaches it through `Handle`. If it can't start, or keeps
//! failing, pages take over.

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use cloudy_stage::script::{Host, Stage, Surface};
use cloudy_stage::{sound, surface};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Listener, Manager};
use windows::core::w;
use windows::Win32::Foundation::*;
use windows::Win32::Globalization::{GetDateFormatEx, GetLocaleInfoEx, DATE_LONGDATE, DATE_SHORTDATE, ENUM_DATE_FORMATS_FLAGS, LOCALE_SNAME, LOCALE_SSHORTTIME};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::*;
use windows::Win32::System::Time::{GetDynamicTimeZoneInformation, DYNAMIC_TIME_ZONE_INFORMATION};
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture};
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::dock::appbar;
use crate::island::{IslandMode, ISLAND_SIZE, REST_LABEL};
use crate::pet_window::{companion, Hitbox, OverlayState, PET_LABEL};

struct Spec {
    label: &'static str,
    /// In scene units, the same as the page's window.
    size: (f64, f64),
    /// Put before the names of events about this window alone.
    prefix: &'static str,
}

/// In the order of the surface numbers scenes use (1: SURFACE in src/native/pet.ts, 2: in island.ts).
const WINDOWS: [Spec; 2] = [Spec { label: PET_LABEL, size: (660.0, 250.0), prefix: "" }, Spec { label: REST_LABEL, size: ISLAND_SIZE, prefix: "rest:" }];
const PET: usize = 0;
const ISLAND: usize = 1;
/// The dock on monitor `n` is window `DOCK + n` (surfaces in src/native/dock.ts).
const DOCK: usize = 2;
/// More monitors than this get no dock drawn here.
const MOST_DOCKS: usize = 16;
const BUNDLE: &str = "native/stage.js";

/// App events the scenes listen to, whichever window they were meant for.
const EVENTS: [&str; 35] = [
    "agent://snapshot",
    "settings://changed",
    "shop://state",
    "game://levelup",
    "reminder://due",
    "reminder://expired",
    "input://activity",
    "petcards://answer",
    "pet://reload",
    "island://privacy",
    "island://power",
    "island://hud",
    "island://download",
    "island://toast",
    "island://device",
    "island://wifi",
    "island://screenshot",
    "island://open",
    "island://drop",
    "media://state",
    "focus://state",
    "gamemode://state",
    "gamemode://hotkey",
    "weather://updated",
    "sensors://snapshot",
    "permission://changed",
    "panel://failed",
    "panel://ready",
    "panel://closed",
    "dock://apps",
    "dock://stats",
    "dock://menu",
    "dock://launcher",
    "dock://peek",
    "dock://wallpaper",
];

fn label_of(which: usize) -> String {
    match WINDOWS.get(which) {
        Some(w) => w.label.to_owned(),
        None => format!("dock-{}", which - DOCK),
    }
}

fn prefix_of(which: usize) -> String {
    match WINDOWS.get(which) {
        Some(w) => w.prefix.to_owned(),
        None => format!("dock-{}:", which - DOCK),
    }
}

/// What other threads ask of the one that draws.
enum Mail {
    Event(String, String),
    /// Bring the dock of monitor `n` to this part of the screen, opening it if need be.
    OpenDock(usize, appbar::Rect, mpsc::Sender<Result<(), String>>),
    CloseDock(usize, mpsc::Sender<()>),
}

/// Reaches one window of the drawing thread from any other thread.
pub struct Handle {
    pub hwnd: isize,
    pub label: String,
    prefix: String,
    mail: mpsc::Sender<Mail>,
    wake: isize,
}

impl Handle {
    pub fn send(&self, event: &str, payload: &impl serde::Serialize) {
        if let Ok(json) = serde_json::to_string(payload) {
            self.send_json(event, json);
        }
    }

    /// An event about this window alone.
    pub fn send_own(&self, event: &str, payload: &impl serde::Serialize) {
        self.send(&format!("{}{event}", self.prefix), payload);
    }

    fn send_json(&self, event: &str, json: String) {
        self.post(Mail::Event(event.to_owned(), json));
    }

    fn post(&self, mail: Mail) {
        if self.mail.send(mail).is_ok() {
            // SAFETY: the event handle lives as long as the process.
            let _ = unsafe { SetEvent(HANDLE(self.wake as _)) };
        }
    }

    pub fn show(&self, on: bool) {
        // SAFETY: posts to the owning thread; a dead handle is refused.
        let _ = unsafe { ShowWindowAsync(HWND(self.hwnd as _), if on { SW_SHOWNOACTIVATE } else { SW_HIDE }) };
    }
}

static HANDLES: Mutex<Vec<Arc<Handle>>> = Mutex::new(Vec::new());

fn handles() -> std::sync::MutexGuard<'static, Vec<Arc<Handle>>> {
    HANDLES.lock().unwrap_or_else(|e| e.into_inner())
}

/// The native window with this label, while it runs.
pub fn handle(label: &str) -> Option<Arc<Handle>> {
    handles().iter().find(|h| h.label == label).cloned()
}

/// This window is a dock drawn here.
pub fn is_dock(hwnd: isize) -> bool {
    handles().iter().any(|h| h.hwnd == hwnd && crate::dock::is_dock_label(&h.label))
}

pub fn labels() -> Vec<String> {
    handles().iter().map(|h| h.label.clone()).collect()
}

/// How long the drawing thread may take to open or close a dock.
const PATIENCE: Duration = Duration::from_secs(4);

/// Brings the dock of monitor `n` to `at` (pixels). Never call this from the
/// drawing thread. Err: the caller opens a page instead.
pub fn open_dock(n: usize, at: appbar::Rect) -> Result<Arc<Handle>, String> {
    let any = handle(PET_LABEL).ok_or("native drawing is off")?;
    if n >= MOST_DOCKS {
        return Err("too many docks".into());
    }
    let (reply, answer) = mpsc::channel();
    any.post(Mail::OpenDock(n, at, reply));
    answer.recv_timeout(PATIENCE).map_err(|_| "the dock took too long to open".to_string())??;
    handle(&label_of(DOCK + n)).ok_or_else(|| "the dock went away".into())
}

/// Closes a native dock and waits until its window is gone.
pub fn close_dock(label: &str) {
    let (Some(any), Some(n)) = (handle(PET_LABEL), label.strip_prefix("dock-").and_then(|n| n.parse().ok())) else { return };
    let (reply, answer) = mpsc::channel();
    any.post(Mail::CloseDock(n, reply));
    let _ = answer.recv_timeout(PATIENCE);
}

/// Starts the native pet and island. Err: the caller opens pages instead.
pub fn start(app: &AppHandle) -> Result<(), String> {
    let (ready, started) = mpsc::channel();
    let a = app.clone();
    std::thread::Builder::new()
        .name("cloudy-native".into())
        .spawn(move || run(a, ready))
        .map_err(|e| e.to_string())?;
    let made = started.recv_timeout(Duration::from_secs(8)).map_err(|_| "took too long to start".to_string())??;
    let any = made[PET].clone();
    for name in EVENTS {
        let h = any.clone();
        app.listen_any(name, move |e| h.send_json(name, e.payload().to_owned()));
    }
    Ok(())
}

/// Things a request changes on the drawing thread, once the script returned.
enum Job {
    /// What the mouse can grab in a window.
    Under(usize, Hitbox),
    /// What a screen reader calls a window.
    Name(usize, String),
    /// Quick drawing for a while: a shape is moving under the user's cursor.
    Hurry(Duration),
}

struct App {
    app: AppHandle,
    jobs: Rc<RefCell<Vec<Job>>>,
}

impl Host for App {
    fn asset(&mut self, path: &str) -> Option<Vec<u8>> {
        // The user's own picture for the Start button.
        if let Some(name) = path.strip_prefix("@start-image/") {
            return crate::dock::start::read(&self.app, name).ok();
        }
        self.app.asset_resolver().get_for_scheme(path.trim_start_matches('/').to_owned(), false).map(|a| a.bytes)
    }

    fn log(&mut self, message: &str) {
        log::warn!("native: {message}");
    }

    fn live(&mut self, name: &str) -> Option<(u32, u32, Vec<u8>)> {
        crate::native_glass::take(name)
    }

    fn invoke(&mut self, name: &str, args: &str) -> String {
        let args: Value = serde_json::from_str(args).unwrap_or_default();
        let app = &self.app;
        let answer = match name {
            "settings_get" => Some(Value::Object(crate::settings::settings_get(app.clone()))),
            "shop_state" => crate::shop::shop_state(app.state()).ok().and_then(|s| serde_json::to_value(s).ok()),
            "agents_snapshot" => serde_json::to_value(crate::agents::agents_snapshot(app.state())).ok(),
            "machine" => Some(machine()),
            "island_mode" => serde_json::to_value(crate::island::saved_mode(app)).ok(),
            "set_hitboxes" => {
                self.grabbable(PET, args);
                None
            }
            "island_shape" => {
                self.grabbable(ISLAND, args);
                None
            }
            "pet_label" | "island_label" => {
                let of = if name == "pet_label" { PET } else { ISLAND };
                self.jobs.borrow_mut().extend(args["label"].as_str().map(|s| Job::Name(of, s.to_owned())));
                None
            }
            "hurry" => {
                self.jobs.borrow_mut().push(Job::Hurry(Duration::from_millis(args["ms"].as_u64().unwrap_or(0).min(2000))));
                None
            }
            "today" => Some(today()),
            "dock_apps" => serde_json::to_value(crate::dock::apps::dock_apps()).ok(),
            "dock_stats" => serde_json::to_value(crate::dock::stats::dock_stats()).ok(),
            "dock_hitboxes" => {
                if let (Some(n), Ok(boxes)) = (dock_of(&args), serde_json::from_value::<Vec<Hitbox>>(args["boxes"].clone())) {
                    if let Ok(mut all) = app.state::<OverlayState>().hitboxes.lock() {
                        all.insert(label_of(DOCK + n), boxes);
                    }
                }
                None
            }
            // It has something to show now.
            "dock_ready" => {
                if let Some(h) = dock_of(&args).and_then(|n| handle(&label_of(DOCK + n))) {
                    if crate::dock::enabled() {
                        h.show(true);
                    }
                    crate::boot::mark(app, &h.label);
                }
                None
            }
            "dock_anchor" => {
                if let (Some(n), Some(x), Some(y)) = (dock_of(&args), args["x"].as_f64(), args["y"].as_f64()) {
                    crate::dock::launcher::start_at(&label_of(DOCK + n), x, y);
                }
                None
            }
            "dock_icon_rects" => {
                if let (Some(h), Ok(rects)) = (dock_of(&args).and_then(|n| handle(&label_of(DOCK + n))), serde_json::from_value(args["rects"].clone())) {
                    crate::dock::genie::set_icon_rects(&crate::pet_window::Companion::<tauri::Wry>::Native(h), rects);
                }
                None
            }
            "dock_label" => {
                self.jobs.borrow_mut().extend(dock_of(&args).zip(args["label"].as_str()).map(|(n, s)| Job::Name(DOCK + n, s.to_owned())));
                None
            }
            "cursor_sizing" => {
                SIZING.set(args["on"].as_bool().unwrap_or(false));
                None
            }
            "open_island_page" => {
                let _ = app.emit_to(crate::island::ISLAND_LABEL, "island://open", json!({ "page": args["page"] }));
                None
            }
            "cursor_hand" => {
                HAND.set(args["on"].as_bool().unwrap_or(false));
                None
            }
            // Anything that may take a moment: the answer comes as an event.
            "ask" => {
                crate::native_ask::ask(app, args);
                None
            }
            "panel_warm" => {
                crate::island_panel::warm(app);
                None
            }
            "panel_open" => {
                crate::island_panel::open(app, args);
                None
            }
            "panel_cancel" => {
                crate::island_panel::cancel(app);
                None
            }
            "panel_swap" => {
                crate::island_panel::swap(app);
                None
            }
            "glass" => {
                if let Some(h) = handle(&dock_of(&args).map_or(REST_LABEL.to_owned(), |n| label_of(DOCK + n))) {
                    crate::native_glass::look(h, args);
                }
                None
            }
            "island_drag" => {
                let a = app.clone();
                std::thread::spawn(move || {
                    let Some(w) = companion(&a, REST_LABEL) else { return };
                    let mode = serde_json::from_value(args["mode"].clone()).unwrap_or(IslandMode::Notch);
                    let to = crate::island::drag(&a, &w, mode).unwrap_or(mode);
                    w.send("island://drag-end", to);
                });
                None
            }
            // The thread that owns OLE runs the drag until the drop.
            "drag_out" => {
                let paths = serde_json::from_value(args["paths"].clone()).unwrap_or_default();
                if let Some(h) = handle(REST_LABEL) {
                    if let Err(e) = crate::shelf::drag_out(app, h.hwnd, paths) {
                        log::warn!("drag out: {e}");
                    }
                }
                None
            }
            "power_saver_changed" => {
                crate::dock::genie::set_power_saver(args["active"].as_bool().unwrap_or(false));
                None
            }
            "sound" => {
                sound::play(args["name"].as_str().unwrap_or_default());
                None
            }
            "pet_cards" => {
                crate::pet_cards::set(app, args);
                None
            }
            "pet_drag_start" => {
                crate::pet_window::drag(app);
                None
            }
            // Opens windows or writes to disk: never on the thread that draws.
            "menu_open" => {
                let a = app.clone();
                std::thread::spawn(move || crate::island::show_menu(a));
                None
            }
            "game_event" => {
                let a = app.clone();
                std::thread::spawn(move || crate::game::game_event(a, args["kind"].as_str().unwrap_or_default().to_owned()));
                None
            }
            _ => {
                log::warn!("scenes asked for unknown \"{name}\"");
                None
            }
        };
        answer.map(|v| v.to_string()).unwrap_or_default()
    }
}

impl App {
    fn grabbable(&self, window: usize, boxes: Value) {
        let Ok(boxes) = serde_json::from_value::<Vec<Hitbox>>(boxes) else { return };
        self.jobs.borrow_mut().extend(boxes.first().map(|b| Job::Under(window, *b)));
        if let Ok(mut all) = self.app.state::<OverlayState>().hitboxes.lock() {
            all.insert(WINDOWS[window].label.to_owned(), boxes);
        }
    }
}

/// Which dock a scene talks about.
fn dock_of(args: &Value) -> Option<usize> {
    args["n"].as_u64().map(|n| n as usize).filter(|n| *n < MOST_DOCKS)
}

/// Today's date the way this user writes it, short and in full.
fn today() -> Value {
    let date = |how: ENUM_DATE_FORMATS_FLAGS| {
        let mut buf = [0u16; 128];
        // SAFETY: the buffer's length is passed along with it; no date means today.
        let n = unsafe { GetDateFormatEx(windows::core::PCWSTR::null(), how, None, windows::core::PCWSTR::null(), Some(&mut buf), windows::core::PCWSTR::null()) };
        String::from_utf16_lossy(&buf[..(n.max(1) - 1) as usize])
    };
    json!({ "short": date(DATE_SHORTDATE), "long": date(DATE_LONGDATE) })
}

/// What the frame budget depends on, and how this user likes to read the time.
fn machine() -> Value {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut power = SYSTEM_POWER_STATUS::default();
    let mut memory = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    let mut motion = windows::core::BOOL(1);
    // SAFETY: plain out-structs of the right size.
    unsafe {
        let _ = GetSystemPowerStatus(&mut power);
        let _ = GlobalMemoryStatusEx(&mut memory);
        let _ = SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some((&mut motion as *mut windows::core::BOOL).cast()), Default::default());
    }
    json!({
        "battery": power.ACLineStatus == 0,
        "cores": std::thread::available_parallelism().map_or(8, |n| n.get()),
        "memory": (memory.ullTotalPhys as f64 / (1u64 << 30) as f64).ceil(),
        "reducedMotion": !motion.as_bool(),
        "dark": dark(),
        "clock": user_locale(LOCALE_SSHORTTIME),
        "locale": user_locale(LOCALE_SNAME),
        "usZone": us_zone(),
    })
}

/// Apps are set to dark in Windows.
fn dark() -> bool {
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    let (mut light, mut len) = (1u32, 4u32);
    // SAFETY: out-pointer and size describe a u32; a missing value leaves it at 1.
    let _ = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&mut light as *mut u32).cast()),
            Some(&mut len),
        )
    };
    light == 0
}

/// The user's own regional choice, such as "h:mm tt".
fn user_locale(what: u32) -> String {
    let mut buf = [0u16; 85];
    // SAFETY: the buffer's length is passed along with it.
    let n = unsafe { GetLocaleInfoEx(windows::core::PCWSTR::null(), what, Some(&mut buf)) };
    String::from_utf16_lossy(&buf[..(n.max(1) - 1) as usize])
}

/// The PC keeps American time: only there does "Auto" mean Fahrenheit.
fn us_zone() -> bool {
    let mut z = DYNAMIC_TIME_ZONE_INFORMATION::default();
    // SAFETY: plain out-struct.
    unsafe { GetDynamicTimeZoneInformation(&mut z) };
    let name = String::from_utf16_lossy(&z.TimeZoneKeyName);
    let name = name.trim_end_matches('\0');
    let name = name.strip_prefix("US ").unwrap_or(name);
    ["Eastern", "Central", "Mountain", "Pacific", "Alaskan", "Hawaiian", "Aleutian"].iter().any(|z| name == format!("{z} Standard Time"))
}

thread_local! {
    /// What the window procedures noticed, for the loop to pass on.
    static NOTICED: RefCell<Vec<(usize, &'static str, Value)>> = const { RefCell::new(Vec::new()) };
    /// The island shows something to press right under the cursor.
    static HAND: Cell<bool> = const { Cell::new(false) };
    /// A dock shows its stretch handle right under the cursor.
    static SIZING: Cell<bool> = const { Cell::new(false) };
}

/// The cursor in scene units, relative to the screen, and in the window.
fn pointer(hwnd: HWND) -> Value {
    let (mut p, mut r) = (POINT::default(), RECT::default());
    // SAFETY: plain queries on our own window.
    unsafe {
        let _ = GetCursorPos(&mut p);
        let _ = GetWindowRect(hwnd, &mut r);
    }
    let scale = scale_of(hwnd);
    json!({ "x": p.x as f64 / scale, "y": p.y as f64 / scale, "inX": (p.x - r.left) as f64 / scale, "inY": (p.y - r.top) as f64 / scale })
}

extern "system" fn procedure(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: standard window procedure; every call concerns our own window.
    unsafe {
        let which = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as usize;
        let dock = which >= DOCK;
        let notice = |event, payload| NOTICED.with(|n| n.borrow_mut().push((which, event, payload)));
        match msg {
            WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
            WM_SETCURSOR => {
                if let Ok(c) = LoadCursorW(None, match which {
                    PET => IDC_HAND,
                    ISLAND if HAND.get() => IDC_HAND,
                    ISLAND => IDC_ARROW,
                    _ if SIZING.get() => IDC_SIZEWE,
                    _ => IDC_ARROW,
                }) {
                    SetCursor(Some(c));
                }
                return LRESULT(1);
            }
            WM_LBUTTONDOWN => {
                SetCapture(hwnd);
                notice("pointer://down", pointer(hwnd));
            }
            // The left button is held.
            WM_MOUSEMOVE if w.0 & 1 != 0 => notice("pointer://move", pointer(hwnd)),
            // Only where the cursor is now counts, however many moves came in between.
            WM_MOUSEMOVE if dock => NOTICED.with(|n| {
                let mut all = n.borrow_mut();
                match all.last_mut() {
                    Some((w, "pointer://hover", at)) if *w == which => *at = pointer(hwnd),
                    _ => all.push((which, "pointer://hover", pointer(hwnd))),
                }
            }),
            WM_MBUTTONUP if dock => notice("pointer://middle", pointer(hwnd)),
            WM_LBUTTONUP => {
                // First, or letting go of the mouse would look like losing it.
                notice("pointer://up", pointer(hwnd));
                let _ = ReleaseCapture();
            }
            WM_RBUTTONUP => notice("pointer://menu", pointer(hwnd)),
            WM_CAPTURECHANGED if dock => notice("pointer://cancel", Value::Null),
            WM_MOUSEWHEEL => notice("pointer://wheel", json!((w.0 >> 16) as u16 as i16)),
            // The dock's size follows its monitor (dock/mod.rs), not Windows' suggestion.
            WM_DPICHANGED if dock => {
                crate::dock::on_displays_changed();
                notice("window://state", Value::Null);
                return LRESULT(0);
            }
            WM_DPICHANGED => {
                let r = &*(l.0 as *const RECT);
                let _ = SetWindowPos(hwnd, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
                notice("window://state", Value::Null);
            }
            WM_SHOWWINDOW => notice("window://state", json!(w.0 != 0)),
            WM_DISPLAYCHANGE => notice("display://changed", Value::Null),
            // Battery, animation effects, dark mode, the clock.
            WM_POWERBROADCAST | WM_SETTINGCHANGE | WM_TIMECHANGE => notice("machine://changed", Value::Null),
            // Nothing outside closes Cloudy's companions.
            WM_CLOSE => return LRESULT(0),
            _ => {}
        }
        DefWindowProcW(hwnd, msg, w, l)
    }
}

struct Pane {
    hwnd: HWND,
    scale: f64,
    /// Of its bitmap, in pixels.
    size: (i32, i32),
    visible: bool,
    body: Option<Hitbox>,
}

struct Native {
    app: AppHandle,
    panes: BTreeMap<usize, Pane>,
    stage: Stage,
    jobs: Rc<RefCell<Vec<Job>>>,
    hurry: Instant,
}

fn scale_of(hwnd: HWND) -> f64 {
    // SAFETY: plain query.
    unsafe { GetDpiForWindow(hwnd) }.max(96) as f64 / 96.0
}

impl Pane {
    fn open(which: usize, at: appbar::Rect) -> windows::core::Result<Self> {
        // SAFETY: window creation on the thread that will pump its messages.
        let hwnd = unsafe {
            let module = GetModuleHandleW(None)?;
            let class = w!("CloudyNative");
            RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(procedure), hInstance: module.into(), lpszClassName: class, ..Default::default() });
            let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
            let hwnd = CreateWindowExW(style, class, w!("Cloudy"), WS_POPUP, at.left, at.top, at.right - at.left, at.bottom - at.top, None, None, Some(module.into()), None)?;
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, which as isize);
            hwnd
        };
        Ok(Self { hwnd, scale: 0.0, size: (0, 0), visible: false, body: None })
    }
}

impl Native {
    fn open(app: AppHandle) -> Result<Self, String> {
        // SAFETY: affects this thread's windows only.
        unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        let mut panes = BTreeMap::new();
        for (which, spec) in WINDOWS.iter().enumerate() {
            let at = appbar::Rect { left: 0, top: 0, right: spec.size.0 as i32, bottom: spec.size.1 as i32 };
            panes.insert(which, Pane::open(which, at).map_err(|e| e.to_string())?);
        }
        let jobs = Rc::new(RefCell::new(Vec::new()));
        let mut host = App { app: app.clone(), jobs: jobs.clone() };
        let bundle = host.asset(BUNDLE).ok_or("the scenes are missing from this build")?;
        let font = app
            .asset_resolver()
            .iter()
            .map(|(k, _)| k.to_string())
            .find(|k| k.contains("nunito-latin-wght-normal"))
            .and_then(|k| host.asset(&k));
        let bundle = String::from_utf8(bundle).map_err(|e| e.to_string())?;
        let stage = Stage::new(&bundle, Box::new(host))?;
        if let Some(Err(e)) = font.map(|f| stage.font(&f)) {
            log::warn!("native font: {e}");
        }
        let mut made = Self { app, panes, stage, jobs, hurry: Instant::now() };
        for which in 0..WINDOWS.len() {
            made.fit(which)?;
        }
        made.settle_jobs();
        Ok(made)
    }

    /// Matches a window and its bitmap to the screen's scaling, or a dock's to its window.
    fn fit(&mut self, which: usize) -> Result<(), String> {
        let Some(pane) = self.panes.get_mut(&which) else { return Ok(()) };
        let scale = scale_of(pane.hwnd);
        let size = match WINDOWS.get(which) {
            Some(s) => ((s.size.0 * scale).round() as i32, (s.size.1 * scale).round() as i32),
            None => crate::pet_window::window_size(pane.hwnd.0 as isize).ok_or("the dock's window is gone")?,
        };
        if scale != pane.scale || size != pane.size {
            (pane.scale, pane.size) = (scale, size);
            if which < DOCK {
                // SAFETY: our own window.
                let _ = unsafe { SetWindowPos(pane.hwnd, None, 0, 0, size.0, size.1, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE) };
            }
            self.stage.add_surface(which as u32 + 1, Surface::new(Some(pane.hwnd), size.0, size.1).map_err(|e| e.to_string())?);
            self.catch_clicks(which);
        }
        let (scale, visible) = (self.panes[&which].scale, self.panes[&which].visible);
        if which >= DOCK {
            let state = json!({ "n": which - DOCK, "scale": scale, "visible": visible, "w": size.0 as f64 / scale, "h": size.1 as f64 / scale });
            return self.stage.event("dock://window", &state.to_string());
        }
        self.stage.event(&format!("{}window://state", prefix_of(which)), &json!({ "scale": scale, "visible": visible }).to_string())
    }

    /// Opens the dock of monitor `n`, or moves it.
    fn open_dock(&mut self, n: usize, at: appbar::Rect, mail: &mpsc::Sender<Mail>, wake: HANDLE) -> Result<(), String> {
        let which = DOCK + n;
        match self.panes.get(&which) {
            // SAFETY: our own window.
            Some(p) => unsafe { SetWindowPos(p.hwnd, None, at.left, at.top, at.right - at.left, at.bottom - at.top, SWP_NOZORDER | SWP_NOACTIVATE) }.map_err(|e| e.to_string())?,
            None => {
                let pane = Pane::open(which, at).map_err(|e| e.to_string())?;
                let hwnd = pane.hwnd.0 as isize;
                self.panes.insert(which, pane);
                appbar::subclass(hwnd);
                crate::dock::apply_capture_policy(hwnd);
                handles().push(Arc::new(Handle { hwnd, label: label_of(which), prefix: prefix_of(which), mail: mail.clone(), wake: wake.0 as isize }));
            }
        }
        let fitted = self.fit(which);
        self.settle_jobs();
        fitted
    }

    fn close_dock(&mut self, n: usize) -> Result<(), String> {
        let which = DOCK + n;
        let Some(pane) = self.panes.remove(&which) else { return Ok(()) };
        let label = label_of(which);
        handles().retain(|h| h.label != label);
        if let Ok(mut all) = self.app.state::<OverlayState>().hitboxes.lock() {
            all.remove(&label);
        }
        drop_dock(&pane);
        self.stage.remove_surface(which as u32 + 1);
        self.stage.event("dock://gone", &n.to_string())
    }

    /// A fill too faint to see makes the pet's whole grab area clickable, gaps
    /// between ears included. The island has no gaps.
    fn catch_clicks(&self, which: usize) {
        let Some((b, s)) = self.panes.get(&which).filter(|_| which == PET).and_then(|p| Some((p.body?, p.scale))) else { return };
        let area = [b.x * s, b.y * s, b.width * s, b.height * s].map(|v| v as f32);
        self.stage.surface(which as u32 + 1, |to| to.under = vec![(area, [0.0, 0.0, 0.0, 1.0 / 255.0])]);
    }

    fn settle_jobs(&mut self) {
        let jobs: Vec<Job> = self.jobs.borrow_mut().drain(..).collect();
        for job in jobs {
            match job {
                Job::Under(which, b) => {
                    if let Some(p) = self.panes.get_mut(&which) {
                        p.body = Some(b);
                    }
                    self.catch_clicks(which);
                }
                Job::Name(which, s) => {
                    if let Some(p) = self.panes.get(&which) {
                        surface::set_name(p.hwnd, &s);
                    }
                }
                Job::Hurry(d) => self.hurry = Instant::now() + d,
            }
        }
    }

    /// Back to where the user left the pet, if that is still on a screen.
    fn restore_position(&self) {
        let saved = crate::settings::get(&self.app, "pet.position");
        let Some((x, y)) = saved.split_once(',').and_then(|(x, y)| Some((x.parse::<i32>().ok()?, y.parse::<i32>().ok()?))) else { return };
        let Some(b) = self.panes[&PET].body else { return };
        let on_screen = self.app.available_monitors().unwrap_or_default().iter().any(|m| {
            let s = m.scale_factor();
            let (cx, cy) = (x as f64 + (b.x + b.width / 2.0) * s, y as f64 + (b.y + b.height / 2.0) * s);
            let (l, t) = (m.position().x as f64, m.position().y as f64);
            cx >= l && cy >= t && cx <= l + m.size().width as f64 && cy <= t + m.size().height as f64
        });
        if on_screen {
            // SAFETY: our own window.
            let _ = unsafe { SetWindowPos(self.panes[&PET].hwnd, None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE) };
        }
    }

    /// Puts the island in its notch, or back in its lane. Off this thread: it waits for others.
    fn place_island(&self) {
        let app = self.app.clone();
        std::thread::spawn(move || {
            if let Some(w) = companion(&app, REST_LABEL) {
                if let Err(e) = crate::island::set_mode(&app, &w, crate::island::saved_mode(&app)) {
                    log::warn!("island place: {e}");
                }
            }
        });
    }

    fn pass_on(&mut self, which: usize, event: &str, payload: Value) -> Result<(), String> {
        match event {
            "window://state" => {
                if let (Some(on), Some(p)) = (payload.as_bool(), self.panes.get_mut(&which)) {
                    p.visible = on;
                }
                self.fit(which)
            }
            // Every window hears about these; once is enough.
            "machine://changed" if which == PET => self.stage.event(event, &machine().to_string()),
            "display://changed" if which == ISLAND => {
                self.place_island();
                Ok(())
            }
            "machine://changed" | "display://changed" => Ok(()),
            _ => self.stage.event(&format!("{}{event}", prefix_of(which)), &payload.to_string()),
        }
    }
}

/// Gives a dock's strip of the screen back and closes its window. On the drawing thread.
fn drop_dock(pane: &Pane) {
    let hwnd = pane.hwnd.0 as isize;
    appbar::release(hwnd);
    appbar::unsubclass(hwnd);
    // SAFETY: our own window, on its own thread.
    let _ = unsafe { DestroyWindow(pane.hwnd) };
}

/// Rests at least this many times longer than a drawing takes, so a slow PC
/// gets fewer frames instead of a busy processor (a quarter of one core at most).
const REST: u32 = 3;
/// While the user is waiting on a movement, drawings follow each other closely.
fn rest_after(cost: Duration, hurried: bool) -> Duration {
    if hurried {
        cost / 2
    } else {
        cost * REST
    }
}

/// A look that found nothing to draw is quicker than this.
const IDLE_CHECK: Duration = Duration::from_micros(500);

/// Follows the cost of a drawing without jumping on a single slow one.
fn smooth(average: Duration, latest: Duration) -> Duration {
    (average * 7 + latest) / 8
}

/// Sent when a saved spot arrives after the pet is already out.
pub const RESTORE: &str = "pet://restore";

fn run(app: AppHandle, ready: mpsc::Sender<Result<Vec<Arc<Handle>>, String>>) {
    let (mail, inbox) = mpsc::channel();
    // SAFETY: both handles live as long as the process.
    let made = unsafe {
        CreateEventW(None, false, false, None).and_then(|wake| {
            CreateWaitableTimerExW(None, None, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS.0).map(|timer| (wake, timer))
        })
    };
    let (wake, timer) = match made {
        Ok(v) => v,
        Err(e) => {
            let _ = ready.send(Err(e.to_string()));
            return;
        }
    };
    let mut native = match Native::open(app.clone()) {
        Ok(n) => n,
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    let made: Vec<_> = native
        .panes
        .iter()
        .map(|(which, pane)| Arc::new(Handle { hwnd: pane.hwnd.0 as isize, label: label_of(*which), prefix: prefix_of(*which), mail: mail.clone(), wake: wake.0 as isize }))
        .collect();
    *handles() = made.clone();
    crate::island_drop::arm_own(&app, native.panes[&ISLAND].hwnd.0 as isize);
    if ready.send(Ok(made)).is_err() {
        handles().clear();
        return;
    }
    let _ = crate::pet_window::place(&app);
    native.restore_position();
    native.place_island();
    for w in &WINDOWS {
        crate::boot::mark(&app, w.label);
    }
    let (mut first_failure, mut failures) = (Instant::now(), 0u32);
    let mut cost = Duration::ZERO;
    let mut drawn = Instant::now();
    loop {
        let outcome = (|| {
            let mut msg = MSG::default();
            // SAFETY: standard message pump for this thread's window.
            unsafe {
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
            let mut first = Ok(());
            for (which, event, payload) in NOTICED.with(|n| std::mem::take(&mut *n.borrow_mut())) {
                first = first.and(native.pass_on(which, event, payload));
            }
            while let Ok(mail_in) = inbox.try_recv() {
                first = first.and(match mail_in {
                    Mail::Event(event, _) if event == RESTORE => {
                        native.restore_position();
                        Ok(())
                    }
                    Mail::Event(event, json) => native.stage.event(&event, &json),
                    Mail::OpenDock(n, at, reply) => {
                        let done = native.open_dock(n, at, &mail, wake);
                        let _ = reply.send(done.clone());
                        done
                    }
                    Mail::CloseDock(n, reply) => {
                        let done = native.close_dock(n);
                        let _ = reply.send(());
                        done
                    }
                });
            }
            // Still resting after the last drawing: news waits with it.
            // A click may have asked for speed just now: that cuts the rest short.
            native.settle_jobs();
            let start = Instant::now();
            let rested = drawn + rest_after(cost, start < native.hurry);
            if start < rested {
                return first.map(|()| Some(rested - start));
            }
            let wait = native.stage.frame();
            native.settle_jobs();
            let took = start.elapsed();
            if took > IDLE_CHECK {
                cost = smooth(cost, took);
                drawn = start + took;
            }
            let rested = drawn + rest_after(cost, start < native.hurry);
            first.and(wait).map(|w| w.map(|w| w.max(rested.saturating_duration_since(Instant::now()))))
        })();
        let wait = match outcome {
            Ok(wait) => wait,
            Err(e) => {
                // Five within a minute: something is really wrong.
                if first_failure.elapsed() > Duration::from_secs(60) {
                    (first_failure, failures) = (Instant::now(), 0);
                }
                failures += 1;
                log::error!("native: {e}");
                if failures >= 5 {
                    break;
                }
                Some(Duration::from_millis(200))
            }
        };
        // SAFETY: valid handles; the timer's due time is relative (negative).
        unsafe {
            let handles = [wake, timer];
            match wait {
                Some(d) => {
                    let due = -((d.as_nanos() / 100) as i64).max(1);
                    let _ = SetWaitableTimer(timer, &due, 0, None, None, false);
                }
                None => {
                    let _ = CancelWaitableTimer(timer);
                }
            }
            MsgWaitForMultipleObjectsEx(Some(&handles), INFINITE, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        }
    }
    // Too many failures in a row: pages draw the pet and the island from here on.
    handles().clear();
    log::error!("native drawing stopped; pages take over");
    let visible = native.panes[&PET].visible;
    // Whoever still waits for a dock hears that there is none.
    drop(inbox);
    for (which, pane) in &native.panes {
        if *which >= DOCK {
            drop_dock(pane);
            continue;
        }
        // SAFETY: our own window, on its own thread.
        let _ = unsafe { DestroyWindow(pane.hwnd) };
    }
    std::thread::spawn(move || {
        crate::windows::open_pet_page(&app, visible);
        crate::island_panel::retire(&app);
        if let Err(e) = crate::island::open_page(&app) {
            log::error!("island page: {e}");
        }
        crate::companions::apply(&app);
        crate::dock::resync(&app);
    });
}

#[cfg(test)]
mod tests {
    use super::{rest_after, smooth, REST};
    use std::time::Duration;

    #[test]
    fn slow_drawings_earn_longer_rests() {
        let ms = Duration::from_millis;
        assert!(smooth(ms(4), ms(80)) < ms(15), "one hiccup must not slow the pet");
        let settled = (0..60).fold(Duration::ZERO, |avg, _| smooth(avg, ms(16)));
        assert!(settled * REST > ms(45) && settled * REST <= ms(48));
    }

    #[test]
    fn a_click_cuts_the_rest_short() {
        let ms = Duration::from_millis;
        assert_eq!(rest_after(ms(16), false), ms(48));
        assert_eq!(rest_after(ms(16), true), ms(8));
    }

    #[test]
    fn machine_facts_look_sane() {
        let m = super::machine();
        assert!(m["cores"].as_u64().unwrap() >= 1);
        assert!(m["memory"].as_f64().unwrap() >= 1.0);
        assert!(["battery", "reducedMotion", "dark", "usZone"].iter().all(|k| m[k].is_boolean()));
        assert!(m["clock"].as_str().unwrap().contains("mm"), "{}", m["clock"]);
        assert!(m["locale"].as_str().unwrap().len() >= 2);
        let d = super::today();
        assert!(d["short"].as_str().unwrap().len() >= 6 && d["long"].as_str().unwrap().len() > d["short"].as_str().unwrap().len(), "{d}");
    }
}
