//! Wellbeing reminders (water, stretch, eye rest, posture) and the
//! full-screen "cut-in" banner.
//!
//! Rules that keep reminders kind instead of naggy:
//! - Timers pause while you are away (no input for 5 minutes).
//! - Nothing fires during full-screen apps or presentations; it waits.
//! - Only one reminder is on screen at a time; an unanswered one clears
//!   itself after two minutes.

use std::collections::HashMap;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime};

use crate::agents::now_ms;
use crate::store::{self, Store};

pub const CUTIN_LABEL: &str = "cutin";
const AWAY_AFTER_MS: i64 = 5 * 60_000;
const PENDING_TIMEOUT_MS: i64 = 2 * 60_000;
const SNOOZE_MS: i64 = 10 * 60_000;
const TICK_MS: u64 = 5_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Water,
    Stretch,
    Eyes,
    Posture,
}

pub const KINDS: [Kind; 4] = [Kind::Water, Kind::Stretch, Kind::Eyes, Kind::Posture];

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub enabled: bool,
    pub interval_min: u32,
}

pub fn default_rules() -> HashMap<Kind, Rule> {
    HashMap::from([
        (Kind::Water, Rule { enabled: true, interval_min: 60 }),
        (Kind::Stretch, Rule { enabled: true, interval_min: 30 }),
        (Kind::Eyes, Rule { enabled: false, interval_min: 20 }),
        (Kind::Posture, Rule { enabled: false, interval_min: 45 }),
    ])
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderView {
    pub kind: Kind,
    pub enabled: bool,
    pub interval_min: u32,
    /// UTC ms
    pub next_at: i64,
}

#[derive(Debug)]
pub struct Scheduler {
    pub rules: HashMap<Kind, Rule>,
    pub next_at: HashMap<Kind, i64>,
    pub pending: Option<(Kind, i64)>,
}

/// What a tick decided.
#[derive(Debug, PartialEq)]
pub enum TickOutcome {
    Nothing,
    Fire(Kind),
    Expired(Kind),
}

impl Scheduler {
    pub fn new(rules: HashMap<Kind, Rule>, now: i64) -> Self {
        let next_at = rules
            .iter()
            .map(|(k, r)| (*k, now + r.interval_min.max(1) as i64 * 60_000))
            .collect();
        Self { rules, next_at, pending: None }
    }

    pub fn interval_ms(&self, k: Kind) -> i64 {
        self.rules.get(&k).map(|r| r.interval_min.max(1) as i64 * 60_000).unwrap_or(3_600_000)
    }

    pub fn tick(&mut self, now: i64, dt: i64, idle_ms: i64, quiet: bool) -> TickOutcome {
        // Away: push everything back so time away doesn't count.
        if idle_ms >= AWAY_AFTER_MS {
            for v in self.next_at.values_mut() {
                *v += dt;
            }
        }
        if let Some((k, since)) = self.pending {
            if now - since > PENDING_TIMEOUT_MS {
                self.pending = None;
                self.next_at.insert(k, now + self.interval_ms(k));
                return TickOutcome::Expired(k);
            }
            return TickOutcome::Nothing;
        }
        if quiet || idle_ms >= AWAY_AFTER_MS {
            return TickOutcome::Nothing;
        }
        let due = KINDS
            .iter()
            .filter(|k| self.rules.get(k).is_some_and(|r| r.enabled))
            .filter(|k| self.next_at.get(k).is_some_and(|t| *t <= now))
            .min_by_key(|k| self.next_at.get(k).copied().unwrap_or(i64::MAX))
            .copied();
        match due {
            Some(k) => {
                self.pending = Some((k, now));
                TickOutcome::Fire(k)
            }
            None => TickOutcome::Nothing,
        }
    }

    pub fn respond(&mut self, k: Kind, action: &str, now: i64) {
        if self.pending.map(|(p, _)| p) == Some(k) {
            self.pending = None;
        }
        let next = if action == "snooze" { now + SNOOZE_MS } else { now + self.interval_ms(k) };
        self.next_at.insert(k, next);
    }

    pub fn set_rule(&mut self, k: Kind, rule: Rule, now: i64) {
        self.rules.insert(k, rule);
        self.next_at.insert(k, now + self.interval_ms(k));
    }

    pub fn view(&self) -> Vec<ReminderView> {
        KINDS
            .iter()
            .map(|k| {
                let r = self.rules.get(k).copied().unwrap_or(Rule { enabled: false, interval_min: 60 });
                ReminderView { kind: *k, enabled: r.enabled, interval_min: r.interval_min, next_at: self.next_at.get(k).copied().unwrap_or(0) }
            })
            .collect()
    }
}

pub struct Reminders(pub Mutex<Scheduler>);

// ---------------------------------------------------------------- cut-in

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CutIn {
    /// "water" | "stretch" | "eyes" | "posture" | "focus" | "break" | "levelup"
    pub kind: String,
    pub title: String,
    pub subtitle: Option<String>,
}

/// Show the full-screen banner unless a full-screen app is in front.
pub fn play_cutin<R: Runtime>(app: &AppHandle<R>, cut: CutIn) {
    if platform::quiet() {
        return;
    }
    if let Ok(mut p) = PENDING.lock() {
        *p = Some(cut.clone());
    }
    let Ok(w) = crate::windows::ensure(app, CUTIN_LABEL) else { return };
    if let Ok(Some(m)) = w.primary_monitor() {
        let _ = w.set_position(PhysicalPosition::new(m.position().x, m.position().y));
        let _ = w.set_size(PhysicalSize::new(m.size().width, m.size().height));
    }
    let _ = w.set_ignore_cursor_events(true);
    let _ = w.show();
    let _ = app.emit_to(tauri::EventTarget::webview_window(CUTIN_LABEL), "cutin://play", cut);
}

#[tauri::command(async)]
pub fn cutin_done(app: AppHandle) {
    if let Ok(mut p) = PENDING.lock() {
        *p = None;
    }
    if let Some(w) = app.get_webview_window(CUTIN_LABEL) {
        let _ = w.destroy();
    }
}

/// The banner a freshly built cut-in window should play.
static PENDING: std::sync::Mutex<Option<CutIn>> = std::sync::Mutex::new(None);

#[tauri::command(async)]
pub fn cutin_take() -> Option<CutIn> {
    PENDING.lock().ok().and_then(|p| p.clone())
}

fn cut_for(kind: Kind) -> CutIn {
    let (k, title, sub) = match kind {
        Kind::Water => ("water", "WATER TIME!", "Time for a refill"),
        Kind::Stretch => ("stretch", "STRETCH!", "Stand up and loosen up"),
        Kind::Eyes => ("eyes", "EYE BREAK!", "Look 20 feet away for 20 seconds"),
        Kind::Posture => ("posture", "POSTURE CHECK!", "Sit tall, shoulders down"),
    };
    CutIn { kind: k.into(), title: title.into(), subtitle: Some(sub.into()) }
}

// ------------------------------------------------------------- commands

fn save_rules(app: &AppHandle<impl Runtime>, rules: &HashMap<Kind, Rule>) {
    let Some(st) = app.try_state::<Store>() else { return };
    if let (Ok(conn), Ok(json)) = (st.0.lock(), serde_json::to_string(rules)) {
        let _ = store::set_setting(&conn, "reminders.rules", &json);
    };
}

#[tauri::command(async)]
pub fn reminders_get(rem: tauri::State<'_, Reminders>) -> Vec<ReminderView> {
    rem.0.lock().map(|s| s.view()).unwrap_or_default()
}

#[tauri::command(async)]
pub fn reminders_set(app: AppHandle, rem: tauri::State<'_, Reminders>, kind: Kind, enabled: bool, interval_min: u32) -> Vec<ReminderView> {
    let Ok(mut s) = rem.0.lock() else { return Vec::new() };
    s.set_rule(kind, Rule { enabled, interval_min: interval_min.clamp(5, 240) }, now_ms());
    save_rules(&app, &s.rules);
    s.view()
}

/// action: "done" | "snooze" | "skip"
#[tauri::command(async)]
pub fn reminder_respond(app: AppHandle, rem: tauri::State<'_, Reminders>, kind: Kind, action: String) {
    if let Ok(mut s) = rem.0.lock() {
        s.respond(kind, &action, now_ms());
    }
    if action == "done" {
        let reason = serde_json::to_value(kind).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default();
        crate::game::record(&app, &reason, None);
    }
    let _ = app.emit("reminder://answered", serde_json::json!({ "kind": kind, "action": action }));
}

/// Preview a reminder from settings.
#[tauri::command(async)]
pub fn reminder_preview<R: Runtime>(app: AppHandle<R>, kind: Kind) {
    let _ = app.emit("reminder://due", kind);
    play_cutin(&app, cut_for(kind));
}

/// Whether hour `h` falls in the quiet window [from, to), wrapping midnight.
pub fn in_quiet(h: u32, from: u32, to: u32) -> bool {
    if from == to {
        false
    } else if from < to {
        h >= from && h < to
    } else {
        h >= from || h < to
    }
}

fn quiet_hours_now<R: Runtime>(app: &AppHandle<R>) -> bool {
    use chrono::Timelike;
    if crate::settings::get(app, "quiet.enabled") != "1" {
        return false;
    }
    let p = |k| crate::settings::get(app, k).parse::<u32>().unwrap_or(0);
    in_quiet(chrono::Local::now().hour(), p("quiet.from"), p("quiet.to"))
}

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let rules = app
        .state::<Store>()
        .0
        .lock()
        .ok()
        .and_then(|c| store::get_setting(&c, "reminders.rules"))
        .and_then(|j| serde_json::from_str::<HashMap<Kind, Rule>>(&j).ok())
        .map(|mut saved| {
            for (k, r) in default_rules() {
                saved.entry(k).or_insert(r);
            }
            saved
        })
        .unwrap_or_else(default_rules);
    app.manage(Reminders(Mutex::new(Scheduler::new(rules, now_ms()))));

    let app = app.clone();
    thread::Builder::new()
        .name("cloudy-reminders".into())
        .spawn(move || loop {
            thread::sleep(Duration::from_millis(TICK_MS));
            let idle = platform::idle_ms();
            // Full-screen apps, or "Do not disturb" in the Cloudy menu.
            let quiet = platform::quiet() || crate::settings::get(&app, "dock.dnd") == "1" || quiet_hours_now(&app);
            let outcome = app
                .state::<Reminders>()
                .0
                .lock()
                .map(|mut s| s.tick(now_ms(), TICK_MS as i64, idle, quiet))
                .unwrap_or(TickOutcome::Nothing);
            match outcome {
                TickOutcome::Fire(k) => {
                    let _ = app.emit("reminder://due", k);
                    play_cutin(&app, cut_for(k));
                }
                TickOutcome::Expired(k) => {
                    let _ = app.emit("reminder://expired", k);
                }
                TickOutcome::Nothing => {}
            }
        })
        .ok();
}

