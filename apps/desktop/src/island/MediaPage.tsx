import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Music2, Pause, Play, Quote, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from "lucide-react";
import { formatTrackTime, useLivePosition, type MediaCommand, type MediaState } from "../lib/media";
import { useLyricIndex, type Lyrics, type LyricsStatus } from "../lib/lyrics";
import { useArtTint } from "../dock/Widgets";

/** Now Playing always sits on the cover's own colours, light ink on a deep veil. */
const INK = {
  "--island-text": "#ffffff",
  "--island-muted": "rgb(255 255 255 / 0.62)",
} as CSSProperties;

interface Props {
  media: MediaState;
  send: (c: MediaCommand) => void;
  error: string | null;
  lyrics: Lyrics | null;
  status: LyricsStatus;
  /** island.lyrics: "" not asked yet, "1" on, "0" off. */
  lyricsSetting: string;
  setLyrics: (on: boolean) => void;
}

/**
 * Now Playing: the cover art as a slow, blurred backdrop, a big artwork,
 * synced lyrics that scroll and light up line by line (click a line to jump
 * there), a seek bar and the full controls. Works for any app that plays:
 * Spotify, a YouTube tab, Apple Music.
 */
export function MediaPage({ media, send, error, lyrics, status, lyricsSetting, setLyrics }: Props) {
  const position = useLivePosition(media);
  const [showLyrics, setShowLyrics] = useState(true);

  if (!media.available || !media.title) {
    return (
      <div className="flex h-full items-center gap-4">
        <div className="grid h-14 w-14 shrink-0 place-items-center rounded-[14px] bg-fg/10 text-[var(--island-muted)]">
          <Music2 size={22} aria-hidden />
        </div>
        <div>
          <p className="text-[0.95rem] font-bold">Nothing playing</p>
          <p className="mt-0.5 text-[0.8rem] text-[var(--island-muted)]">Play a song or a video in any app and it shows up here, with lyrics.</p>
        </div>
      </div>
    );
  }

  const hasSynced = !!lyrics?.synced.length;
  const lyricsPane = showLyrics && lyricsSetting !== "0";

  return (
    <div className="relative h-full text-[var(--island-text)]" style={INK}>
      <Backdrop art={media.artwork} playing={media.playing} />
      <div className="relative flex h-full flex-col">
        <div className="flex min-h-0 flex-1 gap-5">
          <motion.div layout className={`flex shrink-0 ${lyricsPane ? "w-[140px] flex-col" : "w-full flex-row items-center gap-5"}`} transition={{ type: "spring", stiffness: 380, damping: 36 }}>
            <Artwork art={media.artwork} playing={media.playing} size={lyricsPane ? 140 : 150} app={media.app} />
            <div className={`min-w-0 ${lyricsPane ? "mt-2" : "flex-1"}`}>
              <p className={`truncate font-bold leading-tight ${lyricsPane ? "text-[0.9rem]" : "text-[1.25rem]"}`} title={media.title}>
                {media.title}
              </p>
              <p className={`truncate text-[var(--island-muted)] ${lyricsPane ? "text-[0.74rem]" : "mt-1 text-[0.92rem]"}`} title={media.artist}>
                {media.artist || media.album || "Unknown artist"}
              </p>
            </div>
          </motion.div>
          <AnimatePresence initial={false}>
            {lyricsPane && (
              <motion.div
                key="lyrics"
                className="relative min-w-0 flex-1"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 18, transition: { duration: 0.14 } }}
                transition={{ type: "spring", stiffness: 380, damping: 34 }}
              >
                {lyricsSetting === "" ? (
                  <AskLyrics onYes={() => setLyrics(true)} onNo={() => setLyrics(false)} />
                ) : hasSynced ? (
                  <SyncedLyrics lines={lyrics!.synced} media={media} onSeek={(ms) => send({ type: "seek", positionMs: ms })} />
                ) : status === "loading" || status === "idle" ? (
                  <LyricsLoading />
                ) : lyrics?.instrumental ? (
                  <Centered big="♪" note="Instrumental" />
                ) : lyrics?.plain ? (
                  <div data-scroll data-no-drag className="island-scroll h-full overflow-y-auto pe-2 text-[0.92rem] font-semibold leading-relaxed text-white/85" style={{ maskImage: FADE, WebkitMaskImage: FADE }}>
                    <p className="whitespace-pre-line py-6">{lyrics.plain}</p>
                  </div>
                ) : status === "offline" ? (
                  <Centered note="Lyrics need the internet. They'll show up when you're back online." />
                ) : (
                  <Centered note="No lyrics for this one." />
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <Scrubber media={media} position={position} send={send} />

        <div className="flex items-center justify-between pb-0.5">
          <IconButton
            label={media.shuffle ? "Shuffle on" : "Shuffle off"}
            active={!!media.shuffle}
            disabled={media.shuffle === null}
            onClick={() => send({ type: "shuffle", on: !media.shuffle })}
          >
            <Shuffle size={16} aria-hidden />
          </IconButton>
          <div className="flex items-center gap-5">
            <IconButton label="Previous" onClick={() => send({ type: "previous" })}>
              <SkipBack size={21} fill="currentColor" aria-hidden />
            </IconButton>
            <motion.button
              type="button"
              aria-label={media.playing ? "Pause" : "Play"}
              onClick={() => send({ type: "toggle" })}
              whileTap={{ scale: 0.86 }}
              transition={{ type: "spring", stiffness: 600, damping: 24 }}
              className="grid h-11 w-11 place-items-center rounded-full bg-white text-black shadow-[0_6px_18px_-6px_rgb(0_0_0/0.6)] outline-none focus-visible:shadow-[0_0_0_3px_rgb(255_255_255/0.5)]"
            >
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span key={media.playing ? "pause" : "play"} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={{ duration: 0.14 }}>
                  {media.playing ? <Pause size={20} fill="currentColor" aria-hidden /> : <Play size={20} fill="currentColor" className="ml-0.5" aria-hidden />}
                </motion.span>
              </AnimatePresence>
            </motion.button>
            <IconButton label="Next" onClick={() => send({ type: "next" })}>
              <SkipForward size={21} fill="currentColor" aria-hidden />
            </IconButton>
          </div>
          <span className="flex items-center gap-0.5">
            <IconButton
              label={`Repeat ${media.repeat ?? "unavailable"}`}
              active={media.repeat === "list" || media.repeat === "track"}
              disabled={media.repeat === null}
              onClick={() => send({ type: "repeat", mode: media.repeat === "none" ? "list" : media.repeat === "list" ? "track" : "none" })}
            >
              {media.repeat === "track" ? <Repeat1 size={16} aria-hidden /> : <Repeat size={16} aria-hidden />}
            </IconButton>
            <IconButton
              label={lyricsSetting === "0" ? "Turn lyrics on" : showLyrics ? "Hide lyrics" : "Show lyrics"}
              active={lyricsPane}
              onClick={() => (lyricsSetting === "0" ? setLyrics(true) : setShowLyrics((v) => !v))}
            >
              <Quote size={15} aria-hidden />
            </IconButton>
          </span>
        </div>
      </div>
      {error && (
        <p className="sr-only" role="status">
          {error}
        </p>
      )}
    </div>
  );
}

const FADE = "linear-gradient(180deg, transparent 0%, #000 22%, #000 70%, transparent 100%)";

/** The cover, blurred and drifting slowly behind everything, under a deep veil. */
function Backdrop({ art, playing }: { art: string | null; playing: boolean }) {
  const tint = useArtTint(art);
  const base = tint ? `rgb(${tint.map((c) => Math.round(c * 0.45)).join(" ")})` : "#141418";
  return (
    <span aria-hidden className="pointer-events-none absolute -bottom-10 -left-6 -right-6 -top-4 overflow-hidden" style={{ background: base }}>
      {art && (
        <>
          <img src={art} alt="" draggable={false} className="np-drift absolute left-[-20%] top-[-40%] h-[180%] w-[140%] object-cover opacity-80" style={{ filter: "blur(46px) saturate(1.7)", animationPlayState: playing ? "running" : "paused" }} />
          <img src={art} alt="" draggable={false} className="np-drift-2 absolute bottom-[-50%] right-[-25%] h-[150%] w-[90%] object-cover opacity-60 mix-blend-screen" style={{ filter: "blur(60px) saturate(1.5) hue-rotate(-12deg)", animationPlayState: playing ? "running" : "paused" }} />
        </>
      )}
      <span className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgb(0 0 0 / 0.28) 0%, rgb(0 0 0 / 0.42) 60%, rgb(0 0 0 / 0.58) 100%)" }} />
    </span>
  );
}

/** Big artwork that settles back a little when paused, like a record lifting. */
function Artwork({ art, playing, size, app }: { art: string | null; playing: boolean; size: number; app: string }) {
  return (
    <motion.div
      className="relative shrink-0 overflow-hidden rounded-[16px] bg-white/10"
      style={{ width: size, height: size, boxShadow: "0 18px 36px -14px rgb(0 0 0 / 0.75), 0 0 0 1px rgb(255 255 255 / 0.08)" }}
      animate={{ scale: playing ? 1 : 0.9 }}
      transition={{ type: "spring", stiffness: 260, damping: 22 }}
      layout
    >
      {art ? <img src={art} alt="" className="h-full w-full object-cover" draggable={false} /> : <Music2 size={36} className="absolute inset-0 m-auto text-white/50" aria-hidden />}
      {app && (
        <span className="absolute bottom-1.5 left-1.5 rounded-[6px] bg-black/55 px-1.5 py-[2px] text-[0.55rem] font-extrabold uppercase tracking-[0.06em] text-white/90 backdrop-blur-sm">{app}</span>
      )}
    </motion.div>
  );
}

/** Lines scroll so the sung one sits a third of the way down; it's big and bright, the rest recede. */
function SyncedLyrics({ lines, media, onSeek }: { lines: { at: number; text: string }[]; media: MediaState; onSeek: (ms: number) => void }) {
  const index = useLyricIndex(lines, media);
  const box = useRef<HTMLDivElement>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [y, setY] = useState(0);
  const [userScroll, setUserScroll] = useState(0);

  useLayoutEffect(() => {
    const el = refs.current[Math.max(0, index)];
    const b = box.current;
    if (!el || !b) return;
    setY(b.clientHeight * 0.34 - (el.offsetTop + el.offsetHeight / 2));
  }, [index]);
  // A wheel nudge lets you read ahead; it drifts back after a moment.
  useEffect(() => {
    if (!userScroll) return;
    const t = window.setTimeout(() => setUserScroll(0), 2500);
    return () => window.clearTimeout(t);
  }, [userScroll]);

  return (
    <div
      ref={box}
      data-no-drag
      className="relative h-full overflow-hidden"
      style={{ maskImage: FADE, WebkitMaskImage: FADE }}
      onWheel={(e) => {
        e.stopPropagation();
        setUserScroll((s) => s - e.deltaY * 0.6);
      }}
    >
      <motion.div className="flex flex-col items-start gap-2 pe-3" animate={{ y: y + userScroll }} transition={{ type: "spring", stiffness: 140, damping: 22, mass: 0.9 }}>
        {lines.map((l, i) => {
          const d = i - index;
          const now = d === 0;
          return (
            <button
              key={`${l.at}-${i}`}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              onClick={() => onSeek(l.at)}
              className="origin-left rounded-[8px] text-left font-extrabold leading-[1.22] tracking-[-0.01em] outline-none transition-[opacity,transform,filter,color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] hover:opacity-100 focus-visible:underline"
              style={{
                fontSize: "1.18rem",
                transform: `scale(${now ? 1 : 0.88})`,
                opacity: now ? 1 : d < 0 ? 0.32 : Math.max(0.22, 0.6 - Math.abs(d) * 0.1),
                filter: Math.abs(d) >= 3 ? "blur(1.2px)" : Math.abs(d) === 2 ? "blur(0.5px)" : "none",
                color: now ? "#fff" : "rgb(255 255 255 / 0.9)",
                textShadow: now ? "0 0 22px rgb(255 255 255 / 0.35)" : "none",
              }}
            >
              {l.text || <span className="tracking-[0.3em]">• • •</span>}
            </button>
          );
        })}
        <span className="h-24 shrink-0" />
      </motion.div>
    </div>
  );
}

function LyricsLoading() {
  return (
    <div className="flex h-full flex-col justify-center gap-3" aria-label="Finding lyrics">
      {[78, 92, 64, 84].map((w, i) => (
        <span key={i} className="island-shimmer h-[18px] rounded-full" style={{ width: `${w}%`, opacity: 1 - i * 0.18 }} />
      ))}
    </div>
  );
}

function Centered({ big, note }: { big?: string; note: string }) {
  return (
    <div className="flex h-full flex-col items-start justify-center gap-1">
      {big && <span className="text-[2rem] font-bold text-white/80">{big}</span>}
      <p className="max-w-[300px] text-[0.86rem] font-semibold text-white/70">{note}</p>
    </div>
  );
}

function AskLyrics({ onYes, onNo }: { onYes: () => void; onNo: () => void }) {
  return (
    <div className="flex h-full flex-col justify-center" data-no-drag>
      <p className="text-[1.05rem] font-extrabold">Sing along?</p>
      <p className="mt-1 max-w-[330px] text-[0.78rem] leading-snug text-white/72">
        Cloudy can show synced lyrics for whatever's playing. To find them it sends the song's title and artist to LRCLIB, a free lyrics library. Nothing else leaves your PC.
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onYes} className="rounded-full bg-white px-3.5 py-1.5 text-[0.76rem] font-extrabold text-black outline-none transition-transform active:scale-95">
          Show lyrics
        </button>
        <button type="button" onClick={onNo} className="rounded-full bg-white/15 px-3.5 py-1.5 text-[0.76rem] font-bold outline-none transition-[background-color,transform] hover:bg-white/25 active:scale-95">
          Not now
        </button>
      </div>
    </div>
  );
}

