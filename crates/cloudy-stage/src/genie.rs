//! A window pouring into its dock icon, and back out of it.
//!
//! The window's picture is a strip of rows (v = 0 top .. 1 bottom, u = 0 left ..
//! 1 right). As progress p goes 0 -> 1:
//!
//! - rows nearer the dock start travelling first (a row's own progress lags by its
//!   distance from the bottom edge), so the window pours downward;
//! - early on, the sides pinch toward the icon's width the closer a row is to the
//!   icon, which gives the funnel shape;
//! - at p = 1 every row sits inside the icon.
//!
//! For a dock on a side everything is worked out turned, as if the dock were below.

/// Left, top, width, height.
pub type Rect = [f32; 4];

const ROWS: usize = 96;

/// Opaque pixels, 0xAARRGGBB, rows from top to bottom.
pub struct Picture<'a> {
    pub w: usize,
    pub h: usize,
    pub pixels: &'a [u32],
}

/// From where to where, in pixels of the drawing.
#[derive(Clone, Copy, Debug)]
pub struct Pour {
    pub from: Rect,
    pub to: Rect,
    /// Where the dock is: 0 bottom, 1 left, 2 right.
    pub side: u8,
    /// How round the window's corners are.
    pub round: f32,
}

fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

fn smooth(from: f32, to: f32, x: f32) -> f32 {
    let t = ((x - from) / (to - from)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

pub fn ease(t: f32) -> f32 {
    if t < 0.5 { 4.0 * t * t * t } else { 1.0 - (2.0 - 2.0 * t).powi(3) / 2.0 }
}

/// Where a row of the window is: its height, left end and right end.
fn row(v: f32, from: Rect, to: Rect, p: f32) -> [f32; 3] {
    let own = ease((p * 2.0 - (1.0 - v)).clamp(0.0, 1.0));
    let y = mix(from[1] + v * from[3], to[1] + v * to[3], own);
    let k = ((y - from[1]) / (to[1] - from[1]).abs().max(1.0)).clamp(0.0, 1.0);
    let s = (smooth(0.0, 0.45, p) * smooth(0.0, 1.0, k)).max(own);
    [y, mix(from[0], to[0], s), mix(from[0] + from[2], to[0] + to[2], s)]
}

/// Steps through a picture as if the dock were below it.
#[derive(Clone, Copy)]
struct Turn {
    base: isize,
    along: isize,
    down: isize,
    w: usize,
    h: usize,
}

impl Turn {
    fn new(side: u8, w: usize, h: usize) -> Self {
        match side {
            1 => Self { base: w as isize - 1, along: w as isize, down: -1, w: h, h: w },
            2 => Self { base: 0, along: w as isize, down: 1, w: h, h: w },
            _ => Self { base: 0, along: 1, down: w as isize, w, h },
        }
    }
    fn at(&self, x: usize, y: usize) -> isize {
        self.base + x as isize * self.along + y as isize * self.down
    }
}

/// A rect in the turned drawing; `w` is the drawing's own width.
fn turned(side: u8, w: f32, r: Rect) -> Rect {
    match side {
        1 => [r[1], w - r[0] - r[2], r[3], r[2]],
        2 => [r[1], r[0], r[3], r[2]],
        _ => r,
    }
}

const TWO: u32 = 0x00ff_00ff;

/// Between two colours, 0..=256.
#[inline(always)]
fn blend(a: u32, b: u32, f: u32) -> u32 {
    let g = 256 - f;
    (((a & TWO) * g + (b & TWO) * f) >> 8) & TWO | ((a >> 8 & TWO) * g + (b >> 8 & TWO) * f) & !TWO
}

/// A see-through colour, 0..=256, over what is there.
#[inline(always)]
fn over(c: u32, k: u32, there: u32) -> u32 {
    blend(there, c, k)
}

/// Lets several threads write their own rows.
#[derive(Clone, Copy)]
struct Sheet(*mut u32);
// SAFETY: every thread writes different rows, see `draw`.
unsafe impl Send for Sheet {}
unsafe impl Sync for Sheet {}

/// Draws the window at `p` of its way into a w x h drawing. Returns the part that can
/// hold any of it: left, top, right, bottom.
pub fn draw(pic: &Picture, pour: &Pour, p: f32, out: &mut [u32], w: usize, h: usize) -> [i32; 4] {
    assert!(out.len() >= w * h && pic.pixels.len() >= pic.w * pic.h, "pictures hold all their rows");
    out[..w * h].fill(0);
    if pic.w == 0 || pic.h == 0 || w == 0 || h == 0 {
        return [0; 4];
    }
    let (to, tex) = (Turn::new(pour.side, w, h), Turn::new(pour.side, pic.w, pic.h));
    let (a, b) = (turned(pour.side, w as f32, pour.from), turned(pour.side, w as f32, pour.to));
    let rows: Vec<[f32; 3]> = (0..=ROWS).map(|r| row(r as f32 / ROWS as f32, a, b, p)).collect();
    let most = |i: usize, f: fn(f32, f32) -> f32| rows.iter().map(|r| r[i]).reduce(f).unwrap_or(0.0);
    let limit = |v: f32, max: usize| v.clamp(0.0, max as f32) as usize;
    let (x0, x1) = (limit(most(1, f32::min).floor(), to.w), limit(most(2, f32::max).ceil(), to.w));
    let (y0, y1) = (limit(most(0, f32::min).floor(), to.h), limit(most(0, f32::max).ceil(), to.h));
    if x1 <= x0 || y1 <= y0 {
        return [0; 4];
    }
    let brush = Brush {
        pic,
        tex,
        to,
        rows: &rows,
        round: (pour.round * tex.w as f32 / a[2].max(1.0)).max(4.0),
        shown: ((1.0 - smooth(0.88, 1.0, p) * 0.6) * 256.0) as u32,
    };
    let sheet = Sheet(out.as_mut_ptr());
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    let hands = ((x1 - x0) * (y1 - y0) / 250_000 + 1).min(cores / 2).clamp(1, 4);
    let part = (y1 - y0).div_ceil(hands);
    std::thread::scope(|s| {
        let brush = &brush;
        for n in 1..hands {
            s.spawn(move || brush.fill(sheet, y0 + n * part..(y0 + (n + 1) * part).min(y1)));
        }
        brush.fill(sheet, y0..(y0 + part).min(y1));
    });
    let (x0, y0, x1, y1) = (x0 as i32, y0 as i32, x1 as i32, y1 as i32);
    match pour.side {
        1 => [w as i32 - y1, x0, w as i32 - y0, x1],
        2 => [y0, x0, y1, x1],
        _ => [x0, y0, x1, y1],
    }
}

struct Brush<'a> {
    pic: &'a Picture<'a>,
    tex: Turn,
    to: Turn,
    rows: &'a [[f32; 3]],
    round: f32,
    /// How much of it shows, 0..=256.
    shown: u32,
}

impl Brush<'_> {
    fn fill(&self, sheet: Sheet, lines: std::ops::Range<usize>) {
        for j in lines {
            let y = j as f32 + 0.5;
            // Rows can fold over each other near the dock: later ones lie on top.
            for (n, ends) in self.rows.windows(2).enumerate() {
                let (a, b) = (ends[0], ends[1]);
                if y < a[0].min(b[0]) || y >= a[0].max(b[0]) {
                    continue;
                }
                let t = (y - a[0]) / (b[0] - a[0]);
                let tall = self.tex.h as f32 / ROWS as f32 / (b[0] - a[0]).abs();
                self.line(sheet, j, (n as f32 + t) / ROWS as f32, mix(a[1], b[1], t), mix(a[2], b[2], t), tall);
            }
        }
    }

    /// One line of the drawing: row `v` of the window from `l` to `r`. `tall`: window rows in a line.
    fn line(&self, sheet: Sheet, j: usize, v: f32, l: f32, r: f32, tall: f32) {
        let tex = &self.tex;
        let (i0, i1) = (l.floor().clamp(0.0, self.to.w as f32) as usize, r.ceil().clamp(0.0, self.to.w as f32) as usize);
        if i1 <= i0 || r - l < 0.01 {
            return;
        }
        let deep = v * tex.h as f32;
        let y = (deep - 0.5).clamp(0.0, (tex.h - 1) as f32);
        let (row, fy) = (y as usize, ((y - y.floor()) * 256.0 + 0.5) as u32);
        let next = (row + 1).min(tex.h - 1);
        let step = tex.w as f32 / (r - l);
        let last = ((tex.w - 1) as i64) << 16;
        let first = (((i0 as f32 + 0.5 - l) * step - 0.5) * 65536.0) as i64 + 128;
        let pace = (step * 65536.0) as i64;
        let near_end = (tex.h as f32 - deep).min(deep);
        // The corner's own middle, and how far this line is above it.
        let above = self.round - near_end;
        let corner = if above > 0.0 { ((self.round / step).ceil() as usize + 1, true) } else { (1, false) };
        let look = |x: i64| {
            let x = x.clamp(0, last);
            let (i, f) = ((x >> 16) as usize, (x >> 8 & 255) as u32);
            let i2 = (i + 1).min(tex.w - 1);
            // SAFETY: both places are inside the picture: i, i2 < tex.w and row, next < tex.h.
            unsafe {
                let p = |x: usize, y: usize| *self.pic.pixels.get_unchecked(tex.at(x, y) as usize);
                let top = blend(p(i, row), p(i2, row), f);
                if fy == 0 { top } else { blend(top, blend(p(i, next), p(i2, next), f), fy) }
            }
        };
        let put = |i: usize, k: u32| {
            let c = look(first + pace * (i - i0) as i64) | 0xff00_0000;
            // SAFETY: i < to.w and j < to.h, and no other thread has this line.
            unsafe {
                let at = sheet.0.offset(self.to.at(i, j));
                *at = if k >= 256 { c } else { over(c, k, *at) };
            }
        };
        let edge = |i: usize| {
            let mut k = ((i as f32 + 1.0).min(r) - (i as f32).max(l)).clamp(0.0, 1.0);
            let x = (i as f32 + 0.5 - l) * step;
            let beside = self.round - x.min(tex.w as f32 - x);
            if corner.1 && beside > 0.0 {
                let far = (beside * beside + above * above).sqrt().max(1e-3);
                k *= (0.5 - (far - self.round) / ((beside * step + above * tall) / far)).clamp(0.0, 1.0);
            }
            put(i, (k * self.shown as f32) as u32);
        };
        let (a, b) = ((l.max(0.0) as usize + corner.0).clamp(i0, i1), (r.max(0.0) as usize).saturating_sub(corner.0).clamp(i0, i1));
        if a >= b {
            return (i0..i1).for_each(edge);
        }
        (i0..a).for_each(edge);
        (a..b).for_each(|i| put(i, self.shown));
        (b..i1).for_each(edge);
    }
}

