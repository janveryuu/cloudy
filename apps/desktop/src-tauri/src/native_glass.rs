//! Live glass for the native island: what is on screen behind it, blurred.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::native::Handle;

/// Captured at a quarter of the size: the blur hides it, and reading it back stays cheap.
const STEP: i32 = 4;
/// As the page's `blur(16px) saturate(1.8)`.
const BLUR: f64 = 16.0;
const SATURATE: f32 = 1.8;

/// Width, height and straight RGBA of the latest look.
type Look = (u32, u32, Vec<u8>);
static LATEST: Mutex<Option<Look>> = Mutex::new(None);
/// The last raw capture, to notice that nothing moved.
static SEEN: Mutex<Vec<u8>> = Mutex::new(Vec::new());
static LOOKING: AtomicBool = AtomicBool::new(false);

pub fn take() -> Option<Look> {
    LATEST.lock().ok()?.take()
}

/// `{ x, y, w, h, scale }` in window units, or `{ stop: true }`. Ends in a
/// `glass://look` event saying whether anything changed.
pub fn look(window: Arc<Handle>, args: Value) {
    if args["stop"].as_bool().unwrap_or(false) {
        crate::dock::quick::set_capture_excluded(window.hwnd, false);
        if let Ok(mut s) = SEEN.lock() {
            *s = Vec::new();
        }
        return;
    }
    if LOOKING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let scale = args["scale"].as_f64().unwrap_or(1.0);
        let px = |k: &str| (args[k].as_f64().unwrap_or(0.0) * scale).round() as i32;
        let part = [px("x"), px("y"), px("w"), px("h")];
        let state = match crate::dock::backdrop::part(window.hwnd, part, STEP) {
            Some((w, h, bgra)) => {
                let same = SEEN.lock().is_ok_and(|mut s| {
                    let same = *s == bgra;
                    if !same {
                        s.clone_from(&bgra);
                    }
                    same
                });
                if !same {
                    let rgba = frost(&bgra, w as usize, h as usize, (BLUR * scale / STEP as f64) as f32);
                    if let Ok(mut l) = LATEST.lock() {
                        *l = Some((w, h, rgba));
                    }
                }
                if same { "same" } else { "new" }
            }
            None => "none",
        };
        LOOKING.store(false, Ordering::SeqCst);
        window.send("glass://look", &json!({ "state": state, "x": args["x"], "y": args["y"], "w": args["w"], "h": args["h"] }));
    });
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
    use super::frost;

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
