//! Replays recorded canvas calls with Direct2D, in software.
//!
//! `ops` is a flat list of numbers written by src/native/canvas.ts in the
//! desktop app; the two must agree on every code and argument below. Strings
//! (colours, paths, text) and pictures are sent once and named by number.

use std::collections::HashMap;
use std::mem::ManuallyDrop;

use kurbo::{Arc, BezPath, PathEl};
use windows::core::{w, Interface, Result, HSTRING, PCWSTR};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct2D::Common::*;
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Gdi::HDC;
use windows_numerics::{Matrix3x2, Vector2};

use crate::color::{self, Rgba};
use crate::liquid::{Bar, Behind, Drawn};

mod op {
    pub const SAVE: i32 = 1;
    pub const RESTORE: i32 = 2;
    pub const TRANSLATE: i32 = 3;
    pub const ROTATE: i32 = 4;
    pub const SCALE: i32 = 5;
    pub const TRANSFORM: i32 = 6;
    pub const SET_TRANSFORM: i32 = 7;
    pub const ALPHA: i32 = 8;
    pub const IMAGE: i32 = 9;
    pub const FILL_RECT: i32 = 10;
    pub const FILL: i32 = 11;
    pub const STROKE: i32 = 12;
    pub const CLIP: i32 = 13;
    pub const TEXT: i32 = 14;
    pub const FILL_EVEN_ODD: i32 = 15;
    pub const ART_PIXEL: i32 = 16;
    pub const LINE_OF_TEXT: i32 = 17;
    pub const SHADOW: i32 = 18;
    pub const LIQUID: i32 = 19;
    pub const SYSTEM_LINE: i32 = 20;
}

mod seg {
    pub const SVG: i32 = 0;
    pub const RECT: i32 = 1;
    pub const ROUND_RECT: i32 = 2;
    pub const ELLIPSE: i32 = 3;
    pub const MOVE: i32 = 4;
    pub const LINE: i32 = 5;
}

/// Premultiplied BGRA pixels.
struct Picture {
    /// No other picture ever has this one, unlike its number.
    stamp: u32,
    w: u32,
    h: u32,
    pixels: Vec<u8>,
    /// Drawn sizes: the picture itself, then halves of halves (made when needed).
    levels: Vec<Option<ID2D1Bitmap>>,
}

/// A part of a window: what to draw there and how see-through it is.
#[derive(Default)]
pub struct Layer {
    /// Pixels: left, top, width, height.
    pub area: [f32; 4],
    pub alpha: f32,
    pub ops: Vec<f32>,
}

enum Clip {
    Rect,
    Shape,
}

#[derive(Clone, Copy)]
struct State {
    m: Matrix3x2,
    alpha: f32,
    clips: usize,
}

pub struct Painter {
    factory: ID2D1Factory,
    rt: ID2D1DCRenderTarget,
    brush: ID2D1SolidColorBrush,
    colors: HashMap<u32, Rgba>,
    paths: HashMap<u32, BezPath>,
    texts: HashMap<u32, String>,
    /// Released pictures leave a gap that the next one takes.
    pictures: Vec<Option<Picture>>,
    shapes: HashMap<u32, ID2D1Geometry>,
    strokes: HashMap<(i32, i32), ID2D1StrokeStyle>,
    write: IDWriteFactory6,
    font: Option<IDWriteFontResource>,
    faces: HashMap<u32, IDWriteFontFace5>,
    /// Windows' own interface font.
    system: PCWSTR,
    /// The app's font for whole lines of text, and its family name.
    family: Option<(IDWriteFontCollection2, HSTRING)>,
    lines: HashMap<LineKey, IDWriteTextLayout>,
    /// Small rectangles waiting to be drawn together.
    tiles: Tiles,
    sheet: Option<ID2D1Bitmap>,
    /// Dock bodies as last drawn, by dock.
    bars: HashMap<u32, Body>,
    stamps: u32,
    /// The window being drawn, in pixels.
    window: [u32; 2],
    /// Where the bound part of the window starts, in pixels.
    corner: [f32; 2],
}

/// Sets the drawing's transform; the bound part of the window starts at `corner`.
unsafe fn place(rt: &ID2D1DCRenderTarget, corner: [f32; 2], m: &Matrix3x2) {
    rt.SetTransform(&Matrix3x2 { M31: m.M31 - corner[0], M32: m.M32 - corner[1], ..*m });
}

/// A dock's body, kept until something about it changes.
struct Body {
    drawn: Drawn,
    behind: u32,
    /// Left, top, width, height in pixels.
    at: [u32; 4],
    bitmap: ID2D1Bitmap,
}

/// Text, size, weight, widest it may get, whether digits share one width, and whose font.
type LineKey = (u32, u32, u32, u32, bool, bool);

fn v(x: f32, y: f32) -> Vector2 {
    Vector2 { X: x, Y: y }
}

fn rect(x: f32, y: f32, w: f32, h: f32) -> D2D_RECT_F {
    D2D_RECT_F { left: x, top: y, right: x + w, bottom: y + h }
}

fn d2d(c: Rgba) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r: c[0], g: c[1], b: c[2], a: c[3] }
}

fn matrix(a: f32, b: f32, c: f32, d: f32, x: f32, y: f32) -> Matrix3x2 {
    Matrix3x2 { M11: a, M12: b, M21: c, M22: d, M31: x, M32: y }
}

const BITMAP: D2D1_BITMAP_PROPERTIES = D2D1_BITMAP_PROPERTIES {
    pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED },
    dpiX: 96.0,
    dpiY: 96.0,
};

impl Painter {
    pub fn new() -> Result<Self> {
        // SAFETY: plain COM object creation; every object is used on this thread only.
        unsafe {
            let factory: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
            let rt = factory.CreateDCRenderTarget(&D2D1_RENDER_TARGET_PROPERTIES {
                r#type: D2D1_RENDER_TARGET_TYPE_SOFTWARE,
                pixelFormat: BITMAP.pixelFormat,
                dpiX: 96.0,
                dpiY: 96.0,
                ..Default::default()
            })?;
            rt.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            let brush = rt.CreateSolidColorBrush(&d2d([0.0; 4]), None)?;
            let write: IDWriteFactory6 = DWriteCreateFactory(DWRITE_FACTORY_TYPE_ISOLATED)?;
            let system = system_font(&write);
            Ok(Self {
                factory,
                rt,
                brush,
                colors: HashMap::new(),
                paths: HashMap::new(),
                texts: HashMap::new(),
                pictures: Vec::new(),
                shapes: HashMap::new(),
                strokes: HashMap::new(),
                write,
                font: None,
                faces: HashMap::new(),
                family: None,
                system,
                lines: HashMap::new(),
                tiles: Tiles::default(),
                sheet: None,
                bars: HashMap::new(),
                stamps: 0,
                window: [0; 2],
                corner: [0.0; 2],
            })
        }
    }

    // ------------------------------------------------------------- resources

    pub fn color(&mut self, id: u32, s: &str) {
        self.colors.insert(id, color::parse(s));
    }

    pub fn path(&mut self, id: u32, d: &str) {
        self.paths.insert(id, BezPath::from_svg(d).unwrap_or_default());
    }

    pub fn text(&mut self, id: u32, s: &str) {
        self.texts.insert(id, s.to_owned());
    }

    /// Forget every string; the scenes send what they still use again.
    pub fn forget_strings(&mut self) {
        self.colors.clear();
        self.paths.clear();
        self.texts.clear();
        self.shapes.clear();
        self.lines.clear();
    }

    /// Takes straight RGBA. Returns the picture's number.
    pub fn picture(&mut self, w: u32, h: u32, mut pixels: Vec<u8>) -> Option<u32> {
        if w == 0 || h == 0 || pixels.len() != w as usize * h as usize * 4 {
            return None;
        }
        for p in pixels.chunks_exact_mut(4) {
            let a = p[3] as u32;
            let k = |c: u8| ((c as u32 * a + 127) / 255) as u8;
            (p[0], p[1], p[2]) = (k(p[2]), k(p[1]), k(p[0]));
        }
        self.stamps += 1;
        let made = Some(Picture { stamp: self.stamps, w, h, pixels, levels: Vec::new() });
        let at = self.pictures.iter().position(Option::is_none).unwrap_or(self.pictures.len());
        if at == self.pictures.len() {
            self.pictures.push(made);
        } else {
            self.pictures[at] = made;
        }
        Some(at as u32)
    }

