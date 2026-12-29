//! The scenes themselves: TypeScript bundled into one file, run by QuickJS.
//!
//! JavaScript sees one global object, `__host`, and answers two calls:
//! `__event(name, json)` and `__frame(now)`, which returns the milliseconds
//! until it wants to run again (negative: only when something happens).

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::time::{Duration, Instant};

use rquickjs::{CatchResultExt, Context, Ctx, Exception, Function, Module, Object, Runtime, TypedArray};
use windows::Win32::Foundation::HWND;

use crate::color::Rgba;
use crate::paint::{Layer, Painter};
use crate::surface::{self, Bitmap};

/// What the app provides to the scenes.
pub trait Host {
    /// A built file: a sprite, the font.
    fn asset(&mut self, path: &str) -> Option<Vec<u8>>;
    /// A request from a scene, as JSON. The answer is JSON too ("" for nothing).
    fn invoke(&mut self, name: &str, args: &str) -> String;
    fn log(&mut self, message: &str);
    /// A picture the app makes as it goes: width, height, straight RGBA. None: nothing new.
    fn live(&mut self, _name: &str) -> Option<(u32, u32, Vec<u8>)> {
        None
    }
}

pub struct Surface {
    /// None in tests and picture comparisons.
    pub hwnd: Option<HWND>,
    pub bitmap: Bitmap,
    /// Drawn first: faint fills that make see-through spots clickable.
    pub under: Vec<([f32; 4], Rgba)>,
    layers: Vec<Layer>,
}

impl Surface {
    pub fn new(hwnd: Option<HWND>, w: i32, h: i32) -> windows::core::Result<Self> {
        Ok(Self { hwnd, bitmap: Bitmap::new(w, h)?, under: Vec::new(), layers: Vec::new() })
    }
}

struct Shared {
    painter: Painter,
    surfaces: HashMap<u32, Surface>,
    pictures: HashMap<String, (u32, u32, u32)>,
    host: Box<dyn Host>,
    started: Instant,
    /// Time spent painting, and handing pictures to Windows.
    spent: [Duration; 2],
}

pub struct Stage {
    shared: Rc<RefCell<Shared>>,
    context: Context,
    runtime: Runtime,
    clock: Rc<std::cell::Cell<Option<Instant>>>,
}

/// Far longer than any frame, far shorter than a user's patience.
const LIMIT: Duration = Duration::from_secs(3);

impl Stage {
    pub fn new(bundle: &str, host: Box<dyn Host>) -> Result<Self, String> {
        let painter = Painter::new().map_err(|e| format!("Direct2D: {e}"))?;
        let shared = Rc::new(RefCell::new(Shared {
            painter,
            surfaces: HashMap::new(),
            pictures: HashMap::new(),
            host,
            started: Instant::now(),
            spent: [Duration::ZERO; 2],
        }));
        let runtime = Runtime::new().map_err(|e| e.to_string())?;
        runtime.set_max_stack_size(1 << 20);
        runtime.set_memory_limit(96 << 20);
        // The default waits for a quarter megabyte of garbage; frames make little.
        runtime.set_gc_threshold(1 << 20);
        let clock: Rc<std::cell::Cell<Option<Instant>>> = Rc::default();
        let watch = clock.clone();
        runtime.set_interrupt_handler(Some(Box::new(move || watch.get().is_some_and(|t| t.elapsed() > LIMIT))));
        let context = Context::full(&runtime).map_err(|e| e.to_string())?;
        let stage = Self { shared, context, runtime, clock };
        stage.timed(|c| {
            install(&c, &stage.shared).catch(&c).map_err(|e| e.to_string())?;
            Module::evaluate(c.clone(), "stage", bundle)
                .and_then(|p| p.finish::<()>())
                .catch(&c)
                .map_err(|e| e.to_string())
        })?;
        Ok(stage)
    }

