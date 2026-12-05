import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Coins, Droplets, Lock, Sprout, Store, X } from "lucide-react";
import { CloudyPet, usePetEngine } from "@cloudy/pet-rig";
import { CropSprite, SeedIcon, stageOf } from "../farm/CropSprite";
import { isTauri } from "../lib/agents";
import { useSettings } from "../lib/settings";
import { useShop } from "../lib/shop";
import { useTheme } from "../lib/theme";
import { friendly } from "../lib/errors";

interface Crop {
  id: string;
  name: string;
  growMin: number;
  seedCost: number;
  sellPrice: number;
  minLevel: number;
  xp: number;
}

interface Plot {
  idx: number;
  unlocked: boolean;
  cropId: string | null;
  plantedAt: number | null;
  readyAt: number | null;
  watered: boolean;
}

interface FarmState {
  level: number;
  xpIntoLevel: number;
  xpForLevel: number;
  water: number;
  waterMax: number;
  nextWaterAt: number | null;
  plots: Plot[];
  barn: [string, number][];
  soldToday: number;
  marketCap: number;
  coins: number;
  crops: Crop[];
  now: number;
}

const BACKGROUND = "/farm/farm-background.webp";

function useFarm() {
  const [farm, setFarm] = useState<FarmState | null>(null);
  const reload = useCallback(() => {
    if (!isTauri()) return;
    invoke<FarmState>("farm_state").then(setFarm).catch(() => undefined);
  }, []);
  useEffect(() => {
    reload();
    if (!isTauri()) return;
    const un = listen<FarmState>("farm://state", ({ payload }) => setFarm(payload));
    const id = window.setInterval(reload, 30_000);
    return () => {
      window.clearInterval(id);
      void un.then((f) => f());
    };
  }, [reload]);
  return farm;
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function left(ms: number): string {
  const m = Math.ceil(ms / 60_000);
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${m}m`;
}

export function FarmWindow() {
  useTheme();
  const farm = useFarm();
  const now = useNow();
  const shop = useShop();
  const [settings] = useSettings();
  const [picking, setPicking] = useState<number | null>(null);
  const [barnOpen, setBarnOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [burst, setBurst] = useState<{ idx: number; text: string; n: number } | null>(null);
  const [bg, setBg] = useState(true);
  const { pose, engine } = usePetEngine({ agentStatus: "idle", effort: "low" });
  const [petX, setPetX] = useState(55);
  const burstSeq = useRef(0);

  // The pet strolls between plots.
  useEffect(() => {
    const id = window.setInterval(() => setPetX(28 + Math.random() * 55), 6000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const run = async (cmd: string, args: Record<string, unknown>) => {
    try {
      return await invoke<unknown>(cmd, args);
    } catch (e) {
      setToast(friendly(e));
      return null;
    }
  };

  const onPlot = async (p: Plot) => {
    if (!farm || !p.unlocked) return;
    if (!p.cropId) return setPicking(p.idx);
    const ready = (p.readyAt ?? 0) <= now;
    if (ready) {
      const r = (await run("farm_harvest", { idx: p.idx })) as { xp: number; levelUp: number | null } | null;
      if (r) {
        setBurst({ idx: p.idx, text: `+${r.xp} farm XP`, n: ++burstSeq.current });
        engine.perform("cheer");
        if (r.levelUp) setToast(`Farm level ${r.levelUp}! New plot open.`);
      }
    } else if (!p.watered) {
      if (await run("farm_water", { idx: p.idx }) !== null) {
        setBurst({ idx: p.idx, text: "Watered", n: ++burstSeq.current });
      }
    }
  };

  const nextSeed = farm?.crops.find((c) => c.minLevel > farm.level);

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-[#cfe3a8] text-ink">
      {/* Scene */}
      <div className="absolute inset-0">
        {bg ? (
          <img src={BACKGROUND} alt="" className="h-full w-full object-cover" onError={() => setBg(false)} draggable={false} />
        ) : (
          <FallbackScene />
        )}
      </div>

      {/* Top bar */}
      <header className="relative z-10 m-3 flex items-center gap-3 rounded-[16px] bg-[rgb(255_250_238/0.92)] px-4 py-2.5 shadow-[0_8px_24px_-12px_rgb(60_40_20/0.5)]">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-[#6b8e23] text-[0.95rem] font-black text-white">{farm?.level ?? 1}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between text-[0.82rem]">
            <span className="font-extrabold">Farm level {farm?.level ?? 1}</span>
            <span className="tabular-nums text-muted">
              {farm?.xpIntoLevel ?? 0} / {farm?.xpForLevel ?? 60}
            </span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#eadfc6]">
            <motion.div
              className="h-full rounded-full bg-[#7cb342]"
              initial={false}
              animate={{ width: `${farm && farm.xpForLevel ? (farm.xpIntoLevel / farm.xpForLevel) * 100 : 0}%` }}
            />
          </div>
        </div>
        {nextSeed && (
          <span className="hidden items-center gap-1.5 rounded-full bg-[#f3e8cf] px-3 py-1 text-[0.76rem] font-semibold sm:flex">
            <Sprout size={14} className="text-[#6b8e23]" aria-hidden />
            Next seed: {nextSeed.name} at level {nextSeed.minLevel}
          </span>
        )}
        <span className="flex items-center gap-1 rounded-full bg-[#f3e8cf] px-3 py-1 text-[0.86rem] font-bold tabular-nums">
          <Coins size={15} className="text-[#d99a00]" aria-hidden />
          {farm?.coins.toLocaleString() ?? "—"}
        </span>
      </header>

      {/* Side widgets */}
      <div className="absolute bottom-4 left-4 z-20 flex flex-col gap-2">
        <div className="rounded-[14px] bg-[rgb(255_250_238/0.92)] px-3 py-2 shadow-[0_8px_24px_-12px_rgb(60_40_20/0.5)]">
          <p className="flex items-center gap-1.5 text-[0.78rem] font-bold">
            <Droplets size={14} className="text-[#339af0]" aria-hidden /> Well
          </p>
          <div className="mt-1 flex gap-1" aria-label={`${farm?.water ?? 0} of ${farm?.waterMax ?? 6} water`}>
            {Array.from({ length: farm?.waterMax ?? 6 }, (_, i) => (
              <span key={i} className={`h-3 w-2 rounded-b-full rounded-t-[40%] ${i < (farm?.water ?? 0) ? "bg-[#4dabf7]" : "bg-[#d8e6f0]"}`} />
            ))}
          </div>
          {farm?.nextWaterAt && <p className="mt-1 text-[0.68rem] text-muted">+1 in {left(farm.nextWaterAt - now)}</p>}
        </div>
        <button
          type="button"
          onClick={() => setBarnOpen(true)}
          className="flex items-center gap-2 rounded-[14px] bg-[rgb(255_250_238/0.92)] px-3 py-2 text-left shadow-[0_8px_24px_-12px_rgb(60_40_20/0.5)] transition-transform active:scale-[0.97]"
        >
          <Store size={16} className="text-[#c0392b]" aria-hidden />
          <span>
            <span className="block text-[0.78rem] font-bold">Market</span>
            <span className="block text-[0.68rem] tabular-nums text-muted">
              {farm?.soldToday ?? 0}/{farm?.marketCap ?? 40} today
            </span>
          </span>
        </button>
      </div>

      {/* Plots */}
      <main className="relative z-10 flex flex-1 items-center justify-center pb-10">
        <div className="grid grid-cols-3 gap-4" style={{ transform: "perspective(900px) rotateX(18deg)" }}>
          {(farm?.plots ?? Array.from({ length: 9 }, (_, idx) => ({ idx, unlocked: idx < 4, cropId: null, plantedAt: null, readyAt: null, watered: false }))).map((p) => {
            const crop = farm?.crops.find((c) => c.id === p.cropId);
            const total = p.readyAt && p.plantedAt ? p.readyAt - p.plantedAt : 1;
            const progress = p.readyAt && p.plantedAt ? Math.min(1, (now - p.plantedAt) / Math.max(1, total)) : 0;
            const ready = !!p.readyAt && p.readyAt <= now;
            return (
              <button
                key={p.idx}
                type="button"
                onClick={() => void onPlot(p)}
                disabled={!p.unlocked}
                aria-label={
                  !p.unlocked ? "Locked plot" : !crop ? "Empty plot, plant a seed" : ready ? `Harvest ${crop.name}` : `${crop.name}, ${left((p.readyAt ?? 0) - now)} left`
                }
                className={`group relative grid h-[104px] w-[132px] place-items-center rounded-[14px] border-[3px] transition-transform duration-150 active:scale-[0.97] ${
                  p.unlocked ? "border-[#8b5e3c] bg-[#6d4a2f] hover:-translate-y-0.5" : "border-[#b8a27e] bg-[#c9b48c]/70"
                }`}
                style={{ boxShadow: "inset 0 -10px 0 rgb(0 0 0 / 0.12), 0 6px 0 #5a3c24" }}
              >
                <span className="absolute inset-2 rounded-[8px] bg-[repeating-linear-gradient(0deg,#5b3b22_0_6px,#664429_6px_12px)] opacity-70" aria-hidden />
                {!p.unlocked && <Lock size={20} className="relative text-[#8a7556]" aria-hidden />}
                {p.unlocked && crop && (
                  <div className={`relative ${ready ? "animate-[farm-bob_1.4s_ease-in-out_infinite]" : ""}`}>
                    <CropSprite crop={crop.id} stage={stageOf(progress)} size={76} t={now / 1000} />
                  </div>
                )}
                {p.unlocked && !crop && <span className="relative text-[0.72rem] font-bold text-[#f3e3c3] opacity-0 transition-opacity group-hover:opacity-100">Plant</span>}
                {p.unlocked && crop && (
                  <span
                    className={`absolute -bottom-3 rounded-full px-2 py-0.5 text-[0.68rem] font-bold tabular-nums shadow ${
                      ready ? "bg-[#ffd43b] text-[#3b2a1c]" : "bg-[rgb(255_250_238)] text-[#5a3c24]"
                    }`}
                  >
                    {ready ? "Ready!" : left((p.readyAt ?? 0) - now)}
                  </span>
                )}
                {p.watered && !ready && <Droplets size={13} className="absolute right-1.5 top-1.5 text-[#74c0fc]" aria-label="Watered" />}
                <AnimatePresence>
                  {burst?.idx === p.idx && (
                    <motion.span
                      key={burst.n}
                      className="absolute -top-2 rounded-full bg-white px-2 py-0.5 text-[0.72rem] font-extrabold text-[#6b8e23] shadow"
                      initial={{ y: 6, opacity: 0, scale: 0.8 }}
                      animate={{ y: -18, opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ type: "spring", stiffness: 380, damping: 22 }}
                      onAnimationComplete={() => window.setTimeout(() => setBurst(null), 600)}
                    >
                      {burst.text}
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>
            );
          })}
        </div>
      </main>

      {/* Strolling pet */}
      <motion.div
        className="pointer-events-none absolute bottom-2 z-10"
        animate={{ left: `${petX}%` }}
        transition={{ duration: 4, ease: "easeInOut" }}
      >
        <CloudyPet pose={pose} size={110} kind={settings["pet.main"]} classic={settings["pet.classic"]} equipped={shop.equipped} />
      </motion.div>

      {/* Seed picker */}
      <AnimatePresence>
        {picking !== null && farm && (
          <Sheet title="Plant a seed" onClose={() => setPicking(null)}>
            <ul className="grid grid-cols-2 gap-2">
              {farm.crops.map((c) => {
                const locked = c.minLevel > farm.level;
                const poor = c.seedCost > farm.coins;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      disabled={locked || poor}
                      onClick={async () => {
                        const idx = picking;
                        setPicking(null);
                        if ((await run("farm_plant", { idx, cropId: c.id })) !== null) engine.perform("stretch");
                      }}
                      className="flex w-full items-center gap-2.5 rounded-[12px] border border-line bg-surface p-2 text-left transition-[border-color,transform] hover:border-accent active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <SeedIcon crop={c.id} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.84rem] font-bold">{c.name}</span>
                        <span className="block text-[0.7rem] text-muted">
                          {locked ? `Farm level ${c.minLevel}` : `${left(c.growMin * 60_000)} · sells ${c.sellPrice}`}
                        </span>
                      </span>
                      <span className="flex items-center gap-0.5 text-[0.78rem] font-bold tabular-nums">
                        <Coins size={12} className="text-[#d99a00]" aria-hidden />
                        {c.seedCost}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Sheet>
        )}
        {barnOpen && farm && (
          <Sheet title={`Market · ${farm.soldToday}/${farm.marketCap} sold today`} onClose={() => setBarnOpen(false)}>
            {farm.barn.length === 0 ? (
              <p className="text-[0.86rem] text-muted">Your barn is empty. Harvest ready crops to sell them here.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {farm.barn.map(([id, qty]) => {
                  const c = farm.crops.find((x) => x.id === id);
                  if (!c) return null;
                  return (
                    <li key={id} className="flex items-center gap-3 rounded-[12px] border border-line bg-surface p-2">
                      <SeedIcon crop={id} />
                      <span className="flex-1 text-[0.86rem] font-bold">
                        {c.name} <span className="font-normal text-muted">×{qty}</span>
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          const coins = (await run("farm_sell", { cropId: id, qty: 1 })) as number | null;
                          if (coins) setToast(`Sold for ${coins} coins`);
                        }}
                        className="h-8 rounded-full border border-line px-3 text-[0.78rem] font-bold hover:bg-surface-2"
                      >
                        Sell 1 · {c.sellPrice}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const coins = (await run("farm_sell", { cropId: id, qty })) as number | null;
                          if (coins) setToast(`Sold for ${coins} coins`);
                        }}
                        className="h-8 rounded-full bg-accent px-3 text-[0.78rem] font-bold text-on-accent"
                      >
                        Sell all
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Sheet>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.p
            role="status"
            className="absolute bottom-5 left-1/2 z-30 -translate-x-1/2 rounded-full bg-[#3b2a1c] px-4 py-2 text-[0.84rem] font-semibold text-white shadow-lg"
            initial={{ y: 16, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 10, opacity: 0 }}
          >
            {toast}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <motion.div className="absolute inset-0 z-20 flex items-end justify-center bg-black/25 p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.div
        role="dialog"
        aria-label={title}
        className="w-full max-w-[560px] rounded-[20px] bg-bg p-4 shadow-2xl"
        initial={{ y: 40 }}
        animate={{ y: 0 }}
        exit={{ y: 40 }}
        transition={{ type: "spring", stiffness: 420, damping: 34 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[1rem] font-extrabold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full hover:bg-surface-2">
            <X size={16} aria-hidden />
          </button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  );
}

/** Vector stand-in until the painted background asset is in place. */
function FallbackScene() {
  return (
    <svg viewBox="0 0 960 640" preserveAspectRatio="xMidYMid slice" className="h-full w-full" aria-hidden>
      <rect width="960" height="640" fill="#bfe3f2" />
      <path d="M0 210 Q 240 140 480 200 T 960 180 V 640 H 0 Z" fill="#a8d08d" />
      <path d="M0 260 Q 300 220 560 260 T 960 250 V 640 H 0 Z" fill="#94c374" />
      <rect y="300" width="960" height="340" fill="#cfe3a8" />
      {Array.from({ length: 24 }, (_, i) => (
        <g key={i} transform={`translate(${i * 42} 268)`}>
          <rect width="8" height="38" rx="2" fill="#c8a27a" stroke="#8b5e3c" strokeWidth="2" />
        </g>
      ))}
      <rect y="282" width="960" height="7" fill="#c8a27a" stroke="#8b5e3c" strokeWidth="2" />
      {[60, 880].map((x) => (
        <g key={x} transform={`translate(${x} 250)`}>
          <rect x="-6" y="0" width="12" height="40" fill="#8b5e3c" />
          <circle r="38" cy="-20" fill="#6aa84f" stroke="#4e7d36" strokeWidth="3" />
          <circle cx="-12" cy="-28" r="5" fill="#e74c3c" />
          <circle cx="14" cy="-14" r="5" fill="#e74c3c" />
        </g>
      ))}
    </svg>
  );
}