    /// Lets go of a picture. Its number may name another one later.
    pub fn release_picture(&mut self, id: u32) {
        if let Some(slot) = self.pictures.get_mut(id as usize) {
            *slot = None;
        }
    }

    /// The app's own font, as a WOFF2 or plain font file.
    pub fn font(&mut self, data: &[u8]) -> Result<()> {
        // SAFETY: the loader copies `data`; the unpacked stream outlives its fragment.
        unsafe {
            let plain = if data.starts_with(b"wOF2") {
                let stream = self.write.UnpackFontFile(DWRITE_CONTAINER_TYPE_WOFF2, data.as_ptr().cast(), data.len() as u32)?;
                let size = stream.GetFileSize()?;
                let (mut start, mut context) = (std::ptr::null_mut(), std::ptr::null_mut());
                stream.ReadFileFragment(&mut start, 0, size, &mut context)?;
                let bytes = std::slice::from_raw_parts(start.cast::<u8>(), size as usize).to_vec();
                stream.ReleaseFileFragment(context);
                bytes
            } else {
                data.to_vec()
            };
            let loader = self.write.CreateInMemoryFontFileLoader()?;
            self.write.RegisterFontFileLoader(&loader)?;
            let file = loader.CreateInMemoryFontFileReference(&self.write, plain.as_ptr().cast(), plain.len() as u32, None)?;
            self.font = Some(self.write.CreateFontResource(&file, 0)?);
            self.faces.clear();
            self.lines.clear();
            let set = self.write.CreateFontSetBuilder()?;
            set.cast::<IDWriteFontSetBuilder1>()?.AddFontFile(&file)?;
            let all = self.write.CreateFontCollectionFromFontSet(&set.CreateFontSet()?, DWRITE_FONT_FAMILY_MODEL_TYPOGRAPHIC)?;
            let names = all.GetFontFamily(0)?.GetFamilyNames()?;
            let mut name = vec![0u16; names.GetStringLength(0)? as usize + 1];
            names.GetString(0, &mut name)?;
            name.pop();
            self.family = Some((all, HSTRING::from_wide(&name)));
        }
        Ok(())
    }

    // ----------------------------------------------------------------- frame

    /// Draws the layers into `dirty` (left, top, right, bottom) of a w x h bitmap.
    pub fn paint(&mut self, dc: HDC, w: i32, h: i32, dirty: [i32; 4], under: &[(D2D_RECT_F, Rgba)], layers: &[Layer]) -> Result<()> {
        // SAFETY: `dc` holds a 32-bit bitmap of at least w x h; calls stay on this thread.
        self.window = [w as u32, h as u32];
        self.corner = [dirty[0] as f32, dirty[1] as f32];
        unsafe {
            // Everything bound is copied in and out again, so bind no more than what changes.
            self.rt.BindDC(dc, &RECT { left: dirty[0], top: dirty[1], right: dirty[2], bottom: dirty[3] })?;
            self.rt.BeginDraw();
            place(&self.rt, self.corner, &Matrix3x2::identity());
            let [l, t, r, b] = dirty.map(|n| n as f32);
            self.rt.PushAxisAlignedClip(&D2D_RECT_F { left: l, top: t, right: r, bottom: b }, D2D1_ANTIALIAS_MODE_ALIASED);
            self.rt.Clear(None);
            for (at, c) in under {
                self.brush.SetOpacity(1.0);
                self.brush.SetColor(&d2d(*c));
                self.rt.FillRectangle(at, &self.brush);
            }
            for layer in layers {
                let [x, y, lw, lh] = layer.area;
                if layer.ops.is_empty() || layer.alpha <= 0.003 || x >= r || y >= b || x + lw <= l || y + lh <= t {
                    continue;
                }
                // Nothing may land outside its own area: it would never be cleared again.
                place(&self.rt, self.corner, &Matrix3x2::identity());
                self.rt.PushAxisAlignedClip(&rect(x, y, lw, lh), D2D1_ANTIALIAS_MODE_ALIASED);
                self.tiles.within = [x.max(l).floor() as i32, y.max(t).floor() as i32, (x + lw).min(r).ceil() as i32, (y + lh).min(b).ceil() as i32];
                self.replay(layer);
                self.rt.PopAxisAlignedClip();
            }
            self.rt.PopAxisAlignedClip();
            self.rt.EndDraw(None, None)
        }
    }

    unsafe fn replay(&mut self, layer: &Layer) {
        let ops = &layer.ops[..];
        let mut now = State { m: Matrix3x2::identity(), alpha: 1.0, clips: 0 };
        let mut saved: Vec<State> = Vec::with_capacity(16);
        let mut clips: Vec<Clip> = Vec::new();
        place(&self.rt, self.corner, &now.m);
        let mut i = 0;
        while i < ops.len() {
            let code = ops[i] as i32;
            let a = &ops[i + 1..];
            // Rectangles pile up until something else is drawn over them.
            if matches!(code, op::IMAGE | op::FILL | op::FILL_EVEN_ODD | op::STROKE | op::CLIP | op::TEXT | op::LINE_OF_TEXT | op::SYSTEM_LINE | op::SHADOW | op::LIQUID) || (code == op::RESTORE && saved.last().is_some_and(|s| s.clips < clips.len())) {
                self.lay_tiles(&now.m);
            }
            let turn = |s: &mut State, m: Matrix3x2| {
                s.m = m * s.m;
                place(&self.rt, self.corner, &s.m);
            };
            let used = match code {
                op::ART_PIXEL if a.len() >= 6 => {
                    let alpha = a[1].min(1.0) * inside(a[2], a[3]);
                    if let (true, Some(c)) = (alpha > 0.02, self.colors.get(&(a[0] as u32)).copied()) {
                        let (w, h) = (a[4] * PX, a[5] * PX);
                        self.tile(&rect(snap(a[2] - w / 2.0), snap(a[3] - h / 2.0), w, h), c, alpha * layer.alpha, &now.m);
                    }
                    6
                }
                op::FILL_RECT if a.len() >= 6 && a[0] == 0.0 => {
                    if let Some(c) = self.colors.get(&(a[1] as u32)).copied() {
                        self.tile(&rect(a[2], a[3], a[4], a[5]), c, now.alpha * layer.alpha, &now.m);
                    }
                    6
                }
                op::SAVE => {
                    saved.push(now);
                    0
                }
                op::RESTORE => {
                    if let Some(back) = saved.pop() {
                        self.unclip(&mut clips, back.clips);
                        now = back;
                        place(&self.rt, self.corner, &now.m);
                    }
                    0
                }
                op::TRANSLATE if a.len() >= 2 => {
                    turn(&mut now, matrix(1.0, 0.0, 0.0, 1.0, a[0], a[1]));
                    2
                }
                op::ROTATE if !a.is_empty() => {
                    let (s, c) = a[0].sin_cos();
                    turn(&mut now, matrix(c, s, -s, c, 0.0, 0.0));
                    1
                }
                op::SCALE if a.len() >= 2 => {
                    turn(&mut now, matrix(a[0], 0.0, 0.0, a[1], 0.0, 0.0));
                    2
                }
                op::TRANSFORM if a.len() >= 6 => {
                    turn(&mut now, matrix(a[0], a[1], a[2], a[3], a[4], a[5]));
                    6
                }
                op::SET_TRANSFORM if a.len() >= 6 => {
                    now.m = Matrix3x2::identity();
                    turn(&mut now, matrix(a[0], a[1], a[2], a[3], a[4], a[5]));
                    6
                }
                op::ALPHA if !a.is_empty() => {
                    now.alpha = a[0];
                    1
                }
                op::IMAGE if a.len() >= 10 => {
                    self.image(&a[..10], &now, layer.alpha);
                    10
                }
                op::FILL_RECT => {
                    self.lay_tiles(&now.m);
                    let (brush, n) = self.paint_of(a, now.alpha * layer.alpha);
                    if let (Some(b), Some(&[x, y, w, h])) = (brush, a.get(n..n + 4)) {
                        self.rt.FillRectangle(&rect(x, y, w, h), &b);
                    }
                    n + 4
                }
                op::FILL | op::FILL_EVEN_ODD => {
                    let (brush, n) = self.paint_of(a, now.alpha * layer.alpha);
                    let (path, m) = path_of(&a[n.min(a.len())..]);
                    if let Some(b) = brush {
                        self.fill(path, code == op::FILL_EVEN_ODD, &b);
                    }
                    n + m
                }
                op::STROKE => {
                    let (brush, n) = self.paint_of(a, now.alpha * layer.alpha);
                    // width, cap, join, dash offset, dash count, dashes
                    let Some(&[width, cap, join, shift, count]) = a.get(n..n + 5) else { break };
                    let dashes = a.get(n + 5..n + 5 + count as usize).unwrap_or_default();
                    let at = n + 5 + count as usize;
                    let (path, m) = path_of(&a[at.min(a.len())..]);
                    if let Some(b) = brush {
                        let style = self.stroke_style(cap as i32, join as i32, width, shift, dashes);
                        self.stroke(path, &b, width, style.as_ref());
                    }
                    at + m
                }
                op::CLIP if !a.is_empty() => {
                    let (path, m) = path_of(&a[1..]);
                    if let Some(c) = self.clip(path, a[0] > 0.0, &now.m) {
                        clips.push(c);
                        now.clips += 1;
                    }
                    1 + m
                }
                op::TEXT => {
                    let (brush, n) = self.paint_of(a, now.alpha * layer.alpha);
                    // text, x, y, size, weight, align (0 left, 1 middle, 2 right), outline width (0: filled)
                    if let (Some(b), Some(&[id, x, y, size, weight, align, line])) = (brush, a.get(n..n + 7)) {
                        let _ = self.label(id as u32, x, y, size, weight, align, line, &b, &now.m);
                    }
                    n + 7
                }
                op::LINE_OF_TEXT | op::SYSTEM_LINE => {
                    let (brush, n) = self.paint_of(a, now.alpha * layer.alpha);
                    // text, left, middle, size, weight, widest (0: any), equally wide digits
                    if let (Some(b), Some(&[id, x, y, size, weight, widest, even])) = (brush, a.get(n..n + 7)) {
                        let own = code == op::LINE_OF_TEXT;
                        if let Ok(line) = self.line(id as u32, size, weight as u32, widest, even > 0.0, own) {
                            self.rt.DrawTextLayout(v(x, y - size * measures(own).0 / 2.0), &line, &b, D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT);
                        }
                    }
                    n + 7
                }
                op::SHADOW if a.len() >= 6 => {
                    if let Some(c) = self.colors.get(&(a[0] as u32)).copied() {
                        self.shadow([a[1], a[2], a[3], a[4]], a[5], [c[0], c[1], c[2], c[3] * (now.alpha * layer.alpha).clamp(0.0, 1.0)], &now.m);
                    }
                    6
                }
                op::LIQUID if a.len() >= 20 => {
                    self.liquid(&a[..20]);
                    place(&self.rt, self.corner, &now.m);
                    20
                }
                // Unknown or cut short: the rest can't be read either.
                _ => break,
            };
            i += 1 + used;
        }
        self.lay_tiles(&now.m);
        self.unclip(&mut clips, 0);
        place(&self.rt, self.corner, &Matrix3x2::identity());
    }

