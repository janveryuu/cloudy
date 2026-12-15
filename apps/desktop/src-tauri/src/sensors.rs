//! PC sensors for the dock's System popover, the stat pills and the island's
//! game mode: CPU, memory, GPU, disk, network and the busiest apps.
//!
//! One thread samples once a second, and only while something shows the data:
//! the dock (CPU / GPU / RAM pills), game mode, or an open panel that asked
//! with [`sensors_watch`]. The heavy parts (per-app usage, disk and network
//! counters, the NVIDIA driver library) run only while a panel watches. NVML
//! is never polled in the background: on a laptop it can keep the discrete
//! GPU awake and drain the battery. The always-on GPU figure comes from
//! Windows' own GPU engine counters instead.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

/// Samples kept for the sparklines (one a second).
pub const HISTORY: usize = 60;
/// A watcher that hasn't renewed for this long is dropped (its window closed).
const WATCH_TTL: Duration = Duration::from_secs(6);

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Gpu {
    pub name: String,
    /// 0..=100
    pub usage: Option<u8>,
    /// °C
    pub temp: Option<u8>,
    pub vram_used_mb: Option<u32>,
    pub vram_total_mb: Option<u32>,
    pub clock_mhz: Option<u32>,
    pub power_w: Option<f32>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppUse {
    pub name: String,
    /// Full exe path, for its icon.
    pub exe: String,
    /// Share of the whole CPU, 0..=100.
    pub cpu: f32,
    pub mem_mb: u32,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    pub cpu: Vec<u8>,
    pub gpu: Vec<u8>,
    pub ram: Vec<u8>,
}

/// Cheap figures, sampled whenever anything shows them.
#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Basic {
    pub cpu: u8,
    pub ram: u8,
    pub gpu: Option<u8>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// UTC ms
    pub at: i64,
    pub cpu: u8,
    pub cpu_name: String,
    pub cpu_mhz: Option<u32>,
    pub cores: u32,
    pub threads: u32,
    pub ram: u8,
    pub ram_used_gb: f32,
    pub ram_total_gb: f32,
    pub gpu: Option<Gpu>,
    pub disk_read_bps: Option<u64>,
    pub disk_write_bps: Option<u64>,
    pub net_down_bps: Option<u64>,
    pub net_up_bps: Option<u64>,
    pub top_cpu: Vec<AppUse>,
    pub top_mem: Vec<AppUse>,
    /// From the optional elevated helper (see helper.rs); None without it.
    pub cpu_temp: Option<f32>,
    pub history: History,
}

/// Game mode wants the basic figures even when the dock is off.
pub static GAME_ACTIVE: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);
static WATCHERS: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());
static LAST: Mutex<Option<Snapshot>> = Mutex::new(None);
static BASIC: Mutex<Basic> = Mutex::new(Basic { cpu: 0, ram: 0, gpu: None });
static HIST: Mutex<(VecDeque<u8>, VecDeque<u8>, VecDeque<u8>)> = Mutex::new((VecDeque::new(), VecDeque::new(), VecDeque::new()));
/// CPU temperature reported by the helper (°C), with when it arrived.
static CPU_TEMP: Mutex<Option<(f32, Instant)>> = Mutex::new(None);
/// 3D engine use per process (pid to %), from the last sample.
static GPU_PIDS: Mutex<Option<HashMap<u32, f64>>> = Mutex::new(None);

/// How hard one process works the GPU right now (0..=100), for game detection.
pub fn gpu_of(pid: u32) -> f64 {
    GPU_PIDS.lock().ok().and_then(|g| g.as_ref().and_then(|m| m.get(&pid).copied())).unwrap_or(0.0)
}

/// "pid_1234_luid_0x0_0x1_phys_0_eng_0_engtype_3D" is process 1234.
pub fn pid_of_instance(name: &str) -> Option<u32> {
    name.strip_prefix("pid_")?.split('_').next()?.parse().ok()
}

/// A panel shows the full figures: call when it opens and every few seconds
/// while open; `on: false` when it closes.
#[tauri::command]
pub fn sensors_watch(id: String, on: bool) -> Option<Snapshot> {
    if let Ok(mut w) = WATCHERS.lock() {
        w.retain(|(i, _)| i != &id);
        if on {
            w.push((id, Instant::now()));
        }
    }
    LAST.lock().ok().and_then(|s| s.clone())
}


