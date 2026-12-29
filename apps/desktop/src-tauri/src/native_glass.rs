//! Glass for the native island and docks: what is on screen behind them.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use crate::native::Handle;

/// The island: captured at a quarter of the size, as its blur hides that, and reading it back stays cheap.
const STEP: i32 = 4;
/// As the page's `blur(16px) saturate(1.8)`.
const BLUR: f64 = 16.0;
const SATURATE: f32 = 1.8;
/// A dock bends what it shows instead of blurring it.
const DOCK_STEP: i32 = 2;

/// Width, height and straight RGBA of the latest look.
type Look = (u32, u32, Vec<u8>);

#[derive(Default)]
struct Glass {
    latest: Option<Look>,
    /// The last raw capture, to notice that nothing moved.
    seen: Vec<u8>,
    looking: bool,
    on: bool,
}
/// By window label.
static ALL: Mutex<BTreeMap<String, Glass>> = Mutex::new(BTreeMap::new());

fn with<T>(label: &str, f: impl FnOnce(&mut Glass) -> T) -> T {
    let mut all = ALL.lock().unwrap_or_else(|e| e.into_inner());
    if !all.contains_key(label) {
        all.insert(label.to_owned(), Glass::default());
    }
    f(all.get_mut(label).expect("just added"))
}

pub fn take(label: &str) -> Option<Look> {
    ALL.lock().ok()?.get_mut(label)?.latest.take()
}

/// Screenshots may see the window again.
fn show_in_captures(window: &Handle) {
    if crate::dock::is_dock_label(&window.label) {
        crate::dock::apply_capture_policy(window.hwnd);
    } else {
        crate::dock::quick::set_capture_excluded(window.hwnd, false);
    }
}

/// `{ x, y, w, h, scale }` in window units, or `{ stop: true }`. Ends in a
/// `glass://look` event saying whether anything changed, and how bright it is.
/// `still`: the wallpaper alone, which needs no looking at the screen.
pub fn look(window: Arc<Handle>, args: Value) {
    let label = window.label.clone();
    if args["stop"].as_bool().unwrap_or(false) {
        with(&label, |g| {
            g.on = false;
            g.seen = Vec::new();
        });
        return show_in_captures(&window);
    }
    let still = args["still"].as_bool().unwrap_or(false);
    let busy = with(&label, |g| {
        g.on = !still;
        std::mem::replace(&mut g.looking, true)
    });
    if busy {
        return;
    }
    std::thread::spawn(move || {
        let dock = crate::dock::is_dock_label(&label);
        let scale = args["scale"].as_f64().unwrap_or(1.0);
        let px = |k: &str| (args[k].as_f64().unwrap_or(0.0) * scale).round() as i32;
        let part = [px("x"), px("y"), px("w"), px("h")];
        let got = if still {
            crate::dock::wallpaper::behind(window.hwnd, part, DOCK_STEP)
        } else {
            crate::dock::backdrop::part(window.hwnd, part, if dock { DOCK_STEP } else { STEP })
        };
        let mut light = 0.0;
        let state = match got {
            Some((w, h, bgra)) => {
                light = brightness(&bgra);
                let same = with(&label, |g| g.seen == bgra);
                if !same {
                    let rgba = if dock { opaque(&bgra) } else { frost(&bgra, w as usize, h as usize, (BLUR * scale / STEP as f64) as f32) };
                    with(&label, |g| {
                        g.latest = Some((w, h, rgba));
                        g.seen = bgra;
                    });
                }
                if same { "same" } else { "new" }
            }
            None => "none",
        };
        // Switched off in the meantime: capturing must not keep it out of screenshots.
        let on = with(&label, |g| {
            g.looking = false;
            g.on
        });
        if !on && !still {
            show_in_captures(&window);
        }
        window.send_own("glass://look", &json!({ "state": state, "light": light, "still": still, "x": args["x"], "y": args["y"], "w": args["w"], "h": args["h"] }));
    });
}

fn opaque(bgra: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bgra.len());
    for p in bgra.chunks_exact(4) {
        out.extend([p[2], p[1], p[0], 255]);
    }
    out
}