#[cfg(windows)]
pub mod platform {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
    };

    /// Milliseconds since the last keyboard or mouse input anywhere.
    pub fn idle_ms() -> i64 {
        unsafe {
            let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
            if GetLastInputInfo(&mut info).as_bool() {
                GetTickCount().wrapping_sub(info.dwTime) as i64
            } else {
                0
            }
        }
    }

    /// A full-screen app, game or presentation is in front.
    pub fn quiet() -> bool {
        unsafe {
            matches!(
                SHQueryUserNotificationState(),
                Ok(s) if s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE
            )
        }
    }
}

#[cfg(not(windows))]
pub mod platform {
    pub fn idle_ms() -> i64 {
        0
    }
    pub fn quiet() -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sched() -> Scheduler {
        Scheduler::new(default_rules(), 0)
    }

    #[test]
    fn stretch_fires_first_then_waits_for_answer() {
        let mut s = sched();
        assert_eq!(s.tick(29 * 60_000, 5000, 0, false), TickOutcome::Nothing);
        assert_eq!(s.tick(30 * 60_000, 5000, 0, false), TickOutcome::Fire(Kind::Stretch));
        // Water becomes due while stretch is pending: nothing new fires.
        assert_eq!(s.tick(61 * 60_000, 5000, 0, false), TickOutcome::Expired(Kind::Stretch));
        assert_eq!(s.tick(61 * 60_000 + 5000, 5000, 0, false), TickOutcome::Fire(Kind::Water));
        s.respond(Kind::Water, "done", 62 * 60_000);
        assert!(s.pending.is_none());
        assert_eq!(s.next_at[&Kind::Water], 122 * 60_000);
    }

