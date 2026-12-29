//! Pours a made-up window into the bottom of the screen and says how fast it was.
//! Usage: genie [width height]

#[cfg(windows)]
fn main() {
    use cloudy_stage::genie::{draw, Overlay, Picture, Pour};
    use std::cell::Cell;
    use std::time::Instant;
    let n: Vec<usize> = std::env::args().skip(1).filter_map(|a| a.parse().ok()).collect();
    let (w, h) = if n.len() == 2 { (n[0], n[1]) } else { (1920, 1032) };
    let px: Vec<u32> = (0..w * h).map(|i| if (i % w / 40 + i / w / 40) % 2 == 0 { 0xff30_6090 } else { 0xfff0_f0f0 }).collect();
    let pour = Pour { from: [0.0, 0.0, w as f32, h as f32], to: [900.0, h as f32 + 4.0, 32.0, 32.0], side: 0, round: 8.0 };
    let mut out = vec![0; w * (h + 48)];
    for p in [0.0, 0.25, 0.5, 0.75] {
        let start = Instant::now();
        (0..20).for_each(|_| _ = draw(&Picture { w, h, pixels: &px }, &pour, p, &mut out, w, h + 48));
        println!("at {p}: {:.2} ms", start.elapsed().as_secs_f64() * 50.0);
    }
    let mut on = Overlay::new(px.into(), (w, h), pour, [0, 0, w as i32, h as i32 + 48]).unwrap();
    for back in [false, true] {
        let (frames, start) = (Cell::new(0), Instant::now());
        on.play(back, || { frames.set(frames.get() + 1); true }).unwrap();
        println!("back {back}: {:.0} pictures a second", frames.get() as f64 / start.elapsed().as_secs_f64());
    }
}

#[cfg(not(windows))]
fn main() {}
