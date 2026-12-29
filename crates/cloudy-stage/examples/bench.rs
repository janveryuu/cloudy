//! Times the real scenes without the app. Usage: bench <bundle folder> <seconds> [type|agents|aura|busy]
//! or a full-width dock: [dock|dock-hover|dock-glass|dock-glass-hover|dock-mac-hover],
//! with -still (nothing swells) or -flat (no bulge) to tell their costs apart

#[cfg(windows)]
fn main() {
    use cloudy_stage::script::{Host, Stage, Surface};
    use serde_json::{json, Value};
    use std::cell::RefCell;
    use std::rc::Rc;
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{FILETIME, HWND};
    use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
    use windows::Win32::UI::WindowsAndMessaging::*;

    /// The dock's answers come from the picture comparison's script.
    struct Fake(std::path::PathBuf, String, Value, Rc<RefCell<Vec<(String, String)>>>);
    impl Host for Fake {
        fn asset(&mut self, path: &str) -> Option<Vec<u8>> {
            std::fs::read(self.0.join(path.trim_start_matches('/'))).ok()
        }
        fn live(&mut self, _: &str) -> Option<(u32, u32, Vec<u8>)> {
            // Something colourful behind the glass, new every time.
            let (w, h) = (700, 44);
            let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_millis();
            Some((w, h, (0..w * h).flat_map(|i| [(i % 251) as u8, (i / 7 % 253) as u8, (i / 90 + t) as u8, 255]).collect()))
        }
        fn invoke(&mut self, name: &str, args: &str) -> String {
            if self.1.starts_with("dock") {
                let args: Value = serde_json::from_str(args).unwrap_or_default();
                match name {
                    "ask" => {
                        let value = self.2[args["name"].as_str().unwrap()].clone();
                        self.3.borrow_mut().push(("answer://".into(), json!({ "id": args["id"], "value": value }).to_string()));
                    }
                    "glass" if args["stop"].is_null() => {
                        self.3.borrow_mut().push(("dock-0:glass://look".into(), json!({ "state": "new", "light": 0.4, "still": false, "x": args["x"], "y": args["y"], "w": args["w"], "h": args["h"] }).to_string()));
                    }
                    "machine" => return r#"{"battery":false,"cores":16,"memory":8,"reducedMotion":false,"clock":"h:mm tt","locale":"en-US","usZone":false}"#.into(),
                    _ => return self.2.get(name).map(Value::to_string).unwrap_or_default(),
                }
                return String::new();
            }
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
    let dock = mode.starts_with("dock");
    let (w, h) = if dock { (1920, 170) } else { (660, 250) };
    let mut answers = Value::Null;
    if dock {
        let icon = format!("data:image/png;base64,{}", base64(&std::fs::read(dir.join("apple-touch-icon.png")).unwrap()));
        let script = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../scripts/dock-shots.json")).unwrap().replace("@art", &icon);
        answers = serde_json::from_str::<Value>(&script).unwrap()["answers"].take();
        let set = &mut answers["settings_get"];
        set["perf.mode"] = "auto".into();
        if mode.contains("glass") {
            set["dock.theme"] = "glass".into();
        }
        if mode.contains("still") {
            set["dock.magnify"] = "0".into();
        }
        if mode.contains("flat") {
            set["dock.bulge"] = "0".into();
        }
        if mode.contains("mac") {
            set["dock.layout"] = "mac".into();
        }
        let song = json!({ "available": true, "title": "Golden Hour", "artist": "JVKE", "album": "", "app": "Spotify", "playing": true, "shuffle": null, "repeat": null, "positionMs": 0, "durationMs": 200000, "sampledAt": 0, "artwork": icon });
        answers["media_state"] = song;
    }
    let news = Rc::new(RefCell::new(Vec::new()));
    // SAFETY: a plain hidden-from-taskbar layered window; destroyed with the process.
    let hwnd: HWND = unsafe {
        CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, windows::core::w!("STATIC"), windows::core::w!("bench"), WS_POPUP, 0, 400, w, h, None, None, None, None).unwrap()
    };
    let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
    let from = Instant::now();
    let stage = Stage::new(&std::fs::read_to_string(dir.join("native/stage.js")).unwrap(), Box::new(Fake(dir.clone(), mode.clone(), answers, news.clone()))).unwrap();
    if dock {
        stage.add_surface(3, Surface::new(Some(hwnd), w, h).unwrap());
        stage.event("dock://window", &json!({ "n": 0, "scale": 1, "visible": true, "w": w, "h": h }).to_string()).unwrap();
    } else {
        stage.add_surface(1, Surface::new(Some(hwnd), w, h).unwrap());
        stage.event("window://state", r#"{"scale":1,"visible":true}"#).unwrap();
    }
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
        let news: Vec<_> = news.borrow_mut().drain(..).collect();
        for (event, payload) in news {
            stage.event(&event, &payload).unwrap();
        }
        if mode.contains("hover") {
            // Back and forth over the icons.
            let x = 740.0 + 120.0 * (start.elapsed().as_secs_f64() * 3.0).sin();
            stage.event("dock-0:overlay://cursor", &json!({ "x": x, "y": 138, "inside": true, "down": false }).to_string()).unwrap();
            stage.event("dock-0:pointer://hover", &json!({ "x": x, "y": 138, "inX": x, "inY": 138 }).to_string()).unwrap();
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
        std::thread::sleep(wait.unwrap_or(Duration::from_millis(50)).min(Duration::from_millis(if mode.contains("hover") { 6 } else if mode == "type" { 15 } else { 200 })));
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

#[cfg(windows)]
fn base64(raw: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in raw.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        (0..4).for_each(|i| out.push(if i <= c.len() { ABC[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' }));
    }
    out
}

#[cfg(not(windows))]
fn main() {}