    fn timed<T>(&self, f: impl FnOnce(Ctx<'_>) -> Result<T, String>) -> Result<T, String> {
        self.clock.set(Some(Instant::now()));
        let out = self.context.with(|c| {
            let out = f(c.clone());
            // Promises settled by this call run now, not on some later frame.
            let _ = c.drain_jobs();
            out
        });
        self.clock.set(None);
        out
    }

    pub fn add_surface(&self, id: u32, s: Surface) {
        self.shared.borrow_mut().surfaces.insert(id, s);
    }

    pub fn remove_surface(&self, id: u32) {
        self.shared.borrow_mut().surfaces.remove(&id);
    }

    /// Runs `f` on one surface, if it exists.
    pub fn surface<T>(&self, id: u32, f: impl FnOnce(&mut Surface) -> T) -> Option<T> {
        self.shared.borrow_mut().surfaces.get_mut(&id).map(f)
    }

    pub fn font(&self, data: &[u8]) -> Result<(), String> {
        self.shared.borrow_mut().painter.font(data).map_err(|e| e.to_string())
    }

    pub fn event(&self, name: &str, json: &str) -> Result<(), String> {
        self.timed(|c| {
            let f: Function = c.globals().get("__event").map_err(|e| e.to_string())?;
            f.call::<_, ()>((name, json)).catch(&c).map_err(|e| format!("{name}: {e}"))
        })
    }

    /// Lets the scenes run. How long they can wait, or None until the next event.
    pub fn frame(&self) -> Result<Option<Duration>, String> {
        self.timed(|c| {
            let f: Function = c.globals().get("__frame").map_err(|e| e.to_string())?;
            let wait: f64 = f.call(()).catch(&c).map_err(|e| format!("frame: {e}"))?;
            Ok((wait >= 0.0).then(|| Duration::from_secs_f64(wait.min(60_000.0) / 1000.0)))
        })
    }

    /// Runs a script and returns its result as text (tests and comparisons).
    pub fn eval(&self, code: &str) -> Result<String, String> {
        self.timed(|c| c.eval::<rquickjs::Coerced<String>, _>(code).map(|s| s.0).catch(&c).map_err(|e| e.to_string()))
    }

    /// Time spent painting, and handing pictures to Windows, since the start.
    pub fn spent(&self) -> [Duration; 2] {
        self.shared.borrow().spent
    }

    /// Bytes the script engine holds.
    pub fn script_bytes(&self) -> i64 {
        self.runtime.memory_usage().malloc_size
    }
}

fn install<'js>(ctx: &Ctx<'js>, shared: &Rc<RefCell<Shared>>) -> rquickjs::Result<()> {
    let host = Object::new(ctx.clone())?;

    let s = shared.clone();
    host.set("now", Function::new(ctx.clone(), move || s.borrow().started.elapsed().as_secs_f64() * 1000.0))?;

    // kind: 0 colour, 1 path, 2 text
    let s = shared.clone();
    host.set(
        "string",
        Function::new(ctx.clone(), move |kind: u32, id: u32, text: String| {
            let p = &mut s.borrow_mut().painter;
            match kind {
                0 => p.color(id, &text),
                1 => p.path(id, &text),
                _ => p.text(id, &text),
            }
        }),
    )?;
    let s = shared.clone();
    host.set("forget", Function::new(ctx.clone(), move || s.borrow_mut().painter.forget_strings()))?;

    let s = shared.clone();
    host.set(
        "image",
        Function::new(ctx.clone(), move |src: String, most: rquickjs::function::Opt<u32>| -> Vec<u32> {
            let s = &mut *s.borrow_mut();
            if let Some((id, w, h)) = s.pictures.get(&src) {
                return vec![*id, *w, *h];
            }
            let Some((id, w, h)) = load(s, &src, most.0.unwrap_or(0)) else {
                let short: String = src.chars().take(80).collect();
                s.host.log(&format!("missing picture {short}"));
                return Vec::new();
            };
            s.pictures.insert(src, (id, w, h));
            vec![id, w, h]
        }),
    )?;

    // Straight RGBA made by a scene (glows, light shafts). -1 if the size is off.
    let s = shared.clone();
    host.set(
        "pixels",
        Function::new(ctx.clone(), move |w: u32, h: u32, data: TypedArray<'js, u8>| -> i64 {
            // SAFETY: copied before any script can run again.
            let bytes: &[u8] = unsafe { data.as_slice() };
            s.borrow_mut().painter.picture(w, h, bytes.to_vec()).map_or(-1, i64::from)
        }),
    )?;

    // The newest one replaces `old`. Its number, or -1 when there is none.
    let s = shared.clone();
    host.set(
        "live",
        Function::new(ctx.clone(), move |name: String, old: i64| -> i64 {
            let s = &mut *s.borrow_mut();
            let Some((w, h, px)) = s.host.live(&name) else { return -1 };
            if let Ok(old) = u32::try_from(old) {
                s.painter.release_picture(old);
            }
            s.painter.picture(w, h, px).map_or(-1, i64::from)
        }),
    )?;

    // The main colour of a picture, vivid parts counting more: [r, g, b], or nothing.
    let s = shared.clone();
    host.set(
        "tint",
        Function::new(ctx.clone(), move |src: String| -> Vec<f64> {
            let s = &mut *s.borrow_mut();
            let Some(img) = bytes(s, &src).and_then(|raw| image::load_from_memory(&raw).ok()) else { return Vec::new() };
            let (mut sum, mut all) = ([0.0; 3], 0.0);
            for p in img.thumbnail_exact(8, 8).to_rgb8().pixels() {
                let (hi, lo) = (p.0.iter().max().unwrap_or(&0), p.0.iter().min().unwrap_or(&0));
                let k = 1.0 + (hi - lo) as f64 / 255.0 * 3.0;
                (0..3).for_each(|i| sum[i] += p.0[i] as f64 * k);
                all += k;
            }
            sum.map(|c| c / all).to_vec()
        }),
    )?;

    // A picture so blurred that only its colours are left: number, width, height.
    let s = shared.clone();
    host.set(
        "soft",
        Function::new(ctx.clone(), move |src: String| -> Vec<u32> {
            let s = &mut *s.borrow_mut();
            let key = format!("{SOFT}{src}");
            if let Some((id, w, h)) = s.pictures.get(&key) {
                return vec![*id, *w, *h];
            }
            let Some(img) = bytes(s, &src).and_then(|raw| image::load_from_memory(&raw).ok()) else { return Vec::new() };
            let small = img.thumbnail_exact(16, 16).to_rgb8();
            let mut soft = image::DynamicImage::ImageRgb8(image::imageops::resize(&small, 64, 64, image::imageops::FilterType::Gaussian)).to_rgba8();
            for p in soft.pixels_mut() {
                // As the page's `saturate(1.3)`.
                let [r, g, b, _] = p.0.map(f32::from);
                let grey = 0.213 * r + 0.715 * g + 0.072 * b;
                for (to, from) in p.0.iter_mut().zip([r, g, b]) {
                    *to = (grey + (from - grey) * 1.3).round().clamp(0.0, 255.0) as u8;
                }
            }
            let Some(id) = s.painter.picture(64, 64, soft.into_raw()) else { return Vec::new() };
            s.pictures.insert(key, (id, 64, 64));
            vec![id, 64, 64]
        }),
    )?;

    // A moving picture, each frame no larger than `most`: number, width, height, milliseconds, and so on.
    // The caller lets the frames go by number (`drop`).
    let s = shared.clone();
    host.set(
        "frames",
        Function::new(ctx.clone(), move |src: String, most: u32| -> Vec<u32> {
            let s = &mut *s.borrow_mut();
            let raw = bytes(s, &src).unwrap_or_default();
            let mut out = Vec::new();
            for (img, ms) in frames(&raw, most) {
                let (w, h) = img.dimensions();
                if let Some(id) = s.painter.picture(w, h, img.into_raw()) {
                    out.extend([id, w, h, ms]);
                }
            }
            if out.is_empty() {
                s.host.log("missing moving picture");
            }
            out
        }),
    )?;
    let s = shared.clone();
    host.set("drop", Function::new(ctx.clone(), move |id: u32| s.borrow_mut().painter.release_picture(id)))?;

    // For pictures that come and go: album art, app icons, thumbnails.
    let s = shared.clone();
    host.set(
        "release",
        Function::new(ctx.clone(), move |src: String| {
            let s = &mut *s.borrow_mut();
            for key in [format!("{SOFT}{src}"), src] {
                if let Some((id, ..)) = s.pictures.remove(&key) {
                    s.painter.release_picture(id);
                }
            }
        }),
    )?;

    // Stores what a layer draws. The numbers start with its area and opacity.
    let s = shared.clone();
    host.set(
        "layer",
        Function::new(ctx.clone(), move |surface: u32, slot: usize, ops: TypedArray<'js, f32>, n: usize| {
            let s = &mut *s.borrow_mut();
            let Some(to) = s.surfaces.get_mut(&surface) else { return };
            if slot > 63 {
                return;
            }
            if to.layers.len() <= slot {
                to.layers.resize_with(slot + 1, Layer::default);
            }
            let layer = &mut to.layers[slot];
            layer.ops.clear();
            // SAFETY: copied before any script can run again.
            let all: &[f32] = unsafe { ops.as_slice() };
            if let Some(list) = all.get(..n).filter(|l| l.len() >= 5) {
                layer.area.copy_from_slice(&list[..4]);
                layer.alpha = list[4];
                layer.ops.extend_from_slice(&list[5..]);
            }
        }),
    )?;

    // Paints and shows part of a surface: left, top, right, bottom in pixels.
    let s = shared.clone();
    host.set(
        "present",
        Function::new(ctx.clone(), move |surface: u32, l: f64, t: f64, r: f64, b: f64| {
            let s = &mut *s.borrow_mut();
            let Some(to) = s.surfaces.get_mut(&surface) else { return };
            let (w, h) = (to.bitmap.w, to.bitmap.h);
            let dirty = [(l.floor() as i32).clamp(0, w), (t.floor() as i32).clamp(0, h), (r.ceil() as i32).clamp(0, w), (b.ceil() as i32).clamp(0, h)];
            if dirty[2] <= dirty[0] || dirty[3] <= dirty[1] {
                return;
            }
            let under: Vec<_> = to.under.iter().map(|([x, y, w, h], c)| (rectf(*x, *y, *w, *h), *c)).collect();
            let start = Instant::now();
            if let Err(e) = s.painter.paint(to.bitmap.dc(), w, h, dirty, &under, &to.layers) {
                s.host.log(&format!("paint: {e}"));
                return;
            }
            s.spent[0] += start.elapsed();
            let start = Instant::now();
            if let Some(hwnd) = to.hwnd {
                if let Err(e) = surface::show(hwnd, &to.bitmap, dirty) {
                    s.host.log(&format!("show: {e}"));
                }
            }
            s.spent[1] += start.elapsed();
        }),
    )?;

    let s = shared.clone();
    host.set(
        "measure",
        Function::new(ctx.clone(), move |text: String, size: f64, weight: u32| s.borrow_mut().painter.measure(&text, size as f32, weight) as f64),
    )?;

    let s = shared.clone();
    host.set(
        "width",
        Function::new(ctx.clone(), move |text: String, size: f64, weight: u32, even: bool, system: rquickjs::function::Opt<bool>| {
            s.borrow().painter.measure_line(&text, size as f32, weight, even, !system.0.unwrap_or(false)) as f64
        }),
    )?;

    let s = shared.clone();
    host.set(
        "invoke",
        Function::new(ctx.clone(), move |c: Ctx<'js>, name: String, args: String| -> rquickjs::Result<String> {
            match s.try_borrow_mut() {
                Ok(mut s) => Ok(s.host.invoke(&name, &args)),
                Err(_) => Err(Exception::throw_message(&c, "host is busy")),
            }
        }),
    )?;

    let s = shared.clone();
    host.set("log", Function::new(ctx.clone(), move |m: String| s.borrow_mut().host.log(&m)))?;

    ctx.globals().set("__host", host)
}

