//! Times the real scenes without the app. Usage: bench <bundle folder> <seconds> [type|agents|aura|busy]

#[cfg(windows)]
fn main() {
    use cloudy_stage::script::{Host, Stage, Surface};
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{FILETIME, HWND};
    use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
    use windows::Win32::UI::WindowsAndMessaging::*;

    struct Fake(std::path::PathBuf, String);
    impl Host for Fake {
        fn asset(&mut self, path: &str) -> Option<Vec<u8>> {
            std::fs::read(self.0.join(path.trim_start_matches('/'))).ok()
        }
        fn invoke(&mut self, name: &str, _: &str) -> String {
            match name {
                "settings_get" => r#"{"pet.main":"cloudy","perf.mode":"auto"}"#.into(),
                "shop_state" if self.1 == "aura" => r#"{"equipped":["aura_thunder","friend_fox","wizard_hat","wings"]}"#.into(),
                "shop_state" if self.1 == "busy" => r#"{"equipped":["aura_ember","kitten"]}"#.into(),
                "shop_state" => r#"{"equipped":[]}"#.into(),
                "agents_snapshot" if self.1 == "busy" => {
                    r#"{"sessions":[],"usage":[],"focus":[{"agent":"claude","status":"running","effort":"high","sessionId":null,"project":null,"workingCount":1}]}"#.into()
                }
                "agents_snapshot" if self.1 == "agents" => {
                    let f = |a: &str, s: &str| format!(r#"{{"agent":"{a}","status":"{s}","effort":"high","sessionId":null,"project":null,"workingCount":1}}"#);
                    format!(r#"{{"sessions":[],"usage":[],"focus":[{},{},{}]}}"#, f("claude", "running"), f("codex", "reading"), f("gemini", "searching"))
                }
                "machine" => r#"{"battery":false,"cores":16,"memory":8,"reducedMotion":false}"#.into(),
                _ => String::new(),
            }
        }
        fn log(&mut self, m: &str) {
            eprintln!("{m}");
        }
    }
    fn cpu() -> f64 {
        let (mut a, mut b, mut k, mut u) = Default::default();
        // SAFETY: plain out-pointers.
        unsafe { GetProcessTimes(GetCurrentProcess(), &mut a, &mut b, &mut k, &mut u) }.unwrap();
        let t = |f: FILETIME| ((f.dwHighDateTime as u64) << 32 | f.dwLowDateTime as u64) as f64 / 1e4;
        t(k) + t(u)
    }
    /// Work this thread did, in cycles: waiting for other programs doesn't count.
    fn cycles() -> f64 {
        let mut n = 0;
        // SAFETY: plain out-pointer.
        unsafe { windows::Win32::System::WindowsProgramming::QueryThreadCycleTime(windows::Win32::System::Threading::GetCurrentThread(), &mut n) }.unwrap();
        n as f64
    }
    let args: Vec<String> = std::env::args().collect();
    let dir = std::path::PathBuf::from(&args[1]);
    let mode = args.get(3).cloned().unwrap_or_default();
    // SAFETY: a plain hidden-from-taskbar layered window; destroyed with the process.
    let hwnd: HWND = unsafe {
        CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, windows::core::w!("STATIC"), windows::core::w!("bench"), WS_POPUP, 20, 400, 660, 250, None, None, None, None).unwrap()
    };
    let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
    let from = Instant::now();
    let stage = Stage::new(&std::fs::read_to_string(dir.join("native/stage.js")).unwrap(), Box::new(Fake(dir.clone(), mode.clone()))).unwrap();
    stage.add_surface(1, Surface::new(Some(hwnd), 660, 250).unwrap());
    stage.event("window://state", r#"{"scale":1,"visible":true}"#).unwrap();
    stage.frame().unwrap();
    let first = from.elapsed();
    let (mut frames, mut calls, mut worst) = (0u32, 0u32, Duration::ZERO);
    let (start, c0) = (Instant::now(), cpu());
    let mut each: Vec<[f64; 3]> = Vec::new();
    let mut key = Instant::now();
    while start.elapsed().as_secs_f64() < args[2].parse::<f64>().unwrap() {
        if mode == "type" && key.elapsed() > Duration::from_millis(110) {
            key = Instant::now();
            stage.event("input://activity", r#"{"keys":1,"scroll":0}"#).unwrap();
        }
        let (t, s0, y0) = (Instant::now(), stage.spent(), cycles());
        let wait = stage.frame().unwrap();
        let took = t.elapsed();
        calls += 1;
        if took > Duration::from_micros(700) {
            frames += 1;
            worst = worst.max(took);
            let s1 = stage.spent();
            each.push([(cycles() - y0) / 1e6, (s1[0] - s0[0]).as_secs_f64() * 1e3, (s1[1] - s0[1]).as_secs_f64() * 1e3]);
        }
        std::thread::sleep(wait.unwrap_or(Duration::from_millis(50)).min(Duration::from_millis(if mode == "type" { 15 } else { 200 })));
    }
    let secs = start.elapsed().as_secs_f64();
    let cores = std::thread::available_parallelism().unwrap().get() as f64;
    // The middle one: other programs only ever make a frame slower.
    let middle = |k: usize| {
        let mut all: Vec<f64> = each.iter().map(|e| e[k]).collect();
        all.sort_by(f64::total_cmp);
        all.get(all.len() / 2).copied().unwrap_or_default()
    };
    println!(
        "{:>6}: first frame {:.0} ms; {:.1} fps ({calls} calls); {:.2} million cycles a frame, worst {:.1} ms; CPU {:.2}% of the PC ({:.1}% of one core); paint {:.2} ms, show {:.2} ms; script {:.1} MB",
        if mode.is_empty() { "rest" } else { &mode },
        first.as_secs_f64() * 1e3,
        frames as f64 / secs,
        middle(0),
        worst.as_secs_f64() * 1e3,
        (cpu() - c0) / secs / 10.0 / cores,
        (cpu() - c0) / secs / 10.0,
        middle(1),
        middle(2),
        stage.script_bytes() as f64 / 1e6
    );
}

#[cfg(not(windows))]
fn main() {}