#[cfg(windows)]
pub use show::Overlay;

#[cfg(windows)]
mod show {
    use super::*;
    use crate::surface::{self, Bitmap};
    use std::sync::Arc;
    use std::time::{Duration, Instant};
    use windows::core::{w, Result};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Dwm::DwmFlush;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::*;

    const IN_MS: f32 = 520.0;
    const OUT_MS: f32 = 460.0;

    extern "system" fn procedure(hwnd: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        // SAFETY: the default answer to everything.
        unsafe { DefWindowProcW(hwnd, message, w, l) }
    }

    /// A click-through window over the way from a window to its icon. Lives on one thread.
    pub struct Overlay {
        hwnd: HWND,
        bitmap: Bitmap,
        pixels: Arc<Vec<u32>>,
        size: (usize, usize),
        pour: Pour,
        shown: Option<[i32; 4]>,
    }

    impl Overlay {
        /// `pour` in screen pixels; `screen` is the monitor to stay on: left, top, right, bottom.
        pub fn new(pixels: Arc<Vec<u32>>, size: (usize, usize), mut pour: Pour, screen: [i32; 4]) -> Result<Self> {
            let (a, b) = (pour.from, pour.to);
            let l = (a[0].min(b[0]).floor() as i32).max(screen[0]);
            let t = (a[1].min(b[1]).floor() as i32).max(screen[1]);
            let r = ((a[0] + a[2]).max(b[0] + b[2]).ceil() as i32).min(screen[2]);
            let e = ((a[1] + a[3]).max(b[1] + b[3]).ceil() as i32).min(screen[3]);
            let bitmap = Bitmap::new(r - l, e - t)?;
            for rect in [&mut pour.from, &mut pour.to] {
                rect[0] -= l as f32;
                rect[1] -= t as f32;
            }
            // SAFETY: a plain window that belongs to this thread; destroyed on drop.
            let hwnd = unsafe {
                let module = GetModuleHandleW(None)?;
                let class = w!("CloudyGenie");
                RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(procedure), hInstance: module.into(), lpszClassName: class, ..Default::default() });
                let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
                CreateWindowExW(style, class, w!("Cloudy"), WS_POPUP, l, t, bitmap.w, bitmap.h, None, None, Some(module.into()), None)?
            };
            Ok(Self { hwnd, bitmap, pixels, size, pour, shown: None })
        }

        /// Shows the window at `p` of its way.
        pub fn paint(&mut self, p: f32) -> Result<()> {
            let (w, h) = (self.bitmap.w, self.bitmap.h);
            let pic = Picture { w: self.size.0, h: self.size.1, pixels: &self.pixels };
            let now = draw(&pic, &self.pour, p, self.bitmap.pixels_mut(), w as usize, h as usize);
            let was = self.shown.unwrap_or([0, 0, w, h]);
            let dirty = [now[0].min(was[0]), now[1].min(was[1]), now[2].max(was[2]), now[3].max(was[3])];
            surface::show(self.hwnd, &self.bitmap, dirty)?;
            if self.shown.is_none() {
                // SAFETY: our own window.
                unsafe {
                    let _ = SetWindowPos(self.hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
                }
            }
            self.shown = Some(now);
            self.pump();
            Ok(())
        }

        /// Answers Windows, so the overlay never counts as hung.
        pub fn pump(&self) {
            let mut m = MSG::default();
            // SAFETY: `m` is written before it is read.
            unsafe {
                while PeekMessageW(&mut m, None, 0, 0, PM_REMOVE).as_bool() {
                    DispatchMessageW(&m);
                }
            }
        }

        /// Pours the window into its icon, or `back` out of it, for as long as `on` says so.
        pub fn play(&mut self, back: bool, on: impl Fn() -> bool) -> Result<()> {
            let start = Instant::now();
            let long = if back { OUT_MS } else { IN_MS };
            loop {
                let t = (start.elapsed().as_secs_f32() * 1000.0 / long).min(1.0);
                let k = ease(t);
                self.paint(if back { 1.0 - k } else { k })?;
                if t >= 1.0 || !on() {
                    return Ok(());
                }
                wait_for_screen();
            }
        }
    }

    impl Drop for Overlay {
        fn drop(&mut self) {
            // SAFETY: made in `new` on this thread, gone once.
            unsafe {
                let _ = DestroyWindow(self.hwnd);
            }
        }
    }

    /// Returns once what was just shown is on the screen.
    pub fn wait_for_screen() {
        // SAFETY: no arguments.
        if unsafe { DwmFlush() }.is_err() {
            std::thread::sleep(Duration::from_millis(8));
        }
    }
}
#[cfg(windows)]
pub use show::wait_for_screen;

