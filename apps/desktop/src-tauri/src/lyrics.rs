//! Song lyrics for the island, from LRCLIB (lrclib.net: free, open, no key).
//!
//! Only runs when the user turned lyrics on (`island.lyrics` = "1"). What's
//! sent: the song's title, artist, album and length, nothing else. Results
//! (and misses) are cached on this PC, so a song is looked up once.
//! Titles from video sites are cleaned first ("Artist - Song (Official
//! Video) [4K]" → artist "Artist", title "Song").

use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::store::Store;

const API: &str = "https://lrclib.net/api";
/// A miss is retried after this long (LRCLIB grows every day).
const MISS_TTL_MS: i64 = 3 * 24 * 3600 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    /// ms from the start of the song
    pub at: u32,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Lyrics {
    /// Time-synced lines, when LRCLIB has them.
    pub synced: Vec<Line>,
    /// Plain text otherwise.
    pub plain: Option<String>,
    pub instrumental: bool,
}

impl Lyrics {
    pub fn is_empty(&self) -> bool {
        self.synced.is_empty() && self.plain.as_deref().is_none_or(|p| p.trim().is_empty()) && !self.instrumental
    }
}

/// Parse LRC: `[mm:ss.xx]text`, several stamps per line, `[offset:±ms]`.
pub fn parse_lrc(lrc: &str) -> Vec<Line> {
    let mut offset: i64 = 0;
    let mut out = Vec::new();
    for raw in lrc.lines() {
        let mut rest = raw.trim();
        let mut stamps = Vec::new();
        while let Some(stripped) = rest.strip_prefix('[') {
            let Some(end) = stripped.find(']') else { break };
            let tag = &stripped[..end];
            rest = stripped[end + 1..].trim_start();
            if let Some(v) = tag.strip_prefix("offset:") {
                offset = v.trim().parse().unwrap_or(0);
                continue;
            }
            if let Some(ms) = stamp_ms(tag) {
                stamps.push(ms);
            }
        }
        for ms in stamps {
            // A positive offset shows lyrics earlier.
            let at = (ms as i64 - offset).max(0) as u32;
            out.push(Line { at, text: rest.to_string() });
        }
    }
    out.sort_by_key(|l| l.at);
    out
}

/// "01:23.45" → 83450 ms ("1:23", "01:23:45" and "01:23.456" too).
fn stamp_ms(tag: &str) -> Option<u32> {
    let (min, sec) = tag.split_once(':')?;
    let min: u32 = min.trim().parse().ok()?;
    let sec = sec.replace(':', ".");
    let (s, frac) = sec.split_once('.').unwrap_or((&sec, "0"));
    let s: u32 = s.trim().parse().ok()?;
    if s >= 60 {
        return None;
    }
    let frac = frac.trim();
    let ms = match frac.len() {
        0 => 0,
        1 => frac.parse::<u32>().ok()? * 100,
        2 => frac.parse::<u32>().ok()? * 10,
        _ => frac[..3].parse::<u32>().ok()?,
    };
    Some(min * 60_000 + s * 1000 + ms)
}

/// (artist, title) cleaned of video-site noise.
pub fn clean(title: &str, artist: &str) -> (String, String) {
    let mut t = title.to_string();
    // Drop bracketed tags: (Official Video), [Lyrics], 【MV】, (feat. X) …
    for (open, close) in [('(', ')'), ('[', ']'), ('【', '】'), ('{', '}')] {
        while let (Some(a), Some(b)) = (t.find(open), t.rfind(close)) {
            if b <= a {
                break;
            }
            let inner = t[a + open.len_utf8()..b].to_lowercase();
            let noise = ["official", "video", "lyric", "audio", "visualizer", "mv", "m/v", "hd", "4k", "remaster", "live", "feat", "ft.", "prod", "explicit", "clean", "color coded"];
            if noise.iter().any(|n| inner.contains(n)) || inner.len() <= 3 {
                t.replace_range(a..b + close.len_utf8(), "");
            } else {
                break;
            }
        }
    }
    // "feat. X" outside brackets.
    for marker in [" feat. ", " ft. ", " featuring ", " Feat. ", " Ft. "] {
        if let Some(i) = t.find(marker) {
            t.truncate(i);
        }
    }
    let mut artist = artist.trim().trim_end_matches(" - Topic").trim_end_matches("VEVO").trim().to_string();
    // "Artist - Song": the channel name is often not the artist.
    for sep in [" - ", " – ", " — ", " | "] {
        if let Some((a, s)) = t.split_once(sep) {
            let (a, s) = (a.trim(), s.trim());
            if !a.is_empty() && !s.is_empty() {
                if artist.is_empty() || a.to_lowercase().contains(&artist.to_lowercase()) || artist.to_lowercase().contains(&a.to_lowercase()) || !s.to_lowercase().contains(&artist.to_lowercase()) {
                    artist = a.to_string();
                    t = s.to_string();
                }
                break;
            }
        }
    }
    let squash = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ").trim_matches(|c: char| c == '"' || c == '\'' || c == '-').trim().to_string();
    (squash(&artist), squash(&t))
}

