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

fn smooth(from: f32, to: f32, x: f32) -> f32 {
    let t = ((x - from) / (to - from)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Fine grain, so flat colours look like a material. The page's own noise.
fn grain(x: usize, y: usize) -> f32 {
    let (mut a, mut b) = ((x as f32 * 123.34).fract(), (y as f32 * 456.21).fract());
    let k = a * (a + 45.32) + b * (b + 45.32);
    a += k;
    b += k;
    ((a * b).fract() - 0.5) * 0.016
}

impl Bar {
    fn distance(&self, x: f32, y: f32) -> f32 {
        let [x0, y0, x1, y1] = self.rect;
        let (hx, hy) = ((x1 - x0) / 2.0, (y1 - y0) / 2.0);
        let r = RADIUS.min(hx).min(hy);
        let (qx, qy) = ((x - x0 - hx).abs() - hx + r, (y - y0 - hy).abs() - hy + r);
        let d = qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r;
        if self.bump <= 0.001 {
            return d;
        }
        const TALL: f32 = 16.0;
        let (ex, ey) = ((x - self.bump_x) / HALF_W, (y - (y0 + TALL - LIFT * self.bump)) / TALL);
        let e = (ex.hypot(ey) - 1.0) * TALL;
        let k = 22.0 * self.bump + 0.001;
        let h = (k - (d - e).abs()).max(0.0) / k;
        d.min(e) - h * h * k * 0.25
    }

    fn near(&self, x: f32, y: f32) -> Near {
        const E: f32 = 0.6;
        let g = [self.distance(x + E, y) - self.distance(x - E, y), self.distance(x, y + E) - self.distance(x, y - E)];
        let long = g[0].hypot(g[1]).max(1e-4);
        Near {
            d: self.distance(x, y),
            n: [g[0] / long, g[1] / long],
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
        let top = y0 - LIFT * self.bump - 6.0;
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

    /// Draws the bar into `out` (premultiplied BGRA). Returns where it goes in the
    /// window: left, top, width, height in pixels. None: there is nothing to see.
    pub fn draw(&self, behind: Option<&Behind>, out: &mut Vec<[u8; 4]>) -> Option<[u32; 4]> {
        let [l, t, r, b] = self.area();
        if r <= l || b <= t || self.rect[2] - self.rect[0] < 1.0 {
            return None;
        }
        let behind = behind.filter(|b| b.w > 0 && b.h > 0 && b.pixels.len() >= b.w as usize * b.h as usize * 4 && b.at[2] > 0.0 && b.at[3] > 0.0);
        let (w, h) = ((r - l) as usize, (b - t) as usize);
        let mut flat = std::mem::take(out);
        flat.clear();
        flat.resize(w * h, [0; 4]);
        let s = self.scale;
        // Columns that look like all others in their row.
        let (from, to) = ((((self.rect[0] + RADIUS + 1.0) * s).ceil() as i32).clamp(l, r), (((self.rect[2] - RADIUS - 1.0) * s).floor() as i32).clamp(l, r));
        let reach = HALF_W + 66.0;
        let bump = [((self.bump_x - reach) * s).floor() as i32, ((self.bump_x + reach) * s).ceil() as i32];
        let bump_low = ((self.rect[1] + 27.0) * s).ceil() as i32;
        for j in t..b {
            let y = (j as f32 + 0.5) / s;
            let row = &mut flat[(j - t) as usize * w..(j - t + 1) as usize * w];
            let mut point = |i: i32| {
                let x = (i as f32 + 0.5) / s;
                row[(i - l) as usize] = self.point(x, y, i as usize, j as usize, &self.near(x, y), behind);
            };
            if from >= to {
                (l..r).for_each(&mut point);
                continue;
            }
            let risen = self.bump > 0.001 && j < bump_low;
            let (a, b) = if risen { (bump[0].clamp(from, to), bump[1].clamp(from, to)) } else { (to, to) };
            (l..from).chain(a..b).chain(to..r).for_each(&mut point);
            let at = self.near_flat(y);
            self.stretch(row, l, from..a, y, j as usize, &at, behind);
            self.stretch(row, l, b..to, y, j as usize, &at, behind);
        }
        Some(self.turn(flat, out, [l, t], [w, h]))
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

    /// Puts the picture the way the window sees it.
    fn turn(&self, flat: Vec<[u8; 4]>, out: &mut Vec<[u8; 4]>, [l, t]: [i32; 2], [w, h]: [usize; 2]) -> [u32; 4] {
        if self.side == 0 {
            *out = flat;
            return [l as u32, t as u32, w as u32, h as u32];
        }
        out.reserve(w * h);
        for y in 0..w {
            for x in 0..h {
                let deep = if self.side == 1 { h - 1 - x } else { x };
                out.push(flat[deep * w + y]);
            }
        }
        let left = if self.side == 1 { self.window[0] as i32 - t - h as i32 } else { t };
        [left as u32, l as u32, h as u32, w as u32]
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
        (bar.draw(behind, &mut out).unwrap(), out)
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
        let mut out = Vec::new();
        for rect in [[0.0; 4], [590.0, 90.0, 640.0, 138.0], [-50.0, 40.0, -10.0, 88.0], [100.0, 40.0, 130.0, 88.0], [100.0, 300.0, 500.0, 348.0]] {
            for side in 0..3 {
                Bar { rect, side, bump: 1.0, glass: 1.0, ..BAR }.draw(Some(&Behind { w: 2, h: 2, pixels: &[0; 3], at: [0.0; 4] }), &mut out);
            }
        }
    }
}
