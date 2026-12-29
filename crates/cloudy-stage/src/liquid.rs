//! The dock's body: a rounded bar with a soft bulge under the cursor, matte or
//! made of glass. The same formulas as the page's shader (src/dock/LiquidShape.ts
//! in the desktop app), worked out on the processor. Along the straight middle
//! of the bar every column looks alike, so only its two ends and the bulge are
//! worked out point by point.

/// Corner radius, and the bulge's half width and height (src/dock/bulge.ts).
const RADIUS: f32 = 24.0;
const HALF_W: f32 = 48.0;
const LIFT: f32 = 9.0;
/// How deep the glass bends what is behind it, from the rim inwards.
const RIM: f32 = 12.0;

/// All lengths in window units, laid out as if the dock were at the bottom.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Bar {
    /// Left, top, right, bottom.
    pub rect: [f32; 4],
    pub bump_x: f32,
    /// 0 flat .. 1 fully risen.
    pub bump: f32,
    pub fill: [f32; 3],
    /// 0 matte .. 1 glass.
    pub glass: f32,
    pub highlight: f32,
    pub shadow: f32,
    /// Screen edge: 0 bottom, 1 left, 2 right.
    pub side: u8,
    pub scale: f32,
    /// The window in pixels.
    pub window: [u32; 2],
}

/// What is on screen behind the bar.
pub struct Behind<'a> {
    pub w: u32,
    pub h: u32,
    /// BGRA rows, opaque.
    pub pixels: &'a [u8],
    /// Which part of the window it shows, in pixels: left, top, width, height.
    pub at: [f32; 4],
}

/// Without a picture, glass bends plain grey.
const GREY: [f32; 3] = [0.5; 3];

impl Behind<'_> {
    /// Colour at a pixel of the window, mixed from its four neighbours.
    #[inline]
    fn at(&self, x: f32, y: f32) -> [f32; 3] {
        let u = ((x - self.at[0]) / self.at[2] * self.w as f32 - 0.5).clamp(0.0, (self.w - 1) as f32);
        let v = ((y - self.at[1]) / self.at[3] * self.h as f32 - 0.5).clamp(0.0, (self.h - 1) as f32);
        let (x0, y0) = (u as usize, v as usize);
        let (fx, fy) = (u - x0 as f32, v - y0 as f32);
        let (x1, y1) = ((x0 + 1).min(self.w as usize - 1), (y0 + 1).min(self.h as usize - 1));
        let w = self.w as usize;
        let p = |x: usize, y: usize| &self.pixels[(y * w + x) * 4..(y * w + x) * 4 + 3];
        let (a, b, c, d) = (p(x0, y0), p(x1, y0), p(x0, y1), p(x1, y1));
        let mix = |i: usize| {
            let top = a[i] as f32 + (b[i] as f32 - a[i] as f32) * fx;
            let low = c[i] as f32 + (d[i] as f32 - c[i] as f32) * fx;
            (top + (low - top) * fy) / 255.0
        };
        [mix(2), mix(1), mix(0)]
    }
}

/// How far a point is from the outline, and which way is out.
#[derive(Clone, Copy)]
struct Near {
    d: f32,
    n: [f32; 2],
    /// How much `d` changes over one pixel.
    step: f32,
    /// Distance of the shadow's outline, one unit lower.
    shade: f32,
}

/// Length of a small arrow; `hypot` guards against sizes that never come up here, at five times the cost.
#[inline]
fn long(x: f32, y: f32) -> f32 {
    (x * x + y * y).sqrt()
}

