//! CSS colours the scenes use: hex, rgb(a), hsl(a) and a few names.

/// Straight (not premultiplied) red, green, blue, alpha, 0..1.
pub type Rgba = [f32; 4];

const CLEAR: Rgba = [0.0; 4];

/// Anything unknown is transparent, as an invalid canvas colour would be ignored.
pub fn parse(s: &str) -> Rgba {
    let s = s.trim();
    if let Some(h) = s.strip_prefix('#') {
        return hex(h).unwrap_or(CLEAR);
    }
    if let Some((name, rest)) = s.split_once('(') {
        let n: Vec<f32> = rest
            .trim_end_matches(')')
            .split([',', ' ', '/'])
            .filter(|t| !t.is_empty())
            .filter_map(|t| match t.strip_suffix('%') {
                Some(p) => p.parse::<f32>().ok().map(|v| v / 100.0),
                None => t.trim_end_matches("deg").parse().ok(),
            })
            .collect();
        if n.len() < 3 {
            return CLEAR;
        }
        let a = n.get(3).copied().unwrap_or(1.0).clamp(0.0, 1.0);
        return match name.trim() {
            "rgb" | "rgba" => [n[0] / 255.0, n[1] / 255.0, n[2] / 255.0, a],
            "hsl" | "hsla" => hsl(n[0], n[1], n[2], a),
            _ => CLEAR,
        };
    }
    match s {
        "white" => [1.0; 4],
        "black" => [0.0, 0.0, 0.0, 1.0],
        _ => CLEAR,
    }
}

fn hex(h: &str) -> Option<Rgba> {
    if !h.is_ascii() {
        return None;
    }
    let wide: String = if h.len() <= 4 { h.chars().flat_map(|c| [c, c]).collect() } else { h.to_owned() };
    let at = |i: usize| u8::from_str_radix(wide.get(i..i + 2)?, 16).ok().map(|v| v as f32 / 255.0);
    Some([at(0)?, at(2)?, at(4)?, if wide.len() >= 8 { at(6)? } else { 1.0 }])
}

fn hsl(h: f32, s: f32, l: f32, a: f32) -> Rgba {
    let k = |n: f32| (n + h.rem_euclid(360.0) / 30.0) % 12.0;
    let m = s * l.min(1.0 - l);
    let f = |n: f32| l - m * (k(n) - 3.0).min(9.0 - k(n)).clamp(-1.0, 1.0);
    [f(0.0), f(8.0), f(4.0), a]
}

#[cfg(test)]
mod tests {
    use super::parse;

    fn near(a: [f32; 4], b: [f32; 4]) -> bool {
        a.iter().zip(b).all(|(x, y)| (x - y).abs() < 0.005)
    }

    #[test]
    fn reads_the_colours_scenes_use() {
        assert!(near(parse("#fff"), [1.0; 4]));
        assert!(near(parse("#1C2747"), [28.0 / 255.0, 39.0 / 255.0, 71.0 / 255.0, 1.0]));
        assert!(near(parse("#00000080"), [0.0, 0.0, 0.0, 0.502]));
        assert!(near(parse("rgba(255,128,0,0.25)"), [1.0, 0.502, 0.0, 0.25]));
        assert!(near(parse("hsl(120 100% 50%)"), [0.0, 1.0, 0.0, 1.0]));
        assert!(near(parse("hsl(0 85% 62%)"), [0.943, 0.297, 0.297, 1.0]));
    }

    #[test]
    fn nonsense_draws_nothing() {
        for s in ["", "none", "#12", "rgb(1)", "url(#x)", "#é"] {
            assert_eq!(parse(s), [0.0; 4], "{s}");
        }
    }
}
