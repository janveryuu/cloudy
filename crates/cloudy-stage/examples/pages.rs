//! Draws the resting island or the dock in every state of a script.
//! See scripts/page-shots.mjs. Usage: pages <dist> <script> <output folder>

#[cfg(windows)]
fn main() {
    use cloudy_stage::script::{Host, Stage, Surface};
    use serde_json::{json, Value};
    use std::cell::RefCell;
    use std::path::PathBuf;
    use std::rc::Rc;
    use std::time::{Duration, Instant};

    struct App {
        from: PathBuf,
        answers: Value,
        asked: Rc<RefCell<Vec<Value>>>,
    }
    impl Host for App {
        fn asset(&mut self, path: &str) -> Option<Vec<u8>> {
            std::fs::read(self.from.join(path.trim_start_matches('/'))).ok()
        }
        fn invoke(&mut self, name: &str, args: &str) -> String {
            if name == "ask" {
                let q: Value = serde_json::from_str(args).unwrap();
                let value = self.answers[q["name"].as_str().unwrap()].clone();
                self.asked.borrow_mut().push(json!({ "id": q["id"], "value": value }));
            }
            self.answers.get(name).map(|v| v.to_string()).unwrap_or_default()
        }
        fn log(&mut self, m: &str) {
            eprintln!("{m}");
        }
    }
    /// "@in:500": half a second from now, as the page's script reads it too.
    fn timed(json: &str) -> String {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
        let mut parts = json.split("\"@in:");
        let mut out = parts.next().unwrap().to_owned();
        for p in parts {
            let (n, rest) = p.split_once('"').unwrap();
            out += &format!("{}{rest}", now + n.parse::<i64>().unwrap());
        }
        out
    }
    let args: Vec<PathBuf> = std::env::args().skip(1).map(PathBuf::from).collect();
    let script: Value = serde_json::from_slice(&std::fs::read(&args[1]).unwrap()).unwrap();
    let bundle = std::fs::read_to_string(args[0].join("native/stage.js")).unwrap();
    let font = std::fs::read_dir(args[0].join("assets")).unwrap().flatten().find(|f| f.file_name().to_string_lossy().starts_with("nunito-latin-wght-normal")).unwrap();
    let font = std::fs::read(font.path()).unwrap();
    std::fs::create_dir_all(&args[2]).unwrap();
    let scale = script["scale"].as_f64().unwrap();
    let surface = script["surface"].as_u64().unwrap() as u32;
    let px = |v: &Value| (v.as_f64().unwrap() * scale).round() as i32;
    // Each picture waits out its animations: draw several at a time.
    let shots = script["shots"].as_array().unwrap();
    let next = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|all| {
        for _ in 0..4 {
            all.spawn(|| {
                while let Some(shot) = shots.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                    let asked = Rc::new(RefCell::new(Vec::new()));
                    let stage = Stage::new(&bundle, Box::new(App { from: args[0].clone(), answers: shot["answers"].clone(), asked: asked.clone() })).unwrap();
                    stage.font(&font).unwrap();
                    let (w, h) = (px(&shot["size"][0]), px(&shot["shown"]));
                    stage.add_surface(surface, Surface::new(None, w, px(&shot["size"][1])).unwrap());
                    for (event, payload) in shot["start"].as_object().unwrap() {
                        stage.event(event, &payload.to_string()).unwrap();
                    }
                    let run = |ms: u64| {
                        let end = Instant::now() + Duration::from_millis(ms);
                        while Instant::now() < end {
                            for a in asked.borrow_mut().drain(..).collect::<Vec<_>>() {
                                stage.event("answer://", &a.to_string()).unwrap();
                            }
                            let wait = stage.frame().unwrap().unwrap_or(Duration::from_millis(5));
                            std::thread::sleep(wait.min(Duration::from_millis(5)));
                        }
                    };
                    run(300);
                    for e in shot["events"].as_array().unwrap() {
                        stage.event(e[0].as_str().unwrap(), &timed(&e[1].to_string())).unwrap();
                        run(60);
                    }
                    if let [Some(x), Some(y)] = [0, 1].map(|i| shot["mouse"][i].as_f64()) {
                        stage.event("dock-0:overlay://cursor", &json!({ "x": x, "y": y, "inside": true, "down": false }).to_string()).unwrap();
                        stage.event("dock-0:pointer://hover", &json!({ "x": x, "y": y, "inX": x, "inY": y }).to_string()).unwrap();
                    }
                    run(shot["after"].as_u64().unwrap_or(1800));
                    let mut px = stage.surface(surface, |s| s.bitmap.pixels()).unwrap();
                    px.truncate((w * h * 4) as usize);
                    for p in px.chunks_exact_mut(4) {
                        let a = p[3].max(1) as u32;
                        let k = |c: u8| (c as u32 * 255 / a).min(255) as u8;
                        (p[0], p[1], p[2]) = (k(p[2]), k(p[1]), k(p[0]));
                    }
                    image::save_buffer(args[2].join(format!("{}.png", shot["name"].as_str().unwrap())), &px, w as u32, h as u32, image::ColorType::Rgba8).unwrap();
                }
            });
        }
    });
}

#[cfg(not(windows))]
fn main() {}
