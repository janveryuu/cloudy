// No console window: this runs at every sign-in.
#![cfg_attr(windows, windows_subsystem = "windows")]

//! Cloudy Sensors: the optional elevated helper behind the island's game mode.
//!
//! Windows only lets administrators read two things Cloudy wants for gaming:
//! - the frame rate of each app, from the graphics stack's "present" events
//!   (ETW, the way PresentMon and the Xbox Game Bar count frames), and
//! - the CPU temperature (ACPI thermal zones or the laptop maker's sensor).
//!
//! This program runs at sign-in with admin rights (a scheduled task the user
//! approves once) from Program Files, where only administrators can change
//! it. It writes one small JSON file for Cloudy every second and reads no
//! input at all, so nothing can steer it.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Presents counted per process since the last write.
static COUNTS: Mutex<Option<HashMap<u32, u32>>> = Mutex::new(None);
static EVENTS: AtomicU32 = AtomicU32::new(0);

fn out_path() -> Option<PathBuf> {
    // Same folder the app keeps its data in (%LOCALAPPDATA%\app.cloudy.desktop).
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("app.cloudy.desktop").join("sensors-helper.json"))
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--version") {
        println!("cloudy-sensors {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    // Setup, run once with admin rights from Cloudy's own copy of this file.
    if args.iter().any(|a| a == "--install") {
        std::process::exit(match setup::install() {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("{e}");
                1
            }
        });
    }
    if args.iter().any(|a| a == "--uninstall") {
        setup::uninstall();
        return;
    }
    let Some(path) = out_path() else { return };
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    #[cfg(windows)]
    {
        std::thread::spawn(platform::run_etw);
        let mut temps = platform::Temps::default();
        let mut last = Instant::now();
        let mut temp: Option<f64> = None;
        let mut tick = 0u32;
        loop {
            std::thread::sleep(Duration::from_millis(1000));
            let dt = last.elapsed().as_secs_f64().max(0.2);
            last = Instant::now();
            let counts = COUNTS.lock().ok().and_then(|mut c| c.replace(HashMap::new())).unwrap_or_default();
            // Temperature every other second is plenty.
            if tick.is_multiple_of(2) {
                temp = temps.read();
            }
            tick = tick.wrapping_add(1);
            let fps: serde_json::Map<String, serde_json::Value> = counts
                .into_iter()
                .filter(|(_, n)| *n > 0)
                .map(|(pid, n)| (pid.to_string(), serde_json::json!(((n as f64 / dt) * 10.0).round() / 10.0)))
                .collect();
            let body = serde_json::json!({
                "at": now_ms() as u64,
                "fps": fps,
                "cpuTemp": temp,
                "etw": EVENTS.load(Ordering::Relaxed) > 0,
                "tempSource": temps.note,
                "version": env!("CARGO_PKG_VERSION"),
            });
            // Write then rename, so Cloudy never reads half a file.
            let tmp = path.with_extension("tmp");
            if std::fs::write(&tmp, body.to_string()).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }
}

/// Install: copy into Program Files (admin-only), and start at sign-in with
/// admin rights for this user only. Uninstall undoes both.
mod setup {
    use std::path::PathBuf;
    use std::process::Command;

    pub const TASK: &str = "Cloudy Sensors";

    fn dest_dir() -> PathBuf {
        PathBuf::from(std::env::var_os("ProgramFiles").unwrap_or_else(|| "C:\\Program Files".into())).join("Cloudy Sensors")
    }