    /// Fills a rectangle: later with its neighbours when it stands straight, at once when it is turned.
    unsafe fn tile(&mut self, r: &D2D_RECT_F, c: Rgba, alpha: f32, m: &Matrix3x2) {
        let alpha = alpha.clamp(0.0, 1.0);
        if m.M12 == 0.0 && m.M21 == 0.0 {
            let (x0, x1) = (r.left * m.M11 + m.M31, r.right * m.M11 + m.M31);
            let (y0, y1) = (r.top * m.M22 + m.M32, r.bottom * m.M22 + m.M32);
            self.tiles.list.push(([x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)], [c[0], c[1], c[2], c[3] * alpha]));
            return;
        }
        self.lay_tiles(m);
        self.brush.SetColor(&d2d(c));
        self.brush.SetOpacity(alpha);
        self.rt.FillRectangle(r, &self.brush);
    }

    /// Draws the rectangles that piled up. `m` is put back afterwards.
    unsafe fn lay_tiles(&mut self, m: &Matrix3x2) {
        if self.tiles.list.is_empty() {
            return;
        }
        place(&self.rt, self.corner, &Matrix3x2::identity());
        if self.tiles.list.len() < TILES_WORTH_A_SHEET || self.tile_sheet().is_none() {
            self.brush.SetOpacity(1.0);
            for ([l, t, r, b], c) in &self.tiles.list {
                self.brush.SetColor(&d2d(*c));
                self.rt.FillRectangle(&D2D_RECT_F { left: *l, top: *t, right: *r, bottom: *b }, &self.brush);
            }
        }
        self.tiles.list.clear();
        place(&self.rt, self.corner, m);
    }

    /// Hundreds of rectangles, mixed in memory and drawn as one picture.
    unsafe fn tile_sheet(&mut self) -> Option<()> {
        let Some(at) = self.tiles.mix() else { return Some(()) };
        self.lay_sheet(at)
    }

    /// Draws `tiles.pixels` at left, top, width, height.
    unsafe fn lay_sheet(&mut self, [l, t, w, h]: [u32; 4]) -> Option<()> {
        let big = self.sheet.as_ref().is_some_and(|s| {
            let size = s.GetPixelSize();
            size.width >= w && size.height >= h
        });
        if !big {
            self.sheet = Some(self.rt.CreateBitmap(D2D_SIZE_U { width: w, height: h }, None, 0, &BITMAP).ok()?);
        }
        let sheet = self.sheet.as_ref()?;
        sheet.CopyFromMemory(Some(&D2D_RECT_U { left: 0, top: 0, right: w, bottom: h }), self.tiles.pixels.as_ptr().cast(), w * 4).ok()?;
        let (l, t, w, h) = (l as f32, t as f32, w as f32, h as f32);
        self.rt.DrawBitmap(sheet, Some(&rect(l, t, w, h)), 1.0, D2D1_BITMAP_INTERPOLATION_MODE_NEAREST_NEIGHBOR, Some(&rect(0.0, 0.0, w, h)));
        Some(())
    }

    unsafe fn unclip(&self, clips: &mut Vec<Clip>, keep: usize) {
        while clips.len() > keep {
            match clips.pop() {
                Some(Clip::Rect) => self.rt.PopAxisAlignedClip(),
                Some(Clip::Shape) => self.rt.PopLayer(),
                None => {}
            }
        }
    }

    // --------------------------------------------------------------- paints

    /// The brush at the start of `a`, and how many numbers describe it.
    unsafe fn paint_of(&self, a: &[f32], alpha: f32) -> (Option<ID2D1Brush>, usize) {
        let alpha = alpha.clamp(0.0, 1.0);
        match a.first().map(|k| *k as i32) {
            Some(0) => {
                let Some(c) = a.get(1).and_then(|id| self.colors.get(&(*id as u32))) else { return (None, 2) };
                self.brush.SetColor(&d2d(*c));
                self.brush.SetOpacity(alpha);
                (self.brush.cast().ok(), 2)
            }
            // Linear: x0 y0 x1 y1 n (offset colour)*; radial: cx cy r _ n (offset colour)*
            Some(kind @ (1 | 2)) if a.len() >= 6 => {
                let count = a[5] as usize;
                let used = 6 + count * 2;
                let Some(list) = a.get(6..used) else { return (None, a.len()) };
                let stops: Vec<D2D1_GRADIENT_STOP> = list
                    .chunks_exact(2)
                    .map(|s| D2D1_GRADIENT_STOP { position: s[0], color: d2d(self.colors.get(&(s[1] as u32)).copied().unwrap_or_default()) })
                    .collect();
                if stops.is_empty() {
                    return (None, used);
                }
                let base = D2D1_BRUSH_PROPERTIES { opacity: alpha, transform: Matrix3x2::identity() };
                let brush = self.rt.CreateGradientStopCollection(&stops, D2D1_GAMMA_2_2, D2D1_EXTEND_MODE_CLAMP).and_then(|s| {
                    if kind == 1 {
                        let p = D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES { startPoint: v(a[1], a[2]), endPoint: v(a[3], a[4]) };
                        self.rt.CreateLinearGradientBrush(&p, Some(&base), &s)?.cast::<ID2D1Brush>()
                    } else {
                        let p = D2D1_RADIAL_GRADIENT_BRUSH_PROPERTIES { center: v(a[1], a[2]), gradientOriginOffset: v(0.0, 0.0), radiusX: a[3], radiusY: a[3] };
                        self.rt.CreateRadialGradientBrush(&p, Some(&base), &s)?.cast::<ID2D1Brush>()
                    }
                });
                (brush.ok(), used)
            }
            _ => (None, a.len()),
        }
    }

    unsafe fn stroke_style(&mut self, cap: i32, join: i32, width: f32, shift: f32, dashes: &[f32]) -> Option<ID2D1StrokeStyle> {
        if dashes.is_empty() {
            if let Some(s) = self.strokes.get(&(cap, join)) {
                return Some(s.clone());
            }
        }
        let ends = match cap {
            1 => D2D1_CAP_STYLE_ROUND,
            2 => D2D1_CAP_STYLE_SQUARE,
            _ => D2D1_CAP_STYLE_FLAT,
        };
        // Direct2D counts dashes in stroke widths, a canvas in units.
        let w = width.max(1e-4);
        let made = self
            .factory
            .CreateStrokeStyle(
                &D2D1_STROKE_STYLE_PROPERTIES {
                    startCap: ends,
                    endCap: ends,
                    dashCap: ends,
                    lineJoin: match join {
                        1 => D2D1_LINE_JOIN_ROUND,
                        2 => D2D1_LINE_JOIN_BEVEL,
                        _ => D2D1_LINE_JOIN_MITER_OR_BEVEL,
                    },
                    miterLimit: 10.0,
                    dashStyle: if dashes.is_empty() { D2D1_DASH_STYLE_SOLID } else { D2D1_DASH_STYLE_CUSTOM },
                    dashOffset: shift / w,
                },
                (!dashes.is_empty()).then(|| dashes.iter().map(|d| d / w).collect::<Vec<_>>()).as_deref(),
            )
            .ok()?;
        if dashes.is_empty() {
            self.strokes.insert((cap, join), made.clone());
        }
        Some(made)
    }

    // --------------------------------------------------------------- shapes

    unsafe fn fill(&mut self, path: &[f32], even_odd: bool, brush: &ID2D1Brush) {
        // The common shapes have their own calls, several times cheaper than a path.
        match simple(path) {
            Some(Simple::Rect(r)) => self.rt.FillRectangle(&r, brush),
            Some(Simple::Round(r)) => self.rt.FillRoundedRectangle(&r, brush),
            Some(Simple::Ellipse(e)) => self.rt.FillEllipse(&e, brush),
            None => {
                if let Some(g) = self.shape(path, even_odd) {
                    self.rt.FillGeometry(&g, brush, None);
                }
            }
        }
    }

    unsafe fn stroke(&mut self, path: &[f32], brush: &ID2D1Brush, width: f32, style: Option<&ID2D1StrokeStyle>) {
        match simple(path) {
            Some(Simple::Rect(r)) => self.rt.DrawRectangle(&r, brush, width, style),
            Some(Simple::Round(r)) => self.rt.DrawRoundedRectangle(&r, brush, width, style),
            Some(Simple::Ellipse(e)) => self.rt.DrawEllipse(&e, brush, width, style),
            None => {
                if let Some(g) = self.shape(path, false) {
                    self.rt.DrawGeometry(&g, brush, width, style);
                }
            }
        }
    }

    unsafe fn clip(&mut self, path: &[f32], even_odd: bool, m: &Matrix3x2) -> Option<Clip> {
        if let (Some(Simple::Rect(r)), true) = (simple(path), m.M12 == 0.0 && m.M21 == 0.0) {
            self.rt.PushAxisAlignedClip(&r, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
            return Some(Clip::Rect);
        }
        let g = self.shape(path, even_odd)?;
        let bounds = g.GetBounds(None).ok()?;
        let mut p = D2D1_LAYER_PARAMETERS {
            contentBounds: bounds,
            geometricMask: ManuallyDrop::new(Some(g)),
            maskAntialiasMode: D2D1_ANTIALIAS_MODE_PER_PRIMITIVE,
            maskTransform: Matrix3x2::identity(),
            opacity: 1.0,
            opacityBrush: ManuallyDrop::new(None),
            layerOptions: D2D1_LAYER_OPTIONS_NONE,
        };
        self.rt.PushLayer(&p, None);
        ManuallyDrop::drop(&mut p.geometricMask);
        Some(Clip::Shape)
    }

    unsafe fn shape(&mut self, path: &[f32], even_odd: bool) -> Option<ID2D1Geometry> {
        let known = (path.len() == 2 && path[0] as i32 == seg::SVG && !even_odd).then(|| path[1] as u32);
        if let Some(g) = known.and_then(|id| self.shapes.get(&id)) {
            return Some(g.clone());
        }
        let g = geometry(&self.factory, &outline(path, &self.paths), even_odd).ok()?;
        if let Some(id) = known {
            self.shapes.insert(id, g.clone());
        }
        Some(g)
    }

    // ------------------------------------------------------------- pictures

    /// id, source x y w h, target x y w h, quality (0 hard pixels, 1 plain, 2 made for shrinking)
    unsafe fn image(&mut self, a: &[f32], s: &State, alpha: f32) {
        let Some(Some(pic)) = self.pictures.get_mut(a[0] as usize) else { return };
        let (sw, sh) = (a[3], a[4]);
        if sw <= 0.0 || sh <= 0.0 {
            return;
        }
        let quality = a[9] as i32;
        let mut level = 0;
        if quality == 2 {
            // Like a browser: shrink from the nearest half-size copy, so no pixels are skipped.
            let sx = s.m.M11.hypot(s.m.M12) * a[7].abs() / sw;
            let sy = s.m.M21.hypot(s.m.M22) * a[8].abs() / sh;
            let shrink = (sx * sy).sqrt();
            if shrink > 0.0 && shrink < 1.0 {
                level = (1.0 / shrink).log2().floor().max(0.0) as usize;
            }
            level = level.min((pic.w.min(pic.h) as f32).log2() as usize);
        }
        let Some((bitmap, k)) = pic.level(&self.rt, level) else { return };
        let mode = if quality == 0 { D2D1_BITMAP_INTERPOLATION_MODE_NEAREST_NEIGHBOR } else { D2D1_BITMAP_INTERPOLATION_MODE_LINEAR };
        self.rt.DrawBitmap(
            &bitmap,
            Some(&rect(a[5], a[6], a[7], a[8])),
            (s.alpha * alpha).clamp(0.0, 1.0),
            mode,
            Some(&rect(a[1] * k.0, a[2] * k.1, sw * k.0, sh * k.1)),
        );
    }

    // ----------------------------------------------------------------- text

    fn face(&mut self, weight: u32) -> Option<IDWriteFontFace5> {
        if let Some(f) = self.faces.get(&weight) {
            return Some(f.clone());
        }
        let axis = [DWRITE_FONT_AXIS_VALUE { axisTag: DWRITE_FONT_AXIS_TAG_WEIGHT, value: weight as f32 }];
        // SAFETY: `axis` outlives the call.
        let f = unsafe { self.font.as_ref()?.CreateFontFace(DWRITE_FONT_SIMULATIONS_NONE, &axis) }.ok()?;
        self.faces.insert(weight, f.clone());
        Some(f)
    }

    #[allow(clippy::too_many_arguments)]
    unsafe fn label(&mut self, id: u32, x: f32, y: f32, size: f32, weight: f32, align: f32, line: f32, brush: &ID2D1Brush, m: &Matrix3x2) -> Result<()> {
        let Some(text) = self.texts.get(&id).cloned() else { return Ok(()) };
        let Some(face) = self.face(weight as u32) else { return Ok(()) };
        let points: Vec<u32> = text.chars().map(|c| c as u32).collect();
        if points.is_empty() {
            return Ok(());
        }
        let mut glyphs = vec![0u16; points.len()];
        face.GetGlyphIndices(points.as_ptr(), points.len() as u32, glyphs.as_mut_ptr())?;
        let mut sizes = vec![DWRITE_GLYPH_METRICS::default(); points.len()];
        face.GetDesignGlyphMetrics(glyphs.as_ptr(), glyphs.len() as u32, sizes.as_mut_ptr(), false)?;
        let mut font = Default::default();
        face.cast::<IDWriteFontFace>()?.GetMetrics(&mut font);
        let em = size / font.designUnitsPerEm as f32;
        let steps: Vec<f32> = sizes.iter().map(|g| g.advanceWidth as f32 * em).collect();
        let left = x - steps.iter().sum::<f32>() * align * 0.5;
        let shape = self.factory.CreatePathGeometry()?;
        let sink = shape.Open()?;
        face.GetGlyphRunOutline(size, glyphs.as_ptr(), Some(steps.as_ptr()), None, glyphs.len() as u32, false, false, &sink)?;
        sink.Close()?;
        place(&self.rt, self.corner, &(matrix(1.0, 0.0, 0.0, 1.0, left, y) * *m));
        if line > 0.0 {
            let style = self.stroke_style(0, 1, line, 0.0, &[]);
            self.rt.DrawGeometry(&shape, brush, line, style.as_ref());
        } else {
            self.rt.FillGeometry(&shape, brush, None);
        }
        place(&self.rt, self.corner, m);
        Ok(())
    }

    /// One line in the app's font, or Windows' own where that has no such letter. Too long: it ends in "…".
    unsafe fn line(&mut self, id: u32, size: f32, weight: u32, widest: f32, even: bool, own: bool) -> Result<IDWriteTextLayout> {
        let key = (id, size.to_bits(), weight, widest.to_bits(), even, own);
        if let Some(l) = self.lines.get(&key) {
            return Ok(l.clone());
        }
        // Clocks and counters make new lines all day long.
        if self.lines.len() >= 200 {
            self.lines.clear();
        }
        let text: Vec<u16> = self.texts.get(&id).map(|t| t.encode_utf16().collect()).unwrap_or_default();
        let made = self.lay_out(&text, size, weight, widest, even, own)?;
        self.lines.insert(key, made.clone());
        Ok(made)
    }

    unsafe fn lay_out(&self, text: &[u16], size: f32, weight: u32, widest: f32, even: bool, own: bool) -> Result<IDWriteTextLayout> {
        // The optical size of "Segoe UI Variable Text"; fonts without that axis ignore it.
        let axis = [
            DWRITE_FONT_AXIS_VALUE { axisTag: DWRITE_FONT_AXIS_TAG_WEIGHT, value: weight as f32 },
            DWRITE_FONT_AXIS_VALUE { axisTag: DWRITE_FONT_AXIS_TAG_OPTICAL_SIZE, value: 10.5 },
        ];
        let format = match self.family.as_ref().filter(|_| own) {
            Some((all, name)) => self.write.CreateTextFormat(name, all, &axis[..1], size, w!(""))?,
            None => self.write.CreateTextFormat(self.system, None, &axis, size, w!(""))?,
        };
        format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
        // Letters from another font must not push the line up or down.
        format.cast::<IDWriteTextFormat>()?.SetLineSpacing(DWRITE_LINE_SPACING_METHOD_UNIFORM, size * measures(own).0, size * measures(own).1)?;
        let line = self.write.CreateTextLayout(text, &format, if widest > 0.0 { widest } else { 10_000.0 }, size * measures(own).0)?;
        if widest > 0.0 {
            let dots = self.write.CreateEllipsisTrimmingSign(&format)?;
            line.SetTrimming(&DWRITE_TRIMMING { granularity: DWRITE_TRIMMING_GRANULARITY_CHARACTER, delimiter: 0, delimiterCount: 0 }, &dots)?;
        }
        if even {
            let set = self.write.CreateTypography()?;
            set.AddFontFeature(DWRITE_FONT_FEATURE { nameTag: DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES, parameter: 1 })?;
            line.SetTypography(&set, DWRITE_TEXT_RANGE { startPosition: 0, length: text.len() as u32 })?;
        }
        Ok(line)
    }

    /// Width of a line drawn with LINE_OF_TEXT (`own`) or SYSTEM_LINE.
    pub fn measure_line(&self, text: &str, size: f32, weight: u32, even: bool, own: bool) -> f32 {
        let text: Vec<u16> = text.encode_utf16().collect();
        let mut m = DWRITE_TEXT_METRICS::default();
        // SAFETY: plain layout calls on this thread; `m` outlives them.
        unsafe {
            match self.lay_out(&text, size, weight, 0.0, even, own) {
                Ok(l) if l.GetMetrics(&mut m).is_ok() => m.widthIncludingTrailingWhitespace,
                _ => 0.0,
            }
        }
    }

    /// dock, picture behind (-1: none), where that picture sits (4), the bar (4), bulge middle and
    /// height, colour (3), glass, highlight, shadow, side, scale. All in pixels of the window but
    /// the bar and its bulge, which are in units, and nothing here is turned or moved by the drawing around it.
    unsafe fn liquid(&mut self, a: &[f32]) {
        let bar = Bar {
            rect: [a[6], a[7], a[8], a[9]],
            bump_x: a[10],
            bump: a[11],
            fill: [a[12], a[13], a[14]],
            glass: a[15],
            highlight: a[16],
            shadow: a[17],
            side: a[18] as u8,
            scale: a[19],
            window: self.window,
        };
        let pic = if a[1] < 0.0 { None } else { self.pictures.get(a[1] as usize).and_then(Option::as_ref) };
        let behind = pic.map_or(0, |p| p.stamp);
        let id = a[0] as u32;
        if !self.bars.get(&id).is_some_and(|b| b.drawn.bar == bar && b.behind == behind) {
            let behind_it = pic.map(|p| Behind { w: p.w, h: p.h, pixels: &p.pixels, at: [a[2], a[3], a[4], a[5]] });
            let mut old = self.bars.remove(&id);
            // A bulge moves many times a second: only its surroundings are drawn again.
            let part = old.as_mut().filter(|b| b.behind == behind).and_then(|b| b.drawn.bulge(bar, behind_it.as_ref()));
            let body = if let (Some(b), Some(part)) = (&old, part) {
                let [l, t, w, h] = b.drawn.cut(part, &mut self.tiles.pixels);
                let (l, t) = (l - b.at[0], t - b.at[1]);
                let to = D2D_RECT_U { left: l, top: t, right: l + w, bottom: t + h };
                if w > 0 && h > 0 && b.bitmap.CopyFromMemory(Some(&to), self.tiles.pixels.as_ptr().cast(), w * 4).is_err() {
                    return;
                }
                old
            } else {
                let Some(drawn) = bar.draw(behind_it.as_ref()) else { return };
                let at = drawn.cut(drawn.area, &mut self.tiles.pixels);
                let size = D2D_SIZE_U { width: at[2], height: at[3] };
                let same = old.map(|b| b.bitmap).filter(|b| b.GetPixelSize() == size);
                let Some(bitmap) = same.or_else(|| self.rt.CreateBitmap(size, None, 0, &BITMAP).ok()) else { return };
                if bitmap.CopyFromMemory(None, self.tiles.pixels.as_ptr().cast(), at[2] * 4).is_err() {
                    return;
                }
                Some(Body { drawn, behind, at, bitmap })
            };
            let Some(body) = body else { return };
            self.bars.insert(id, body);
        }
        let Some(b) = self.bars.get(&id) else { return };
        let [l, t, w, h] = b.at.map(|n| n as f32);
        place(&self.rt, self.corner, &Matrix3x2::identity());
        self.rt.DrawBitmap(&b.bitmap, Some(&rect(l, t, w, h)), 1.0, D2D1_BITMAP_INTERPOLATION_MODE_NEAREST_NEIGHBOR, None);
    }

    /// The soft shadow of a box: x, y, w, h and how far it spreads (a CSS blur is twice that).
    /// Corners are left square: at these softnesses nobody can tell.
    unsafe fn shadow(&mut self, at: [f32; 4], soft: f32, c: Rgba, m: &Matrix3x2) {
        let (kx, ky) = (m.M11, m.M22);
        let (x0, y0) = (at[0] * kx + m.M31, at[1] * ky + m.M32);
        let (x1, y1) = (x0 + at[2] * kx, y0 + at[3] * ky);
        let s = (soft * kx).max(0.5);
        let [wl, wt, wr, wb] = self.tiles.within;
        let l = ((x0 - s * 3.0).floor() as i32).max(wl).max(0);
        let t = ((y0 - s * 3.0).floor() as i32).max(wt).max(0);
        let (r, b) = (((x1 + s * 3.0).ceil() as i32).min(wr), ((y1 + s * 3.0).ceil() as i32).min(wb));
        if r <= l || b <= t || x1 <= x0 || y1 <= y0 {
            return;
        }
        let part = |from: i32, to: i32, a: f32, b: f32| -> Vec<f32> { (from..to).map(|p| edge((p as f32 + 0.5 - a) / s) - edge((p as f32 + 0.5 - b) / s)).collect() };
        let (across, down) = (part(l, r, x0, x1), part(t, b, y0, y1));
        self.tiles.pixels.clear();
        self.tiles.pixels.reserve(across.len() * down.len());
        for dy in &down {
            let a = c[3] * dy * 255.0;
            self.tiles.pixels.extend(across.iter().map(|dx| {
                let a = a * dx;
                [(c[2] * a + 0.5) as u8, (c[1] * a + 0.5) as u8, (c[0] * a + 0.5) as u8, (a + 0.5) as u8]
            }));
        }
        place(&self.rt, self.corner, &Matrix3x2::identity());
        self.lay_sheet([l as u32, t as u32, (r - l) as u32, (b - t) as u32]);
        place(&self.rt, self.corner, m);
    }

    /// Width of a line of text, for layout.
    pub fn measure(&mut self, text: &str, size: f32, weight: u32) -> f32 {
        let Some(face) = self.face(weight) else { return 0.0 };
        let points: Vec<u32> = text.chars().map(|c| c as u32).collect();
        if points.is_empty() {
            return 0.0;
        }
        let mut glyphs = vec![0u16; points.len()];
        let mut sizes = vec![DWRITE_GLYPH_METRICS::default(); points.len()];
        let mut font = Default::default();
        // SAFETY: every buffer holds `points.len()` entries.
        unsafe {
            if face.GetGlyphIndices(points.as_ptr(), points.len() as u32, glyphs.as_mut_ptr()).is_err()
                || face.GetDesignGlyphMetrics(glyphs.as_ptr(), glyphs.len() as u32, sizes.as_mut_ptr(), false).is_err()
            {
                return 0.0;
            }
            let Ok(base) = face.cast::<IDWriteFontFace>() else { return 0.0 };
            base.GetMetrics(&mut font);
        }
        sizes.iter().map(|g| g.advanceWidth as f32).sum::<f32>() * size / font.designUnitsPerEm.max(1) as f32
    }
}