fn cache_key(artist: &str, title: &str, secs: u32) -> String {
    // Round the length so 3:21.4 and 3:21.9 share an entry.
    format!("{}\u{1}{}\u{1}{}", artist.to_lowercase(), title.to_lowercase(), secs / 2)
}

fn ensure(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS lyrics_cache (key TEXT PRIMARY KEY, body TEXT, fetched_at INTEGER NOT NULL)")
}

fn cached(conn: &Connection, key: &str, now: i64) -> rusqlite::Result<Option<Option<Lyrics>>> {
    ensure(conn)?;
    let row: Option<(Option<String>, i64)> = conn
        .query_row("SELECT body, fetched_at FROM lyrics_cache WHERE key = ?1", params![key], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    Ok(match row {
        Some((Some(body), _)) => serde_json::from_str(&body).ok().map(Some),
        Some((None, at)) if now - at < MISS_TTL_MS => Some(None),
        _ => None,
    })
}

fn remember(conn: &Connection, key: &str, found: Option<&Lyrics>, now: i64) -> rusqlite::Result<()> {
    ensure(conn)?;
    let body = found.and_then(|l| serde_json::to_string(l).ok());
    conn.execute("INSERT OR REPLACE INTO lyrics_cache (key, body, fetched_at) VALUES (?1, ?2, ?3)", params![key, body, now])?;
    // Keep the cache small.
    conn.execute("DELETE FROM lyrics_cache WHERE key NOT IN (SELECT key FROM lyrics_cache ORDER BY fetched_at DESC LIMIT 2000)", [])?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    #[serde(default)]
    track_name: String,
    #[serde(default)]
    artist_name: String,
    #[serde(default)]
    duration: f64,
    #[serde(default)]
    instrumental: bool,
    plain_lyrics: Option<String>,
    synced_lyrics: Option<String>,
}

fn to_lyrics(r: Record) -> Lyrics {
    Lyrics { synced: r.synced_lyrics.as_deref().map(parse_lrc).unwrap_or_default(), plain: r.plain_lyrics.filter(|p| !p.trim().is_empty()), instrumental: r.instrumental }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(Duration::from_secs(8)).user_agent("Cloudy desktop (lyrics in the island)").build()
}

/// Best search hit: same length within 4 s, synced lyrics preferred.
fn pick(list: Vec<Record>, secs: u32) -> Option<Record> {
    let mut list: Vec<Record> = list.into_iter().filter(|r| secs == 0 || (r.duration - secs as f64).abs() <= 4.0).collect();
    list.sort_by_key(|r| (r.synced_lyrics.is_none(), r.plain_lyrics.is_none()));
    list.into_iter().next()
}

fn fetch(artist: &str, title: &str, album: &str, secs: u32) -> Result<Option<Lyrics>, String> {
    let a = agent();
    let enc = |s: &str| urlencoding(s);
    if secs > 0 && !artist.is_empty() {
        let url = format!("{API}/get?artist_name={}&track_name={}&album_name={}&duration={secs}", enc(artist), enc(title), enc(album));
        match a.get(&url).call() {
            Ok(resp) => {
                if let Ok(r) = resp.into_json::<Record>() {
                    let l = to_lyrics(r);
                    if !l.is_empty() {
                        return Ok(Some(l));
                    }
                }
            }
            Err(ureq::Error::Status(404, _)) => {}
            Err(ureq::Error::Status(429, _)) => return Err("busy".into()),
            Err(_) => return Err("offline".into()),
        }
    }
    // Fuzzy fallback: search by words, keep a hit of the same length.
    let q = format!("{artist} {title}");
    let url = format!("{API}/search?q={}", enc(q.trim()));
    let list: Vec<Record> = a.get(&url).call().map_err(|_| "offline".to_string())?.into_json().map_err(|_| "bad answer".to_string())?;
    let found = pick(list, secs).filter(|r| !r.track_name.is_empty() || !r.artist_name.is_empty()).map(to_lyrics).filter(|l| !l.is_empty());
    Ok(found)
}

fn urlencoding(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsAnswer {
    pub lyrics: Option<Lyrics>,
    /// "found" | "none" | "off" | "offline"
    pub status: String,
}

/// Lyrics for the song that's playing (cached; looked up only with lyrics on).
#[tauri::command]
pub async fn lyrics_get(app: AppHandle, title: String, artist: String, album: String, duration_ms: u32) -> LyricsAnswer {
    if crate::settings::get(&app, "island.lyrics") != "1" {
        return LyricsAnswer { lyrics: None, status: "off".into() };
    }
    let (artist, title) = clean(&title.chars().take(300).collect::<String>(), &artist.chars().take(200).collect::<String>());
    if title.is_empty() {
        return LyricsAnswer { lyrics: None, status: "none".into() };
    }
    let album: String = album.chars().take(200).collect();
    let secs = duration_ms / 1000;
    let key = cache_key(&artist, &title, secs);
    let now = crate::agents::now_ms();
    if let Some(store) = app.try_state::<Store>() {
        if let Ok(conn) = store.0.lock() {
            if let Ok(Some(hit)) = cached(&conn, &key, now) {
                return LyricsAnswer { status: if hit.is_some() { "found" } else { "none" }.into(), lyrics: hit };
            }
        }
    }
    let result = tauri::async_runtime::spawn_blocking(move || fetch(&artist, &title, &album, secs)).await.unwrap_or(Err("offline".into()));
    match result {
        Ok(found) => {
            if let Some(store) = app.try_state::<Store>() {
                if let Ok(conn) = store.0.lock() {
                    let _ = remember(&conn, &key, found.as_ref(), now);
                }
            }
            LyricsAnswer { status: if found.is_some() { "found" } else { "none" }.into(), lyrics: found }
        }
        Err(_) => LyricsAnswer { lyrics: None, status: "offline".into() },
    }
}

#[cfg(test)]
mod tests {
    use super::{cached, clean, parse_lrc, remember, stamp_ms, Line, Lyrics};

    #[test]
    fn parses_lrc_with_several_stamps_and_offset() {
        let lrc = "[ar:Someone]\n[offset:+500]\n[00:12.30]First line\n[00:15.00][01:02.5]Chorus\n[00:20.123] \nnot a lyric";
        let lines = parse_lrc(lrc);
        assert_eq!(
            lines,
            vec![
                Line { at: 11800, text: "First line".into() },
                Line { at: 14500, text: "Chorus".into() },
                Line { at: 19623, text: "".into() },
                Line { at: 62000, text: "Chorus".into() },
            ]
        );
        assert_eq!(stamp_ms("1:05"), Some(65000));
        assert_eq!(stamp_ms("00:61.00"), None);
    }

    #[test]
    fn cleans_video_titles() {
        assert_eq!(clean("The Weeknd - Blinding Lights (Official Video)", "The Weeknd"), ("The Weeknd".into(), "Blinding Lights".into()));
        assert_eq!(clean("Blinding Lights", "The Weeknd - Topic"), ("The Weeknd".into(), "Blinding Lights".into()));
        assert_eq!(clean("NewJeans (뉴진스) 'Super Shy' Official MV", "HYBE LABELS"), ("HYBE LABELS".into(), "NewJeans (뉴진스) 'Super Shy' Official MV".into()));
        assert_eq!(clean("Daft Punk - Get Lucky ft. Pharrell Williams [4K]", "Daft Punk"), ("Daft Punk".into(), "Get Lucky".into()));
        assert_eq!(clean("Song Name (feat. Guest)", "Artist"), ("Artist".into(), "Song Name".into()));
        // Keeps a real subtitle that isn't noise.
        assert_eq!(clean("Bohemian Rhapsody (Queen cover)", "Someone"), ("Someone".into(), "Bohemian Rhapsody (Queen cover)".into()));
    }

    #[test]
    fn caches_hits_and_misses() {
        let conn = crate::store::open_in_memory().unwrap();
        let l = Lyrics { synced: vec![Line { at: 1, text: "hi".into() }], plain: None, instrumental: false };
        remember(&conn, "a", Some(&l), 1000).unwrap();
        assert_eq!(cached(&conn, "a", 2000).unwrap(), Some(Some(l)));
        remember(&conn, "b", None, 1000).unwrap();
        assert_eq!(cached(&conn, "b", 2000).unwrap(), Some(None));
        // A miss expires so the song is tried again later.
        assert_eq!(cached(&conn, "b", 1000 + 4 * 24 * 3600 * 1000).unwrap(), None);
        assert_eq!(cached(&conn, "zzz", 0).unwrap(), None);
    }
}

#[cfg(test)]
mod live {
    #[test]
    #[ignore]
    fn live_lookup() {
        for (t, a, d) in [("Blinding Lights", "The Weeknd", 200u32), ("The Weeknd - Save Your Tears (Official Music Video)", "TheWeekndVEVO", 248)] {
            let (a, t) = super::clean(t, a);
            let r = super::fetch(&a, &t, "", d).unwrap();
            let l = r.unwrap();
            println!("{a} / {t}: {} synced, first {:?}", l.synced.len(), l.synced.iter().find(|x| !x.text.is_empty()));
        }
    }
}
