//! The pet's window without a browser. One thread owns the window, the scene
//! scripts and the painter (crates/cloudy-stage); everything else reaches it
//! through `Handle`. If it can't start, or keeps failing, the page takes over.

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use cloudy_stage::script::{Host, Stage, Surface};
use cloudy_stage::{sound, surface};
use serde_json::{json, Value};
use tauri::{AppHandle, Listener, Manager};
use windows::core::w;
use windows::Win32::Foundation::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture};
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::pet_window::{Hitbox, OverlayState, PET_LABEL};

/// The window in scene units, as in tauri.conf.json.
const SIZE: (f64, f64) = (660.0, 250.0);
/// The surface number scenes use (SURFACE in src/native/pet.ts).
const PET: u32 = 1;
const BUNDLE: &str = "native/stage.js";

/// App events the scenes listen to.
const EVENTS: [&str; 9] = [
    "agent://snapshot",
    "settings://changed",
    "shop://state",
    "game://levelup",
    "reminder://due",
    "reminder://expired",
    "input://activity",
    "petcards://answer",
    "pet://reload",
];

/// Reaches the pet's thread from any other.
pub struct Handle {
    pub hwnd: isize,
    events: mpsc::Sender<(String, String)>,
    wake: isize,
}

impl Handle {
    pub fn send(&self, event: &str, payload: &impl serde::Serialize) {
        if let Ok(json) = serde_json::to_string(payload) {
            self.send_json(event, json);
        }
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

static HANDLE_: Mutex<Option<Arc<Handle>>> = Mutex::new(None);
static STOPPING: AtomicBool = AtomicBool::new(false);

/// The native pet, when it is the one on screen.
pub fn handle() -> Option<Arc<Handle>> {
    HANDLE_.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Starts the native pet. Err: the caller opens the page instead.
pub fn start(app: &AppHandle) -> Result<(), String> {
    let (ready, started) = mpsc::channel();
    let a = app.clone();
    std::thread::Builder::new()
        .name("cloudy-pet".into())
        .spawn(move || run(a, ready))
        .map_err(|e| e.to_string())?;
    let handle = started.recv_timeout(Duration::from_secs(8)).map_err(|_| "the pet took too long to start".to_string())??;
    let handle = Arc::new(handle);
    *HANDLE_.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle.clone());
    for name in EVENTS {
        let h = handle.clone();
        app.listen_any(name, move |e| h.send_json(name, e.payload().to_owned()));
    }
    Ok(())
}

/// Things a request changes on the pet's own thread, once the script returned.
enum Job {
    Under(Hitbox),
    Name(String),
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
        log::warn!("native pet: {message}");
    }

    fn invoke(&mut self, name: &str, args: &str) -> String {
        let args: Value = serde_json::from_str(args).unwrap_or_default();
        let app = &self.app;
        let answer = match name {
            "settings_get" => Some(Value::Object(crate::settings::settings_get(app.clone()))),
            "shop_state" => crate::shop::shop_state(app.state()).ok().and_then(|s| serde_json::to_value(s).ok()),
            "agents_snapshot" => serde_json::to_value(crate::agents::agents_snapshot(app.state())).ok(),
            "machine" => Some(machine()),
            "set_hitboxes" => {
                if let Ok(boxes) = serde_json::from_value::<Vec<Hitbox>>(args) {
                    self.jobs.borrow_mut().extend(boxes.first().map(|b| Job::Under(*b)));
                    if let Ok(mut all) = app.state::<OverlayState>().hitboxes.lock() {
                        all.insert(PET_LABEL.to_owned(), boxes);
                    }
                }
                None
            }
            "pet_label" => {
                self.jobs.borrow_mut().extend(args["label"].as_str().map(|s| Job::Name(s.to_owned())));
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
                log::warn!("native pet asked for unknown \"{name}\"");
                None
            }
        };
        answer.map(|v| v.to_string()).unwrap_or_default()
    }
}

/// What the frame budget depends on.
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
    })
}