/// The helper's CPU temperature, dropped once it goes stale.
pub fn set_cpu_temp(t: Option<f32>) {
    if let Ok(mut c) = CPU_TEMP.lock() {
        *c = t.filter(|v| v.is_finite() && (1.0..130.0).contains(v)).map(|v| (v, Instant::now()));
    }
}

fn cpu_temp() -> Option<f32> {
    CPU_TEMP.lock().ok().and_then(|c| c.filter(|(_, at)| at.elapsed() < Duration::from_secs(5)).map(|(v, _)| v))
}

fn watched() -> bool {
    WATCHERS
        .lock()
        .map(|mut w| {
            w.retain(|(_, at)| at.elapsed() < WATCH_TTL);
            !w.is_empty()
        })
        .unwrap_or(false)
}

fn push(q: &mut VecDeque<u8>, v: u8) {
    if q.len() == HISTORY {
        q.pop_front();
    }
    q.push_back(v);
}

/// Top `n` by a key, biggest first, ignoring zeros.
pub fn top_by(apps: &[AppUse], n: usize, key: impl Fn(&AppUse) -> f32) -> Vec<AppUse> {
    let mut v: Vec<AppUse> = apps.iter().filter(|a| key(a) > 0.0).cloned().collect();
    v.sort_by(|a, b| key(b).partial_cmp(&key(a)).unwrap_or(std::cmp::Ordering::Equal));
    v.truncate(n);
    v
}

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("cloudy-sensors".into()).spawn(move || {
        let mut s = platform::Sampler::default();
        let mut nvml: Option<platform::Nvml> = None;
        let mut nvml_tried = false;
        loop {
            std::thread::sleep(Duration::from_millis(1000));
            let full = watched();
            let game = GAME_ACTIVE.load(Ordering::Relaxed);
            let dock = crate::dock::enabled();
            if !(full || game || dock) {
                s.idle();
                continue;
            }
            let b = s.basic();
            if let Ok(mut cur) = BASIC.lock() {
                *cur = b;
            }
            if let Ok(mut h) = HIST.lock() {
                push(&mut h.0, b.cpu);
                push(&mut h.1, b.gpu.unwrap_or(0));
                push(&mut h.2, b.ram);
            }
            if dock {
                crate::dock::stats::publish(&app, b);
            }
            // Full figures: only while a panel or game mode shows them (the GPU is awake then anyway).
            if !(full || game) {
                continue;
            }
            if !nvml_tried {
                nvml_tried = true;
                nvml = platform::Nvml::load();
            }
            if let Some(r) = crate::helper::read_any() {
                set_cpu_temp(r.cpu_temp.map(|t| t as f32));
            }
            let snap = s.full(b, nvml.as_ref(), full, cpu_temp());
            if let Ok(mut l) = LAST.lock() {
                *l = Some(snap.clone());
            }
            let _ = app.emit("sensors://snapshot", snap);
        }
    });
}

fn history() -> History {
    HIST.lock()
        .map(|h| History { cpu: h.0.iter().copied().collect(), gpu: h.1.iter().copied().collect(), ram: h.2.iter().copied().collect() })
        .unwrap_or_default()
}

