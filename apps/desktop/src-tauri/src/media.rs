//! Now Playing via the OS media session (Windows SMTC). Works with Spotify,
//! browsers, Apple Music, VLC and anything else that publishes media
//! controls. No account or API key is needed.
//!
//! One thread holds one connection to Windows' media service and is told when
//! something changes. Connecting anew for every look left the service with
//! thousands of listeners after a day, each answered on a thread of its own:
//! over a gigabyte, in Cloudy and again in Windows.

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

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

enum Msg {
    /// Windows said something changed; what is in `NEWS`.
    News,
    Control(MediaCommand, Instant, Sender<Result<(), String>>),
}

/// What changed since the last look.
const SESSION: u8 = 1;
const TRACK: u8 = 2;
const PLAY: u8 = 4;
/// Nothing said so, but see whether another player took over.
const CHECK: u8 = 8;
static NEWS: AtomicU8 = AtomicU8::new(0);
static DESK: OnceLock<Sender<Msg>> = OnceLock::new();

/// Changes come in bursts (title, cover, position): look once for all of them.
const SETTLE: Duration = Duration::from_millis(60);
const GAP: Duration = Duration::from_millis(250);
/// Windows tells us about changes; these looks are for a player that doesn't.
const LOOK_PLAYING: Duration = Duration::from_secs(5);
const LOOK_QUIET: Duration = Duration::from_secs(15);
/// The page flips its button at once; this is when it hears what really happened.
const CONFIRM: Duration = Duration::from_millis(900);
/// A press the player couldn't take in time is dropped, not played back later.
const STALE: Duration = Duration::from_secs(3);

fn news(what: u8) {
    // Only the first since the last look needs to wake the thread.
    if NEWS.fetch_or(what, Ordering::SeqCst) == 0 {
        if let Some(desk) = DESK.get() {
            let _ = desk.send(Msg::News);
        }
    }
}

/// How long to leave the service alone after `fails` failures in a row.
fn backoff(fails: u32) -> Duration {
    Duration::from_secs((2u64 << fails.saturating_sub(1).min(5)).min(60))
}

/// Where the last shown state has got to by `at`, the way the page counts it.
fn live(s: &MediaState, at: i64) -> i64 {
    if !s.playing {
        return s.position_ms;
    }
    let p = s.position_ms + (at - s.sampled_at);
    if s.duration_ms > 0 { p.min(s.duration_ms) } else { p }
}

/// Worth telling the pages? `moved`: the player gave a new position.
fn differs(cur: &MediaState, next: &MediaState, moved: bool) -> bool {
    cur.title != next.title
        || cur.artist != next.artist
        || cur.album != next.album
        || cur.app != next.app
        || cur.playing != next.playing
        || cur.shuffle != next.shuffle
        || cur.repeat != next.repeat
        || cur.available != next.available
        || cur.duration_ms != next.duration_ms
        || cur.artwork != next.artwork
        || (moved && (live(cur, next.sampled_at) - next.position_ms).abs() > 1_500)
}

#[tauri::command]
pub async fn media_command(command: MediaCommand) -> Result<(), String> {
    const BUSY: &str = "The player isn't answering right now.";
    let (tx, rx) = channel();
    DESK.get().ok_or(BUSY)?.send(Msg::Control(command, Instant::now(), tx)).map_err(|_| BUSY)?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(6)).unwrap_or(Err(BUSY.into())))
        .await
        .map_err(|e| e.to_string())?
}

pub fn start<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Media::default());
    let (tx, rx) = channel();
    if DESK.set(tx).is_err() {
        return;
    }
    let app = app.clone();
    thread::Builder::new()
        .name("cloudy-media".into())
        .spawn(move || {
            platform::init_thread();
            watch(rx, |next, moved, force| {
                let media = app.state::<Media>();
                let changed = media.0.lock().map(|mut cur| {
                    let differs = force || differs(&cur, &next, moved);
                    if differs {
                        *cur = next.clone();
                    }
                    differs
                });
                if changed.unwrap_or(false) {
                    let _ = app.emit("media://state", next);
                }
            });
        })
        .ok();
}

