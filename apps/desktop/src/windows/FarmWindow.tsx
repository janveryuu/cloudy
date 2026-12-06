import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AnimatePresence, motion, useMotionValue, useReducedMotion } from "motion/react";
import { Clock, Coins, Droplets, Lock, RefreshCw, Sparkles, Sprout, Store } from "lucide-react";
import { useLoopsPaused } from "@cloudy/pet-rig";
import { CropSprite, SeedIcon, stageOf } from "../farm/CropSprite";
import { FarmDialog } from "../farm/FarmDialog";
import { FarmPet, useActor, type Act, type Actor, type Travel } from "../farm/FarmPet";
import { Basket, CloudPuff, Coin, Drop, Dust, Leaf, LockStake } from "../farm/FarmProps";
import { ChoreQueue, isAmbient, wait, type Chore } from "../farm/chores";
import {
  MARKET_CHIP,
  PLOT_COUNT,
  SPOTS,
  WELL_CHIP,
  WELL_POOL,
  compactChips,
  fitStage,
  plotCenter,
  plotRect,
  plotStatus,
  route,
  timeLeft,
  unlockLevel,
  workSpot,
  type PlotData,
  type PlotStatus,
  type Pt,
  type StageBox,
} from "../farm/layout";
import { farmCommand, useFarm, type Crop, type FarmState } from "../farm/useFarm";
import { isTauri } from "../lib/agents";
import { friendly } from "../lib/errors";
import { useSaverMode } from "../lib/perf";
import { useSettings } from "../lib/settings";
import { play, type Sfx } from "../lib/sfx";
import { useShop } from "../lib/shop";
import { useTheme } from "../lib/theme";

const BACKDROP = "/farm/cloud-garden.webp";

const PLACEHOLDER_PLOTS: PlotData[] = Array.from({ length: PLOT_COUNT }, (_, idx) => ({
  idx,
  unlocked: idx < 4,
  cropId: null,
  plantedAt: null,
  readyAt: null,
  watered: false,
}));

type FxKind = "burst" | "dust" | "rain" | "pop" | "coins";
interface Fx {
  id: number;
  kind: FxKind;
  at: Pt;
  text?: string;
  cropId?: string;
  tone?: "xp" | "coin" | "info";
}

type Toast = { text: string; tone: "info" | "error" | "good" };

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

const pct = (n: number) => `${n}%`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Runs one pet's chores in order. Real chores interrupt ambient wandering;
 * everything stops on unmount.
 */
function useChoreRunner(actor: Actor, perform: (c: Chore, signal: AbortSignal) => Promise<void>) {
  const queue = useRef(new ChoreQueue(4));
  const current = useRef<{ chore: Chore; ac: AbortController } | null>(null);
  const performRef = useRef(perform);
  useEffect(() => {
    performRef.current = perform;
  });

  const pump = useCallback(async () => {
    if (current.current) return;
    let next = queue.current.shift();
    while (next) {
      const ac = new AbortController();
      current.current = { chore: next, ac };
      try {
        await performRef.current(next, ac.signal);
      } catch {
        // Chores are cosmetic; a failed animation never matters to the game.
      } finally {
        current.current = null;
        actor.set({ act: null, carry: null, walking: false });
      }
      next = queue.current.shift();
    }
  }, [actor]);

  const enqueue = useCallback(
    (c: Chore): boolean => {
      const running = current.current;
      if (isAmbient(c) && (running || queue.current.size > 0)) return false;
      if (!isAmbient(c) && running && isAmbient(running.chore)) running.ac.abort();
      const ok = queue.current.push(c);
      void pump();
      return ok;
    },
    [pump],
  );

  const cancelAll = useCallback(() => {
    queue.current.clear();
    current.current?.ac.abort();
    actor.stop();
  }, [actor]);

  const busy = useCallback(() => current.current !== null || queue.current.size > 0, []);

  useEffect(() => cancelAll, [cancelAll]);
  return useMemo(() => ({ enqueue, cancelAll, busy }), [enqueue, cancelAll, busy]);
}