#[cfg(windows)]
mod platform {
    use super::{history, top_by, AppUse, Basic, Gpu, HashMap, Snapshot};
    use std::ffi::c_void;
    use windows::core::{w, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, FILETIME, HMODULE};
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
    use windows::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhGetFormattedCounterValue, PdhOpenQueryW, PDH_FMT_COUNTERVALUE,
        PDH_FMT, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY,
    };
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX};
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::System::Threading::{GetProcessTimes, GetSystemTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

    /// Doubles, not capped at 100 (GPU engines and byte rates go past it).
    const FMT: PDH_FMT = PDH_FMT(PDH_FMT_DOUBLE.0 | 0x8000);

    fn ticks(f: FILETIME) -> u64 {
        (u64::from(f.dwHighDateTime) << 32) | u64::from(f.dwLowDateTime)
    }

    /// A PDH query with named counters; rate counters need two collections.
    struct Pdh {
        q: PDH_HQUERY,
        counters: Vec<(&'static str, PDH_HCOUNTER)>,
    }

    impl Pdh {
        fn open(paths: &[(&'static str, PCWSTR)]) -> Option<Self> {
            let mut q = PDH_HQUERY::default();
            // SAFETY: out-param query handle.
            if unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut q) } != 0 {
                return None;
            }
            let mut counters = Vec::new();
            for (name, path) in paths {
                let mut c = PDH_HCOUNTER::default();
                // SAFETY: valid query, static wide path. English names work on every Windows language.
                if unsafe { PdhAddEnglishCounterW(q, *path, 0, &mut c) } == 0 {
                    counters.push((*name, c));
                }
            }
            // SAFETY: first collection primes the rate counters.
            unsafe { PdhCollectQueryData(q) };
            Some(Self { q, counters })
        }

        fn collect(&self) {
            // SAFETY: valid query.
            unsafe { PdhCollectQueryData(self.q) };
        }

        fn counter(&self, name: &str) -> Option<PDH_HCOUNTER> {
            self.counters.iter().find(|(n, _)| *n == name).map(|(_, c)| *c)
        }

        fn value(&self, name: &str) -> Option<f64> {
            let c = self.counter(name)?;
            let mut v = PDH_FMT_COUNTERVALUE::default();
            // SAFETY: out-param value of a counter we own.
            let ok = unsafe { PdhGetFormattedCounterValue(c, FMT, None, &mut v) } == 0;
            // SAFETY: doubleValue is the active member for PDH_FMT_DOUBLE.
            (ok && v.CStatus == 0).then_some(unsafe { v.Anonymous.doubleValue })
        }

        /// Every instance of a wildcard counter: (instance name, value).
        fn array(&self, name: &str) -> Vec<(String, f64)> {
            let Some(c) = self.counter(name) else { return Vec::new() };
            let (mut size, mut count) = (0u32, 0u32);
            // SAFETY: size query, then a buffer of that size.
            unsafe { PdhGetFormattedCounterArrayW(c, FMT, &mut size, &mut count, None) };
            if size == 0 {
                return Vec::new();
            }
            let mut buf = vec![0u8; size as usize];
            let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            // SAFETY: buffer is `size` bytes as PDH asked.
            if unsafe { PdhGetFormattedCounterArrayW(c, FMT, &mut size, &mut count, Some(items)) } != 0 {
                return Vec::new();
            }
            (0..count as usize)
                .filter_map(|i| {
                    // SAFETY: PDH wrote `count` items into the buffer; names point inside it.
                    let it = unsafe { &*items.add(i) };
                    if it.FmtValue.CStatus != 0 {
                        return None;
                    }
                    let name = unsafe { it.szName.to_string() }.ok()?;
                    Some((name, unsafe { it.FmtValue.Anonymous.doubleValue }))
                })
                .collect()
        }
    }

    impl Drop for Pdh {
        fn drop(&mut self) {
            // SAFETY: our own query.
            unsafe { PdhCloseQuery(self.q) };
        }
    }

    /// The NVIDIA driver's management library, loaded from System32 only.
    pub struct Nvml {
        _lib: HMODULE,
        dev: *mut c_void,
        name: String,
        temp: unsafe extern "C" fn(*mut c_void, u32, *mut u32) -> i32,
        util: unsafe extern "C" fn(*mut c_void, *mut [u32; 2]) -> i32,
        mem: unsafe extern "C" fn(*mut c_void, *mut [u64; 3]) -> i32,
        clock: unsafe extern "C" fn(*mut c_void, u32, *mut u32) -> i32,
        power: unsafe extern "C" fn(*mut c_void, *mut u32) -> i32,
    }

    // SAFETY: NVML handles are thread-safe per NVIDIA's docs; only the sensor thread uses this.
    unsafe impl Send for Nvml {}

    impl Nvml {
        #[allow(unused_unsafe, clippy::missing_transmute_annotations)]
        pub fn load() -> Option<Self> {
            // SAFETY: System32-only search, so a planted nvml.dll elsewhere is never loaded.
            let lib = unsafe { LoadLibraryExW(w!("nvml.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32) }.ok()?;
            macro_rules! sym {
                ($n:literal) => {{
                    // SAFETY: symbol from the library we just loaded; the types match NVML's C API.
                    let p = unsafe { GetProcAddress(lib, windows::core::s!($n)) }?;
                    unsafe { std::mem::transmute::<unsafe extern "system" fn() -> isize, _>(p) }
                }};
            }
            let init: unsafe extern "C" fn() -> i32 = sym!("nvmlInit_v2");
            let by_index: unsafe extern "C" fn(u32, *mut *mut c_void) -> i32 = sym!("nvmlDeviceGetHandleByIndex_v2");
            let get_name: unsafe extern "C" fn(*mut c_void, *mut u8, u32) -> i32 = sym!("nvmlDeviceGetName");
            // SAFETY: NVML calls with valid out-params.
            unsafe {
                if init() != 0 {
                    return None;
                }
                let mut dev = std::ptr::null_mut();
                if by_index(0, &mut dev) != 0 {
                    return None;
                }
                let mut buf = [0u8; 96];
                let name = if get_name(dev, buf.as_mut_ptr(), buf.len() as u32) == 0 {
                    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
                    String::from_utf8_lossy(&buf[..end]).into_owned()
                } else {
                    "NVIDIA GPU".into()
                };
                Some(Self {
                    _lib: lib,
                    dev,
                    name,
                    temp: sym!("nvmlDeviceGetTemperature"),
                    util: sym!("nvmlDeviceGetUtilizationRates"),
                    mem: sym!("nvmlDeviceGetMemoryInfo"),
                    clock: sym!("nvmlDeviceGetClockInfo"),
                    power: sym!("nvmlDeviceGetPowerUsage"),
                })
            }
        }

        fn read(&self) -> Gpu {
            let (mut t, mut u, mut m, mut c, mut p) = (0u32, [0u32; 2], [0u64; 3], 0u32, 0u32);
            // SAFETY: NVML getters with valid out-params on a live handle.
            unsafe {
                Gpu {
                    name: self.name.clone(),
                    temp: ((self.temp)(self.dev, 0, &mut t) == 0).then_some(t.min(255) as u8),
                    usage: ((self.util)(self.dev, &mut u) == 0).then_some(u[0].min(100) as u8),
                    vram_total_mb: ((self.mem)(self.dev, &mut m) == 0).then_some((m[0] / 1_048_576) as u32),
                    vram_used_mb: (m[0] > 0).then_some((m[2] / 1_048_576) as u32),
                    clock_mhz: ((self.clock)(self.dev, 0, &mut c) == 0).then_some(c),
                    power_w: ((self.power)(self.dev, &mut p) == 0).then_some(p as f32 / 1000.0),
                }
            }
        }
    }

    #[derive(Default)]
    pub struct Sampler {
        prev_cpu: Option<(u64, u64)>,
        gpu_q: Option<Pdh>,
        full_q: Option<Pdh>,
        procs_prev: HashMap<u32, u64>,
        procs_at: Option<std::time::Instant>,
        cpu_info: Option<(String, u32, u32, Option<u32>)>,
        gpu_name: Option<String>,
    }

    impl Sampler {
        /// Nothing shows the data: drop the counters.
        pub fn idle(&mut self) {
            self.gpu_q = None;
            self.full_q = None;
            self.procs_prev.clear();
            self.procs_at = None;
        }

        fn cpu(&mut self) -> u8 {
            let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
            // SAFETY: writes three FILETIMEs.
            if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
                return 0;
            }
            let total = ticks(kernel) + ticks(user);
            let idle = ticks(idle);
            let pct = match self.prev_cpu {
                Some((pt, pi)) if total > pt => (((1.0 - idle.saturating_sub(pi) as f64 / (total - pt) as f64) * 100.0).clamp(0.0, 100.0)).round() as u8,
                _ => 0,
            };
            self.prev_cpu = Some((total, idle));
            pct
        }

        pub fn basic(&mut self) -> Basic {
            if self.gpu_q.is_none() {
                self.gpu_q = Pdh::open(&[("gpu", w!("\\GPU Engine(*engtype_3D)\\Utilization Percentage"))]);
            }
            let gpu = self.gpu_q.as_ref().and_then(|q| {
                q.collect();
                let items = q.array("gpu");
                let mut per: HashMap<u32, f64> = HashMap::new();
                for (name, v) in &items {
                    if let Some(pid) = super::pid_of_instance(name) {
                        *per.entry(pid).or_insert(0.0) += v;
                    }
                }
                if let Ok(mut g) = super::GPU_PIDS.lock() {
                    *g = Some(per);
                }
                (!items.is_empty()).then(|| items.iter().map(|(_, v)| v).sum::<f64>().clamp(0.0, 100.0).round() as u8)
            });
            Basic { cpu: self.cpu(), ram: mem().0, gpu }
        }

        fn cpu_info(&mut self) -> (String, u32, u32, Option<u32>) {
            self.cpu_info.get_or_insert_with(cpu_info).clone()
        }

        pub fn full(&mut self, b: Basic, nvml: Option<&Nvml>, with_apps: bool, cpu_temp: Option<f32>) -> Snapshot {
            if self.full_q.is_none() {
                self.full_q = Pdh::open(&[
                    ("perf", w!("\\Processor Information(_Total)\\% Processor Performance")),
                    ("read", w!("\\PhysicalDisk(_Total)\\Disk Read Bytes/sec")),
                    ("write", w!("\\PhysicalDisk(_Total)\\Disk Write Bytes/sec")),
                    ("down", w!("\\Network Interface(*)\\Bytes Received/sec")),
                    ("up", w!("\\Network Interface(*)\\Bytes Sent/sec")),
                    ("vram", w!("\\GPU Adapter Memory(*)\\Dedicated Usage")),
                ]);
            }
            let (name, cores, threads, base_mhz) = self.cpu_info();
            let apps = if with_apps { self.apps() } else { Vec::new() };
            let gpu_name = if nvml.is_none() && b.gpu.is_some() { self.gpu_name.get_or_insert_with(gpu_name).clone() } else { String::new() };
            let q = self.full_q.as_ref();
            if let Some(q) = q {
                q.collect();
            }
            let val = |n: &str| q.and_then(|q| q.value(n));
            let sum = |n: &str| q.map(|q| q.array(n).iter().map(|(_, v)| v).sum::<f64>());
            // Effective clock, like Task Manager: base clock × performance share.
            let cpu_mhz = match (base_mhz, val("perf")) {
                (Some(base), Some(p)) if p > 0.0 => Some((base as f64 * p / 100.0).round() as u32),
                (base, _) => base,
            };
            let (ram, used, total) = mem();
            let gpu = match nvml {
                Some(n) => Some(n.read()),
                None => b.gpu.map(|usage| Gpu {
                    name: gpu_name,
                    usage: Some(usage),
                    vram_used_mb: q.map(|q| q.array("vram").iter().map(|(_, v)| *v).fold(0.0, f64::max)).map(|v| (v / 1_048_576.0) as u32),
                    ..Default::default()
                }),
            };
            Snapshot {
                at: crate::agents::now_ms(),
                cpu: b.cpu,
                cpu_name: name,
                cpu_mhz,
                cores,
                threads,
                ram,
                ram_used_gb: used,
                ram_total_gb: total,
                gpu,
                disk_read_bps: val("read").map(|v| v as u64),
                disk_write_bps: val("write").map(|v| v as u64),
                net_down_bps: sum("down").map(|v| v as u64),
                net_up_bps: sum("up").map(|v| v as u64),
                top_cpu: top_by(&apps, 3, |a| a.cpu),
                top_mem: top_by(&apps, 3, |a| a.mem_mb as f32),
                cpu_temp,
                history: history(),
            }
        }

        /// CPU share and memory of every app, grouped by exe (Chrome's many processes are one).
        fn apps(&mut self) -> Vec<AppUse> {
            let now = std::time::Instant::now();
            let dt = self.procs_at.map(|t| now.duration_since(t).as_secs_f64()).unwrap_or(0.0);
            self.procs_at = Some(now);
            let threads = self.cpu_info().2.max(1) as f64;
            let mut next: HashMap<u32, u64> = HashMap::new();
            let mut by_exe: HashMap<String, AppUse> = HashMap::new();
            // SAFETY: process snapshot, walked with a correctly sized entry.
            let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else { return Vec::new() };
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut ok = unsafe { Process32FirstW(snap, &mut e) }.is_ok();
            while ok {
                let pid = e.th32ProcessID;
                if pid > 4 {
                    if let Some((path, cpu_ticks, mem_bytes)) = proc_info(pid) {
                        next.insert(pid, cpu_ticks);
                        let cpu = match (self.procs_prev.get(&pid), dt > 0.2) {
                            // 100 ns ticks over wall time, as a share of every logical core.
                            (Some(prev), true) => ((cpu_ticks.saturating_sub(*prev) as f64 / 1e7) / dt / threads * 100.0) as f32,
                            _ => 0.0,
                        };
                        let stem = path.rsplit('\\').next().unwrap_or(&path).trim_end_matches(".exe").trim_end_matches(".EXE").to_string();
                        let key = path.to_ascii_lowercase();
                        let entry = by_exe.entry(key).or_insert_with(|| AppUse { name: crate::mixer::pretty_name(&stem), exe: path.clone(), cpu: 0.0, mem_mb: 0 });
                        entry.cpu += cpu;
                        entry.mem_mb += (mem_bytes / 1_048_576) as u32;
                    }
                }
                ok = unsafe { Process32NextW(snap, &mut e) }.is_ok();
            }
            // SAFETY: our snapshot handle.
            let _ = unsafe { CloseHandle(snap) };
            self.procs_prev = next;
            by_exe
                .into_values()
                .filter(|a| !a.exe.to_ascii_lowercase().contains("\\windows\\system32\\") || a.name.eq_ignore_ascii_case("explorer"))
                .map(|mut a| {
                    a.cpu = (a.cpu * 10.0).round() / 10.0;
                    a
                })
                .collect()
        }
    }

    /// Exe path, total CPU time (100 ns) and private memory of one process.
    fn proc_info(pid: u32) -> Option<(String, u64, u64)> {
        // SAFETY: limited query rights work for other users' apps; the handle is closed below.
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 520];
            let mut len = buf.len() as u32;
            let path = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
                .ok()
                .map(|_| String::from_utf16_lossy(&buf[..len as usize]));
            let (mut c, mut x, mut k, mut u) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
            let cpu = GetProcessTimes(h, &mut c, &mut x, &mut k, &mut u).ok().map(|_| ticks(k) + ticks(u));
            let mut m = PROCESS_MEMORY_COUNTERS_EX { cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32, ..Default::default() };
            let mem = GetProcessMemoryInfo(h, &mut m as *mut _ as *mut PROCESS_MEMORY_COUNTERS, m.cb).ok().map(|_| m.PrivateUsage as u64);
            let _ = CloseHandle(h);
            Some((path?, cpu?, mem.unwrap_or(0)))
        }
    }

    /// (load %, used GB, total GB)
    fn mem() -> (u8, f32, f32) {
        let mut m = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        // SAFETY: dwLength set as required.
        if unsafe { GlobalMemoryStatusEx(&mut m) }.is_err() {
            return (0, 0.0, 0.0);
        }
        let gb = |b: u64| (b as f64 / 1_073_741_824.0) as f32;
        (m.dwMemoryLoad.min(100) as u8, gb(m.ullTotalPhys - m.ullAvailPhys), gb(m.ullTotalPhys))
    }

    fn reg_sz(key: PCWSTR, value: PCWSTR) -> Option<String> {
        let mut buf = [0u16; 256];
        let mut size = (buf.len() * 2) as u32;
        // SAFETY: fixed buffer with its byte size.
        unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, key, value, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as *mut c_void), Some(&mut size)) }.ok().ok()?;
        let s = String::from_utf16_lossy(&buf[..(size as usize / 2).saturating_sub(1)]);
        Some(s.split_whitespace().collect::<Vec<_>>().join(" "))
    }

    /// (model, physical cores, logical threads, base MHz)
    fn cpu_info() -> (String, u32, u32, Option<u32>) {
        let key = w!("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0");
        let name = reg_sz(key, w!("ProcessorNameString")).unwrap_or_else(|| "Processor".into());
        let mut mhz = 0u32;
        let mut size = 4u32;
        // SAFETY: DWORD out-param.
        let base = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, key, w!("~MHz"), RRF_RT_REG_DWORD, None, Some(&mut mhz as *mut u32 as *mut c_void), Some(&mut size)) }
            .ok()
            .ok()
            .map(|_| mhz);
        let threads = std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(1);
        (name, physical_cores().unwrap_or(threads), threads, base)
    }

    fn physical_cores() -> Option<u32> {
        use windows::Win32::System::SystemInformation::{GetLogicalProcessorInformationEx, RelationProcessorCore, SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX};
        let mut len = 0u32;
        // SAFETY: size query, then a buffer of that size; records are walked by their own Size.
        unsafe {
            let _ = GetLogicalProcessorInformationEx(RelationProcessorCore, None, &mut len);
            let mut buf = vec![0u8; len as usize];
            GetLogicalProcessorInformationEx(RelationProcessorCore, Some(buf.as_mut_ptr() as *mut SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX), &mut len).ok()?;
            let (mut off, mut n) = (0usize, 0u32);
            while off < len as usize {
                let rec = &*(buf.as_ptr().add(off) as *const SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX);
                n += 1;
                off += rec.Size as usize;
                if rec.Size == 0 {
                    break;
                }
            }
            Some(n)
        }
    }

    /// The display adapter with the most dedicated memory (the gaming GPU on a laptop).
    fn gpu_name() -> String {
        use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
        // SAFETY: DXGI enumeration doesn't wake a sleeping GPU; adapters are dropped at once.
        unsafe {
            let Ok(f) = CreateDXGIFactory1::<IDXGIFactory1>() else { return "Graphics".into() };
            let mut best: Option<(usize, String)> = None;
            let mut i = 0;
            while let Ok(a) = f.EnumAdapters1(i) {
                i += 1;
                let Ok(d) = a.GetDesc1() else { continue };
                if d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
                    continue;
                }
                let end = d.Description.iter().position(|&c| c == 0).unwrap_or(d.Description.len());
                let name = String::from_utf16_lossy(&d.Description[..end]);
                if best.as_ref().is_none_or(|(m, _)| d.DedicatedVideoMemory > *m) {
                    best = Some((d.DedicatedVideoMemory, name));
                }
            }
            best.map(|(_, n)| n).unwrap_or_else(|| "Graphics".into())
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{Basic, Gpu, Snapshot};
    pub struct Nvml;
    impl Nvml {
        pub fn load() -> Option<Self> {
            None
        }
    }
    #[derive(Default)]
    pub struct Sampler;
    impl Sampler {
        pub fn idle(&mut self) {}
        pub fn basic(&mut self) -> Basic {
            Basic::default()
        }
        pub fn full(&mut self, b: Basic, _: Option<&Nvml>, _: bool, cpu_temp: Option<f32>) -> Snapshot {
            let _: Option<Gpu> = None;
            Snapshot { cpu: b.cpu, ram: b.ram, cpu_temp, history: super::history(), ..Default::default() }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{push, top_by, AppUse, HISTORY};
    use std::collections::VecDeque;

    fn app(name: &str, cpu: f32, mem: u32) -> AppUse {
        AppUse { name: name.into(), exe: String::new(), cpu, mem_mb: mem }
    }

    #[test]
    fn busiest_apps_first_and_idle_ones_left_out() {
        let apps = [app("a", 1.0, 900), app("b", 30.0, 10), app("c", 0.0, 50), app("d", 5.0, 0)];
        let cpu: Vec<_> = top_by(&apps, 3, |a| a.cpu).into_iter().map(|a| a.name).collect();
        assert_eq!(cpu, ["b", "d", "a"]);
        let mem: Vec<_> = top_by(&apps, 2, |a| a.mem_mb as f32).into_iter().map(|a| a.name).collect();
        assert_eq!(mem, ["a", "c"]);
    }

    #[test]
    fn gpu_engine_instances_name_their_process() {
        assert_eq!(super::pid_of_instance("pid_1234_luid_0x00000000_0x0000D1F2_phys_0_eng_0_engtype_3D"), Some(1234));
        assert_eq!(super::pid_of_instance("_Total"), None);
    }

    #[test]
    fn history_keeps_the_last_minute() {
        let mut q = VecDeque::new();
        for i in 0..(HISTORY + 5) {
            push(&mut q, i as u8);
        }
        assert_eq!(q.len(), HISTORY);
        assert_eq!(q.front(), Some(&5));
    }

    #[test]
    fn samples_without_crashing() {
        let mut s = super::platform::Sampler::default();
        let _ = s.basic();
        std::thread::sleep(std::time::Duration::from_millis(250));
        let b = s.basic();
        assert!(b.cpu <= 100 && b.ram <= 100);
        let snap = s.full(b, None, true, None);
        assert!(snap.threads >= 1);
    }
}

#[cfg(test)]
mod live {
    /// `cargo test --lib live_values -- --ignored --nocapture` prints this PC's real figures.
    #[test]
    #[ignore]
    fn live_values() {
        let mut s = super::platform::Sampler::default();
        let nvml = super::platform::Nvml::load();
        let _ = s.basic();
        let _ = s.full(super::Basic::default(), nvml.as_ref(), true, None);
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let b = s.basic();
        println!("{:#?}", s.full(b, nvml.as_ref(), true, None));
        println!("wifi: {:#?}", crate::net::tests::net_wifi_blocking());
        println!("outputs: {:#?}", crate::audio_out::tests::outputs_blocking());
    }
}
