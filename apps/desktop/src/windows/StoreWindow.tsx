import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Coins, Lock, Sparkles, Wand2 } from "lucide-react";
import { CATALOG, ItemPreview, LiveItem, LivePet, usePetController, type CatalogItem, type PetKind, type Slot } from "@cloudy/pet-rig";
import { useGame } from "../lib/game";
import { useShop } from "../lib/shop";
import { useTheme } from "../lib/theme";
import { useSettings, petName } from "../lib/settings";
import { friendly } from "../lib/errors";

const TABS: { id: string; label: string; slots: Slot[] }[] = [
  { id: "all", label: "All", slots: ["head", "face", "hands", "back", "friend", "aura"] },
  { id: "wear", label: "Wear", slots: ["head", "face", "hands", "back"] },
  { id: "friends", label: "Friends", slots: ["friend"] },
  { id: "auras", label: "Auras", slots: ["aura"] },
];

const SLOT_LABEL: Record<Slot, string> = {
  head: "Head",
  face: "Face",
  hands: "Hands",
  back: "Back",
  friend: "Friends",
  aura: "Auras",
};

export function StoreWindow() {
  useTheme();
  const shop = useShop();
  const [settings] = useSettings();
  const game = useGame();
  const [tab, setTab] = useState("all");
  const [selected, setSelected] = useState<CatalogItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [burst, setBurst] = useState<{ color: string; n: number } | null>(null);
  // Selecting an item plays its reaction once on the try-on pet; a new pick replaces it.
  const [reaction, setReaction] = useState<{ id: string; since: number } | null>(null);
  const engine = usePetController({ agentStatus: "idle", effort: "high" });
  const stage = useRef<HTMLDivElement>(null);
  // As big as fits with room for its friend and aura on both sides.
  const [petSize, setPetSize] = useState(210);
  useEffect(() => {
    const box = stage.current;
    if (!box) return;
    const watch = new ResizeObserver(([entry]) => entry && setPetSize(Math.round(Math.max(180, Math.min(300, entry.contentRect.width / 1.24)))));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  /** The item shows what it does; auras and hats also want a cheering pet. */
  const react = (item: CatalogItem) => {
    if (item.slot === "aura") engine.perform("cheer");
    setReaction({ id: item.id, since: engine.now });
  };

  // Try-on: show the selected item over whatever is equipped in its slot.
  const preview = useMemo(() => {
    if (!selected) return shop.equipped;
    const keep = shop.equipped.filter((id) => CATALOG.items.find((i) => i.id === id)?.slot !== selected.slot);
    return [...keep, selected.id];
  }, [selected, shop.equipped]);

  const slots = TABS.find((t) => t.id === tab)?.slots ?? [];
  const level = game?.level ?? 1;
  const coins = game?.coins ?? 0;

  const owned = (id: string) => shop.owned.includes(id);
  const equipped = (id: string) => shop.equipped.includes(id);

  const act = async () => {
    if (!selected || busy) return;
    setError(null);
    setBusy(true);
    try {
      if (!owned(selected.id)) {
        const r = await invoke<{ unlocked: string | null }>("shop_buy", { itemId: selected.id });
        const color = CATALOG.rarities[selected.rarity].color;
        setBurst({ color, n: Date.now() });
        engine.perform("cheer");
        if (r.unlocked) {
          const aura = CATALOG.items.find((i) => i.id === r.unlocked);
          if (aura) window.setTimeout(() => setSelected(aura), 900);
        }
      } else {
        await invoke("shop_equip", { itemId: selected.id, on: !equipped(selected.id) });
      }
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const action = (() => {
    if (!selected) return null;
    if (owned(selected.id)) return { label: equipped(selected.id) ? "Take off" : "Wear it", disabled: false };
    if (selected.reward) {
      const set = selected.set ? CATALOG.sets[selected.set] : undefined;
      return { label: set ? `Complete ${set.name} to unlock` : "Reward only", disabled: true };
    }
    if (level < selected.minLevel) return { label: `Unlocks at level ${selected.minLevel}`, disabled: true };
    if (coins < selected.price) return { label: `Need ${selected.price - coins} more coins`, disabled: true };
    return { label: `Buy for ${selected.price}`, disabled: false };
  })();

  return (
    <div className="grid h-full grid-cols-[clamp(280px,34%,380px)_1fr] bg-bg text-ink">
      {/* Try-on panel */}
      <aside className="flex flex-col border-r border-line bg-surface p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[1.05rem] font-extrabold">{petName(settings)}'s closet</p>
            <p className="text-[0.8rem] text-muted">Level {level}</p>
          </div>
          <span className="flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-[0.85rem] font-bold tabular-nums">
            <Coins size={15} className="text-[#d99a00]" aria-hidden />
            {coins.toLocaleString()}
          </span>
        </div>

        <div
          ref={stage}
          // The pet and its friend watch the pointer; stroking the pet pats it.
          onPointerMove={(e) => {
            const r = stage.current?.getBoundingClientRect();
            if (!r) return;
            const [dx, dy] = [e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)];
            engine.look(dx / 400, dy / 400);
            if (Math.abs(dx) < 70 && Math.abs(dy) < 60) engine.stroke(e.movementX);
          }}
          className="item-stage relative my-4 grid min-h-[260px] flex-1 place-items-center overflow-hidden rounded-[16px] bg-surface-2"
        >
          <AnimatePresence>
            {burst && (
              <motion.span
                key={burst.n}
                className="absolute h-40 w-40 rounded-full"
                style={{ border: `6px solid ${burst.color}` }}
                initial={{ scale: 0.3, opacity: 1 }}
                animate={{ scale: 2.2, opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
                onAnimationComplete={() => setBurst(null)}
              />
            )}
          </AnimatePresence>
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <LivePet engine={engine} size={petSize} equipped={preview} reaction={reaction} kind={settings["pet.main"]} classic={settings["pet.classic"]} title={petName(settings)} />
          </div>
          {selected && (
            <button
              type="button"
              onClick={() => react(selected)}
              className="absolute bottom-3 flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[0.82rem] font-bold text-ink shadow-[var(--shadow)] transition-transform hover:-translate-y-0.5 active:scale-[0.96]"
            >
              <Wand2 size={15} aria-hidden />
              See it react
            </button>
          )}
        </div>

        {selected ? (
          <div>
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate text-[0.95rem] font-bold">{selected.name}</p>
              <RarityBadge item={selected} />
            </div>
            {selected.set && (
              <p className="mt-0.5 text-[0.76rem] text-muted">
                Part of the {CATALOG.sets[selected.set]?.name} set
                {" · "}
                {CATALOG.sets[selected.set]?.items.filter(owned).length ?? 0}/{CATALOG.sets[selected.set]?.items.length} owned
              </p>
            )}
            {action && (
              <button
                type="button"
                disabled={action.disabled || busy}
                onClick={() => void act()}
                className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-accent text-[0.92rem] font-bold text-on-accent transition-[transform,opacity] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted"
              >
                {busy ? "One moment…" : action.label}
              </button>
            )}
            {error && (
              <p role="alert" className="mt-2 text-[0.78rem] text-[#c2253a]">
                {error}
              </p>
            )}
          </div>
        ) : (
          <p className="text-[0.82rem] leading-snug text-muted">
            Pick anything to try it on. Coins come from drinking water, focus blocks, finished agent tasks and daily tasks.
          </p>
        )}
      </aside>

      {/* Catalogue */}
      <main className="flex min-h-0 flex-col">
        <nav className="flex gap-1.5 border-b border-line px-6 pb-3 pt-5" aria-label="Store sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`h-8 rounded-full px-3.5 text-[0.84rem] font-semibold transition-colors ${
                tab === t.id ? "bg-accent text-on-accent" : "bg-surface text-ink hover:bg-surface-2"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          {slots.map((slot) => {
            const items = CATALOG.items.filter((i) => i.slot === slot);
            return (
              <section key={slot} className="mt-5">
                <h2 className="mb-2.5 text-[0.95rem] font-extrabold">{SLOT_LABEL[slot]}</h2>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2.5">
                  {items.map((item) => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      selected={selected?.id === item.id}
                      owned={owned(item.id)}
                      equipped={equipped(item.id)}
                      locked={!owned(item.id) && (item.reward || level < item.minLevel)}
                      kind={settings["pet.main"]}
                      classic={settings["pet.classic"]}
                      onClick={() => {
                        setError(null);
                        const next = selected?.id === item.id ? null : item;
                        setSelected(next);
                        if (next) react(next);
                        else setReaction(null);
                      }}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </main>
    </div>
  );
}

function RarityBadge({ item }: { item: CatalogItem }) {
  const r = CATALOG.rarities[item.rarity];
  return (
    <span
      className="rounded-full px-2 py-0.5 text-[0.66rem] font-extrabold uppercase tracking-[0.04em]"
      style={{ background: `${r.color}22`, color: r.color }}
    >
      {r.label}
    </span>
  );
}

function ItemCard({
  item,
  selected,
  owned,
  equipped,
  locked,
  kind,
  classic,
  onClick,
}: {
  item: CatalogItem;
  selected: boolean;
  owned: boolean;
  equipped: boolean;
  locked: boolean;
  kind: PetKind;
  classic: string;
  onClick: () => void;
}) {
  // Pointing at a card (or tabbing to it) brings its item to life.
  const [live, setLive] = useState(false);
  const [still] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  const playing = live && !still;
  const r = CATALOG.rarities[item.rarity];
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerEnter={() => setLive(true)}
      onPointerLeave={() => setLive(false)}
      onFocus={(e) => setLive(e.currentTarget.matches(":focus-visible"))}
      onBlur={() => setLive(false)}
      aria-pressed={selected}
      className={`group relative hover:z-10 flex flex-col items-center rounded-[14px] border bg-surface p-3 text-center transition-[border-color,transform,box-shadow] duration-150 hover:-translate-y-0.5 active:scale-[0.98] ${
        selected ? "border-accent shadow-[var(--shadow)]" : "border-line"
      }`}
    >
      <span className="absolute left-2 top-2 h-2 w-2 rounded-full" style={{ background: r.color }} title={r.label} aria-hidden />
      {equipped && (
        <span className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-accent text-on-accent" title="Wearing">
          <Check size={12} strokeWidth={3} aria-label="Wearing" />
        </span>
      )}
      <div className={`item-stage grid h-16 place-items-center rounded-[12px] ${locked ? "opacity-60 saturate-[0.35]" : ""}`}>
        <span className="relative block h-14 w-14">
          <span className={playing ? "opacity-0" : ""}>
            <ItemPreview id={item.id} size={56} />
          </span>
          {playing && <LiveItem id={item.id} size={56} kind={kind} classic={classic} />}
        </span>
      </div>
      <p className="mt-1.5 w-full truncate text-[0.8rem] font-bold">{item.name}</p>
      <p className="mt-0.5 flex items-center gap-1 text-[0.74rem] tabular-nums text-muted">
        {owned ? (
          "Owned"
        ) : item.reward ? (
          <>
            <Sparkles size={12} aria-hidden /> Set reward
          </>
        ) : locked ? (
          <>
            <Lock size={11} aria-hidden /> Level {item.minLevel}
          </>
        ) : (
          <>
            <Coins size={12} className="text-[#d99a00]" aria-hidden /> {item.price}
          </>
        )}
      </p>
    </button>
  );
}