fn rectf(x: f32, y: f32, w: f32, h: f32) -> windows::Win32::Graphics::Direct2D::Common::D2D_RECT_F {
    windows::Win32::Graphics::Direct2D::Common::D2D_RECT_F { left: x, top: y, right: x + w, bottom: y + h }
}

fn bytes(s: &mut Shared, src: &str) -> Option<Vec<u8>> {
    match src.split_once(";base64,") {
        Some((_, b)) => base64::Engine::decode(&base64::engine::general_purpose::STANDARD, b).ok(),
        None => s.host.asset(src),
    }
}

/// Marks the blurred copy of a picture.
const SOFT: &str = "soft:";
/// All frames of a moving picture together take no more than this.
const FRAMES_ROOM: usize = 24 << 20;

/// The frames of a GIF (or the one of any other picture), and how long each stays.
fn frames(raw: &[u8], most: u32) -> Vec<(image::RgbaImage, u32)> {
    use image::AnimationDecoder;
    let fit = |img: image::RgbaImage| {
        let side = img.width().max(img.height());
        if most == 0 || side <= most {
            return img;
        }
        let to = |n: u32| (n * most / side).max(1);
        image::imageops::thumbnail(&img, to(img.width()), to(img.height()))
    };
    if !raw.starts_with(b"GIF8") {
        return image::load_from_memory(raw).ok().map(|i| (fit(i.to_rgba8()), 0)).into_iter().collect();
    }
    let Ok(gif) = image::codecs::gif::GifDecoder::new(std::io::Cursor::new(raw)) else { return Vec::new() };
    let (mut out, mut room) = (Vec::new(), FRAMES_ROOM);
    for f in gif.into_frames().map_while(Result::ok) {
        let (n, d) = f.delay().numer_denom_ms();
        // Browsers slow down the ones that ask for no pause at all.
        let ms = if n / d.max(1) < 20 { 100 } else { n / d.max(1) };
        let img = fit(f.into_buffer());
        let Some(left) = room.checked_sub(img.as_raw().len()) else { break };
        room = left;
        out.push((img, ms));
    }
    out
}