impl Picture {
    /// The copy halved `n` times, and how its size compares to the original.
    unsafe fn level(&mut self, rt: &ID2D1DCRenderTarget, n: usize) -> Option<(ID2D1Bitmap, (f32, f32))> {
        if self.levels.len() <= n {
            self.levels.resize(n + 1, None);
        }
        if self.levels[n].is_none() {
            let (mut w, mut h) = (self.w, self.h);
            let mut small = None;
            for _ in 0..n {
                let from = small.as_deref().unwrap_or(&self.pixels[..]);
                let half = halve(from, w, h);
                (w, h) = ((w / 2).max(1), (h / 2).max(1));
                small = Some(half);
            }
            let pixels = small.as_deref().unwrap_or(&self.pixels[..]);
            let made = rt.CreateBitmap(D2D_SIZE_U { width: w, height: h }, Some(pixels.as_ptr().cast()), w * 4, &BITMAP).ok()?;
            self.levels[n] = Some(made);
        }
        let b = self.levels[n].clone()?;
        let size = b.GetPixelSize();
        Some((b, (size.width as f32 / self.w as f32, size.height as f32 / self.h as f32)))
    }
}

fn halve(from: &[u8], w: u32, h: u32) -> Vec<u8> {
    let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
    let mut out = Vec::with_capacity((nw * nh * 4) as usize);
    for y in 0..nh {
        for x in 0..nw {
            for c in 0..4 {
                let at = |dx: u32, dy: u32| from[(((y * 2 + dy).min(h - 1) * w + (x * 2 + dx).min(w - 1)) * 4 + c) as usize] as u32;
                out.push(((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1) + 2) / 4) as u8);
            }
        }
    }
    out
}