/// 0 black .. 1 white, on average.
fn brightness(bgra: &[u8]) -> f32 {
    let sum: u64 = bgra.chunks_exact(4).map(|p| (p[2] as u64 * 2126 + p[1] as u64 * 7152 + p[0] as u64 * 722) / 10_000).sum();
    sum as f32 / (bgra.len() / 4).max(1) as f32 / 255.0
}

/// Three box blurs (as good as a real one) and stronger colours. BGRA in, opaque RGBA out.
fn frost(bgra: &[u8], w: usize, h: usize, sigma: f32) -> Vec<u8> {
    let mut a: Vec<[f32; 3]> = bgra.chunks_exact(4).map(|p| [p[2] as f32, p[1] as f32, p[0] as f32]).collect();
    let mut b = a.clone();
    let r = (((4.0 * sigma * sigma + 1.0).sqrt() - 1.0) / 2.0).round().max(1.0) as usize;
    for _ in 0..3 {
        for y in 0..h {
            slide(&a, &mut b, y * w, 1, w, r);
        }
        for x in 0..w {
            slide(&b, &mut a, x, w, h, r);
        }
    }
    let mut out = Vec::with_capacity(bgra.len());
    for [r, g, b] in a {
        // The CSS filter's own weights.
        let grey = 0.213 * r + 0.715 * g + 0.072 * b;
        out.extend([r, g, b].map(|c| (grey + (c - grey) * SATURATE).round().clamp(0.0, 255.0) as u8));
        out.push(255);
    }
    out
}

/// Averages `n` pixels, `step` apart, over `r` neighbours each way. The edge repeats.
fn slide(from: &[[f32; 3]], to: &mut [[f32; 3]], start: usize, step: usize, n: usize, r: usize) {
    let at = |i: isize| from[start + i.clamp(0, n as isize - 1) as usize * step];
    let mut sum = [0.0f32; 3];
    let add = |sum: &mut [f32; 3], p: [f32; 3], k: f32| (0..3).for_each(|c| sum[c] += p[c] * k);
    for i in -(r as isize)..=(r as isize) {
        add(&mut sum, at(i), 1.0);
    }
    let k = 1.0 / (2 * r + 1) as f32;
    for i in 0..n as isize {
        to[start + i as usize * step] = sum.map(|v| v * k);
        add(&mut sum, at(i + r as isize + 1), 1.0);
        add(&mut sum, at(i - r as isize), -1.0);
    }
}

#[cfg(test)]
mod tests {
    use super::{brightness, frost};

    #[test]
    fn brightness_follows_the_eye() {
        assert!(brightness(&[255, 255, 255, 0]) > 0.99 && brightness(&[0, 0, 0, 0]) == 0.0);
        assert!(brightness(&[0, 255, 0, 0]) > 3.0 * brightness(&[0, 0, 255, 0]));
        assert_eq!(brightness(&[]), 0.0);
    }

    #[test]
    fn frost_softens_edges_and_keeps_flat_colours() {
        let flat: Vec<u8> = [100u8, 100, 100, 0].repeat(12 * 9);
        assert!(frost(&flat, 12, 9, 3.0).chunks_exact(4).all(|p| p[0].abs_diff(100) <= 1 && p[3] == 255));
        // Half black, half white: the middle turns grey, step by step.
        let half: Vec<u8> = (0..20 * 3).flat_map(|i| if i % 20 < 10 { [0, 0, 0, 0] } else { [255, 255, 255, 0] }).collect();
        let row: Vec<u8> = frost(&half, 20, 3, 2.0)[..80].chunks_exact(4).map(|p| p[0]).collect();
        assert!(row.windows(2).all(|w| w[1] >= w[0]) && row[0] < 20 && row[19] > 235 && (100..=155).contains(&row[10]), "{row:?}");
    }

    #[test]
    fn frost_strengthens_colour() {
        let dull: Vec<u8> = [90u8, 110, 130, 0].repeat(16);
        let p = &frost(&dull, 4, 4, 1.0)[..3];
        assert!(p[0] > 135 && p[2] < 85, "{p:?}");
    }
}