/// `most`: the longest side worth keeping (0: all of it).
fn load(s: &mut Shared, src: &str, most: u32) -> Option<(u32, u32, u32)> {
    let raw = bytes(s, src)?;
    let mut img = image::load_from_memory(&raw).ok()?;
    if most > 0 && img.width().max(img.height()) > most {
        img = img.thumbnail(most, most);
    }
    let img = img.to_rgba8();
    let (w, h) = img.dimensions();
    let id = s.painter.picture(w, h, img.into_raw())?;
    Some((id, w, h))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Quiet(Rc<RefCell<Vec<String>>>);
    impl Host for Quiet {
        fn asset(&mut self, _: &str) -> Option<Vec<u8>> {
            None
        }
        fn invoke(&mut self, name: &str, args: &str) -> String {
            self.0.borrow_mut().push(format!("{name} {args}"));
            "{\"ok\":true}".into()
        }
        fn log(&mut self, m: &str) {
            self.0.borrow_mut().push(m.to_owned());
        }
    }

    const EMPTY: &str = "globalThis.__event = () => {}; globalThis.__frame = () => -1;";

    #[test]
    fn a_scene_draws_into_its_surface() {
        let stage = Stage::new(
            "const o = new Float32Array([0,0,4,4,1, 10,0,1,0,0,4,4]);
             globalThis.__event = () => {};
             globalThis.__frame = () => { __host.string(0, 1, '#00ff00'); __host.layer(1, 0, o, o.length); __host.present(1, 0, 0, 4, 4); return 40; };",
            Box::<Quiet>::default(),
        )
        .unwrap();
        stage.add_surface(1, Surface::new(None, 4, 4).unwrap());
        assert_eq!(stage.frame().unwrap(), Some(Duration::from_millis(40)));
        assert_eq!(stage.surface(1, |s| s.bitmap.pixels()[..4].to_vec()).unwrap(), [0, 255, 0, 255]);
    }

    #[test]
    fn errors_come_back_as_text_and_the_stage_lives_on() {
        let stage = Stage::new("globalThis.__event = (n) => { if (n === 'bad') throw new Error('boom'); }; globalThis.__frame = () => -1;", Box::<Quiet>::default()).unwrap();
        assert!(stage.event("bad", "{}").unwrap_err().contains("boom"));
        assert!(stage.event("good", "{}").is_ok());
        assert_eq!(stage.frame().unwrap(), None);
        assert!(Stage::new("throw new Error('no start')", Box::<Quiet>::default()).err().unwrap().contains("no start"));
    }

    #[test]
    fn a_runaway_scene_is_stopped() {
        let stage = Stage::new("globalThis.__event = () => { for (;;) {} }; globalThis.__frame = () => -1;", Box::<Quiet>::default()).unwrap();
        assert!(stage.event("x", "{}").is_err());
        assert!(stage.frame().is_ok());
    }

    #[test]
    fn moving_pictures_come_apart_into_frames() {
        use image::{codecs::gif::GifEncoder, Delay, Frame, Rgba, RgbaImage};
        let mut gif = Vec::new();
        {
            let mut enc = GifEncoder::new(&mut gif);
            for (n, ms) in [(10u8, 0), (200, 80)] {
                enc.encode_frame(Frame::from_parts(RgbaImage::from_pixel(40, 20, Rgba([n, n, n, 255])), 0, 0, Delay::from_numer_denom_ms(ms, 1))).unwrap();
            }
        }
        let got = frames(&gif, 20);
        assert_eq!(got.iter().map(|(i, ms)| (i.dimensions(), *ms)).collect::<Vec<_>>(), [((20, 10), 100), ((20, 10), 80)]);
        assert!(got[1].0.get_pixel(5, 5).0[0] > 180);
        assert!(frames(b"GIF89a broken", 20).is_empty() && frames(b"", 0).is_empty());
    }

    #[test]
    fn requests_reach_the_app_and_missing_pictures_are_noted() {
        let seen = Rc::new(RefCell::new(Vec::new()));
        let stage = Stage::new(EMPTY, Box::new(Quiet(seen.clone()))).unwrap();
        assert_eq!(stage.eval("__host.invoke('menu_open', '{}')").unwrap(), "{\"ok\":true}");
        assert_eq!(stage.eval("__host.image('/assets/nope.webp').length").unwrap(), "0");
        assert_eq!(seen.borrow().len(), 2);
    }
}