/// Windows 11's variable font, or the one before it.
fn system_font(write: &IDWriteFactory6) -> PCWSTR {
    let new = w!("Segoe UI Variable");
    let (mut at, mut there) = (0, windows::core::BOOL(0));
    // SAFETY: plain queries with out-pointers that outlive the calls.
    unsafe {
        if let Ok(all) = write.GetSystemFontCollection(false, DWRITE_FONT_FAMILY_MODEL_TYPOGRAPHIC) {
            let _ = all.FindFamilyName(new, &mut at, &mut there);
        }
    }
    if there.as_bool() { new } else { w!("Segoe UI") }
}

/// Height of a line and of its letters above the baseline, in font sizes: the app's font's, or Windows'.
fn measures(own: bool) -> (f32, f32) {
    if own { (1.364, 1.011) } else { (1.330, 1.079) }
}

/// How much of a soft edge at 0 has filled in at `x` (the normal distribution).
fn edge(x: f32) -> f32 {
    // Logistic fit, off by less than 0.01 everywhere.
    1.0 / (1.0 + (-1.702 * x).exp())
}

// ------------------------------------------------------------------ tiles

/// Fewer than this and Direct2D is quicker on its own.
const TILES_WORTH_A_SHEET: usize = 24;

// Art pixels, as in packages/pet-rig/src/items/auras/brush.ts.
const PX: f32 = 0.54;
const EDGE: f32 = 36.0;
const FLOOR: f32 = 16.6;

