//! The pet and the resting island without a browser. One thread owns both
//! windows, the scene scripts and the painter (crates/cloudy-stage); everything
//! else reaches it through `Handle`. If it can't start, or keeps failing, pages
//! take over.

use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use cloudy_stage::script::{Host, Stage, Surface};
use cloudy_stage::{sound, surface};
use serde_json::{json, Value};
use tauri::{AppHandle, Listener, Manager};
use windows::core::w;
use windows::Win32::Foundation::*;
use windows::Win32::Globalization::{GetLocaleInfoEx, LOCALE_SNAME, LOCALE_SSHORTTIME};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::*;
use windows::Win32::System::Time::{GetDynamicTimeZoneInformation, DYNAMIC_TIME_ZONE_INFORMATION};
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture};
use windows::Win32::UI::WindowsAndMessaging::*;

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
const BUNDLE: &str = "native/stage.js";

/// App events the scenes listen to, whichever window they were meant for.
const EVENTS: [&str; 29] = [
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
];

/// Reaches one window of the drawing thread from any other thread.
pub struct Handle {
    pub hwnd: isize,
    spec: &'static Spec,
    events: mpsc::Sender<(String, String)>,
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
        self.send(&format!("{}{event}", self.spec.prefix), payload);
    }

    fn send_json(&self, event: &str, json: String) {
        if self.events.send((event.to_owned(), json)).is_ok() {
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
    handles().iter().find(|h| h.spec.label == label).cloned()
}

pub fn labels() -> Vec<String> {
    handles().iter().map(|h| h.spec.label.to_owned()).collect()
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
        self.app.asset_resolver().get_for_scheme(path.trim_start_matches('/').to_owned(), false).map(|a| a.bytes)
    }

    fn log(&mut self, message: &str) {
        log::warn!("native: {message}");
    }

    fn live(&mut self, name: &str) -> Option<(u32, u32, Vec<u8>)> {
        (name == "glass").then(crate::native_glass::take).flatten()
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
                if let Some(h) = handle(REST_LABEL) {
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
        let notice = |event, payload| NOTICED.with(|n| n.borrow_mut().push((which, event, payload)));
        match msg {
            WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
            WM_SETCURSOR => {
                if let Ok(c) = LoadCursorW(None, if which == PET || HAND.get() { IDC_HAND } else { IDC_ARROW }) {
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
            WM_LBUTTONUP => {
                let _ = ReleaseCapture();
                notice("pointer://up", pointer(hwnd));
            }
            WM_RBUTTONUP => notice("pointer://menu", Value::Null),
            WM_MOUSEWHEEL => notice("pointer://wheel", json!((w.0 >> 16) as u16 as i16)),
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
    visible: bool,
    body: Option<Hitbox>,
}

struct Native {
    app: AppHandle,
    panes: Vec<Pane>,
    stage: Stage,
    jobs: Rc<RefCell<Vec<Job>>>,
    hurry: Instant,
}

fn scale_of(hwnd: HWND) -> f64 {
    // SAFETY: plain query.
    unsafe { GetDpiForWindow(hwnd) }.max(96) as f64 / 96.0
}

impl Pane {
    fn open(which: usize) -> windows::core::Result<Self> {
        let (width, height) = WINDOWS[which].size;
        // SAFETY: window creation on the thread that will pump its messages.
        let hwnd = unsafe {
            let module = GetModuleHandleW(None)?;
            let class = w!("CloudyNative");
            RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(procedure), hInstance: module.into(), lpszClassName: class, ..Default::default() });
            let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
            let hwnd = CreateWindowExW(style, class, w!("Cloudy"), WS_POPUP, 0, 0, width as i32, height as i32, None, None, Some(module.into()), None)?;
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, which as isize);
            hwnd
        };
        Ok(Self { hwnd, scale: 0.0, visible: false, body: None })
    }
}

impl Native {
    fn open(app: AppHandle) -> Result<Self, String> {
        // SAFETY: affects this thread's windows only.
        unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        let panes = (0..WINDOWS.len()).map(Pane::open).collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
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

    /// Matches a window and its bitmap to the screen's scaling.
    fn fit(&mut self, which: usize) -> Result<(), String> {
        let (spec, pane) = (&WINDOWS[which], &mut self.panes[which]);
        let scale = scale_of(pane.hwnd);
        if scale != pane.scale {
            pane.scale = scale;
            let (w, h) = ((spec.size.0 * scale).round() as i32, (spec.size.1 * scale).round() as i32);
            // SAFETY: our own window.
            let _ = unsafe { SetWindowPos(pane.hwnd, None, 0, 0, w, h, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE) };
            self.stage.add_surface(which as u32 + 1, Surface::new(Some(pane.hwnd), w, h).map_err(|e| e.to_string())?);
            self.catch_clicks(which);
        }
        let pane = &self.panes[which];
        self.stage.event(&format!("{}window://state", spec.prefix), &json!({ "scale": pane.scale, "visible": pane.visible }).to_string())
    }

    /// A fill too faint to see makes the pet's whole grab area clickable, gaps
    /// between ears included. The island has no gaps.
    fn catch_clicks(&self, which: usize) {
        let pane = &self.panes[which];
        let (Some(b), s, true) = (pane.body, pane.scale, which == PET) else { return };
        let area = [b.x * s, b.y * s, b.width * s, b.height * s].map(|v| v as f32);
        self.stage.surface(which as u32 + 1, |to| to.under = vec![(area, [0.0, 0.0, 0.0, 1.0 / 255.0])]);
    }

    fn settle_jobs(&mut self) {
        let jobs: Vec<Job> = self.jobs.borrow_mut().drain(..).collect();
        for job in jobs {
            match job {
                Job::Under(which, b) => {
                    self.panes[which].body = Some(b);
                    self.catch_clicks(which);
                }
                Job::Name(which, s) => surface::set_name(self.panes[which].hwnd, &s),
                Job::Hurry(d) => self.hurry = Instant::now() + d,
            }
        }
    }

    /// Back to where the user left the pet, if that is still on a screen.
    fn restore_position(&self) {
        let saved = crate::settings::get(&self.app, "pet.position");
        let Some((x, y)) = saved.split_once(',').and_then(|(x, y)| Some((x.parse::<i32>().ok()?, y.parse::<i32>().ok()?))) else { return };
        let Some(b) = self.panes[PET].body else { return };
        let on_screen = self.app.available_monitors().unwrap_or_default().iter().any(|m| {
            let s = m.scale_factor();
            let (cx, cy) = (x as f64 + (b.x + b.width / 2.0) * s, y as f64 + (b.y + b.height / 2.0) * s);
            let (l, t) = (m.position().x as f64, m.position().y as f64);
            cx >= l && cy >= t && cx <= l + m.size().width as f64 && cy <= t + m.size().height as f64
        });
        if on_screen {
            // SAFETY: our own window.
            let _ = unsafe { SetWindowPos(self.panes[PET].hwnd, None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE) };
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
                if let Some(on) = payload.as_bool() {
                    self.panes[which].visible = on;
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
            _ => self.stage.event(&format!("{}{event}", WINDOWS[which].prefix), &payload.to_string()),
        }
    }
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
    let (events, inbox) = mpsc::channel();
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
    let made: Vec<_> = WINDOWS
        .iter()
        .zip(&native.panes)
        .map(|(spec, pane)| Arc::new(Handle { hwnd: pane.hwnd.0 as isize, spec, events: events.clone(), wake: wake.0 as isize }))
        .collect();
    *handles() = made.clone();
    crate::island_drop::arm_own(&app, native.panes[ISLAND].hwnd.0 as isize);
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
            while let Ok((event, json)) = inbox.try_recv() {
                if event == RESTORE {
                    native.restore_position();
                    continue;
                }
                first = first.and(native.stage.event(&event, &json));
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
    let visible = native.panes[PET].visible;
    for pane in &native.panes {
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
    }
}