#[cfg(test)]
mod tests {
    use super::*;

    const WIN: Rect = [200.0, 100.0, 800.0, 600.0];
    const ICON: Rect = [900.0, 1030.0, 40.0, 40.0];

    #[test]
    fn starts_on_the_window_and_ends_on_the_icon() {
        assert_eq!((row(0.0, WIN, ICON, 0.0), row(1.0, WIN, ICON, 0.0)), ([100.0, 200.0, 1000.0], [700.0, 200.0, 1000.0]));
        assert_eq!((row(0.0, WIN, ICON, 1.0), row(1.0, WIN, ICON, 1.0)), ([1030.0, 900.0, 940.0], [1070.0, 900.0, 940.0]));
    }

    #[test]
    fn pours_bottom_first_through_a_funnel() {
        let half = |v| row(v, WIN, ICON, 0.5)[0];
        assert!(half(1.0) - 700.0 > half(0.0) - 100.0);
        let wide = |v| row(v, WIN, ICON, 0.35)[2] - row(v, WIN, ICON, 0.35)[1];
        assert!(wide(1.0) < wide(0.0));
    }

    fn picture(w: usize, h: usize) -> Vec<u32> {
        (0..w * h).map(|i| 0xff00_0000 | (i % w * 255 / w) as u32 | ((i / w * 255 / h) as u32) << 8 | 0x40_0000).collect()
    }