fn snap(v: f32) -> f32 {
    (v / (PX / 2.0) + 0.5).floor() * (PX / 2.0)
}

fn inside(x: f32, y: f32) -> f32 {
    ((EDGE - x.abs()).min(EDGE + y).min(FLOOR - y) / 3.0).clamp(0.0, 1.0)
}

/// Upright rectangles in pixels, with colours that are not premultiplied.
#[derive(Default)]
struct Tiles {
    list: Vec<([f32; 4], Rgba)>,
    /// Nothing outside shows: left, top, right, bottom.
    within: [i32; 4],
    /// Premultiplied BGRA.
    pixels: Vec<[u8; 4]>,
}

impl Tiles {
    /// Lays the rectangles over each other. Returns where the result goes: left, top, width, height.
    fn mix(&mut self) -> Option<[u32; 4]> {
        let [mut l, mut t, mut r, mut b] = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for ([x0, y0, x1, y1], _) in &self.list {
            (l, t, r, b) = (l.min(*x0), t.min(*y0), r.max(*x1), b.max(*y1));
        }
        let [wl, wt, wr, wb] = self.within;
        let (l, t) = ((l.floor() as i32).max(wl).max(0), (t.floor() as i32).max(wt).max(0));
        let (r, b) = ((r.ceil() as i32).min(wr), (b.ceil() as i32).min(wb));
        if r <= l || b <= t {
            return None;
        }
        let (w, h) = ((r - l) as usize, (b - t) as usize);
        self.pixels.clear();
        self.pixels.resize(w * h, [0; 4]);
        for ([x0, y0, x1, y1], c) in &self.list {
            let (x0, x1) = ((x0 - l as f32).max(0.0), (x1 - l as f32).min(w as f32));
            let (y0, y1) = ((y0 - t as f32).max(0.0), (y1 - t as f32).min(h as f32));
            if x1 <= x0 || y1 <= y0 {
                continue;
            }
            for y in y0 as usize..(y1.ceil() as usize).min(h) {
                let tall = y1.min(y as f32 + 1.0) - y0.max(y as f32);
                let row = &mut self.pixels[y * w..(y + 1) * w];
                for x in x0 as usize..(x1.ceil() as usize).min(w) {
                    let wide = x1.min(x as f32 + 1.0) - x0.max(x as f32);
                    let a = c[3] * tall * wide;
                    let keep = 1.0 - a;
                    let p = &mut row[x];
                    let over = |new: f32, old: u8| (new * a * 255.0 + old as f32 * keep + 0.5) as u8;
                    *p = [over(c[2], p[0]), over(c[1], p[1]), over(c[0], p[2]), over(1.0, p[3])];
                }
            }
        }
        Some([l as u32, t as u32, w as u32, h as u32])
    }
}

/// A length, then that many numbers.
fn path_of(a: &[f32]) -> (&[f32], usize) {
    let n = a.first().copied().unwrap_or(0.0).max(0.0) as usize;
    match a.get(1..1 + n) {
        Some(p) => (p, 1 + n),
        None => (&[], a.len().max(1)),
    }
}

enum Simple {
    Rect(D2D_RECT_F),
    Round(D2D1_ROUNDED_RECT),
    Ellipse(D2D1_ELLIPSE),
}

