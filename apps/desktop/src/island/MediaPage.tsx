import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Music2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from "lucide-react";
import { formatTrackTime, useLivePosition, type MediaCommand, type MediaState } from "../lib/media";

export function MediaPage({ media, send, error }: { media: MediaState; send: (c: MediaCommand) => void; error: string | null }) {
  const position = useLivePosition(media);
  const barRef = useRef<HTMLDivElement>(null);

  if (!media.available || !media.title) {
    return (
      <div className="flex h-full items-center gap-4">
        <div className="grid h-14 w-14 shrink-0 place-items-center rounded-[12px] bg-white/10 text-[var(--island-muted)]">
          <Music2 size={22} aria-hidden />
        </div>
        <div>
          <p className="text-[0.95rem] font-bold">Nothing playing</p>
          <p className="mt-0.5 text-[0.8rem] text-[var(--island-muted)]">Play something in Spotify or any music app and it shows up here.</p>
        </div>
      </div>
    );
  }

  const pct = media.durationMs > 0 ? (position / media.durationMs) * 100 : 0;

  const seekFrom = (e: ReactPointerEvent) => {
    const bar = barRef.current;
    if (!bar || media.durationMs <= 0) return;
    const r = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    send({ type: "seek", positionMs: ratio * media.durationMs });
  };

  const nextRepeat = media.repeat === "none" ? "list" : media.repeat === "list" ? "track" : "none";

  return (
    <div className="flex h-full flex-col justify-between">
      <div className="flex items-center gap-3.5">
        {media.artwork ? (
          <img src={media.artwork} alt="" className="h-14 w-14 shrink-0 rounded-[12px] object-cover" draggable={false} />
        ) : (
          <div className="grid h-14 w-14 shrink-0 place-items-center rounded-[12px] bg-white/10 text-[var(--island-muted)]">
            <Music2 size={22} aria-hidden />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[1rem] font-bold" title={media.title}>{media.title}</p>
          <p className="truncate text-[0.82rem] text-[var(--island-muted)]">
            {media.artist}
            {media.app && <span className="text-white/35"> · {media.app}</span>}
          </p>
        </div>
        {media.playing && (
          <span className="flex h-5 shrink-0 items-end gap-[3px]" aria-hidden>
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className="island-eq w-[3px] rounded-full bg-white" style={{ animationDelay: `${i * -0.21}s` }} />
            ))}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2.5 text-[0.72rem] tabular-nums text-[var(--island-muted)]">
        <span className="w-9 text-right">{formatTrackTime(position)}</span>
        <div
          ref={barRef}
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(media.durationMs / 1000)}
          aria-valuenow={Math.round(position / 1000)}
          tabIndex={0}
          onPointerDown={seekFrom}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") send({ type: "seek", positionMs: position + 5000 });
            if (e.key === "ArrowLeft") send({ type: "seek", positionMs: Math.max(0, position - 5000) });
          }}
          className="group relative h-4 flex-1 cursor-pointer"
        >
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-white/15 transition-[height] duration-150 group-hover:h-1.5">
            <div className="h-full rounded-full bg-white" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <span className="w-9">-{formatTrackTime(Math.max(0, media.durationMs - position))}</span>
      </div>

      <div className="flex items-center justify-between px-1">
        <IconButton
          label={media.shuffle ? "Shuffle on" : "Shuffle off"}
          active={!!media.shuffle}
          disabled={media.shuffle === null}
          onClick={() => send({ type: "shuffle", on: !media.shuffle })}
        >
          <Shuffle size={16} aria-hidden />
        </IconButton>
        <div className="flex items-center gap-4">
          <IconButton label="Previous" onClick={() => send({ type: "previous" })}>
            <SkipBack size={20} fill="currentColor" aria-hidden />
          </IconButton>
          <button
            type="button"
            aria-label={media.playing ? "Pause" : "Play"}
            onClick={() => send({ type: "toggle" })}
            className="grid h-10 w-10 place-items-center rounded-full text-white transition-transform duration-150 hover:bg-white/10 active:scale-90"
          >
            {media.playing ? <Pause size={24} fill="currentColor" aria-hidden /> : <Play size={24} fill="currentColor" className="ml-0.5" aria-hidden />}
          </button>
          <IconButton label="Next" onClick={() => send({ type: "next" })}>
            <SkipForward size={20} fill="currentColor" aria-hidden />
          </IconButton>
        </div>
        <IconButton
          label={`Repeat ${media.repeat ?? "unavailable"}`}
          active={media.repeat === "list" || media.repeat === "track"}
          disabled={media.repeat === null}
          onClick={() => send({ type: "repeat", mode: nextRepeat })}
        >
          {media.repeat === "track" ? <Repeat1 size={16} aria-hidden /> : <Repeat size={16} aria-hidden />}
        </IconButton>
      </div>
      {error && <p className="sr-only" role="status">{error}</p>}
    </div>
  );
}

function IconButton({
  children,
  label,
  onClick,
  active,
  disabled,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`grid h-8 w-8 place-items-center rounded-full transition-[background-color,color,transform] duration-150 hover:bg-white/10 active:scale-90 disabled:opacity-30 ${
        active ? "text-[#7ee2a8]" : "text-[var(--island-text)]"
      }`}
    >
      {children}
    </button>
  );
}