    #[test]
    fn the_first_picture_is_the_window_itself_on_every_side() {
        let px = picture(120, 80);
        for (side, to) in [(0, [100.0, 180.0, 16.0, 16.0]), (1, [2.0, 60.0, 16.0, 16.0]), (2, [280.0, 60.0, 16.0, 16.0])] {
            let mut out = vec![1; 300 * 200];
            let pour = Pour { from: [40.0, 20.0, 120.0, 80.0], to, side, round: 8.0 };
            let at = draw(&Picture { w: 120, h: 80, pixels: &px }, &pour, 0.0, &mut out, 300, 200);
            assert_eq!(at, [40, 20, 160, 100], "side {side}");
            for y in 0..80 {
                for x in 0..120 {
                    let round = (x < 8 || x >= 112) && (y < 8 || y >= 72);
                    if !round {
                        assert_eq!(out[(y + 20) * 300 + x + 40], px[y * 120 + x], "side {side} at {x},{y}");
                    }
                }
            }
            // Corners are cut, nothing lies outside.
            assert_eq!((out[20 * 300 + 40], out[19 * 300 + 100], out[50 * 300 + 160]), (0, 0, 0));
        }
    }

    #[test]
    fn it_ends_faint_inside_the_icon_on_every_side() {
        let px = picture(120, 80);
        for (side, to) in [(0, [100.0, 180.0, 16.0, 16.0]), (1, [2.0, 60.0, 16.0, 16.0]), (2, [280.0, 60.0, 16.0, 16.0])] {
            let mut out = vec![0; 300 * 200];
            let pour = Pour { from: [40.0, 20.0, 120.0, 80.0], to, side, round: 8.0 };
            let at = draw(&Picture { w: 120, h: 80, pixels: &px }, &pour, 1.0, &mut out, 300, 200);
            assert_eq!(at, [to[0] as i32, to[1] as i32, to[0] as i32 + 16, to[1] as i32 + 16], "side {side}");
            let middle = out[(to[1] as usize + 8) * 300 + to[0] as usize + 8];
            assert!((95..=110).contains(&(middle >> 24)), "{middle:x}");
        }
    }

