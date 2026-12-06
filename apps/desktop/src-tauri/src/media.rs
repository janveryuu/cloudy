//! Now Playing via the OS media session (Windows SMTC). Works with Spotify,
//! browsers, Apple Music, VLC and anything else that publishes media
//! controls. No account or API key is needed.

use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub available: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    /// Source app, e.g. "Spotify".
    pub app: String,
    pub playing: bool,
    pub shuffle: Option<bool>,
    /// "none" | "track" | "list"
    pub repeat: Option<String>,
    pub position_ms: i64,
    pub duration_ms: i64,
    /// UTC ms when `position_ms` was sampled, so the UI can interpolate.
    pub sampled_at: i64,
    /// data: URL of the cover art, when the player provides one.
    pub artwork: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum MediaCommand {
    Toggle,
    Next,
    Previous,
    Seek { position_ms: i64 },
    Shuffle { on: bool },
    Repeat { mode: String },
}

#[derive(Default)]
pub struct Media(pub Mutex<MediaState>);

#[tauri::command(async)]
pub fn media_state(media: tauri::State<'_, Media>) -> MediaState {
    media.0.lock().map(|m| m.clone()).unwrap_or_default()
}

#[tauri::command]
pub async fn media_command(command: MediaCommand) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || platform::control(command))
        .await
        .map_err(|e| e.to_string())?
}

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Media::default());
    let app = app.clone();
    thread::Builder::new()
        .name("cloudy-media".into())
        .spawn(move || {
            platform::init_thread();
            let mut art_key = String::new();
            let mut art: Option<String> = None;
            loop {
                let mut next = platform::read().unwrap_or_default();
                // Artwork is expensive to read; refetch only when the track changes.
                let key = format!("{}\u{1f}{}\u{1f}{}", next.app, next.title, next.artist);
                if key != art_key {
                    art_key = key;
                    art = if next.available { platform::artwork() } else { None };
                }
                next.artwork = art.clone();

                let media = app.state::<Media>();
                let changed = media
                    .0
                    .lock()
                    .map(|mut cur| {
                        let jumped = (cur.position_ms - next.position_ms).abs() > 2_500 || cur.playing != next.playing;
                        let differs = cur.title != next.title
                            || cur.artist != next.artist
                            || cur.playing != next.playing
                            || cur.shuffle != next.shuffle
                            || cur.repeat != next.repeat
                            || cur.available != next.available
                            || cur.duration_ms != next.duration_ms
                            || cur.artwork.is_some() != next.artwork.is_some()
                            || jumped;
                        if differs {
                            *cur = next.clone();
                        }
                        differs
                    })
                    .unwrap_or(false);
                if changed {
                    let _ = app.emit("media://state", next);
                }
                thread::sleep(Duration::from_millis(900));
            }
        })
        .ok();
}