thread_local! {
    /// What the window procedure noticed, for the loop to pass on.
    static NOTICED: RefCell<Vec<(&'static str, Value)>> = const { RefCell::new(Vec::new()) };
}

fn notice(event: &'static str, payload: Value) {
    NOTICED.with(|n| n.borrow_mut().push((event, payload)));
}

/// The cursor in scene units, relative to the screen.
fn pointer(hwnd: HWND) -> Value {
    let mut p = POINT::default();
    // SAFETY: plain queries on our own window.
    let scale = unsafe {
        let _ = GetCursorPos(&mut p);
        GetDpiForWindow(hwnd).max(96) as f64 / 96.0
    };
    json!({ "x": p.x as f64 / scale, "y": p.y as f64 / scale })
}

extern "system" fn procedure(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: standard window procedure; every call concerns our own window.
    unsafe {
        match msg {
            WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
            WM_SETCURSOR => {
                if let Ok(c) = LoadCursorW(None, IDC_HAND) {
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
                notice("pointer://up", Value::Null);
            }
            WM_RBUTTONUP => notice("pointer://menu", Value::Null),
            WM_DPICHANGED => {
                let r = &*(l.0 as *const RECT);
                let _ = SetWindowPos(hwnd, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
                notice("window://state", Value::Null);
            }
            WM_SHOWWINDOW => notice("window://state", json!(w.0 != 0)),
            // Battery, animation effects.
            WM_POWERBROADCAST | WM_SETTINGCHANGE => notice("machine://changed", Value::Null),
            // Nothing outside closes the pet.
            WM_CLOSE => return LRESULT(0),
            _ => {}
        }
        DefWindowProcW(hwnd, msg, w, l)
    }
}

struct Pet {
    app: AppHandle,
    hwnd: HWND,
    stage: Stage,
    jobs: Rc<RefCell<Vec<Job>>>,
    scale: f64,
    visible: bool,
    body: Option<Hitbox>,
}

fn scale_of(hwnd: HWND) -> f64 {
    // SAFETY: plain query.
    unsafe { GetDpiForWindow(hwnd) }.max(96) as f64 / 96.0
}

impl Pet {
    fn open(app: AppHandle) -> Result<Self, String> {
        let text = |e: windows::core::Error| e.to_string();
        // SAFETY: window creation on the thread that will pump its messages.
        let hwnd = unsafe {
            SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let module = GetModuleHandleW(None).map_err(text)?;
            let class = w!("CloudyPet");
            RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(procedure), hInstance: module.into(), lpszClassName: class, ..Default::default() });
            let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
            CreateWindowExW(style, class, w!("Cloudy"), WS_POPUP, 0, 0, SIZE.0 as i32, SIZE.1 as i32, None, None, Some(module.into()), None).map_err(text)?
        };
        let jobs = Rc::new(RefCell::new(Vec::new()));
        let mut host = App { app: app.clone(), jobs: jobs.clone() };
        let bundle = host.asset(BUNDLE).ok_or("the pet's scenes are missing from this build")?;
        let font = app
            .asset_resolver()
            .iter()
            .map(|(k, _)| k.to_string())
            .find(|k| k.contains("nunito-latin-wght-normal"))
            .and_then(|k| host.asset(&k));
        let bundle = String::from_utf8(bundle).map_err(|e| e.to_string())?;
        let stage = Stage::new(&bundle, Box::new(host))?;
        if let Some(Err(e)) = font.map(|f| stage.font(&f)) {
            log::warn!("native pet font: {e}");
        }
        let mut pet = Self { app, hwnd, stage, jobs, scale: 0.0, visible: false, body: None };
        pet.fit()?;
        pet.settle_jobs();
        Ok(pet)
    }

    /// Matches the window and its bitmap to the screen's scaling.
    fn fit(&mut self) -> Result<(), String> {
        let scale = scale_of(self.hwnd);
        if scale != self.scale {
            self.scale = scale;
            let (w, h) = ((SIZE.0 * scale).round() as i32, (SIZE.1 * scale).round() as i32);
            // SAFETY: our own window.
            let _ = unsafe { SetWindowPos(self.hwnd, None, 0, 0, w, h, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE) };
            self.stage.add_surface(PET, Surface::new(Some(self.hwnd), w, h).map_err(|e| e.to_string())?);
            self.catch_clicks();
        }
        self.stage.event("window://state", &json!({ "scale": self.scale, "visible": self.visible }).to_string())
    }

    /// A fill too faint to see makes the whole grab area clickable, gaps between ears included.
    fn catch_clicks(&self) {
        let (Some(b), s) = (self.body, self.scale) else { return };
        let area = [b.x * s, b.y * s, b.width * s, b.height * s].map(|v| v as f32);
        self.stage.surface(PET, |to| to.under = vec![(area, [0.0, 0.0, 0.0, 1.0 / 255.0])]);
    }

    fn settle_jobs(&mut self) {
        let jobs: Vec<Job> = self.jobs.borrow_mut().drain(..).collect();
        for job in jobs {
            match job {
                Job::Under(b) => {
                    self.body = Some(b);
                    self.catch_clicks();
                }
                Job::Name(s) => surface::set_name(self.hwnd, &s),
            }
        }
    }

    /// Back to where the user left it, if that is still on a screen.
    fn restore_position(&self) {
        let saved = crate::settings::get(&self.app, "pet.position");
        let Some((x, y)) = saved.split_once(',').and_then(|(x, y)| Some((x.parse::<i32>().ok()?, y.parse::<i32>().ok()?))) else { return };
        let Some(b) = self.body else { return };
        let on_screen = self.app.available_monitors().unwrap_or_default().iter().any(|m| {
            let s = m.scale_factor();
            let (cx, cy) = (x as f64 + (b.x + b.width / 2.0) * s, y as f64 + (b.y + b.height / 2.0) * s);
            let (l, t) = (m.position().x as f64, m.position().y as f64);
            cx >= l && cy >= t && cx <= l + m.size().width as f64 && cy <= t + m.size().height as f64
        });
        if on_screen {
            // SAFETY: our own window.
            let _ = unsafe { SetWindowPos(self.hwnd, None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE) };
        }
    }

    fn pass_on(&mut self, event: &str, payload: Value) -> Result<(), String> {
        match event {
            "window://state" => {
                if let Some(on) = payload.as_bool() {
                    self.visible = on;
                }
                self.fit()
            }
            "machine://changed" => self.stage.event(event, &machine().to_string()),
            _ => self.stage.event(event, &payload.to_string()),
        }
    }
}

/// Rests at least this many times longer than a drawing takes, so a slow PC
/// gets fewer frames instead of a busy processor (a quarter of one core at most).
const REST: u32 = 3;
/// A look that found nothing to draw is quicker than this.
const IDLE_CHECK: Duration = Duration::from_micros(500);

/// Follows the cost of a drawing without jumping on a single slow one.
fn smooth(average: Duration, latest: Duration) -> Duration {
    (average * 7 + latest) / 8
}

/// Sent when a saved spot arrives after the pet is already out.
pub const RESTORE: &str = "pet://restore";

fn run(app: AppHandle, ready: mpsc::Sender<Result<Handle, String>>) {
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
    let mut pet = match Pet::open(app.clone()) {
        Ok(p) => p,
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    if ready.send(Ok(Handle { hwnd: pet.hwnd.0 as isize, events, wake: wake.0 as isize })).is_err() {
        return;
    }
    let _ = crate::pet_window::place(&app);
    pet.restore_position();
    crate::boot::mark(&app, PET_LABEL);
    let (mut first_failure, mut failures) = (Instant::now(), 0u32);
    let mut cost = Duration::ZERO;
    let mut rested = Instant::now();
    while !STOPPING.load(Ordering::Relaxed) {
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
            for (event, payload) in NOTICED.with(|n| std::mem::take(&mut *n.borrow_mut())) {
                first = first.and(pet.pass_on(event, payload));
            }
            while let Ok((event, json)) = inbox.try_recv() {
                if event == RESTORE {
                    pet.restore_position();
                    continue;
                }
                first = first.and(pet.stage.event(&event, &json));
            }
            // Still resting after the last drawing: news waits with it.
            let start = Instant::now();
            if start < rested {
                pet.settle_jobs();
                return first.map(|()| Some(rested - start));
            }
            let wait = pet.stage.frame();
            pet.settle_jobs();
            let took = start.elapsed();
            if took > IDLE_CHECK {
                cost = smooth(cost, took);
                rested = start + took + cost * REST;
            }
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
                log::error!("native pet: {e}");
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
    // Too many failures in a row: the page draws the pet from here on.
    *HANDLE_.lock().unwrap_or_else(|e| e.into_inner()) = None;
    // SAFETY: our own window, on its own thread.
    let _ = unsafe { DestroyWindow(pet.hwnd) };
    log::error!("native pet stopped; the page takes over");
    let visible = pet.visible;
    std::thread::spawn(move || crate::windows::open_pet_page(&app, visible));
}

#[cfg(test)]
mod tests {
    use super::{smooth, REST};
    use std::time::Duration;

    #[test]
    fn slow_drawings_earn_longer_rests() {
        let ms = Duration::from_millis;
        assert!(smooth(ms(4), ms(80)) < ms(15), "one hiccup must not slow the pet");
        let settled = (0..60).fold(Duration::ZERO, |avg, _| smooth(avg, ms(16)));
        assert!(settled * REST > ms(45) && settled * REST <= ms(48));
    }

    #[test]
    fn machine_facts_look_sane() {
        let m = super::machine();
        assert!(m["cores"].as_u64().unwrap() >= 1);
        assert!(m["memory"].as_f64().unwrap() >= 1.0);
        assert!(m["battery"].is_boolean() && m["reducedMotion"].is_boolean());
    }
}
