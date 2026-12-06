//! CPU, memory and volume for the dock's stat pills. Sampled once a second
//! while a dock is showing; emitted only when a rounded value changes.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    /// 0..=100
    pub cpu: u8,
    /// 0..=100
    pub ram: u8,
    /// 0..=100
    pub volume: u8,
    pub muted: bool,
}

static STARTED: AtomicBool = AtomicBool::new(false);
static LAST: Mutex<Stats> = Mutex::new(Stats { cpu: 0, ram: 0, volume: 0, muted: false });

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

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("cloudy-dock-stats".into()).spawn(move || {
        let mut cpu = platform::CpuSampler::default();
        loop {
            std::thread::sleep(Duration::from_millis(1000));
            if !crate::dock::enabled() {
                continue;
            }
            let (volume, muted) = crate::mixer::master().map(|(v, m)| ((v * 100.0).round() as u8, m)).unwrap_or((0, false));
            let next = Stats { cpu: cpu.sample(), ram: platform::ram(), volume, muted };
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
    });
}

#[cfg(windows)]
mod platform {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::System::Threading::GetSystemTimes;

    fn ticks(f: FILETIME) -> u64 {
        (u64::from(f.dwHighDateTime) << 32) | u64::from(f.dwLowDateTime)
    }

    #[derive(Default)]
    pub struct CpuSampler {
        prev: Option<(u64, u64)>,
    }

    impl CpuSampler {
        /// Busy share of all cores since the previous sample, 0..=100.
        pub fn sample(&mut self) -> u8 {
            let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
            // SAFETY: writes three FILETIMEs.
            if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
                return 0;
            }
            // Kernel time includes idle time.
            let total = ticks(kernel) + ticks(user);
            let idle = ticks(idle);
            let pct = match self.prev {
                Some((pt, pi)) if total > pt => {
                    let dt = (total - pt) as f64;
                    let di = idle.saturating_sub(pi) as f64;
                    ((1.0 - di / dt) * 100.0).clamp(0.0, 100.0).round() as u8
                }
                _ => 0,
            };
            self.prev = Some((total, idle));
            pct
        }
    }

    pub fn ram() -> u8 {
        let mut m = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        // SAFETY: dwLength set as required.
        if unsafe { GlobalMemoryStatusEx(&mut m) }.is_ok() {
            m.dwMemoryLoad.min(100) as u8
        } else {
            0
        }
    }
}

#[cfg(not(windows))]
mod platform {
    #[derive(Default)]
    pub struct CpuSampler;
    impl CpuSampler {
        pub fn sample(&mut self) -> u8 {
            0
        }
    }
    pub fn ram() -> u8 {
        0
    }
}