#[cfg(windows)]
mod platform {
    use super::{MediaCommand, MediaState};
    use base64::Engine;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };
    use windows::Media::MediaPlaybackAutoRepeatMode as Repeat;
    use windows::Storage::Streams::{DataReader, InputStreamOptions};
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    const MAX_ART_BYTES: u32 = 2 * 1024 * 1024;

    pub fn init_thread() {
        // SAFETY: initialises the WinRT apartment for this thread only.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
    }

    fn session() -> Option<Session> {
        let manager = Manager::RequestAsync().and_then(|op| op.get()).ok()?;
        manager.GetCurrentSession().ok()
    }

    fn app_name(aumid: &str) -> String {
        let lower = aumid.to_ascii_lowercase();
        for (needle, name) in [
            ("spotify", "Spotify"),
            ("chrome", "Chrome"),
            ("msedge", "Edge"),
            ("firefox", "Firefox"),
            ("zunemusic", "Media Player"),
            ("applemusic", "Apple Music"),
            ("vlc", "VLC"),
            ("youtube", "YouTube Music"),
        ] {
            if lower.contains(needle) {
                return name.into();
            }
        }
        aumid.trim_end_matches(".exe").rsplit(['\\', '!', '.']).next().unwrap_or(aumid).to_owned()
    }

    pub fn read() -> Option<MediaState> {
        let s = session()?;
        let props = s.TryGetMediaPropertiesAsync().and_then(|op| op.get()).ok()?;
        let info = s.GetPlaybackInfo().ok()?;
        let timeline = s.GetTimelineProperties().ok()?;
        let status = info.PlaybackStatus().ok()?;
        let playing = status == Status::Playing;

        // Timeline is in 100 ns ticks; LastUpdatedTime is a Windows FILETIME-like DateTime.
        let pos_ticks = timeline.Position().map(|t| t.Duration).unwrap_or(0);
        let end_ticks = timeline.EndTime().map(|t| t.Duration).unwrap_or(0);
        let updated = timeline.LastUpdatedTime().map(|d| d.UniversalTime).unwrap_or(0);
        // DateTime ticks since 1601-01-01 → unix ms.
        let updated_ms = if updated > 0 { updated / 10_000 - 11_644_473_600_000 } else { crate::agents::now_ms() };
        let now = crate::agents::now_ms();
        let mut position_ms = pos_ticks / 10_000;
        if playing && updated > 0 {
            position_ms += (now - updated_ms).max(0);
        }
        let duration_ms = end_ticks / 10_000;
        if duration_ms > 0 {
            position_ms = position_ms.min(duration_ms);
        }

        let shuffle = info.IsShuffleActive().ok().and_then(|v| v.Value().ok());
        let repeat = info.AutoRepeatMode().ok().and_then(|v| v.Value().ok()).map(|r| {
            match r {
                Repeat::Track => "track",
                Repeat::List => "list",
                _ => "none",
            }
            .to_owned()
        });

        Some(MediaState {
            available: true,
            title: props.Title().map(|h| h.to_string()).unwrap_or_default(),
            artist: props.Artist().map(|h| h.to_string()).unwrap_or_default(),
            album: props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default(),
            app: s.SourceAppUserModelId().map(|h| app_name(&h.to_string())).unwrap_or_default(),
            playing,
            shuffle,
            repeat,
            position_ms,
            duration_ms,
            sampled_at: now,
            artwork: None,
        })
    }

    pub fn artwork() -> Option<String> {
        let s = session()?;
        let props = s.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let thumb = props.Thumbnail().ok()?;
        let stream = thumb.OpenReadAsync().ok()?.get().ok()?;
        let size = stream.Size().ok()? as u32;
        if size == 0 || size > MAX_ART_BYTES {
            return None;
        }
        let content_type = stream.ContentType().map(|h| h.to_string()).unwrap_or_else(|_| "image/png".into());
        let reader = DataReader::CreateDataReader(&stream).ok()?;
        reader.SetInputStreamOptions(InputStreamOptions::ReadAhead).ok()?;
        let loaded = reader.LoadAsync(size).ok()?.get().ok()?;
        let mut buf = vec![0u8; loaded as usize];
        reader.ReadBytes(&mut buf).ok()?;
        let mime = if content_type.starts_with("image/") { content_type } else { "image/png".into() };
        Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(buf)))
    }

    pub fn control(cmd: MediaCommand) -> Result<(), String> {
        init_thread();
        let s = session().ok_or("Nothing is playing right now.")?;
        let ok = match cmd {
            MediaCommand::Toggle => s.TryTogglePlayPauseAsync().and_then(|a| a.get()),
            MediaCommand::Next => s.TrySkipNextAsync().and_then(|a| a.get()),
            MediaCommand::Previous => s.TrySkipPreviousAsync().and_then(|a| a.get()),
            MediaCommand::Seek { position_ms } => s
                .TryChangePlaybackPositionAsync(position_ms.max(0) * 10_000)
                .and_then(|a| a.get()),
            MediaCommand::Shuffle { on } => s.TryChangeShuffleActiveAsync(on).and_then(|a| a.get()),
            MediaCommand::Repeat { mode } => {
                let m = match mode.as_str() {
                    "track" => Repeat::Track,
                    "list" => Repeat::List,
                    _ => Repeat::None,
                };
                s.TryChangeAutoRepeatModeAsync(m).and_then(|a| a.get())
            }
        }
        .map_err(|e| e.to_string())?;
        if ok {
            Ok(())
        } else {
            Err("The player didn't accept that control.".into())
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{MediaCommand, MediaState};
    pub fn init_thread() {}
    pub fn read() -> Option<MediaState> {
        None
    }
    pub fn artwork() -> Option<String> {
        None
    }
    pub fn control(_: MediaCommand) -> Result<(), String> {
        Err("Media controls aren't supported on this platform yet.".into())
    }
}