    #[test]
    fn quiet_window_wraps_midnight() {
        assert!(super::in_quiet(23, 22, 7));
        assert!(super::in_quiet(3, 22, 7));
        assert!(!super::in_quiet(12, 22, 7));
        assert!(super::in_quiet(13, 12, 14));
        assert!(!super::in_quiet(5, 5, 5));
    }

    #[test]
    fn away_time_does_not_count() {
        let mut s = sched();
        let before = s.next_at[&Kind::Stretch];
        for i in 0..12 {
            assert_eq!(s.tick(i * 5000, 5000, AWAY_AFTER_MS + 1, false), TickOutcome::Nothing);
        }
        assert_eq!(s.next_at[&Kind::Stretch], before + 12 * 5000);
    }

    #[test]
    fn quiet_mode_defers_without_losing_it() {
        let mut s = sched();
        assert_eq!(s.tick(31 * 60_000, 5000, 0, true), TickOutcome::Nothing);
        assert_eq!(s.tick(32 * 60_000, 5000, 0, false), TickOutcome::Fire(Kind::Stretch));
    }

    #[test]
    fn snooze_and_disabled() {
        let mut s = sched();
        s.set_rule(Kind::Stretch, Rule { enabled: false, interval_min: 30 }, 0);
        assert_eq!(s.tick(31 * 60_000, 5000, 0, false), TickOutcome::Nothing);
        assert_eq!(s.tick(60 * 60_000, 5000, 0, false), TickOutcome::Fire(Kind::Water));
        s.respond(Kind::Water, "snooze", 60 * 60_000);
        assert_eq!(s.next_at[&Kind::Water], 70 * 60_000);
    }
}