fn smooth(from: f32, to: f32, x: f32) -> f32 {
    let t = ((x - from) / (to - from)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Fine grain, so flat colours look like a material. The page's own noise.
fn grain(x: usize, y: usize) -> f32 {
    // Never negative, and quicker than `fract`, which calls a function on older processors.
    let fract = |v: f32| v - v as i32 as f32;
    let (mut a, mut b) = (fract(x as f32 * 123.34), fract(y as f32 * 456.21));
    let k = a * (a + 45.32) + b * (b + 45.32);
    a += k;
    b += k;
    (fract(a * b) - 0.5) * 0.016
}

impl Bar {
    fn distance(&self, x: f32, y: f32) -> f32 {
        let [x0, y0, x1, y1] = self.rect;
        let (hx, hy) = ((x1 - x0) / 2.0, (y1 - y0) / 2.0);
        let r = RADIUS.min(hx).min(hy);
        let (qx, qy) = ((x - x0 - hx).abs() - hx + r, (y - y0 - hy).abs() - hy + r);
        let d = long(qx.max(0.0), qy.max(0.0)) + qx.max(qy).min(0.0) - r;
        if self.bump <= 0.001 {
            return d;
        }
        const TALL: f32 = 16.0;
        let (ex, ey) = ((x - self.bump_x) / HALF_W, (y - (y0 + TALL - LIFT * self.bump)) / TALL);
        let e = (long(ex, ey) - 1.0) * TALL;
        let k = 22.0 * self.bump + 0.001;
        let h = (k - (d - e).abs()).max(0.0) / k;
        d.min(e) - h * h * k * 0.25
    }

    fn near(&self, x: f32, y: f32) -> Near {
        const E: f32 = 0.6;
        let g = [self.distance(x + E, y) - self.distance(x - E, y), self.distance(x, y + E) - self.distance(x, y - E)];
        let size = long(g[0], g[1]).max(1e-4);
        Near {
            d: self.distance(x, y),
            n: [g[0] / size, g[1] / size],
            step: (g[0].abs() + g[1].abs()) / (2.0 * E * self.scale),
            shade: self.distance(x, y - 1.0),
        }
    }

    /// The same for a row of the straight middle, far from the bulge.
    fn near_flat(&self, y: f32) -> Near {
        let [_, y0, _, y1] = self.rect;
        let (mid, half) = ((y0 + y1) / 2.0, (y1 - y0) / 2.0);
        let far = |y: f32| (y - mid).abs() - half;
        let up = if (y - mid).abs() < 0.3 { 0.0 } else { (y - mid).signum() };
        Near { d: far(y), n: [0.0, up], step: 1.0 / self.scale, shade: far(y - 1.0) }
    }

    /// The plain colour of a point, before its grain.
    fn matte(&self, x: f32, y: f32) -> [f32; 3] {
        let vy = ((y - self.rect[1]) / (self.rect[3] - self.rect[1])).clamp(-0.6, 1.0);
        let zone = self.zone(x, y) * 0.5;
        self.fill.map(|c| {
            let c = c * (1.0 + 0.045 * (0.5 - vy));
            c + (c * 0.08 + 0.02) * zone
        })
    }

    /// How much a point belongs to the risen part.
    fn zone(&self, x: f32, y: f32) -> f32 {
        if self.bump <= 0.001 {
            return 0.0;
        }
        self.bump * smooth(HALF_W * 1.4, 0.0, (x - self.bump_x).abs()) * smooth(8.0, -10.0, y - self.rect[1])
    }

    /// A window pixel for a point of the layout.
    #[inline]
    fn spot(&self, x: f32, y: f32) -> [f32; 2] {
        let (x, y) = (x * self.scale, y * self.scale);
        match self.side {
            1 => [self.window[0] as f32 - y, x],
            2 => [y, x],
            _ => [x, y],
        }
    }

    fn glass(&self, x: f32, y: f32, at: &Near, behind: Option<&Behind>) -> [f32; 3] {
        let edge = 1.0 - ((-at.d).max(0.0) / RIM).min(1.0);
        let lens = edge * edge;
        let [nx, ny] = at.n;
        let (mut qx, mut qy) = (x + nx * lens * 15.0, y + ny * lens * 15.0);
        let zone = self.zone(x, y);
        if zone > 0.0 {
            // Looks closer under the bulge.
            let (cx, cy) = (self.bump_x, self.rect[1] + 6.0);
            qx += (cx - qx) * 0.14 * zone;
            qy += (cy - qy) * 0.14 * zone;
        }
        let look = |x: f32, y: f32| {
            let [px, py] = self.spot(x, y);
            behind.map_or(GREY, |b| b.at(px, py))
        };
        let mut c = look(qx, qy);
        let split = lens * 1.6;
        if split > 0.05 {
            c[0] = look(qx + nx * split, qy + ny * split)[0];
            c[2] = look(qx - nx * split, qy - ny * split)[2];
        }
        let rim = edge * edge * edge;
        // Light falls from slightly left of straight up.
        let light = (nx * -0.287_35 + ny * -0.957_83).clamp(0.0, 1.0);
        let add = rim * (light * 0.5 + 0.05) - rim * ny.max(0.0) * 0.08;
        c.map(|v| v * 0.93 + 0.07 + add)
    }

    /// Lines along the rim: `colour * keep + white`, and how much of the bar and its shadow show.
    fn rim(&self, at: &Near) -> (f32, f32, f32, f32) {
        let inside = (0.5 - at.d / at.step.max(1e-4)).clamp(0.0, 1.0);
        let shadow = self.shadow * 0.35 * (1.0 - smooth(-1.0, 3.0, at.shade));
        let depth = (-at.d).max(0.0);
        let white = smooth(1.4, 0.0, depth) * (-at.n[1]).clamp(0.0, 1.0) * self.highlight * (1.0 - self.glass * 0.4);
        let low = 1.0 - smooth(1.2, 0.0, depth) * at.n[1].clamp(0.0, 1.0) * 0.12;
        ((1.0 - white) * low, white * low, inside, shadow)
    }

    /// The part of the layout that can hold any colour, in pixels.
    fn area(&self) -> [i32; 4] {
        let [x0, y0, x1, y1] = self.rect;
        let s = self.scale;
        let (w, h) = self.turned();
        // Room for the whole bulge, so its rise never changes the size.
        let top = y0 - LIFT - 6.0;
        [
            (((x0 - 5.0) * s).floor() as i32).clamp(0, w),
            ((top * s).floor() as i32).clamp(0, h),
            (((x1 + 5.0) * s).ceil() as i32).clamp(0, w),
            (((y1 + 6.0) * s).ceil() as i32).clamp(0, h),
        ]
    }

    /// The window's size along the bar and across it.
    fn turned(&self) -> (i32, i32) {
        let [w, h] = self.window.map(|n| n as i32);
        if self.side == 0 { (w, h) } else { (h, w) }
    }

    /// Draws the whole bar. None: there is nothing to see.
    pub fn draw(&self, behind: Option<&Behind>) -> Option<Drawn> {
        let area = self.area();
        let [l, t, r, b] = area;
        if r <= l || b <= t || self.rect[2] - self.rect[0] < 1.0 {
            return None;
        }
        let mut drawn = Drawn { bar: *self, area, cells: vec![[0; 4]; (r - l) as usize * (b - t) as usize] };
        drawn.fill(area, behind);
        Some(drawn)
    }

    /// Columns and rows the bulge can change.
    fn risen(&self) -> [i32; 4] {
        let [l, t, r, b] = self.area();
        if self.bump <= 0.001 {
            return [l, t, l, t];
        }
        let s = self.scale;
        let reach = HALF_W + 66.0;
        let (from, to) = (self.bump_x - reach, self.bump_x + reach);
        // Near a round end it also pushes the side out, all the way down.
        let ends = from < self.rect[0] + RADIUS + 2.0 || to > self.rect[2] - RADIUS - 2.0;
        let low = if ends { b } else { (((self.rect[1] + 27.0) * s).ceil() as i32).clamp(t, b) };
        [((from * s).floor() as i32).clamp(l, r), t, ((to * s).ceil() as i32).clamp(l, r), low]
    }

    /// One pixel, with the outline's direction worked out only where it shows.
    fn pixel(&self, i: i32, j: i32, behind: Option<&Behind>) -> [u8; 4] {
        let (x, y) = ((i as f32 + 0.5) / self.scale, (j as f32 + 0.5) / self.scale);
        let d = self.distance(x, y);
        if d > 6.0 {
            return [0; 4];
        }
        let deep = if self.glass > 0.001 { RIM + 0.5 } else { 4.0 };
        let at = if d < -deep { Near { d, n: [0.0; 2], step: 1.0 / self.scale, shade: d } } else { self.near(x, y) };
        self.point(x, y, i as usize, j as usize, &at, behind)
    }

    fn point(&self, x: f32, y: f32, i: usize, j: usize, at: &Near, behind: Option<&Behind>) -> [u8; 4] {
        let (keep, white, inside, shadow) = self.rim(at);
        if inside <= 0.0 && shadow <= 0.002 {
            return [0; 4];
        }
        let mut c = [0.0; 3];
        if inside > 0.0 {
            if self.glass < 0.999 {
                let g = grain(i, j);
                c = self.matte(x, y).map(|v| v + g);
            }
            if self.glass > 0.001 {
                let seen = self.glass(x, y, at, behind);
                (0..3).for_each(|n| c[n] += (seen[n] - c[n]) * self.glass);
            }
        }
        pack(c.map(|v| v * keep + white), inside, shadow)
    }

    /// Fills a run of alike columns.
    #[allow(clippy::too_many_arguments)]
    fn stretch(&self, row: &mut [[u8; 4]], l: i32, run: std::ops::Range<i32>, y: f32, j: usize, at: &Near, behind: Option<&Behind>) {
        let (keep, white, inside, shadow) = self.rim(at);
        if run.is_empty() || (inside <= 0.0 && shadow <= 0.002) {
            return;
        }
        let cells = &mut row[(run.start - l) as usize..(run.end - l) as usize];
        if inside <= 0.0 {
            return cells.fill(pack([0.0; 3], 0.0, shadow));
        }
        if self.glass > 0.001 {
            for (i, cell) in run.zip(cells) {
                *cell = self.point((i as f32 + 0.5) / self.scale, y, i as usize, j, at, behind);
            }
            return;
        }
        let c = self.matte(-1e6, y).map(|v| v * keep + white);
        for (i, cell) in run.zip(cells) {
            let g = grain(i as usize, j) * keep;
            *cell = pack(c.map(|v| v + g), inside, shadow);
        }
    }
}

/// A bar as last drawn, laid out as if the dock were at the bottom.
pub struct Drawn {
    pub bar: Bar,
    /// Left, top, right, bottom in pixels.
    pub area: [i32; 4],
    cells: Vec<[u8; 4]>,
}

impl Drawn {
    /// Moves the bulge when that is all that changed, and says which part to show again.
    /// None: the bar must be drawn anew.
    pub fn bulge(&mut self, bar: Bar, behind: Option<&Behind>) -> Option<[i32; 4]> {
        if self.bar != (Bar { bump: self.bar.bump, bump_x: self.bar.bump_x, ..bar }) {
            return None;
        }
        let (old, new) = (self.bar.risen(), bar.risen());
        self.bar = bar;
        let part = match (old[0] < old[2], new[0] < new[2]) {
            (true, true) => [old[0].min(new[0]), old[1], old[2].max(new[2]), old[3].max(new[3])],
            (true, false) => old,
            _ => new,
        };
        self.fill(part, behind);
        Some(part)
    }

    fn fill(&mut self, [pl, pt, pr, pb]: [i32; 4], behind: Option<&Behind>) {
        let bar = self.bar;
        let behind = behind.filter(|b| b.w > 0 && b.h > 0 && b.pixels.len() >= b.w as usize * b.h as usize * 4 && b.at[2] > 0.0 && b.at[3] > 0.0);
        let [l, t, r, _] = self.area;
        let w = (r - l) as usize;
        let s = bar.scale;
        // Columns that look like all others in their row.
        let from = (((bar.rect[0] + RADIUS + 1.0) * s).ceil() as i32).clamp(pl, pr);
        let to = (((bar.rect[2] - RADIUS - 1.0) * s).floor() as i32).clamp(from, pr);
        let bump = bar.risen();
        for j in pt..pb {
            let row = &mut self.cells[(j - t) as usize * w..(j - t + 1) as usize * w];
            row[(pl - l) as usize..(pr - l) as usize].fill([0; 4]);
            let (a, b) = if j < bump[3] && bump[0] < bump[2] { (bump[0].clamp(from, to), bump[2].clamp(from, to)) } else { (to, to) };
            for i in (pl..from).chain(a..b).chain(to..pr) {
                row[(i - l) as usize] = bar.pixel(i, j, behind);
            }
            let y = (j as f32 + 0.5) / s;
            let at = bar.near_flat(y);
            bar.stretch(row, l, from..a, y, j as usize, &at, behind);
            bar.stretch(row, l, b..to, y, j as usize, &at, behind);
        }
    }

    /// Puts a part of the picture (premultiplied BGRA) into `out` the way the window sees it.
    /// Returns its place in the window: left, top, width, height.
    pub fn cut(&self, [l, t, r, b]: [i32; 4], out: &mut Vec<[u8; 4]>) -> [u32; 4] {
        let across = (self.area[2] - self.area[0]) as usize;
        let row = |j: i32| {
            let start = (j - self.area[1]) as usize * across;
            &self.cells[start + (l - self.area[0]) as usize..start + (r - self.area[0]) as usize]
        };
        out.clear();
        out.reserve((r - l) as usize * (b - t) as usize);
        let (w, h) = ((r - l) as u32, (b - t) as u32);
        if self.bar.side == 0 {
            (t..b).for_each(|j| out.extend_from_slice(row(j)));
            return [l as u32, t as u32, w, h];
        }
        for i in 0..w as usize {
            if self.bar.side == 1 {
                out.extend((t..b).rev().map(|j| row(j)[i]));
            } else {
                out.extend((t..b).map(|j| row(j)[i]));
            }
        }
        let left = if self.bar.side == 1 { self.bar.window[0] as i32 - b } else { t };
        [left as u32, l as u32, h, w]
    }
}

#[inline]
fn pack(c: [f32; 3], inside: f32, shadow: f32) -> [u8; 4] {
    let k = inside * 255.0;
    let v = c.map(|c| (c.clamp(0.0, 1.0) * k + 0.5) as u8);
    [v[2], v[1], v[0], ((inside + shadow * (1.0 - inside)) * 255.0 + 0.5) as u8]
}

#[cfg(test)]
mod tests {
    use super::*;

    const BAR: Bar = Bar {
        rect: [100.0, 40.0, 500.0, 88.0],
        bump_x: 300.0,
        bump: 0.0,
        fill: [0.4, 0.5, 0.6],
        glass: 0.0,
        highlight: 0.5,
        shadow: 0.3,
        side: 0,
        scale: 1.0,
        window: [600, 100],
    };

    fn shot(bar: Bar, behind: Option<&Behind>) -> ([u32; 4], Vec<[u8; 4]>) {
        let mut out = Vec::new();
        let drawn = bar.draw(behind).unwrap();
        (drawn.cut(drawn.area, &mut out), out)
    }

    /// Alpha at a pixel of the window.
    fn alpha(s: &([u32; 4], Vec<[u8; 4]>), x: u32, y: u32) -> u8 {
        let [l, t, w, h] = s.0;
        if x < l || y < t || x >= l + w || y >= t + h { 0 } else { s.1[((y - t) * w + x - l) as usize][3] }
    }

    #[test]
    fn the_shortcut_looks_like_doing_every_point() {
        for (bump, scale, glass) in [(0.0, 1.0, 0.0), (0.7, 1.0, 0.0), (1.0, 1.5, 0.0), (1.0, 1.25, 1.0), (0.4, 1.0, 0.5)] {
            let bar = Bar { bump, scale, glass, window: [(600.0 * scale) as u32, (100.0 * scale) as u32], ..BAR };
            let px: Vec<u8> = (0..60 * 10).flat_map(|i| [(i % 60 * 4) as u8, (i / 60 * 20) as u8, 90, 255]).collect();
            let behind = Behind { w: 60, h: 10, pixels: &px, at: [0.0, 0.0, 600.0 * scale, 100.0 * scale] };
            let (at, quick) = shot(bar, Some(&behind));
            let mut worst = 0;
            for (n, q) in quick.iter().enumerate() {
                let (i, j) = (at[0] as usize + n % at[2] as usize, at[1] as usize + n / at[2] as usize);
                let (x, y) = ((i as f32 + 0.5) / scale, (j as f32 + 0.5) / scale);
                let slow = bar.point(x, y, i, j, &bar.near(x, y), Some(&behind));
                worst = q.iter().zip(slow).map(|(a, b)| a.abs_diff(b)).max().unwrap().max(worst);
            }
            assert!(worst <= 3, "off by {worst} at bump {bump}, scale {scale}, glass {glass}");
        }
    }

    #[test]
    fn moving_the_bulge_is_the_same_as_drawing_anew() {
        let px: Vec<u8> = (0..60 * 10).flat_map(|i| [(i % 60 * 4) as u8, (i / 60 * 20) as u8, 90, 255]).collect();
        let behind = Behind { w: 60, h: 10, pixels: &px, at: [0.0, 0.0, 600.0, 100.0] };
        for (side, glass) in [(0, 0.0), (0, 1.0), (1, 0.0), (2, 0.5)] {
            let window = if side == 0 { [600, 100] } else { [100, 600] };
            let still = Bar { side, glass, window, ..BAR };
            let mut drawn = still.draw(Some(&behind)).unwrap();
            let mut seen = Vec::new();
            let whole = drawn.cut(drawn.area, &mut seen);
            for (bump, bump_x) in [(0.3, 200.0), (1.0, 230.0), (1.0, 480.0), (0.6, 110.0), (0.2, 110.0), (0.0, 110.0), (0.0, 300.0)] {
                let bar = Bar { bump, bump_x, ..still };
                let part = drawn.bulge(bar, Some(&behind)).unwrap();
                // Put the changed part over the earlier picture, as the window does.
                let mut piece = Vec::new();
                let [l, t, w, h] = drawn.cut(part, &mut piece);
                for (n, c) in piece.iter().enumerate() {
                    let (x, y) = (l + n as u32 % w, t + n as u32 / w);
                    seen[((y - whole[1]) * whole[2] + x - whole[0]) as usize] = *c;
                }
                assert_eq!(piece.len() as u32, w * h);
                assert!(shot(bar, Some(&behind)) == (whole, seen.clone()), "side {side}, glass {glass}, bump {bump} at {bump_x}");
            }
        }
        // Anything else needs a new drawing.
        assert!(BAR.draw(None).unwrap().bulge(Bar { highlight: 0.1, ..BAR }, None).is_none());
    }

    #[test]
    fn it_rises_under_the_cursor_only() {
        let (flat, risen) = (shot(BAR, None), shot(Bar { bump: 1.0, ..BAR }, None));
        assert_eq!((alpha(&flat, 300, 34), alpha(&flat, 300, 41)), (0, 255));
        assert_eq!(alpha(&risen, 300, 34), 255);
        assert_eq!(alpha(&risen, 180, 34), 0);
        assert_eq!(alpha(&risen, 300, 60), 255);
        // Round corners.
        assert_eq!(alpha(&flat, 101, 41), 0);
    }

    #[test]
    fn sides_are_the_same_bar_turned() {
        let down = shot(BAR, None);
        // The bottom of the layout faces the edge the dock sits on.
        let left = shot(Bar { side: 1, window: [100, 600], ..BAR }, None);
        let right = shot(Bar { side: 2, window: [100, 600], ..BAR }, None);
        for (x, y) in [(300, 41), (102, 64), (101, 41), (120, 87), (300, 89), (499, 60)] {
            let a = alpha(&down, x, y);
            assert_eq!(alpha(&left, 99 - y, x), a, "left {x},{y}");
            assert_eq!(alpha(&right, y, x), a, "right {x},{y}");
        }
    }

    #[test]
    fn glass_shows_what_is_behind_it() {
        // Black on the left half, white on the right.
        let px: Vec<u8> = (0..60 * 10).flat_map(|i| if i % 60 < 30 { [0, 0, 0, 255] } else { [255; 4] }).collect();
        let behind = Behind { w: 60, h: 10, pixels: &px, at: [0.0, 0.0, 600.0, 100.0] };
        let ([l, t, w, _], got) = shot(Bar { glass: 1.0, ..BAR }, Some(&behind));
        let at = |x: u32, y: u32| got[((y - t) * w + x - l) as usize][0];
        assert!(at(200, 64) < 25 && at(400, 64) > 250, "{} {}", at(200, 64), at(400, 64));
    }

    #[test]
    fn odd_input_draws_nothing_or_something_but_never_fails() {
        for rect in [[0.0; 4], [590.0, 90.0, 640.0, 138.0], [-50.0, 40.0, -10.0, 88.0], [100.0, 40.0, 130.0, 88.0], [100.0, 300.0, 500.0, 348.0]] {
            for side in 0..3 {
                let bar = Bar { rect, side, bump: 1.0, glass: 1.0, ..BAR };
                if let Some(mut drawn) = bar.draw(Some(&Behind { w: 2, h: 2, pixels: &[0; 3], at: [0.0; 4] })) {
                    drawn.bulge(Bar { bump_x: -500.0, ..bar }, None);
                    drawn.bulge(Bar { bump: 0.0, ..bar }, None);
                }
            }
        }
    }
}
