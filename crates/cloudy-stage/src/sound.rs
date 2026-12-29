//! Cloudy's little sounds, made on the fly like src/lib/sfx.ts does in a page.

use std::sync::OnceLock;

use windows::core::PCWSTR;
use windows::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};

const RATE: f32 = 44_100.0;

#[derive(Clone, Copy)]
enum Wave {
    Sine,
    Triangle,
    Square,
}

/// frequency, start, length, wave, loudness, frequency at the end
type Tone = (f32, f32, f32, Wave, f32, Option<f32>);

pub const NAMES: [&str; 7] = ["done", "bell", "levelup", "boing", "pop", "gulp", "coin"];

/// The same notes as `play()` in src/lib/sfx.ts.
fn notes(name: &str) -> &'static [Tone] {
    use Wave::*;
    match name {
        "done" => &[(784.0, 0.0, 0.18, Sine, 0.06, None), (1046.5, 0.12, 0.32, Sine, 0.06, None)],
        "bell" => &[(1318.5, 0.0, 0.5, Triangle, 0.045, None), (1318.5, 0.28, 0.5, Triangle, 0.03, None)],
        "levelup" => &[
            (523.25, 0.0, 0.22, Triangle, 0.05, None),
            (659.25, 0.09, 0.22, Triangle, 0.05, None),
            (783.99, 0.18, 0.22, Triangle, 0.05, None),
            (1046.5, 0.27, 0.22, Triangle, 0.05, None),
        ],
        "boing" => &[(220.0, 0.0, 0.22, Sine, 0.06, Some(520.0))],
        "pop" => &[(660.0, 0.0, 0.07, Sine, 0.04, Some(990.0))],
        "gulp" => &[(300.0, 0.0, 0.12, Sine, 0.05, Some(180.0)), (280.0, 0.16, 0.12, Sine, 0.04, Some(170.0))],
        "coin" => &[(987.77, 0.0, 0.08, Square, 0.025, None), (1318.5, 0.07, 0.2, Square, 0.025, None)],
        _ => &[],
    }
}

/// 16-bit mono samples of all notes together.
fn render(tones: &[Tone]) -> Vec<i16> {
    let end = tones.iter().map(|t| t.1 + t.2).fold(0.0, f32::max) + 0.03;
    let mut mix = vec![0.0f32; (end * RATE) as usize];
    for (freq, start, dur, wave, gain, glide) in tones {
        let first = (start * RATE) as usize;
        let mut phase = 0.0f32;
        for (i, out) in mix[first..].iter_mut().take((dur * RATE) as usize).enumerate() {
            let t = i as f32 / RATE;
            // Loudness: up in 12 ms, then fading to nearly nothing.
            let level = if t < 0.012 { gain * t / 0.012 } else { gain * (0.0001 / gain).powf((t - 0.012) / (dur - 0.012)) };
            let turn = phase.fract();
            *out += level
                * match wave {
                    Wave::Sine => (turn * std::f32::consts::TAU).sin(),
                    Wave::Triangle => 1.0 - 4.0 * ((turn + 0.25).fract() - 0.5).abs(),
                    Wave::Square => 1.0f32.copysign(0.5 - turn),
                };
            phase += glide.map_or(*freq, |to| freq * (to / freq).powf(t / dur)) / RATE;
        }
    }
    mix.iter().map(|s| (s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16).collect()
}

fn wav(samples: &[i16]) -> Vec<u8> {
    let size = samples.len() as u32 * 2;
    let rate = RATE as u32;
    let mut b = Vec::with_capacity(44 + size as usize);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(36 + size).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    for v in [1u16, 1] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    for v in [rate, rate * 2] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    for v in [2u16, 16] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    b.extend_from_slice(b"data");
    b.extend_from_slice(&size.to_le_bytes());
    samples.iter().for_each(|s| b.extend_from_slice(&s.to_le_bytes()));
    b
}

/// Plays one sound; a new one cuts off the last. Unknown names stay silent.
pub fn play(name: &str) {
    static MADE: [OnceLock<Vec<u8>>; NAMES.len()] = [const { OnceLock::new() }; NAMES.len()];
    let Some(i) = NAMES.iter().position(|n| *n == name) else { return };
    let data = MADE[i].get_or_init(|| wav(&render(notes(name))));
    // SAFETY: Windows reads the data while it plays; it lives as long as the app.
    unsafe {
        let _ = PlaySoundW(PCWSTR(data.as_ptr().cast()), None, SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_sound_is_soft_and_short() {
        for name in NAMES {
            let s = render(notes(name));
            let peak = s.iter().map(|v| v.unsigned_abs()).max().unwrap();
            assert!(peak > 500 && peak < 4500, "{name}: {peak}");
            assert!(s.len() < RATE as usize, "{name} is over a second");
            assert!(s.last().unwrap().abs() < 40, "{name} ends with a click");
        }
        assert!(notes("nope").is_empty());
    }

    #[test]
    fn wav_header_matches_the_data() {
        let b = wav(&[1, -1, 2]);
        assert_eq!(b.len(), 50);
        assert_eq!(&b[40..44], &6u32.to_le_bytes());
    }
}
