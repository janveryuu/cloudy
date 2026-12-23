import { useEffect } from "react";
import { motion } from "motion/react";
import { listen } from "@tauri-apps/api/event";
import { LivePet, usePetController } from "@cloudy/pet-rig";
import { useSettings, petName } from "../lib/settings";
import { useShop } from "../lib/shop";
import { useT } from "../lib/i18n";
import { isTauri } from "../lib/agents";
import type { GameState } from "../lib/game";
import { Glyph } from "../components/icons/Glyph";
import { skyAt } from "./sky";

/** The top of the menu: your pet on its cloud, under the sky of the hour. */
export function Hero({ game }: { game: GameState | null }) {
  const [settings] = useSettings();
  const shop = useShop();
  const t = useT();
  const engine = usePetController({ agentStatus: "idle", effort: "medium" });
  const sky = skyAt(new Date().getHours());
  const pct = game && game.xpForLevel > 0 ? Math.min(100, (game.xpIntoLevel / game.xpForLevel) * 100) : 100;
  const R = 21;
  const C = 2 * Math.PI * R;

  useEffect(() => {
    if (!isTauri()) return;
    const un = listen("game://levelup", () => engine.perform("cheer"));
    return () => void un.then((f) => f());
  }, [engine]);

  return (
    <div className="relative h-[132px] shrink-0 overflow-hidden" style={{ background: sky.background, color: sky.text }}>
      <Clouds color={sky.cloud} night={sky.id === "night"} />
      <button
        type="button"
        aria-label={petName(settings)}
        onClick={() => engine.poke()}
        className="absolute bottom-[4px] end-1 outline-none focus-visible:rounded-[16px] focus-visible:shadow-[0_0_0_2px_currentColor]"
      >
        <LivePet engine={engine} size={138} kind={settings["pet.main"]} classic={settings["pet.classic"]} equipped={shop.equipped} title={petName(settings)} />
      </button>

      <div className="absolute inset-y-0 start-4 flex max-w-[150px] flex-col justify-center gap-2">
        <div className="flex items-center gap-2.5">
          <span className="relative grid h-[50px] w-[50px] shrink-0 place-items-center" role="progressbar" aria-label={t("level.progress")} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
            <svg viewBox="0 0 50 50" className="absolute inset-0 -rotate-90" aria-hidden>
              <circle cx="25" cy="25" r={R} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="5" />
              <motion.circle cx="25" cy="25" r={R} fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeDasharray={C} initial={false} animate={{ strokeDashoffset: C * (1 - pct / 100) }} transition={{ type: "spring", stiffness: 120, damping: 22 }} />
            </svg>
            <span className="text-[1.05rem] font-black tabular-nums">{game?.level ?? ""}</span>
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[1.08rem] font-extrabold leading-tight tracking-[-0.01em]">{petName(settings)}</span>
            <span className="block truncate text-[0.74rem] font-semibold">
              {/* Isolated, or right-to-left text swaps the two numbers. */}
              {game ? (game.xpForLevel > 0 ? <bdi dir="ltr">{t("xp.progress", { a: game.xpIntoLevel, b: game.xpForLevel })}</bdi> : t("xp.max")) : t("loading")}
            </span>
          </span>
        </div>
        <div className="flex gap-1.5 text-[0.76rem] font-extrabold tabular-nums">
          <Chip icon="coin" label={game ? game.coins.toLocaleString() : "0"} />
          {game && game.streakDays > 0 && <Chip icon="flame" label={String(game.streakDays)} title={t("streak", { n: game.streakDays })} />}
        </div>
      </div>
    </div>
  );
}

function Chip({ icon, label, title }: { icon: "coin" | "flame"; label: string; title?: string }) {
  return (
    <span title={title} aria-label={title} className="flex h-6 items-center gap-1 rounded-full bg-white/80 pe-2.5 ps-1.5 text-[#2b1f16]">
      <span className={icon === "coin" ? "text-[#b87a00]" : "text-[#d9480f]"}>
        <Glyph name={icon} size={15} />
      </span>
      {label}
    </span>
  );
}

function Clouds({ color, night }: { color: string; night: boolean }) {
  return (
    <svg viewBox="0 0 304 132" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full rtl:-scale-x-100" shapeRendering="crispEdges" aria-hidden>
      {night && [[24, 16], [70, 28], [118, 12], [166, 34], [206, 14], [262, 24], [288, 52]].map(([x, y]) => <rect key={x} x={x} y={y} width="2" height="2" fill="#fff" opacity="0.8" />)}
      <g fill={color}>
        <path opacity="0.45" d="M18 40h8v-4h12v-4h14v4h8v4h6v6H18z M196 26h6v-4h10v-4h16v4h8v4h6v6h-46z" />
        <path d="M150 132v-14h8v-6h12v-4h18v-4h54v4h20v4h14v6h10v6h18v8z" />
        <path opacity="0.6" d="M0 132v-8h22v-4h30v4h26v8z" />
      </g>
    </svg>
  );
}