fn simple(p: &[f32]) -> Option<Simple> {
    match (p.first().map(|k| *k as i32), p.len()) {
        (Some(seg::RECT), 5) => Some(Simple::Rect(rect(p[1], p[2], p[3], p[4]))),
        (Some(seg::ROUND_RECT), 6) => Some(Simple::Round(D2D1_ROUNDED_RECT { rect: rect(p[1], p[2], p[3], p[4]), radiusX: p[5], radiusY: p[5] })),
        (Some(seg::ELLIPSE), 7) if whole(p[5], p[6]) => Some(Simple::Ellipse(D2D1_ELLIPSE { point: v(p[1], p[2]), radiusX: p[3], radiusY: p[4] })),
        _ => None,
    }
}

fn whole(from: f32, to: f32) -> bool {
    (to - from).abs() >= std::f32::consts::TAU - 1e-4
}

/// Every piece of a path as one outline.
fn outline(p: &[f32], svg: &HashMap<u32, BezPath>) -> BezPath {
    use kurbo::Shape;
    let mut b = BezPath::new();
    let mut drawing = false;
    let mut i = 0;
    while i < p.len() {
        let a: Vec<f64> = p[i + 1..].iter().take(6).map(|n| *n as f64).collect();
        let need = |n: usize| a.len() >= n;
        i += 1 + match p[i] as i32 {
            seg::SVG if need(1) => {
                if let Some(s) = svg.get(&(p[i + 1] as u32)) {
                    b.extend(s.iter());
                }
                1
            }
            seg::RECT if need(4) => {
                b.extend(kurbo::Rect::new(a[0], a[1], a[0] + a[2], a[1] + a[3]).path_elements(0.01));
                4
            }
            seg::ROUND_RECT if need(5) => {
                b.extend(kurbo::RoundedRect::new(a[0], a[1], a[0] + a[2], a[1] + a[3], a[4]).path_elements(0.01));
                5
            }
            seg::ELLIPSE if need(6) => {
                if whole(a[4] as f32, a[5] as f32) {
                    b.extend(kurbo::Ellipse::new((a[0], a[1]), (a[2], a[3]), 0.0).path_elements(0.01));
                } else {
                    // A canvas joins an arc to the point before it.
                    for e in Arc::new((a[0], a[1]), (a[2], a[3]), a[4], a[5] - a[4], 0.0).path_elements(0.01) {
                        match e {
                            PathEl::MoveTo(q) if drawing => b.line_to(q),
                            e => b.push(e),
                        }
                    }
                }
                drawing = true;
                6
            }
            seg::MOVE if need(2) => {
                b.move_to((a[0], a[1]));
                drawing = true;
                2
            }
            seg::LINE if need(2) => {
                if drawing {
                    b.line_to((a[0], a[1]));
                } else {
                    b.move_to((a[0], a[1]));
                }
                drawing = true;
                2
            }
            _ => {
                if drawing {
                    b.close_path();
                }
                drawing = false;
                0
            }
        };
    }
    b
}

