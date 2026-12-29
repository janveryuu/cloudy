//! Draws every picture of the comparison bundle. See scripts/native-shots.mjs.
//! Usage: shots <bundle folder> <output folder>

#[cfg(windows)]
fn main() {
    use cloudy_stage::script::{Host, Stage, Surface};
    struct Files(std::path::PathBuf);
    impl Host for Files {
        fn asset(&mut self, path: &str) -> Option<Vec<u8>> {
            std::fs::read(self.0.join(path.trim_start_matches('/'))).ok()
        }
        fn invoke(&mut self, _: &str, _: &str) -> String {
            String::new()
        }
        fn log(&mut self, m: &str) {
            eprintln!("{m}");
        }
    }
    let args: Vec<String> = std::env::args().collect();
    let (from, to) = (std::path::PathBuf::from(&args[1]), std::path::PathBuf::from(&args[2]));
    std::fs::create_dir_all(&to).unwrap();
    let bundle = std::fs::read_to_string(from.join("shots.js")).unwrap();
    let stage = Stage::new(&bundle, Box::new(Files(from.clone()))).unwrap();
    let font = std::fs::read_dir(from.join("assets")).unwrap().flatten().find(|f| f.file_name().to_string_lossy().starts_with("nunito-latin-wght-normal")).unwrap();
    stage.font(&std::fs::read(font.path()).unwrap()).unwrap();
    let list: serde_json::Value = serde_json::from_str(&stage.eval("__shots()").unwrap()).unwrap();
    let (w, h) = (list["width"].as_i64().unwrap() as i32, list["height"].as_i64().unwrap() as i32);
    stage.add_surface(1, Surface::new(None, w, h).unwrap());
    let names = list["names"].as_array().unwrap();
    for (i, name) in names.iter().enumerate() {
        if let Err(e) = stage.eval(&format!("__shot({i})")) {
            eprintln!("{name}: {e}");
            std::process::exit(1);
        }
        let mut px = stage.surface(1, |s| s.bitmap.pixels()).unwrap();
        for p in px.chunks_exact_mut(4) {
            let a = p[3].max(1) as u32;
            let k = |c: u8| (c as u32 * 255 / a).min(255) as u8;
            (p[0], p[1], p[2]) = (k(p[2]), k(p[1]), k(p[0]));
        }
        image::save_buffer(to.join(format!("{}.png", name.as_str().unwrap())), &px, w as u32, h as u32, image::ColorType::Rgba8).unwrap();
    }
    println!("{} pictures, script memory {:.1} MB", names.len(), stage.script_bytes() as f64 / 1e6);
}

#[cfg(not(windows))]
fn main() {}