fn watch(rx: Receiver<Msg>, mut show: impl FnMut(MediaState, bool, bool)) {
    let mut link: Option<platform::Link> = None;
    let mut fails = 0u32;
    let mut due = Instant::now();
    let mut looked = due;
    let mut confirm: Option<Instant> = None;
    loop {
        let next = confirm.map_or(due, |c| c.min(due));
        match rx.recv_timeout(next.saturating_duration_since(Instant::now())) {
            Ok(Msg::News) => {
                due = due.min((Instant::now() + SETTLE).max(looked + GAP));
                continue;
            }
            Ok(Msg::Control(command, asked, answer)) => {
                let done = if asked.elapsed() > STALE {
                    Err("The player isn't answering right now.".into())
                } else {
                    link.as_mut().map_or(Err("Nothing is playing right now.".into()), |l| l.control(command))
                };
                let _ = answer.send(done);
                confirm = Some(Instant::now() + CONFIRM);
                continue;
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        let force = confirm.is_some_and(|c| c <= Instant::now());
        if force {
            confirm = None;
        }
        // A look nothing asked for checks everything.
        let what = match NEWS.swap(0, Ordering::SeqCst) {
            0 => CHECK | TRACK | PLAY,
            some => some,
        };
        if link.is_none() {
            link = platform::Link::connect();
        }
        let got = link.as_mut().and_then(|l| l.look(what));
        looked = Instant::now();
        match got {
            Some((state, moved)) => {
                fails = 0;
                due = looked + if state.playing { LOOK_PLAYING } else { LOOK_QUIET };
                show(state, moved, force);
            }
            None => {
                fails += 1;
                link = None;
                due = looked + backoff(fails);
                // One missed answer is no reason to take the song off the dock.
                if fails > 2 {
                    show(MediaState::default(), false, force);
                }
            }
        }
    }
}

#[cfg(windows)]
mod platform {
    use super::{news, MediaCommand, MediaState, CHECK, PLAY, SESSION, TRACK};
    use base64::Engine;
    use std::sync::mpsc::sync_channel;
    use std::time::Duration;
    use windows::core::{Error, Interface, Result, RuntimeType};
    use windows::Foundation::TypedEventHandler;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };
    use windows::Media::MediaPlaybackAutoRepeatMode as Repeat;
    use windows::Storage::Streams::{DataReader, InputStreamOptions};
    use windows::Win32::Foundation::ERROR_TIMEOUT;
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
    use windows_future::{AsyncOperationCompletedHandler, IAsyncOperation};

    const MAX_ART_BYTES: u32 = 2 * 1024 * 1024;
    /// A player or service that takes longer than this counts as not answering.
    const PATIENCE: Duration = Duration::from_secs(4);

    pub fn init_thread() {
        // SAFETY: initialises the WinRT apartment for this thread only.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
    }

    /// Like `get`, but gives up: `get` waits for ever on a stuck service.
    fn wait<T: RuntimeType + 'static>(op: IAsyncOperation<T>) -> Result<T> {
        let (tx, rx) = sync_channel(1);
        op.SetCompleted(&AsyncOperationCompletedHandler::new(move |_, _| {
            let _ = tx.try_send(());
            Ok(())
        }))?;
        if rx.recv_timeout(PATIENCE).is_err() {
            let _ = op.Cancel();
            return Err(Error::from(ERROR_TIMEOUT.to_hresult()));
        }
        op.GetResults()
    }

    /// The session on show, and what is known about it.
    struct Watched {
        session: Session,
        id: String,
        tokens: [Option<i64>; 3],
        title: String,
        artist: String,
        album: String,
        artwork: Option<String>,
        /// Position and when it was given, as the player last said them.
        timeline: (i64, i64),
    }

    impl Watched {
        fn new(session: Session) -> Self {
            let id = session.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default();
            let tokens = [
                session.MediaPropertiesChanged(&TypedEventHandler::new(|_, _| { news(TRACK); Ok(()) })).ok(),
                session.PlaybackInfoChanged(&TypedEventHandler::new(|_, _| { news(PLAY); Ok(()) })).ok(),
                session.TimelinePropertiesChanged(&TypedEventHandler::new(|_, _| { news(PLAY); Ok(()) })).ok(),
            ];
            Self { session, id, tokens, title: String::new(), artist: String::new(), album: String::new(), artwork: None, timeline: (-1, -1) }
        }
    }

    impl Drop for Watched {
        fn drop(&mut self) {
            let [track, play, time] = self.tokens;
            let _ = track.map(|t| self.session.RemoveMediaPropertiesChanged(t));
            let _ = play.map(|t| self.session.RemovePlaybackInfoChanged(t));
            let _ = time.map(|t| self.session.RemoveTimelinePropertiesChanged(t));
        }
    }

    /// The one connection to Windows' media service.
    pub struct Link {
        manager: Manager,
        token: Option<i64>,
        now: Option<Watched>,
    }

    impl Drop for Link {
        fn drop(&mut self) {
            self.now = None;
            let _ = self.token.map(|t| self.manager.RemoveCurrentSessionChanged(t));
        }
    }

    impl Link {
        pub fn connect() -> Option<Self> {
            let manager = Manager::RequestAsync().and_then(wait).inspect_err(|e| log::debug!("media service: {e}")).ok()?;
            let token = manager.CurrentSessionChanged(&TypedEventHandler::new(|_, _| { news(SESSION); Ok(()) })).ok();
            Some(Self { manager, token, now: None })
        }

        /// What is playing, and whether the player gave a new position.
        /// `None`: the service doesn't answer and the connection is no good.
        pub fn look(&mut self, what: u8) -> Option<(MediaState, bool)> {
            let mut what = what;
            if what & (SESSION | CHECK) != 0 || self.now.is_none() {
                match self.manager.GetCurrentSession() {
                    Ok(s) => {
                        // Each call hands out a new object. Keep the one we listen to while it is the same
                        // player, unless Windows said the session changed: one app can have several.
                        let id = s.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default();
                        if what & SESSION != 0 || !self.now.as_ref().is_some_and(|n| n.id == id) {
                            self.now = Some(Watched::new(s));
                            what |= TRACK | PLAY;
                        }
                    }
                    // An empty answer is success without a session.
                    Err(e) if e.code().is_ok() => self.now = None,
                    Err(_) => return None,
                }
            }
            let Some(now) = &mut self.now else { return Some((MediaState::default(), false)) };
            match now.read(what) {
                Ok(got) => Some(got),
                // The player just closed. Ask for the next one soon, on the same connection.
                Err(e) => {
                    log::debug!("media session: {e}");
                    self.now = None;
                    self.manager.GetCurrentSession().is_err_and(|e| e.code().is_ok()).then_some((MediaState::default(), false))
                }
            }
        }

        pub fn control(&mut self, cmd: MediaCommand) -> std::result::Result<(), String> {
            let s = &self.now.as_ref().ok_or("Nothing is playing right now.")?.session;
            let ok = match cmd {
                MediaCommand::Toggle => s.TryTogglePlayPauseAsync().and_then(wait),
                MediaCommand::Next => s.TrySkipNextAsync().and_then(wait),
                MediaCommand::Previous => s.TrySkipPreviousAsync().and_then(wait),
                MediaCommand::Seek { position_ms } => s
                    .TryChangePlaybackPositionAsync(position_ms.max(0) * 10_000)
                    .and_then(wait),
                MediaCommand::Shuffle { on } => s.TryChangeShuffleActiveAsync(on).and_then(wait),
                MediaCommand::Repeat { mode } => {
                    let m = match mode.as_str() {
                        "track" => Repeat::Track,
                        "list" => Repeat::List,
                        _ => Repeat::None,
                    };
                    s.TryChangeAutoRepeatModeAsync(m).and_then(wait)
                }
            }
            .map_err(|e| {
                log::debug!("media control: {e}");
                "The player isn't answering right now.".to_string()
            })?;
            if ok {
                Ok(())
            } else {
                Err("The player didn't accept that control.".into())
            }
        }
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

    impl Watched {
        fn read(&mut self, what: u8) -> Result<(MediaState, bool)> {
            let s = &self.session;
            if what & TRACK != 0 {
                let props = s.TryGetMediaPropertiesAsync().and_then(wait)?;
                let text = |t: Result<windows::core::HSTRING>| t.map(|h| h.to_string()).unwrap_or_default();
                self.title = text(props.Title());
                self.artist = text(props.Artist());
                self.album = text(props.AlbumTitle());
                self.artwork = props.Thumbnail().ok().and_then(artwork);
            }
            let info = s.GetPlaybackInfo()?;
            let timeline = s.GetTimelineProperties()?;
            let status = info.PlaybackStatus()?;
            let playing = status == Status::Playing;

            // Timeline is in 100 ns ticks; LastUpdatedTime is a Windows FILETIME-like DateTime.
            let pos_ticks = timeline.Position().map(|t| t.Duration).unwrap_or(0);
            let end_ticks = timeline.EndTime().map(|t| t.Duration).unwrap_or(0);
            let updated = timeline.LastUpdatedTime().map(|d| d.UniversalTime).unwrap_or(0);
            let moved = std::mem::replace(&mut self.timeline, (pos_ticks, updated)) != (pos_ticks, updated);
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

            Ok((MediaState {
                available: true,
                title: self.title.clone(),
                artist: self.artist.clone(),
                album: self.album.clone(),
                app: app_name(&self.id),
                playing,
                shuffle,
                repeat,
                position_ms,
                duration_ms,
                sampled_at: now,
                artwork: self.artwork.clone(),
            }, moved))
        }
    }

    fn artwork(thumb: windows::Storage::Streams::IRandomAccessStreamReference) -> Option<String> {
        let stream = thumb.OpenReadAsync().and_then(wait).ok()?;
        let size = stream.Size().ok()? as u32;
        if size == 0 || size > MAX_ART_BYTES {
            return None;
        }
        let content_type = stream.ContentType().map(|h| h.to_string()).unwrap_or_else(|_| "image/png".into());
        let reader = DataReader::CreateDataReader(&stream).ok()?;
        reader.SetInputStreamOptions(InputStreamOptions::ReadAhead).ok()?;
        let loaded = reader.LoadAsync(size).and_then(|op| op.cast::<IAsyncOperation<u32>>()).and_then(wait).ok()?;
        let mut buf = vec![0u8; loaded as usize];
        reader.ReadBytes(&mut buf).ok()?;
        let mime = if content_type.starts_with("image/") { content_type } else { "image/png".into() };
        Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(buf)))
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{MediaCommand, MediaState};
    pub fn init_thread() {}
    pub struct Link;
    impl Link {
        pub fn connect() -> Option<Self> {
            None
        }
        pub fn look(&mut self, _: u8) -> Option<(MediaState, bool)> {
            None
        }
        pub fn control(&mut self, _: MediaCommand) -> Result<(), String> {
            Err("Media controls aren't supported on this platform yet.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(position_ms: i64, sampled_at: i64) -> MediaState {
        MediaState { available: true, title: "Golden Hour".into(), playing: true, duration_ms: 200_000, position_ms, sampled_at, ..Default::default() }
    }

    #[test]
    fn a_song_playing_on_is_no_news() {
        let cur = song(10_000, 1_000);
        assert!(!differs(&cur, &song(70_000, 61_000), true));
        // Counting stops at the end, like the page does.
        assert!(!differs(&cur, &song(200_000, 900_000), true));
    }

    #[test]
    fn a_seek_a_pause_and_a_new_cover_are_news() {
        let cur = song(10_000, 1_000);
        assert!(differs(&cur, &song(90_000, 2_000), true));
        assert!(differs(&cur, &MediaState { playing: false, ..song(11_000, 2_000) }, false));
        assert!(differs(&cur, &MediaState { artwork: Some("data:b".into()), ..song(11_000, 2_000) }, false));
    }

    #[test]
    fn a_player_that_never_gives_its_position_does_not_reset_the_count() {
        assert!(!differs(&song(0, 0), &song(0, 60_000), false));
    }

    /// Against this PC's real media service: `cargo test --release media::tests::live -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn live() {
        let (tx, rx) = channel();
        let _ = DESK.set(tx);
        platform::init_thread();
        let began = Instant::now();
        thread::spawn(move || {
            platform::init_thread();
            watch(rx, |s, moved, _| println!("{:>6.2?} {} \"{}\" playing {} at {} of {} moved {moved} cover {}", began.elapsed(), s.app, s.title, s.playing, s.position_ms, s.duration_ms, s.artwork.map_or(0, |a| a.len())));
        });
        thread::sleep(Duration::from_secs(40));
    }

    #[test]
    fn a_service_that_does_not_answer_is_asked_less_and_less() {
        assert_eq!([1, 2, 3, 9, 4_000_000_000].map(|n| backoff(n).as_secs()), [2, 4, 8, 60, 60]);
    }
}