export function FarmWindow() {
  useTheme();
  const { load, retry } = useFarm();
  const farm = load.status === "ready" ? load.farm : null;
  const now = useNow();
  const shop = useShop();
  const [settings] = useSettings();
  const reduced = useReducedMotion() ?? false;
  const paused = useLoopsPaused();
  const saver = useSaverMode();
  const soundOn = settings["sounds.enabled"] === "1";

  // ------------------------------------------------------------- stage
  const paneRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<StageBox>(() => fitStage(960, 640));
  const boxRef = useRef<StageBox>(box);
  const stageW = useMotionValue(box.w);
  const stageH = useMotionValue(box.h);
  useLayoutEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const measure = () => {
      const b = fitStage(el.clientWidth || 1, el.clientHeight || 1);
      boxRef.current = b;
      stageW.set(b.w);
      stageH.set(b.h);
      setBox((old) => (old.vw === b.vw && old.vh === b.vh ? old : b));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stageW, stageH]);
  const compact = compactChips(box);
  const [artOk, setArtOk] = useState(true);

  // -------------------------------------------------------------- pets
  const leadKind = settings["pet.main"];
  const leadLook = settings["pet.classic"] || "vanilla";
  const helperOn = !compact && !(leadKind === "mochi" && leadLook === "vanilla");
  const lead = useActor(SPOTS.gate, boxRef);
  const helper = useActor(SPOTS.helperHome, boxRef);
  // The pet sprite fills about half of its box, so the box is sized for a body ~6% of the stage wide.
  const petSize = Math.round(clamp(box.w * 0.13, 96, 170));

  const travelRef = useRef<Travel>("walk");
  const helperOnRef = useRef(helperOn);
  const farmRef = useRef<FarmState | null>(farm);
  const soundRef = useRef(soundOn);
  useEffect(() => {
    travelRef.current = paused ? "jump" : reduced ? "fade" : "walk";
    helperOnRef.current = helperOn;
    farmRef.current = farm;
    soundRef.current = soundOn;
  });
  const sfx = useCallback((s: Sfx) => {
    if (soundRef.current) play(s);
  }, []);

  // ------------------------------------------------------------ effects
  const [fx, setFx] = useState<Fx[]>([]);
  const fxSeq = useRef(0);
  const fxTimers = useRef(new Set<number>());
  const addFx = useCallback((f: Omit<Fx, "id">, ttl = 1400) => {
    const id = ++fxSeq.current;
    setFx((all) => [...all.slice(-14), { ...f, id }]);
    const t = window.setTimeout(() => {
      fxTimers.current.delete(t);
      setFx((all) => all.filter((x) => x.id !== id));
    }, ttl);
    fxTimers.current.add(t);
  }, []);
  useEffect(() => {
    const timers = fxTimers.current;
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  const [unlocking, setUnlocking] = useState<number | null>(null);

  // ------------------------------------------------- status and toasts
  const [announce, setAnnounce] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const flip = useRef(false);
  const say = useCallback((text: string, show?: Toast["tone"]) => {
    // Alternate a zero-width space so repeating a message still announces.
    flip.current = !flip.current;
    setAnnounce(text + (flip.current ? "​" : ""));
    if (show) setToast({ text, tone: show });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.tone === "error" ? 4200 : 2800);
    return () => window.clearTimeout(t);
  }, [toast]);

  // ------------------------------------------------------------ chores
  const leadPerform = useCallback(
    async (c: Chore, signal: AbortSignal) => {
      const a = lead.actor;
      const travel = travelRef.current;
      const quick = travel !== "walk";
      const go = async (to: Pt) => {
        await a.walk(route(a.pos(), to), signal, travel);
        return !signal.aborted;
      };
      const pause = (ms: number) => wait(travel === "jump" ? 0 : quick ? Math.min(ms, 450) : ms, signal);
      const doAct = (act: Act) => a.set({ act });
      switch (c.kind) {
        case "plant": {
          if (!(await go(workSpot(c.idx)))) return;
          a.set({ facing: 1 });
          doAct("plant");
          await pause(430);
          addFx({ kind: "dust", at: soilPoint(c.idx) }, 900);
          a.engine.poke();
          await pause(520);
          return;
        }
        case "water": {
          if (!(await go(workSpot(c.idx)))) return;
          a.set({ facing: 1 });
          doAct("water");
          await pause(260);
          addFx({ kind: "rain", at: cloudPoint(c.idx) }, 1500);
          await pause(1000);
          return;
        }
        case "harvest": {
          if (!(await go(workSpot(c.idx)))) return;
          a.set({ facing: 1, act: "harvest", carry: "" });
          addFx({ kind: "pop", at: plotCenter(c.idx), cropId: c.cropId }, 900);
          await pause(620);
          a.set({ carry: c.cropId });
          a.engine.perform("cheer");
          await pause(1100);
          return;
        }
        case "sell": {
          a.set({ carry: c.cropId });
          if (!(await go(SPOTS.stall))) return;
          a.set({ facing: 1 });
          doAct("sell");
          addFx({ kind: "coins", at: { x: SPOTS.stall.x + 3, y: SPOTS.stall.y - 8 }, text: `+${c.coins}` }, 1500);
          await pause(800);
          a.set({ act: null, carry: null });
          return;
        }
        case "unlock": {
          if (!(await go(workSpot(c.idx)))) return;
          a.set({ facing: 1 });
          a.engine.perform("cheer");
          await pause(1300);
          return;
        }
        case "check": {
          if (!(await go(workSpot(c.idx)))) return;
          a.set({ facing: 1 });
          a.engine.look(0.9, 0.5);
          await pause(1900);
          a.engine.look(0, 0);
          return;
        }
        case "rest": {
          if (!(await go(SPOTS.well))) return;
          a.set({ facing: -1 });
          return;
        }
      }
    },
    [lead.actor, addFx],
  );

  const helperPerform = useCallback(
    async (c: Chore, signal: AbortSignal) => {
      if (c.kind !== "sell") return;
      const a = helper.actor;
      const travel = travelRef.current;
      const quick = travel !== "walk";
      a.set({ carry: c.cropId });
      await a.walk(route(a.pos(), SPOTS.stall), signal, travel);
      if (signal.aborted) return;
      a.set({ facing: 1, act: "sell" });
      addFx({ kind: "coins", at: { x: SPOTS.stall.x + 3, y: SPOTS.stall.y - 8 }, text: `+${c.coins}` }, 1500);
      a.engine.perform("cheer");
      await wait(travel === "jump" ? 0 : quick ? 450 : 900, signal);
      a.set({ act: null, carry: null });
      await a.walk(route(a.pos(), SPOTS.helperHome), signal, travel);
      a.set({ facing: -1 });
    },
    [helper.actor, addFx],
  );

  const leadRunner = useChoreRunner(lead.actor, leadPerform);
  const helperRunner = useChoreRunner(helper.actor, helperPerform);

  // Hidden window: drop chores and park; ambient CSS pauses via the root class.
  useEffect(() => {
    if (!paused) return;
    leadRunner.cancelAll();
    helperRunner.cancelAll();
  }, [paused, leadRunner, helperRunner]);

  // Ambient life: every so often the lead checks a bed or rests by the well.
  const hasFarm = farm !== null;
  useEffect(() => {
    if (paused || reduced || !hasFarm) return;
    const [lo, hi] = saver ? [26_000, 42_000] : [9_000, 16_000];
    let t = 0;
    const schedule = () => {
      t = window.setTimeout(() => {
        const f = farmRef.current;
        if (f && !leadRunner.busy()) {
          const open = f.plots.filter((p) => p.unlocked).map((p) => p.idx);
          const ripe = f.plots.filter((p) => p.readyAt !== null && p.readyAt <= Date.now()).map((p) => p.idx);
          const pool = ripe.length > 0 && Math.random() < 0.6 ? ripe : open;
          if (Math.random() < 0.3 || pool.length === 0) leadRunner.enqueue({ kind: "rest" });
          else leadRunner.enqueue({ kind: "check", idx: pool[Math.floor(Math.random() * pool.length)]! });
        }
        schedule();
      }, lo + Math.random() * (hi - lo));
    };
    schedule();
    return () => window.clearTimeout(t);
  }, [paused, reduced, saver, hasFarm, leadRunner]);

  /** Queue a chore; if the pet is swamped, play the cue right at the bed instead. */
  const chore = useCallback(
    (c: Chore) => {
      const toHelper = c.kind === "sell" && helperOnRef.current;
      const ok = (toHelper ? helperRunner : leadRunner).enqueue(c);
      if (ok) return;
      if (c.kind === "plant") addFx({ kind: "dust", at: soilPoint(c.idx) }, 900);
      if (c.kind === "water") addFx({ kind: "rain", at: cloudPoint(c.idx) }, 1500);
      if (c.kind === "harvest") addFx({ kind: "pop", at: plotCenter(c.idx), cropId: c.cropId }, 900);
      if (c.kind === "sell") addFx({ kind: "coins", at: { x: SPOTS.stall.x + 3, y: SPOTS.stall.y - 8 }, text: `+${c.coins}` }, 1500);
    },
    [leadRunner, helperRunner, addFx],
  );

  // ----------------------------------------------------------- actions
  const [picking, setPicking] = useState<number | null>(null);
  const [marketOpen, setMarketOpen] = useState(false);
  const [pending, setPending] = useState<Record<string, string>>({});
  const inflight = useRef(new Set<string>());

  const withPending = useCallback(async <T,>(key: string, label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (inflight.current.has(key)) return undefined;
    inflight.current.add(key);
    setPending((p) => ({ ...p, [key]: label }));
    try {
      return await fn();
    } finally {
      inflight.current.delete(key);
      setPending((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  }, []);

  const burstAt = (idx: number, text: string, tone: Fx["tone"]) => {
    const r = plotRect(idx);
    addFx({ kind: "burst", at: { x: r.x + r.w / 2, y: r.y + 1 }, text, tone }, 1500);
  };

  const plant = async (idx: number, crop: Crop) => {
    setPicking(null);
    await withPending(`plot-${idx}`, "Planting…", async () => {
      const r = await farmCommand<null>("farm_plant", { idx, cropId: crop.id });
      if (!r.ok) return say(friendly(r.error), "error");
      burstAt(idx, `${crop.name} planted`, "info");
      say(`Planted ${crop.name} in bed ${idx + 1}. Ready in ${timeLeft(crop.growMin * 60_000)}.`);
      sfx("pop");
      chore({ kind: "plant", idx, cropId: crop.id });
    });
  };

  const water = async (p: PlotData, crop: Crop) => {
    await withPending(`plot-${p.idx}`, "Watering…", async () => {
      const r = await farmCommand<null>("farm_water", { idx: p.idx });
      if (!r.ok) return say(friendly(r.error), "error");
      burstAt(p.idx, "Watered", "info");
      say(`Watered the ${crop.name}. It will be ready sooner.`);
      sfx("gulp");
      chore({ kind: "water", idx: p.idx });
    });
  };

  const harvest = async (p: PlotData, crop: Crop) => {
    await withPending(`plot-${p.idx}`, "Picking…", async () => {
      const r = await farmCommand<{ cropId: string; xp: number; levelUp: number | null }>("farm_harvest", { idx: p.idx });
      if (!r.ok) return say(friendly(r.error), "error");
      burstAt(p.idx, `+${r.value.xp} farm XP`, "xp");
      say(`Harvested ${crop.name}. Plus ${r.value.xp} farm XP. It's in your basket for the market.`);
      sfx("pop");
      chore({ kind: "harvest", idx: p.idx, cropId: crop.id });
      const level = r.value.levelUp;
      if (level) {
        const opened = level + 2;
        sfx("levelup");
        if (opened < PLOT_COUNT && unlockLevel(opened) === level) {
          say(`Farm level ${level}! Bed ${opened + 1} is open.`, "good");
          setUnlocking(opened);
          window.setTimeout(() => setUnlocking((u) => (u === opened ? null : u)), 1600);
          chore({ kind: "unlock", idx: opened });
        } else {
          say(`Farm level ${level}! New seeds may be ready to plant.`, "good");
        }
      }
    });
  };

  const sell = async (crop: Crop, qty: number) => {
    await withPending(`sell-${crop.id}`, "Selling…", async () => {
      const r = await farmCommand<number>("farm_sell", { cropId: crop.id, qty });
      if (!r.ok) return say(friendly(r.error), "error");
      const coins = r.value;
      const n = Math.max(1, Math.round(coins / crop.sellPrice));
      say(`Sold ${n} ${crop.name} for ${coins} coins.`, "good");
      sfx("coin");
      chore({ kind: "sell", cropId: crop.id, coins });
    });
  };

  const onPlot = (p: PlotData, st: PlotStatus, crop: Crop | undefined) => {
    if (!farm || pending[`plot-${p.idx}`]) return;
    switch (st.kind) {
      case "locked":
        return say(`Bed ${p.idx + 1} opens at farm level ${unlockLevel(p.idx)}. Harvest crops to earn farm XP.`, "info");
      case "empty":
        return setPicking(p.idx);
      case "ready":
        return crop && void harvest(p, crop);
      case "growing":
        if (!crop) return;
        if (st.canWater) return void water(p, crop);
        if (p.watered) return say(`The ${crop.name} is already watered. ${timeLeft((p.readyAt ?? 0) - now)} left.`, "info");
        return say(`The well is empty. ${farm.nextWaterAt ? `More water in ${timeLeft(farm.nextWaterAt - now)}.` : ""}`, "info");
    }
  };

  // ------------------------------------------------------------ render
  const plots = farm?.plots ?? PLACEHOLDER_PLOTS;
  const cropOf = (id: string | null) => (id ? farm?.crops.find((c) => c.id === id) : undefined);
  const statuses = plots.map((p) => plotStatus(p, cropOf(p.cropId), now, farm?.water ?? 0));
  const nextSeed = farm?.crops.find((c) => c.minLevel > farm.level);
  const barnTotal = farm?.barn.reduce((n, [, q]) => n + q, 0) ?? 0;
  const fresh =
    !!farm && farm.level === 1 && farm.xpIntoLevel === 0 && barnTotal === 0 && farm.plots.every((p) => !p.cropId);
  const loading = load.status === "loading";

  const wellChip = farm && <WellChip farm={farm} now={now} />;
  const marketChip = farm && <MarketChip farm={farm} barnTotal={barnTotal} onOpen={() => setMarketOpen(true)} />;

  return (
    <div
      ref={paneRef}
      className={`farm-root relative h-full w-full overflow-clip ${paused ? "is-paused" : ""} ${saver ? "is-saver" : ""}`}
    >
      {/* The garden: art, plots, pets and effects share one coordinate system. */}
      <div className="absolute" style={{ left: box.left, top: box.top, width: box.w, height: box.h }}>
        {artOk ? (
          <img src={BACKDROP} alt="" draggable={false} className="absolute inset-0 h-full w-full select-none" onError={() => setArtOk(false)} />
        ) : (
          <FallbackScene />
        )}

        {/* Ambient: well ripple and the occasional drifting leaf. */}
        {!reduced && (
          <div className="pointer-events-none absolute inset-0" aria-hidden>
            <span className="farm-ripple" style={{ left: pct(WELL_POOL.x), top: pct(WELL_POOL.y) }} />
            <span className="farm-ripple farm-ripple-late" style={{ left: pct(WELL_POOL.x), top: pct(WELL_POOL.y) }} />
            <span className="farm-leaf" style={{ left: "88%", top: "6%" }}>
              <Leaf size={16} />
            </span>
            <span className="farm-leaf farm-leaf-late" style={{ left: "10%", top: "8%" }}>
              <Leaf size={13} color="#b5cf6a" />
            </span>
          </div>
        )}

        {/* Beds (the hit targets). */}
        <div className="absolute inset-0 z-10">
          {plots.map((p, i) => (
            <PlotBed
              key={p.idx}
              plot={p}
              status={statuses[i]!}
              crop={cropOf(p.cropId)}
              stageW={box.w}
              now={now}
              busy={!!pending[`plot-${p.idx}`]}
              rising={unlocking === p.idx}
              disabled={!farm}
              onPress={() => onPlot(p, statuses[i]!, cropOf(p.cropId))}
            />
          ))}
        </div>

        {/* Pets walk above the beds but below every label. */}
        <div className="pointer-events-none absolute inset-0 z-20">
          {helperOn && (
            <FarmPet actor={helper.actor} view={helper.view} stageW={stageW} stageH={stageH} size={Math.round(petSize * 0.8)} kind="mochi" classic="vanilla" paused={paused} />
          )}
          <FarmPet
            actor={lead.actor}
            view={lead.view}
            stageW={stageW}
            stageH={stageH}
            size={petSize}
            kind={leadKind}
            classic={leadLook}
            equipped={shop.equipped}
            paused={paused}
          />
        </div>

        <div className="farm-fx pointer-events-none absolute inset-0 z-[25]" aria-hidden>
          {fx.map((f) => (
            <FxView key={f.id} fx={f} plotW={box.w * 0.14} />
          ))}
        </div>

        {/* Tags: always readable, never block a click. */}
        <div className="pointer-events-none absolute inset-0 z-30" aria-hidden>
          {plots.map((p, i) => (
            <PlotTag key={p.idx} plot={p} status={statuses[i]!} loading={loading} pending={pending[`plot-${p.idx}`]} />
          ))}
        </div>

        {!compact && farm && (
          <>
            <div className="absolute z-[35] -translate-y-1/2" style={{ left: pct(WELL_CHIP.x), top: pct(WELL_CHIP.y) }}>
              {wellChip}
            </div>
            <div className="absolute z-[35] -translate-x-1/2 -translate-y-1/2" style={{ left: pct(MARKET_CHIP.x), top: pct(MARKET_CHIP.y) }}>
              {marketChip}
            </div>
          </>
        )}
      </div>

      {/* Status bar */}
      <header className="absolute inset-x-0 top-0 z-40 flex flex-wrap items-start justify-between gap-2 p-3">
        <LevelStrip farm={farm} loading={loading} />
        <div className="flex min-w-0 items-center gap-2">
          {farm && (
            <span className="farm-chip hidden min-w-0 items-center gap-1.5 px-3 py-1.5 text-[0.8rem] font-bold @[560px]:flex">
              {nextSeed ? (
                <>
                  <SeedIcon crop={nextSeed.id} size={20} />
                  <span className="sr-only">Next seed:</span>
                  <span className="truncate">
                    {nextSeed.name} · Lv. {nextSeed.minLevel}
                  </span>
                </>
              ) : (
                <>
                  <Sparkles size={15} className="farm-sage" aria-hidden />
                  All seeds open
                </>
              )}
            </span>
          )}
          <span className="farm-chip flex items-center gap-1.5 px-3 py-1.5 text-[0.92rem] font-extrabold tabular-nums">
            <Coin size={18} />
            <span className="sr-only">Coins:</span>
            {farm ? (
              <motion.span key={farm.coins} initial={reduced ? false : { scale: 1.25, y: -2 }} animate={{ scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 520, damping: 18 }}>
                {farm.coins.toLocaleString()}
              </motion.span>
            ) : (
              <span className="farm-skeleton inline-block h-3.5 w-9 rounded-full" />
            )}
          </span>
        </div>
        {compact && farm && (
          <div className="flex w-full items-center gap-2">
            {wellChip}
            {marketChip}
          </div>
        )}
      </header>

      {/* First steps for a brand-new farm. */}
      <AnimatePresence>
        {fresh && !toast && (
          <motion.p
            className="farm-chip is-card absolute bottom-3 left-1/2 z-40 w-max max-w-[calc(100%-24px)] -translate-x-1/2 px-4 py-2 text-center text-[0.82rem] font-semibold"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
          >
            Pick an empty bed to plant your first seed. Water it from the well to grow faster.
          </motion.p>
        )}
      </AnimatePresence>

      {load.status === "unavailable" && <Unavailable onRetry={retry} />}

      <AnimatePresence>
        {picking !== null && farm && (
          <SeedSheet key="seeds" farm={farm} bed={picking} onPick={(c) => void plant(picking, c)} onClose={() => setPicking(null)} />
        )}
        {marketOpen && farm && (
          <MarketSheet key="market" farm={farm} pending={pending} onSell={(c, q) => void sell(c, q)} onClose={() => setMarketOpen(false)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.p
            key={toast.text}
            aria-hidden
            className={`farm-toast absolute bottom-4 left-1/2 z-[45] max-w-[calc(100%-32px)] -translate-x-1/2 px-4 py-2 text-center text-[0.84rem] font-semibold is-${toast.tone}`}
            initial={{ y: 14, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 8, opacity: 0 }}
          >
            {toast.text}
          </motion.p>
        )}
      </AnimatePresence>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}

// -------------------------------------------------------------- geometry

/** Where dust lands when planting: the front half of the bed. */
function soilPoint(idx: number): Pt {
  const r = plotRect(idx);
  return { x: r.x + r.w * 0.35, y: r.y + r.h * 0.62 };
}

/** Where the little rain cloud hovers when watering. */
function cloudPoint(idx: number): Pt {
  const r = plotRect(idx);
  return { x: r.x + r.w * 0.55, y: r.y - 1.5 };
}

// ----------------------------------------------------------------- beds

function PlotBed({
  plot,
  status,
  crop,
  stageW,
  now,
  busy,
  rising,
  disabled,
  onPress,
}: {
  plot: PlotData;
  status: PlotStatus;
  crop: Crop | undefined;
  stageW: number;
  now: number;
  busy: boolean;
  rising: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const r = plotRect(plot.idx);
  const bedW = (r.w / 100) * stageW;
  const sprite = Math.round(clamp(bedW * 0.3, 26, 58));
  const locked = status.kind === "locked";
  const style: CSSProperties = { left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) };
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      aria-disabled={locked || busy || undefined}
      aria-busy={busy || undefined}
      aria-label={status.label}
      data-kind={status.kind}
      className={`farm-plot absolute ${locked ? "is-locked" : "is-open"} ${plot.watered ? "is-watered" : ""} ${rising ? "is-rising" : ""}`}
      style={style}
    >
      {locked ? (
        <span className="farm-clover" aria-hidden>
          <i className="peg tl" />
          <i className="peg tr" />
          <i className="peg bl" />
          <i className="peg br" />
          <span className="absolute left-1/2 top-[12%] -translate-x-1/2">
            <LockStake size={Math.round(clamp(bedW * 0.22, 22, 36))} />
          </span>
        </span>
      ) : (
        <span className="farm-soil" aria-hidden>
          {rising && (
            <span className="farm-stake-drop absolute left-1/2 top-[12%] -translate-x-1/2">
              <LockStake size={Math.round(clamp(bedW * 0.22, 22, 36))} />
            </span>
          )}
          {crop &&
            [0.2, 0.5, 0.8].map((x, i) => (
              <span
                key={i}
                className={`farm-crop absolute ${status.kind === "ready" ? "is-ripe" : ""}`}
                style={{ left: pct(x * 100), bottom: "22%", animationDelay: `${i * 0.25}s` }}
              >
                <CropSprite crop={crop.id} stage={stageOf(status.progress)} size={i === 1 ? sprite : Math.round(sprite * 0.86)} t={now / 1000 + i} />
              </span>
            ))}
        </span>
      )}
    </button>
  );
}

function PlotTag({ plot, status, loading, pending }: { plot: PlotData; status: PlotStatus; loading: boolean; pending?: string }) {
  const r = plotRect(plot.idx);
  const style: CSSProperties = { left: pct(r.x + r.w / 2), top: pct(r.y + r.h) };
  const watered = plot.watered && status.kind === "growing";
  return (
    <>
      <span className={`farm-tag is-${status.kind} ${pending ? "is-pending" : ""}`} style={style}>
        {loading ? (
          <span className="farm-skeleton inline-block h-3 w-12 rounded-full" />
        ) : pending ? (
          pending
        ) : (
          <>
            {status.kind === "locked" && <Lock size={12} aria-hidden />}
            {status.kind === "empty" && <Sprout size={13} aria-hidden />}
            {status.kind === "ready" && <Sparkles size={13} aria-hidden />}
            {status.kind === "growing" && (status.canWater ? <Droplets size={13} aria-hidden /> : <Clock size={12} aria-hidden />)}
            <span>{status.tag}</span>
            {status.kind === "growing" && (
              <span className="farm-tag-bar" aria-hidden>
                <span style={{ width: pct(Math.round(status.progress * 100)) }} />
              </span>
            )}
          </>
        )}
      </span>
      {watered && !pending && (
        <span className="farm-watered" style={{ left: pct(r.x + r.w - 1.6), top: pct(r.y + 1.6) }}>
          <Drop size={9} />
          <span>Watered</span>
        </span>
      )}
    </>
  );
}

// -------------------------------------------------------------- effects

function FxView({ fx, plotW }: { fx: Fx; plotW: number }) {
  const style: CSSProperties = { left: pct(fx.at.x), top: pct(fx.at.y) };
  switch (fx.kind) {
    case "burst":
      return (
        <span className={`farm-burst is-${fx.tone ?? "info"}`} style={style}>
          {fx.text}
        </span>
      );
    case "dust":
      return (
        <span className="absolute" style={style}>
          <Dust />
        </span>
      );
    case "rain":
      return (
        <span className="farm-rain absolute" style={style}>
          <CloudPuff size={Math.round(clamp(plotW * 0.4, 34, 60))} />
          {[0, 1, 2, 3, 4].map((i) => (
            <i key={i} style={{ left: `${18 + i * 15}%`, animationDelay: `${0.15 + (i % 3) * 0.12}s` }} />
          ))}
        </span>
      );
    case "pop":
      return (
        <span className="farm-pop absolute" style={{ ...style, ["--farm-pop-dx" as string]: `${-plotW * 0.55}px` }}>
          {fx.cropId && <CropSprite crop={fx.cropId} stage="ready" size={Math.round(clamp(plotW * 0.32, 26, 50))} />}
        </span>
      );
    case "coins":
      return (
        <span className="farm-coins absolute" style={style}>
          {[0, 1, 2].map((i) => (
            <i key={i} style={{ animationDelay: `${i * 0.12}s`, left: `${(i - 1) * 12}px` }}>
              <Coin size={16} />
            </i>
          ))}
          {fx.text && <b>{fx.text}</b>}
        </span>
      );
  }
}

// --------------------------------------------------------------- chrome

function LevelStrip({ farm, loading }: { farm: FarmState | null; loading: boolean }) {
  const max = !!farm && farm.xpForLevel === 0;
  const pctDone = farm && farm.xpForLevel ? (farm.xpIntoLevel / farm.xpForLevel) * 100 : max ? 100 : 0;
  return (
    <div className="farm-chip is-card flex w-[min(300px,100%)] items-center gap-2.5 px-3 py-2">
      <Sprout size={18} className="farm-sage shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2 text-[0.84rem]">
          <span className="font-extrabold">{farm ? `Farm level ${farm.level}` : loading ? <span className="farm-skeleton inline-block h-3 w-20 rounded-full" /> : "Farm"}</span>
          {farm && <span className="farm-muted text-[0.74rem] font-bold tabular-nums">{max ? "Max level" : `${farm.xpIntoLevel} / ${farm.xpForLevel} XP`}</span>}
        </div>
        <div
          className="farm-xp mt-1 h-2 overflow-hidden rounded-full"
          role="progressbar"
          aria-label="Farm XP"
          aria-valuemin={0}
          aria-valuemax={farm?.xpForLevel || 1}
          aria-valuenow={farm?.xpIntoLevel ?? 0}
        >
          <motion.div className="h-full rounded-full" initial={false} animate={{ width: `${pctDone}%` }} transition={{ type: "spring", stiffness: 180, damping: 26 }} />
        </div>
      </div>
    </div>
  );
}

function WellChip({ farm, now }: { farm: FarmState; now: number }) {
  const empty = farm.water <= 0;
  const full = farm.water >= farm.waterMax;
  const next = farm.nextWaterAt ? timeLeft(farm.nextWaterAt - now) : null;
  return (
    <div className={`farm-chip flex items-center gap-2 px-3 py-1.5 ${empty ? "is-empty" : ""}`}>
      <Droplets size={16} className="farm-water shrink-0" aria-hidden />
      <div className="leading-tight">
        <p className="text-[0.78rem] font-extrabold">
          Well <span className="tabular-nums">{farm.water} / {farm.waterMax}</span>
        </p>
        <p className="farm-muted text-[0.7rem] font-semibold tabular-nums">{full ? "Full" : empty ? `Empty · +1 in ${next}` : `+1 in ${next}`}</p>
      </div>
    </div>
  );
}

function MarketChip({ farm, barnTotal, onOpen }: { farm: FarmState; barnTotal: number; onOpen: () => void }) {
  const capped = farm.soldToday >= farm.marketCap;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open the market. ${barnTotal} ${barnTotal === 1 ? "crop" : "crops"} in your basket. ${farm.soldToday} of ${farm.marketCap} sold today.`}
      className="farm-chip farm-press relative flex items-center gap-2 px-3 py-1.5 text-left"
    >
      <Store size={16} className="farm-berry shrink-0" aria-hidden />
      <span className="leading-tight">
        <span className="block text-[0.78rem] font-extrabold">Market</span>
        <span className="farm-muted block text-[0.7rem] font-semibold tabular-nums">{capped ? "Full today" : `${farm.soldToday} / ${farm.marketCap} today`}</span>
      </span>
      {barnTotal > 0 && <span className="farm-badge tabular-nums">{barnTotal}</span>}
    </button>
  );
}

function SeedSheet({ farm, bed, onPick, onClose }: { farm: FarmState; bed: number; onPick: (c: Crop) => void; onClose: () => void }) {
  return (
    <FarmDialog title={`Plant in bed ${bed + 1}`} subtitle={`You have ${farm.coins.toLocaleString()} coins.`} onClose={onClose}>
      <ul className="grid grid-cols-1 gap-2 @[520px]:grid-cols-2">
        {farm.crops.map((c) => {
          const locked = c.minLevel > farm.level;
          const short = c.seedCost - farm.coins;
          const reason = locked ? `Unlocks at farm level ${c.minLevel}` : short > 0 ? `Needs ${short} more ${short === 1 ? "coin" : "coins"}` : null;
          return (
            <li key={c.id}>
              <button type="button" disabled={!!reason} onClick={() => onPick(c)} className="farm-option farm-press flex w-full items-center gap-3 p-2.5 text-left">
                <SeedIcon crop={c.id} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.88rem] font-extrabold">{c.name}</span>
                  <span className="farm-muted block text-[0.74rem] font-semibold">
                    {reason ?? `Grows in ${timeLeft(c.growMin * 60_000)} · sells for ${c.sellPrice}`}
                  </span>
                </span>
                <span className="flex items-center gap-1 text-[0.82rem] font-extrabold tabular-nums">
                  {locked ? <Lock size={13} aria-hidden /> : <Coins size={13} className="farm-gold" aria-hidden />}
                  <span className="sr-only">Costs</span>
                  {c.seedCost}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </FarmDialog>
  );
}

function MarketSheet({
  farm,
  pending,
  onSell,
  onClose,
}: {
  farm: FarmState;
  pending: Record<string, string>;
  onSell: (c: Crop, qty: number) => void;
  onClose: () => void;
}) {
  const room = Math.max(0, farm.marketCap - farm.soldToday);
  const subtitle = room === 0 ? "The stall is full for today. It opens again tomorrow." : `${room} of ${farm.marketCap} sales left today.`;
  return (
    <FarmDialog title="Market" subtitle={subtitle} onClose={onClose}>
      {farm.barn.length === 0 ? (
        <div className="flex items-center gap-3 rounded-[14px] p-3">
          <Basket size={44} />
          <p className="farm-muted text-[0.86rem] font-semibold">Your basket is empty. Harvest ripe crops, then sell them here.</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {farm.barn.map(([id, qty]) => {
            const c = farm.crops.find((x) => x.id === id);
            if (!c) return null;
            const busy = pending[`sell-${id}`];
            const most = Math.min(qty, room);
            return (
              <li key={id} className="farm-option flex items-center gap-3 p-2.5">
                <SeedIcon crop={id} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.88rem] font-extrabold">
                    {c.name} <span className="farm-muted font-bold tabular-nums">×{qty}</span>
                  </span>
                  <span className="farm-muted block text-[0.74rem] font-semibold">{c.sellPrice} coins each</span>
                </span>
                {busy ? (
                  <span className="farm-muted text-[0.8rem] font-bold" aria-live="polite">
                    {busy}
                  </span>
                ) : (
                  <>
                    <button type="button" disabled={room === 0} onClick={() => onSell(c, 1)} className="farm-btn farm-press h-9 px-3 text-[0.8rem] font-bold">
                      Sell 1
                    </button>
                    {most > 1 && (
                      <button type="button" disabled={room === 0} onClick={() => onSell(c, most)} className="farm-btn is-primary farm-press h-9 px-3 text-[0.8rem] font-extrabold">
                        Sell {most} · {most * c.sellPrice}
                      </button>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </FarmDialog>
  );
}

function Unavailable({ onRetry }: { onRetry: () => void }) {
  const desktop = isTauri();
  return (
    <div className="absolute inset-0 z-[48] grid place-items-center p-6">
      <div className="farm-chip is-card max-w-[360px] p-5 text-center">
        <Sprout size={26} className="farm-sage mx-auto" aria-hidden />
        <h2 className="mt-2 text-[1rem] font-extrabold">The farm couldn't load</h2>
        <p className="farm-muted mt-1 text-[0.84rem] font-semibold">
          {desktop ? "Your crops are safe. Try again in a moment." : "Open the Cloudy desktop app to tend your farm."}
        </p>
        {desktop && (
          <button type="button" onClick={onRetry} className="farm-btn is-primary farm-press mx-auto mt-3 flex h-9 items-center gap-1.5 px-4 text-[0.84rem] font-extrabold">
            <RefreshCw size={14} aria-hidden /> Try again
          </button>
        )}
      </div>
    </div>
  );
}

/** Vector stand-in, drawn on the same stage, if the painted backdrop fails to load. */
function FallbackScene() {
  return (
    <svg viewBox="0 0 1536 1024" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <linearGradient id="farm-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f7d7ae" />
          <stop offset="1" stopColor="#c9dfb4" />
        </linearGradient>
      </defs>
      <rect width="1536" height="1024" fill="url(#farm-sky)" />
      <path d="M0 230 Q 380 150 760 210 T 1536 190 V 1024 H 0 Z" fill="#a9c98a" />
      <ellipse cx="768" cy="600" rx="700" ry="380" fill="#95bd63" />
      <ellipse cx="768" cy="600" rx="640" ry="330" fill="none" stroke="#e2c99a" strokeWidth="34" strokeDasharray="60 14" />
      <rect y="232" width="1536" height="10" fill="#c8a27a" />
      <g transform="translate(205 260)">
        <ellipse rx="95" ry="40" cy="60" fill="#9cc6d6" stroke="#6b8fa0" strokeWidth="6" />
        <rect x="-95" y="0" width="190" height="60" fill="#a9cfde" stroke="#6b8fa0" strokeWidth="6" />
        <path d="M-80 -20 Q0 -110 80 -20" fill="#d98a52" stroke="#8b5e3c" strokeWidth="6" />
      </g>
      <g transform="translate(1290 200)">
        <rect x="-110" y="40" width="220" height="110" fill="#c9924f" stroke="#7a5230" strokeWidth="6" />
        <path d="M-130 40 L-110 -10 H110 L130 40 Z" fill="#e06b6b" stroke="#9a3b3b" strokeWidth="6" />
      </g>
    </svg>
  );
}