    #[test]
    fn many_threads_draw_what_one_would_and_odd_places_are_fine() {
        let px = picture(900, 700);
        let pic = Picture { w: 900, h: 700, pixels: &px };
        for side in 0..3 {
            for p in [0.0, 0.2, 0.5, 0.9] {
                let pour = Pour { from: [30.0, 10.0, 900.0, 700.0], to: [500.0, 850.0, 30.0, 30.0], side, round: 8.0 };
                let mut out = vec![0; 1000 * 900];
                let [l, t, r, b] = draw(&pic, &pour, p, &mut out, 1000, 900);
                let inked = |x: i32, y: i32| out[(y * 1000 + x) as usize] >> 24 != 0;
                assert!((0..900).all(|y| (0..1000).all(|x| !inked(x, y) || (x >= l && x < r && y >= t && y < b))), "side {side} at {p}");
                assert!((t..b).any(|y| (l..r).any(|x| inked(x, y))));
            }
        }
        // Off the drawing, no size at all, on top of the icon.
        let mut out = vec![0; 100 * 100];
        for from in [[-500.0, -500.0, 200.0, 100.0], [-50.0, -50.0, 900.0, 700.0], [10.0, 10.0, 0.0, 0.0], [20.0, 90.0, 30.0, 30.0]] {
            for side in 0..3 {
                for p in [0.0, 0.3, 0.7, 1.0] {
                    draw(&pic, &Pour { from, to: [20.0, 80.0, 10.0, 10.0], side, round: 8.0 }, p, &mut out, 100, 100);
                }
            }
        }
    }
}