function Scrubber({ media, position, send }: { media: MediaState; position: number; send: (c: MediaCommand) => void }) {
  const barRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? position;
  const pct = media.durationMs > 0 ? Math.min(100, (shown / media.durationMs) * 100) : 0;
  const at = (e: ReactPointerEvent) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * media.durationMs;
  };
  return (
    <div className="flex items-center gap-2.5 py-1.5 text-[0.68rem] font-semibold tabular-nums text-[var(--island-muted)]">
      <span className="w-9 text-right">{formatTrackTime(shown)}</span>
      <div
        ref={barRef}
        role="slider"
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(media.durationMs / 1000)}
        aria-valuenow={Math.round(shown / 1000)}
        aria-valuetext={`${formatTrackTime(shown)} of ${formatTrackTime(media.durationMs)}`}
        tabIndex={0}
        data-no-drag
        onPointerDown={(e) => {
          if (media.durationMs <= 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag(at(e));
        }}
        onPointerMove={(e) => drag !== null && setDrag(at(e))}
        onPointerUp={(e) => {
          if (drag === null) return;
          send({ type: "seek", positionMs: at(e) });
          setDrag(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") send({ type: "seek", positionMs: position + 5000 });
          if (e.key === "ArrowLeft") send({ type: "seek", positionMs: Math.max(0, position - 5000) });
        }}
        className="group relative h-4 flex-1 cursor-pointer touch-none outline-none"
      >
        <div className={`absolute inset-x-0 top-1/2 -translate-y-1/2 overflow-hidden rounded-full bg-white/20 transition-[height] duration-150 ${drag !== null ? "h-2" : "h-1 group-hover:h-1.5"}`}>
          <div className="h-full rounded-full bg-white" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <span className="w-9">-{formatTrackTime(Math.max(0, media.durationMs - shown))}</span>
    </div>
  );
}

function IconButton({ children, label, onClick, active, disabled }: { children: ReactNode; label: string; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-8 w-8 place-items-center rounded-full outline-none transition-[background-color,color,transform] duration-150 hover:bg-white/12 active:scale-90 disabled:opacity-30 focus-visible:shadow-[0_0_0_2px_rgb(255_255_255/0.5)] ${
        active ? "text-white" : "text-white/70"
      }`}
    >
      {children}
    </button>
  );
}