    fn quiet(cmd: &mut Command) -> std::io::Result<std::process::ExitStatus> {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // no console window
        }
        cmd.status()
    }

    pub fn install() -> Result<(), String> {
        let me = std::env::current_exe().map_err(|e| e.to_string())?;
        let dir = dest_dir();
        std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
        let dest = dir.join("cloudy-sensors.exe");
        // A running copy holds the file: stop it first.
        let _ = quiet(Command::new("schtasks").args(["/End", "/TN", TASK]));
        std::thread::sleep(std::time::Duration::from_millis(400));
        if me != dest {
            std::fs::copy(&me, &dest).map_err(|e| format!("Couldn't copy the helper: {e}"))?;
        }
        let user = match (std::env::var("USERDOMAIN"), std::env::var("USERNAME")) {
            (Ok(d), Ok(u)) => format!("{d}\\{u}"),
            (_, Ok(u)) => u,
            _ => return Err("Couldn't tell which user to set this up for.".into()),
        };
        let run = format!("\"{}\"", dest.display());
        let ok = quiet(Command::new("schtasks").args(["/Create", "/F", "/TN", TASK, "/SC", "ONLOGON", "/RL", "HIGHEST", "/IT", "/RU", &user, "/TR", &run]))
            .map(|s| s.success())
            .unwrap_or(false);
        if !ok {
            return Err("Windows didn't accept the sign-in task.".into());
        }
        let _ = quiet(Command::new("schtasks").args(["/Run", "/TN", TASK]));
        Ok(())
    }

    pub fn uninstall() {
        let _ = quiet(Command::new("schtasks").args(["/End", "/TN", TASK]));
        let _ = quiet(Command::new("schtasks").args(["/Delete", "/F", "/TN", TASK]));
        let pid = std::process::id().to_string();
        let _ = quiet(Command::new("taskkill").args(["/F", "/IM", "cloudy-sensors.exe", "/FI", &format!("PID ne {pid}")]));
        std::thread::sleep(std::time::Duration::from_millis(500));
        let _ = std::fs::remove_dir_all(dest_dir());
        if let Some(p) = super::out_path() {
            let _ = std::fs::remove_file(p);
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::{COUNTS, EVENTS};
    use std::collections::HashMap;
    use std::sync::atomic::Ordering;
    use windows::core::{w, BSTR, GUID, PCWSTR, PWSTR};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoInitializeSecurity, CoSetProxyBlanket, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL, RPC_C_AUTHN_LEVEL_DEFAULT, RPC_C_IMP_LEVEL_IMPERSONATE};
    use windows::Win32::System::Diagnostics::Etw::{
        ControlTraceW, EnableTraceEx2, OpenTraceW, ProcessTrace, StartTraceW, CONTROLTRACE_HANDLE, EVENT_CONTROL_CODE_ENABLE_PROVIDER, EVENT_RECORD, EVENT_TRACE_CONTROL_STOP, EVENT_TRACE_LOGFILEW, EVENT_TRACE_PROPERTIES,
        EVENT_TRACE_REAL_TIME_MODE, PROCESS_TRACE_MODE_EVENT_RECORD, PROCESS_TRACE_MODE_REAL_TIME, WNODE_FLAG_TRACED_GUID,
    };
    use windows::Win32::System::Variant::{VariantClear, VARIANT};
    use windows::Win32::System::Wmi::{IWbemClassObject, IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY, WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_GENERIC_FLAG_TYPE, WBEM_INFINITE};

    /// Microsoft-Windows-DXGI: Present_Start (event 42) fires once per frame a D3D10-12 app shows
    /// (Vulkan and OpenGL games on NVIDIA/AMD present through DXGI by default too).
    const DXGI: GUID = GUID::from_u128(0xca11c036_0102_4a2d_a6ad_f03cfed5d3c9);
    /// Microsoft-Windows-D3D9: Present_Start (event 1), for older games.
    const D3D9: GUID = GUID::from_u128(0x783aca0a_790e_4d7f_8451_aa850511c6b9);
    const SESSION: PCWSTR = w!("CloudySensorsFps");

    unsafe extern "system" fn on_event(rec: *mut EVENT_RECORD) {
        let Some(r) = rec.as_ref() else { return };
        let h = &r.EventHeader;
        let id = h.EventDescriptor.Id;
        if (h.ProviderId == DXGI && id == 42) || (h.ProviderId == D3D9 && id == 1) {
            EVENTS.fetch_add(1, Ordering::Relaxed);
            if let Ok(mut c) = COUNTS.lock() {
                *c.get_or_insert_with(HashMap::new).entry(h.ProcessId).or_insert(0) += 1;
            }
        }
    }

    /// EVENT_TRACE_PROPERTIES followed by room for the session name, as ETW expects.
    #[repr(C)]
    struct Props {
        p: EVENT_TRACE_PROPERTIES,
        name: [u16; 64],
    }

    fn props() -> Box<Props> {
        // SAFETY: plain-old-data struct, zeroed is a valid start.
        let mut b: Box<Props> = Box::new(unsafe { std::mem::zeroed() });
        b.p.Wnode.BufferSize = std::mem::size_of::<Props>() as u32;
        b.p.Wnode.Flags = WNODE_FLAG_TRACED_GUID;
        b.p.Wnode.ClientContext = 1; // QPC timestamps
        b.p.LogFileMode = EVENT_TRACE_REAL_TIME_MODE;
        b.p.LoggerNameOffset = std::mem::size_of::<EVENT_TRACE_PROPERTIES>() as u32;
        b
    }

    /// Run the real-time trace forever (restarting it if it stops).
    pub fn run_etw() {
        loop {
            // SAFETY: ETW session calls with properly sized buffers; the callback only counts.
            unsafe {
                // A session left over from a crash would block ours.
                let mut stop = props();
                let _ = ControlTraceW(CONTROLTRACE_HANDLE::default(), SESSION, &mut stop.p, EVENT_TRACE_CONTROL_STOP);
                let mut handle = CONTROLTRACE_HANDLE::default();
                let mut p = props();
                if StartTraceW(&mut handle, SESSION, &mut p.p).is_err() {
                    std::thread::sleep(std::time::Duration::from_secs(10));
                    continue;
                }
                for g in [DXGI, D3D9] {
                    let _ = EnableTraceEx2(handle, &g, EVENT_CONTROL_CODE_ENABLE_PROVIDER.0, 4, u64::MAX, 0, 0, None);
                }
                let mut name: Vec<u16> = "CloudySensorsFps".encode_utf16().chain(Some(0)).collect();
                let mut log: EVENT_TRACE_LOGFILEW = std::mem::zeroed();
                log.LoggerName = PWSTR(name.as_mut_ptr());
                log.Anonymous1.ProcessTraceMode = PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD;
                log.Anonymous2.EventRecordCallback = Some(on_event);
                let trace = OpenTraceW(&mut log);
                if trace.Value != u64::MAX {
                    // Blocks while the session runs.
                    let _ = ProcessTrace(&[trace], None, None);
                }
                let mut stop = props();
                let _ = ControlTraceW(handle, PCWSTR::null(), &mut stop.p, EVENT_TRACE_CONTROL_STOP);
            }
            std::thread::sleep(std::time::Duration::from_secs(5));
        }
    }

    /// CPU temperature from WMI: ACPI thermal zones, else Lenovo's GameZone sensor.
    #[derive(Default)]
    pub struct Temps {
        wmi: Option<IWbemServices>,
        tried: bool,
        /// Where the last temperature came from, or why there was none.
        pub note: &'static str,
    }

    impl Temps {
        fn connect(&mut self) -> Option<&IWbemServices> {
            if !self.tried {
                self.tried = true;
                // SAFETY: COM init and a WMI connection on this thread.
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                    let _ = CoInitializeSecurity(None, -1, None, None, RPC_C_AUTHN_LEVEL_DEFAULT, RPC_C_IMP_LEVEL_IMPERSONATE, None, EOAC_NONE, None);
                    let loc: Option<IWbemLocator> = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER).ok();
                    self.wmi = loc.and_then(|l| l.ConnectServer(&BSTR::from("ROOT\\WMI"), &BSTR::new(), &BSTR::new(), &BSTR::new(), 0, &BSTR::new(), None).ok());
                    if let Some(s) = &self.wmi {
                        let _ = CoSetProxyBlanket(s, 10, 0, None, RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE, None, EOAC_NONE);
                    }
                }
            }
            self.wmi.as_ref()
        }

        pub fn read(&mut self) -> Option<f64> {
            let Some(s) = self.connect().cloned() else {
                self.note = "no-wmi";
                return None;
            };
            if let Some(t) = acpi(&s) {
                self.note = "acpi";
                return Some(t);
            }
            if let Some(t) = lenovo(&s) {
                self.note = "lenovo";
                return Some(t);
            }
            self.note = "none";
            None
        }
    }

    fn first_objects(s: &IWbemServices, query: &str) -> Vec<IWbemClassObject> {
        let mut out = Vec::new();
        // SAFETY: WMI query; objects are owned COM pointers.
        unsafe {
            let Ok(e) = s.ExecQuery(&BSTR::from("WQL"), &BSTR::from(query), WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, None) else { return out };
            loop {
                let mut objs = [None];
                let mut n = 0u32;
                if e.Next(WBEM_INFINITE, &mut objs, &mut n).is_err() || n == 0 {
                    break;
                }
                if let Some(o) = objs[0].take() {
                    out.push(o);
                }
            }
        }
        out
    }

    fn get_f64(o: &IWbemClassObject, name: &str) -> Option<f64> {
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        let mut v = VARIANT::default();
        // SAFETY: reads one property into a VARIANT we clear.
        unsafe {
            o.Get(PCWSTR(wide.as_ptr()), 0, &mut v, None, None).ok()?;
            let r = f64::try_from(&v).ok().or_else(|| i32::try_from(&v).ok().map(f64::from)).or_else(|| u32::try_from(&v).ok().map(f64::from));
            let _ = VariantClear(&mut v);
            r
        }
    }

    /// Hottest ACPI thermal zone, °C (WMI reports tenths of a kelvin).
    fn acpi(s: &IWbemServices) -> Option<f64> {
        first_objects(s, "SELECT CurrentTemperature FROM MSAcpi_ThermalZoneTemperature")
            .iter()
            .filter_map(|o| get_f64(o, "CurrentTemperature"))
            .map(|t| t / 10.0 - 273.15)
            .filter(|c| (5.0..125.0).contains(c))
            .reduce(f64::max)
    }

    /// Lenovo Legion / LOQ laptops: LENOVO_GAMEZONE_DATA.GetCPUTemp().
    fn lenovo(s: &IWbemServices) -> Option<f64> {
        let inst = first_objects(s, "SELECT * FROM LENOVO_GAMEZONE_DATA").into_iter().next()?;
        let path = {
            let wide: Vec<u16> = "__RELPATH".encode_utf16().chain(Some(0)).collect();
            let mut v = VARIANT::default();
            // SAFETY: reads the instance path.
            unsafe {
                inst.Get(PCWSTR(wide.as_ptr()), 0, &mut v, None, None).ok()?;
                // __RELPATH is a BSTR ("LENOVO_GAMEZONE_DATA.InstanceName=...").
                let p = Some((*v.Anonymous.Anonymous.Anonymous.bstrVal).clone()).filter(|b| !b.is_empty());
                let _ = VariantClear(&mut v);
                p?
            }
        };
        let mut out: Option<IWbemClassObject> = None;
        // SAFETY: calls a method with no input parameters.
        unsafe { s.ExecMethod(&path, &BSTR::from("GetCPUTemp"), WBEM_GENERIC_FLAG_TYPE(0), None, None, Some(&mut out), None).ok()? };
        let t = get_f64(out.as_ref()?, "Data")?;
        (5.0..125.0).contains(&t).then_some(t)
    }
}