unsafe fn geometry(f: &ID2D1Factory, b: &BezPath, even_odd: bool) -> Result<ID2D1Geometry> {
    let at = |p: kurbo::Point| v(p.x as f32, p.y as f32);
    let g = f.CreatePathGeometry()?;
    let s = g.Open()?;
    s.SetFillMode(if even_odd { D2D1_FILL_MODE_ALTERNATE } else { D2D1_FILL_MODE_WINDING });
    let mut open = false;
    let mut start = v(0.0, 0.0);
    // After "close", a path may carry on from where it started.
    let begin = |open: &mut bool, p: Vector2| {
        if !*open {
            s.BeginFigure(p, D2D1_FIGURE_BEGIN_FILLED);
            *open = true;
        }
    };
    for e in b.iter() {
        match e {
            PathEl::MoveTo(p) => {
                if open {
                    s.EndFigure(D2D1_FIGURE_END_OPEN);
                    open = false;
                }
                start = at(p);
                begin(&mut open, start);
            }
            PathEl::LineTo(p) => {
                begin(&mut open, start);
                s.AddLine(at(p));
            }
            PathEl::QuadTo(a, p) => {
                begin(&mut open, start);
                s.AddQuadraticBezier(&D2D1_QUADRATIC_BEZIER_SEGMENT { point1: at(a), point2: at(p) });
            }
            PathEl::CurveTo(a, c, p) => {
                begin(&mut open, start);
                s.AddBezier(&D2D1_BEZIER_SEGMENT { point1: at(a), point2: at(c), point3: at(p) });
            }
            PathEl::ClosePath => {
                if open {
                    s.EndFigure(D2D1_FIGURE_END_CLOSED);
                    open = false;
                }
            }
        }
    }
    if open {
        s.EndFigure(D2D1_FIGURE_END_OPEN);
    }
    s.Close()?;
    g.cast()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn halves_average_four_pixels() {
        let px = |v: u8| [v; 4];
        let from: Vec<u8> = [px(0), px(100), px(200), px(100)].concat();
        assert_eq!(halve(&from, 2, 2), px(100));
        // A one-pixel-wide strip keeps its width.
        assert_eq!(halve(&[px(10), px(30)].concat(), 1, 2), px(20));
    }

    #[test]
    fn broken_ops_never_read_past_the_end() {
        let mut p = Painter::new().unwrap();
        p.color(0, "#ff0000");
        let s = crate::surface::Bitmap::new(8, 8).unwrap();
        for ops in [vec![11.0], vec![11.0, 0.0], vec![12.0, 0.0, 0.0, 1.0], vec![9.0, 5.0], vec![14.0, 0.0, 0.0], vec![13.0, 0.0, 99.0, 1.0], vec![11.0, 1.0, 0.0, 0.0, 1.0, 1.0, 9.0, 0.0], vec![99.0], vec![2.0, 2.0, 2.0], vec![10.0, 0.0, 0.0, 1.0]] {
            p.paint(s.dc(), 8, 8, [0, 0, 8, 8], &[], &[Layer { area: [0.0, 0.0, 8.0, 8.0], alpha: 1.0, ops }]).unwrap();
        }
    }

    #[test]
    fn fills_a_rectangle_with_opacity() {
        let mut p = Painter::new().unwrap();
        p.color(7, "#ffffff");
        let s = crate::surface::Bitmap::new(4, 4).unwrap();
        let ops = vec![8.0, 0.5, 10.0, 0.0, 7.0, 0.0, 0.0, 2.0, 4.0];
        p.paint(s.dc(), 4, 4, [0, 0, 4, 4], &[], &[Layer { area: [0.0, 0.0, 4.0, 4.0], alpha: 1.0, ops }]).unwrap();
        let px = s.pixels();
        assert!((126..=129).contains(&px[3]), "{}", px[3]);
        assert_eq!(px[3 * 4 + 3], 0);
    }

    /// Runs of rectangles take a shortcut: it must look like drawing them one by one.
    #[test]
    fn many_rectangles_at_once_look_the_same() {
        let mut p = Painter::new().unwrap();
        for (id, c) in ["#ff7a1f", "#ffc23d", "rgba(40,90,220,0.7)"].iter().enumerate() {
            p.color(id as u32, c);
        }
        let mut shot = |apart: bool| {
            let s = crate::surface::Bitmap::new(60, 40).unwrap();
            let mut ops = vec![4.0, 0.0, 5.0, 1.7, 1.7];
            for i in 0..120 {
                let k = i as f32;
                ops.extend([8.0, 0.3 + 0.7 * (k * 0.37).fract(), 10.0, 0.0, (i % 3) as f32, (k * 1.93) % 33.0 - 1.0, (k * 0.71) % 22.0, 1.0 + (k * 0.41) % 3.0, 0.9]);
                if apart {
                    // An empty shape in between: nothing piles up.
                    ops.extend([11.0, 0.0, 0.0, 5.0, 1.0, 0.0, 0.0, 0.0, 0.0]);
                }
            }
            p.paint(s.dc(), 60, 40, [0, 0, 60, 40], &[], &[Layer { area: [3.0, 2.0, 50.0, 36.0], alpha: 0.9, ops }]).unwrap();
            s.pixels()
        };
        let (one_by_one, together) = (shot(true), shot(false));
        let worst = one_by_one.iter().zip(&together).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
        let all: u32 = one_by_one.iter().zip(&together).map(|(a, b)| a.abs_diff(*b) as u32).sum();
        let mean = all as f32 / together.len() as f32;
        // Direct2D counts partly covered edge pixels in eighths, the shortcut exactly.
        assert!(together.iter().any(|v| *v > 100) && worst <= 32 && mean < 2.0, "off by {worst}, {mean} on average");
    }

    fn nunito() -> Option<Vec<u8>> {
        std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps/desktop/node_modules/@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2")).ok()
    }

    fn written(p: &mut Painter, text: &str, widest: f32) -> Vec<u8> {
        p.color(0, "#ffffff");
        p.text(1, text);
        p.lines.clear();
        let s = crate::surface::Bitmap::new(200, 30).unwrap();
        let ops = vec![17.0, 0.0, 0.0, 1.0, 4.0, 15.0, 13.0, 700.0, widest, 0.0];
        p.paint(s.dc(), 200, 30, [0, 0, 200, 30], &[], &[Layer { area: [0.0, 0.0, 200.0, 30.0], alpha: 1.0, ops }]).unwrap();
        s.pixels()
    }

    /// The last column with ink in it.
    fn reach(px: &[u8]) -> usize {
        px.chunks_exact(4).enumerate().filter(|(_, p)| p[3] > 40).map(|(i, _)| i % 200).max().unwrap_or(0)
    }

    #[test]
    fn lines_use_the_app_font_at_every_weight() {
        let mut p = Painter::new().unwrap();
        let Some(font) = nunito() else { return };
        let fallback = p.measure_line("Reading a file", 13.0, 700, false, true);
        p.font(&font).unwrap();
        let widths: Vec<f32> = [400, 600, 700, 800].map(|w| p.measure_line("Reading a file", 13.0, w, false, true)).to_vec();
        assert!(widths.windows(2).all(|w| w[1] > w[0] + 0.2), "{widths:?}");
        assert!((widths[2] - fallback).abs() > 0.5, "still in Segoe UI");
        // The same letters measured one by one, for the pet's own labels.
        assert!((widths[2] - p.measure("Reading a file", 13.0, 700)).abs() < 1.5);
        assert_eq!(p.measure_line("11:11", 13.0, 700, true, true), p.measure_line("08:08", 13.0, 700, true, true));
    }

    #[test]
    fn system_lines_leave_the_app_font_alone() {
        let mut p = Painter::new().unwrap();
        let before = p.measure_line("Search or open", 12.5, 400, true, false);
        if let Some(font) = nunito() {
            p.font(&font).unwrap();
        }
        assert_eq!(p.measure_line("Search or open", 12.5, 400, true, false), before);
        assert!(p.measure_line("Search or open", 12.5, 700, true, false) > before + 1.0);
        assert_eq!(p.measure_line("11%", 12.0, 600, true, false), p.measure_line("80%", 12.0, 600, true, false));
    }

    #[test]
    fn a_dock_body_is_redrawn_when_what_is_behind_it_changes() {
        let mut p = Painter::new().unwrap();
        let s = crate::surface::Bitmap::new(200, 60).unwrap();
        let shot = |p: &mut Painter, picture: u32| {
            let ops = vec![19.0, 0.0, picture as f32, 0.0, 0.0, 200.0, 60.0, 10.0, 6.0, 190.0, 54.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 1.0];
            p.paint(s.dc(), 200, 60, [0, 0, 200, 60], &[], &[Layer { area: [0.0, 0.0, 200.0, 60.0], alpha: 1.0, ops }]).unwrap();
            s.pixels()[(30 * 200 + 100) * 4]
        };
        let black = p.picture(1, 1, vec![0, 0, 0, 255]).unwrap();
        assert!(shot(&mut p, black) < 30);
        p.release_picture(black);
        let white = p.picture(1, 1, vec![255; 4]).unwrap();
        assert_eq!(white, black, "the number is used again");
        assert!(shot(&mut p, white) > 240);
    }

    /// Only the part that changes is bound, so everything in it is drawn from another corner.
    #[test]
    fn painting_a_part_gives_the_same_pixels_as_painting_all() {
        let mut p = Painter::new().unwrap();
        if let Some(font) = nunito() {
            p.font(&font).unwrap();
        }
        p.color(0, "#336699");
        p.color(2, "#ffcc00");
        p.text(1, "A part of it");
        let ops = [
            // The dock's body with its bulge, a shadow, a line of text, a turned box and many small ones.
            vec![19.0, 0.0, -1.0, 0.0, 0.0, 1.0, 1.0, 10.0, 16.0, 190.0, 54.0, 80.0, 1.0, 0.3, 0.4, 0.5, 0.0, 0.5, 0.3, 0.0, 1.0],
            vec![18.0, 2.0, 30.0, 20.0, 40.0, 20.0, 3.0],
            vec![17.0, 0.0, 2.0, 1.0, 60.0, 40.0, 13.0, 700.0, 0.0, 0.0],
            vec![1.0, 3.0, 110.5, 20.0, 4.0, 0.3, 11.0, 0.0, 0.0, 5.0, 1.0, 0.0, 0.0, 30.0, 12.0, 2.0],
            (0..40).flat_map(|i| [10.0, 0.0, 2.0, 150.0 + (i % 8) as f32 * 3.0, 24.0 + (i / 8) as f32 * 3.5, 2.0, 2.0]).collect(),
        ]
        .concat();
        let layers = [Layer { area: [4.0, 2.0, 190.0, 60.0], alpha: 0.9, ops }];
        let (all, parts) = (crate::surface::Bitmap::new(200, 64).unwrap(), crate::surface::Bitmap::new(200, 64).unwrap());
        p.paint(all.dc(), 200, 64, [0, 0, 200, 64], &[], &layers).unwrap();
        for part in [[0, 0, 73, 31], [73, 0, 200, 31], [0, 31, 119, 64], [119, 31, 200, 64]] {
            p.paint(parts.dc(), 200, 64, part, &[], &layers).unwrap();
        }
        let (a, b) = (all.pixels(), parts.pixels());
        let worst = a.iter().zip(&b).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
        assert!(worst <= 2 && a.iter().any(|v| *v > 200), "off by {worst}");
    }

    #[test]
    fn long_lines_end_early_and_other_scripts_still_show() {
        let mut p = Painter::new().unwrap();
        if let Some(font) = nunito() {
            p.font(&font).unwrap();
        }
        let long = "A rather long name for a song that never fits";
        assert!(reach(&written(&mut p, long, 0.0)) > 190);
        let cut = reach(&written(&mut p, long, 90.0));
        assert!((70..=95).contains(&cut), "{cut}");
        for text in ["\u{5e78}\u{798f}", "\u{ed}\u{17d}", "\u{1f3b5}"] {
            assert!(written(&mut p, text, 0.0).iter().any(|v| *v > 90), "{text} left nothing");
        }
        // Emoji keep their colours.
        let px = written(&mut p, "\u{1f534}", 0.0);
        assert!(px.chunks_exact(4).any(|p| p[2] > 150 && p[0] < 90 && p[3] > 200));
    }

    #[test]
    fn shadows_fade_out_evenly() {
        let mut p = Painter::new().unwrap();
        p.color(0, "#000000");
        let s = crate::surface::Bitmap::new(80, 80).unwrap();
        let ops = vec![18.0, 0.0, 20.0, 20.0, 40.0, 40.0, 4.0];
        p.paint(s.dc(), 80, 80, [0, 0, 80, 80], &[], &[Layer { area: [0.0, 0.0, 80.0, 80.0], alpha: 0.5, ops }]).unwrap();
        let px = s.pixels();
        let at = |x: usize, y: usize| px[(y * 80 + x) * 4 + 3];
        assert!((125..=128).contains(&at(40, 40)), "{}", at(40, 40));
        assert!((55..=72).contains(&at(20, 40)), "half way at the edge: {}", at(20, 40));
        assert_eq!((at(20, 40), at(40, 20)), (at(59, 40), at(40, 59)));
        assert!(at(4, 40) <= 1);
    }

    #[test]
    fn released_pictures_make_room() {
        let mut p = Painter::new().unwrap();
        let a = p.picture(1, 1, vec![255; 4]).unwrap();
        let b = p.picture(1, 1, vec![255; 4]).unwrap();
        p.release_picture(a);
        assert_eq!(p.picture(1, 1, vec![0; 4]), Some(a));
        assert_eq!(p.picture(1, 1, vec![0; 4]), Some(b + 1));
    }
}
