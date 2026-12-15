//! CPU, memory, GPU and volume for the dock's stat pills. The sensor thread
//! (sensors.rs) samples once a second while a dock shows; this emits only when
//! a rounded value changes.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    /// 0..=100
    pub cpu: u8,
    /// 0..=100
    pub ram: u8,
    /// 0..=100; None when Windows has no GPU counters.
    pub gpu: Option<u8>,
    /// 0..=100
    pub volume: u8,
    pub muted: bool,
}

static LAST: Mutex<Stats> = Mutex::new(Stats { cpu: 0, ram: 0, gpu: None, volume: 0, muted: false });

#[tauri::command]
pub fn dock_stats() -> Stats {
    LAST.lock().map(|s| *s).unwrap_or_default()
}

/// Re-sample volume right away (after the user changes it from the dock).
pub fn poke_volume<R: Runtime>(app: &AppHandle<R>) {
    if let Some((v, m)) = crate::mixer::master() {
        let next = LAST
            .lock()
            .map(|mut s| {
                s.volume = (v * 100.0).round() as u8;
                s.muted = m;
                *s
            })
            .unwrap_or_default();
        let _ = app.emit("dock://stats", next);
    }
}

/// A fresh sensor sample while a dock shows: add the volume and emit on change.
pub fn publish<R: Runtime>(app: &AppHandle<R>, b: crate::sensors::Basic) {
    let (volume, muted) = crate::mixer::master().map(|(v, m)| ((v * 100.0).round() as u8, m)).unwrap_or((0, false));
    let next = Stats { cpu: b.cpu, ram: b.ram, gpu: b.gpu, volume, muted };
    let changed = LAST
        .lock()
        .map(|mut cur| {
            let differs = *cur != next;
            *cur = next;
            differs
        })
        .unwrap_or(false);
    if changed {
        let _ = app.emit("dock://stats", next);
    }
}

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    crate::sensors::start(app);
}
