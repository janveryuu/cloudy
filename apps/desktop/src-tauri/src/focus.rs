//! Pomodoro / Zen focus timer. Lives in the core so it keeps running when a
//! window reloads, and so reminders, cut-ins and XP can hook into its phases.
//! All times are UTC milliseconds.

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Phase {
    Work,
    ShortBreak,
    LongBreak,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// Work and breaks alternate automatically.
    Pomodoro,
    /// One open-ended calm session, no automatic breaks.
    Zen,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lengths {
    pub work_min: u32,
    pub short_min: u32,
    pub long_min: u32,
    /// Work sessions before a long break.
    pub sessions_before_long: u32,
}

impl Default for Lengths {
    fn default() -> Self {
        Self { work_min: 25, short_min: 5, long_min: 15, sessions_before_long: 4 }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusState {
    pub mode: Mode,
    pub phase: Phase,
    pub running: bool,
    /// Set while running.
    pub ends_at: Option<i64>,
    /// Remaining time while paused or idle, in ms.
    pub remaining_ms: i64,
    pub completed_work: u32,
    pub lengths: Lengths,
}

/// Emitted once when a phase finishes.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhaseDone {
    pub finished: Phase,
    pub next: Phase,
    pub completed_work: u32,
}

impl FocusState {
    pub fn new(lengths: Lengths) -> Self {
        let remaining = lengths.work_min as i64 * 60_000;
        Self {
            mode: Mode::Pomodoro,
            phase: Phase::Work,
            running: false,
            ends_at: None,
            remaining_ms: remaining,
            completed_work: 0,
            lengths,
        }
    }

    pub fn phase_ms(&self, phase: Phase) -> i64 {
        let m = match phase {
            Phase::Work => self.lengths.work_min,
            Phase::ShortBreak => self.lengths.short_min,
            Phase::LongBreak => self.lengths.long_min,
        };
        m.max(1) as i64 * 60_000
    }

    pub fn remaining(&self, now: i64) -> i64 {
        match (self.running, self.ends_at) {
            (true, Some(end)) => (end - now).max(0),
            _ => self.remaining_ms,
        }
    }

    pub fn start(&mut self, now: i64) {
        if self.running {
            return;
        }
        self.ends_at = Some(now + self.remaining_ms.max(1_000));
        self.running = true;
    }

    pub fn pause(&mut self, now: i64) {
        if !self.running {
            return;
        }
        self.remaining_ms = self.remaining(now);
        self.running = false;
        self.ends_at = None;
    }

    pub fn reset(&mut self) {
        self.running = false;
        self.ends_at = None;
        self.remaining_ms = self.phase_ms(self.phase);
    }

    pub fn select(&mut self, phase: Phase) {
        self.phase = phase;
        self.reset();
    }

    /// Change a length by whole minutes (clamped 1..=180); resets an idle timer.
    pub fn adjust(&mut self, phase: Phase, delta_min: i32) {
        let slot = match phase {
            Phase::Work => &mut self.lengths.work_min,
            Phase::ShortBreak => &mut self.lengths.short_min,
            Phase::LongBreak => &mut self.lengths.long_min,
        };
        *slot = (*slot as i32 + delta_min).clamp(1, 180) as u32;
        if !self.running && self.phase == phase {
            self.remaining_ms = self.phase_ms(phase);
        }
    }

    pub fn set_mode(&mut self, mode: Mode) {
        self.mode = mode;
        self.phase = Phase::Work;
        self.reset();
    }

    /// Advance if the running phase has ended. Returns what finished.
    pub fn tick(&mut self, now: i64) -> Option<PhaseDone> {
        if !self.running || self.remaining(now) > 0 {
            return None;
        }
        let finished = self.phase;
        if finished == Phase::Work {
            self.completed_work += 1;
        }
        let next = match (self.mode, finished) {
            (Mode::Zen, _) => Phase::Work,
            (Mode::Pomodoro, Phase::Work) => {
                if self.completed_work % self.lengths.sessions_before_long.max(1) == 0 {
                    Phase::LongBreak
                } else {
                    Phase::ShortBreak
                }
            }
            (Mode::Pomodoro, _) => Phase::Work,
        };
        self.phase = next;
        self.remaining_ms = self.phase_ms(next);
        // Pomodoro flows straight into the next phase; Zen stops after one block.
        if self.mode == Mode::Pomodoro {
            self.ends_at = Some(now + self.remaining_ms);
        } else {
            self.running = false;
            self.ends_at = None;
        }
        Some(PhaseDone { finished, next, completed_work: self.completed_work })
    }
}

pub struct Focus(pub Mutex<FocusState>);

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum FocusCommand {
    Start,
    Pause,
    Reset,
    Select { phase: Phase },
    Adjust { phase: Phase, delta: i32 },
    Mode { mode: Mode },
    Skip,
}

fn emit_state<R: Runtime>(app: &AppHandle<R>, s: &FocusState) {
    let _ = app.emit("focus://state", s.clone());
}

#[tauri::command(async)]
pub fn focus_state(focus: tauri::State<'_, Focus>) -> FocusState {
    focus.0.lock().map(|s| s.clone()).unwrap_or_else(|_| FocusState::new(Lengths::default()))
}

#[tauri::command(async)]
pub fn focus_command<R: Runtime>(app: AppHandle<R>, focus: tauri::State<'_, Focus>, command: FocusCommand) -> FocusState {
    let now = crate::agents::now_ms();
    let Ok(mut s) = focus.0.lock() else { return FocusState::new(Lengths::default()) };
    match command {
        FocusCommand::Start => {
            let fresh = !s.running && s.remaining_ms == s.phase_ms(s.phase);
            s.start(now);
            if fresh && s.phase == Phase::Work {
                crate::reminders::play_cutin(&app, phase_cutin(Phase::Work, &s));
            }
        }
        FocusCommand::Pause => s.pause(now),
        FocusCommand::Reset => s.reset(),
        FocusCommand::Select { phase } => s.select(phase),
        FocusCommand::Adjust { phase, delta } => s.adjust(phase, delta),
        FocusCommand::Mode { mode } => s.set_mode(mode),
        FocusCommand::Skip => {
            if s.running {
                s.ends_at = Some(now);
            } else {
                s.running = true;
                s.ends_at = Some(now);
            }
            if let Some(done) = s.tick(now) {
                crate::reminders::play_cutin(&app, phase_cutin(done.next, &s));
                let _ = app.emit("focus://phase-done", done);
            }
        }
    }
    emit_state(&app, &s);
    s.clone()
}

fn phase_cutin(next: Phase, s: &FocusState) -> crate::reminders::CutIn {
    let mins = s.phase_ms(next) / 60_000;
    let (kind, title) = match next {
        Phase::Work => ("focus", "FOCUS MODE"),
        Phase::ShortBreak => ("break", "BREAK TIME!"),
        Phase::LongBreak => ("break", "LONG BREAK!"),
    };
    crate::reminders::CutIn { kind: kind.into(), title: title.into(), subtitle: Some(format!("{mins}:00")) }
}

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Focus(Mutex::new(FocusState::new(Lengths::default()))));
    let app = app.clone();
    thread::Builder::new()
        .name("cloudy-focus".into())
        .spawn(move || loop {
            thread::sleep(Duration::from_millis(250));
            let focus = app.state::<Focus>();
            let Ok(mut s) = focus.0.lock() else { continue };
            let now = crate::agents::now_ms();
            if let Some(done) = s.tick(now) {
                crate::reminders::play_cutin(&app, phase_cutin(done.next, &s));
                let _ = app.emit("focus://phase-done", done.clone());
                emit_state(&app, &s);
                if done.finished == Phase::Work {
                    drop(s);
                    crate::game::record(&app, "focus", Some(&format!("focus:{now}")));
                }
            }
        })
        .ok();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn work_then_short_then_long() {
        let mut s = FocusState::new(Lengths { work_min: 1, short_min: 1, long_min: 2, sessions_before_long: 2 });
        s.start(0);
        assert!(s.tick(59_000).is_none());
        let d = s.tick(60_000).unwrap();
        assert_eq!((d.finished, d.next), (Phase::Work, Phase::ShortBreak));
        let d = s.tick(120_000).unwrap();
        assert_eq!(d.next, Phase::Work);
        let d = s.tick(180_000).unwrap();
        assert_eq!(d.next, Phase::LongBreak);
        assert_eq!(s.completed_work, 2);
        assert_eq!(s.remaining(180_000), 120_000);
    }

    #[test]
    fn pause_keeps_remaining() {
        let mut s = FocusState::new(Lengths::default());
        s.start(0);
        s.pause(10 * 60_000);
        assert_eq!(s.remaining(99 * 60_000), 15 * 60_000);
        s.start(100 * 60_000);
        assert_eq!(s.remaining(101 * 60_000), 14 * 60_000);
    }

    #[test]
    fn adjust_clamps_and_updates_idle_timer() {
        let mut s = FocusState::new(Lengths::default());
        s.adjust(Phase::Work, -100);
        assert_eq!(s.lengths.work_min, 1);
        assert_eq!(s.remaining_ms, 60_000);
        s.adjust(Phase::Work, 500);
        assert_eq!(s.lengths.work_min, 180);
    }

    #[test]
    fn zen_stops_after_one_block() {
        let mut s = FocusState::new(Lengths { work_min: 1, ..Lengths::default() });
        s.set_mode(Mode::Zen);
        s.start(0);
        s.tick(60_000).unwrap();
        assert!(!s.running);
        assert_eq!(s.phase, Phase::Work);
    }

    #[test]
    fn double_start_is_harmless() {
        let mut s = FocusState::new(Lengths::default());
        s.start(0);
        s.start(5_000);
        assert_eq!(s.ends_at, Some(25 * 60_000));
    }
}
