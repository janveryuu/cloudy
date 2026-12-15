import { useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence, motion } from "motion/react";
import { Activity, ArrowDown, ArrowUp, HardDrive, Network } from "lucide-react";
import { Gauge, Sparkline, TweenNumber } from "../../components/controls";
import { formatMb, formatRate, heat, HEAT_COLOR, useSensors, type AppUse, type Snapshot } from "../../lib/sensors";
import type { StringKey } from "../../lib/i18n";
import { useIcon } from "../useDock";

type T = (k: StringKey, v?: Record<string, string | number>) => string;
type Tab = "cpu" | "gpu" | "ram";

export const STAT_COLOR: Record<Tab, string> = { cpu: "#3b82f6", gpu: "#a855f7", ram: "#22b36b" };

/** The dock's System popover: three live gauges; pick one for its graph and details. */
export function StatsPanel({ t, initial = "cpu" }: { t: T; initial?: Tab }) {
  const snap = useSensors("dock-stats");
  const [tab, setTab] = useState<Tab>(initial);
  const gpu = snap?.gpu ?? null;
  const ghz = snap?.cpuMhz ? snap.cpuMhz / 1000 : null;

  return (
    <div className="flex flex-col gap-2 p-1.5">
      <div className="flex items-center justify-between px-1">
        <p className="text-[13px] font-semibold">{t("stats.title")}</p>
        <button
          type="button"
          onClick={() => void invoke("dock_launch", { target: "taskmgr" }).catch(() => undefined)}
          className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold outline-none transition-colors hover:bg-[var(--ui-hover)] focus-visible:shadow-[0_0_0_2px_var(--ui-accent)]"
          style={{ color: "var(--ui-muted)" }}
        >
          <Activity size={12} aria-hidden />
          {t("stats.taskManager")}
        </button>
      </div>

      <div role="tablist" aria-label={t("stats.title")} className="grid grid-cols-3 justify-items-center">
        <GaugeTab
          tab="cpu"
          on={tab === "cpu"}
          onPick={setTab}
          value={snap?.cpu ?? null}
          label={t("stats.cpuShort")}
          sub={ghz ? `${ghz.toFixed(2)} GHz` : snap?.cpuTemp ? `${Math.round(snap.cpuTemp)}°C` : null}
        />
        <GaugeTab tab="gpu" on={tab === "gpu"} onPick={setTab} value={gpu?.usage ?? null} label={t("stats.gpuShort")} sub={gpu?.temp != null ? `${gpu.temp}°C` : gpu ? "—" : null} />
        <GaugeTab tab="ram" on={tab === "ram"} onPick={setTab} value={snap?.ram ?? null} label={t("stats.ramShort")} sub={snap ? `${snap.ramUsedGb.toFixed(1)} GB` : null} />
      </div>

      <div className="rounded-[14px] p-2.5" style={{ background: "var(--ui-well)" }} role="tabpanel">
        {snap === null ? (
          <div className="flex flex-col gap-2" aria-label={t("loading")}>
            <span className="dock-skeleton h-3.5 w-40" />
            <span className="dock-skeleton h-10 w-full" />
            <span className="dock-skeleton h-3 w-52" />
            <span className="dock-skeleton h-3 w-44" />
          </div>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}>
              {tab === "cpu" && <CpuDetail snap={snap} t={t} />}
              {tab === "gpu" && <GpuDetail snap={snap} t={t} />}
              {tab === "ram" && <RamDetail snap={snap} t={t} />}
            </motion.div>
          </AnimatePresence>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <IoCell icon={<HardDrive size={13} aria-hidden />} label={t("stats.disk")} down={snap?.diskReadBps} up={snap?.diskWriteBps} downLabel={t("stats.read")} upLabel={t("stats.write")} />
        <IoCell icon={<Network size={13} aria-hidden />} label={t("stats.network")} down={snap?.netDownBps} up={snap?.netUpBps} downLabel={t("stats.down")} upLabel={t("stats.up")} />
      </div>
    </div>
  );
}

function GaugeTab({ tab, on, onPick, value, label, sub }: { tab: Tab; on: boolean; onPick: (t: Tab) => void; value: number | null; label: string; sub: string | null }) {
  return (
    <div role="presentation" className="flex flex-col items-center">
      <span role="tab" aria-selected={on} className="contents">
        <Gauge value={value} color={STAT_COLOR[tab]} size={66} stroke={6.5} label={`${label} ${value ?? "—"}%`} selected={on} onClick={() => onPick(tab)}>
          <span className="flex flex-col items-center leading-none">
            <span className="text-[17px] font-semibold tracking-tight">
              <TweenNumber value={value} />
              {value !== null && <span className="text-[10px] font-medium" style={{ color: "var(--ui-muted)" }}>%</span>}
            </span>
            <span className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.08em]" style={{ color: on ? STAT_COLOR[tab] : "var(--ui-muted)" }}>
              {label}
            </span>
          </span>
        </Gauge>
      </span>
      <span className="dock-num -mt-1 h-3.5 text-[10.5px]" style={{ color: "var(--ui-muted)" }}>
        {sub ?? <span className="dock-skeleton inline-block h-2.5 w-10" />}
      </span>
    </div>
  );
}

function Title({ name, value, color }: { name: string; value: string; color: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 pb-1">
      <p className="min-w-0 truncate text-[11.5px] font-semibold" title={name}>
        {name}
      </p>
      <p className="dock-num shrink-0 text-[11px] font-semibold" style={{ color }}>
        {value}
      </p>
    </div>
  );
}

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 pt-2 text-[11px]">
      {items.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between gap-2">
          <dt style={{ color: "var(--ui-muted)" }}>{k}</dt>
          <dd className="dock-num font-semibold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function TempValue({ c }: { c: number | null | undefined }) {
  if (c === null || c === undefined) return <>—</>;
  return <span style={{ color: HEAT_COLOR[heat(c, 75, 88)] }}>{Math.round(c)}°C</span>;
}

function CpuDetail({ snap, t }: { snap: Snapshot; t: T }) {
  return (
    <>
      <Title name={shortCpu(snap.cpuName)} value={t("stats.lastMinute")} color="var(--ui-muted)" />
      <Sparkline data={snap.history.cpu} color={STAT_COLOR.cpu} height={42} />
      <Facts
        items={[
          [t("stats.speed"), snap.cpuMhz ? `${(snap.cpuMhz / 1000).toFixed(2)} GHz` : "—"],
          [t("stats.temp"), <TempValue key="t" c={snap.cpuTemp} />],
          [t("stats.cores"), `${snap.cores}`],
          [t("stats.threads"), `${snap.threads}`],
        ]}
      />
      <TopApps apps={snap.topCpu} title={t("stats.topCpu")} value={(a) => `${a.cpu.toFixed(1)}%`} />
    </>
  );
}

function GpuDetail({ snap, t }: { snap: Snapshot; t: T }) {
  const g = snap.gpu;
  if (!g) return <p className="py-3 text-center text-[11.5px]" style={{ color: "var(--ui-muted)" }}>{t("stats.noGpu")}</p>;
  const vram = g.vramUsedMb !== null && g.vramTotalMb ? g.vramUsedMb / g.vramTotalMb : null;
  return (
    <>
      <Title name={g.name} value={t("stats.lastMinute")} color="var(--ui-muted)" />
      <Sparkline data={snap.history.gpu} color={STAT_COLOR.gpu} height={42} />
      <Facts
        items={[
          [t("stats.temp"), <TempValue key="t" c={g.temp} />],
          [t("stats.speed"), g.clockMhz ? `${g.clockMhz} MHz` : "—"],
          [t("stats.power"), g.powerW !== null ? `${g.powerW.toFixed(0)} W` : "—"],
          [t("stats.vram"), g.vramUsedMb !== null ? formatMb(g.vramUsedMb) : "—"],
        ]}
      />
      {vram !== null && (
        <div className="pt-2">
          <div className="flex justify-between pb-1 text-[10.5px]" style={{ color: "var(--ui-muted)" }}>
            <span>{t("stats.vramUse")}</span>
            <span className="dock-num">
              {formatMb(g.vramUsedMb!)} / {formatMb(g.vramTotalMb!)}
            </span>
          </div>
          <Bar ratio={vram} color={STAT_COLOR.gpu} />
        </div>
      )}
    </>
  );
}

function RamDetail({ snap, t }: { snap: Snapshot; t: T }) {
  return (
    <>
      <Title name={t("stats.memory")} value={`${snap.ramUsedGb.toFixed(1)} / ${snap.ramTotalGb.toFixed(1)} GB`} color={STAT_COLOR.ram} />
      <Sparkline data={snap.history.ram} color={STAT_COLOR.ram} height={42} />
      <div className="pt-2">
        <Bar ratio={snap.ramTotalGb ? snap.ramUsedGb / snap.ramTotalGb : 0} color={STAT_COLOR.ram} />
        <p className="dock-num pt-1 text-[10.5px]" style={{ color: "var(--ui-muted)" }}>
          {t("stats.free", { n: Math.max(0, snap.ramTotalGb - snap.ramUsedGb).toFixed(1) })}
        </p>
      </div>
      <TopApps apps={snap.topMem} title={t("stats.topMem")} value={(a) => formatMb(a.memMb)} />
    </>
  );
}

function Bar({ ratio, color }: { ratio: number; color: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full" style={{ background: "var(--ui-hover)" }}>
      <motion.div className="h-full rounded-full" style={{ background: color }} initial={false} animate={{ width: `${Math.min(100, Math.max(0, ratio * 100))}%` }} transition={{ type: "spring", stiffness: 160, damping: 24 }} />
    </div>
  );
}

function TopApps({ apps, title, value }: { apps: AppUse[]; title: string; value: (a: AppUse) => string }) {
  if (!apps.length) return null;
  return (
    <div className="pt-2.5">
      <p className="pb-1 text-[10.5px] font-semibold" style={{ color: "var(--ui-muted)" }}>
        {title}
      </p>
      <ul className="flex flex-col gap-0.5">
        {apps.map((a) => (
          <AppLine key={a.exe} app={a} value={value(a)} />
        ))}
      </ul>
    </div>
  );
}

function AppLine({ app, value }: { app: AppUse; value: string }) {
  const icon = useIcon(app.exe);
  return (
    <li className="flex items-center gap-2 text-[11.5px]">
      {icon ? <img src={icon} alt="" className="h-4 w-4 shrink-0" draggable={false} /> : <span className="dock-skeleton h-4 w-4 shrink-0" />}
      <span className="min-w-0 flex-1 truncate">{app.name}</span>
      <span className="dock-num shrink-0 font-semibold">{value}</span>
    </li>
  );
}

function IoCell({ icon, label, down, up, downLabel, upLabel }: { icon: ReactNode; label: string; down: number | null | undefined; up: number | null | undefined; downLabel: string; upLabel: string }) {
  return (
    <div className="rounded-[12px] px-2.5 py-2" style={{ background: "var(--ui-well)" }}>
      <p className="flex items-center gap-1.5 pb-1 text-[10.5px] font-semibold" style={{ color: "var(--ui-muted)" }}>
        {icon}
        {label}
      </p>
      <p className="dock-num flex items-center gap-1 text-[11px]" aria-label={`${downLabel} ${formatRate(down)}`}>
        <ArrowDown size={11} style={{ color: "#3b82f6" }} aria-hidden />
        {formatRate(down)}
      </p>
      <p className="dock-num flex items-center gap-1 text-[11px]" aria-label={`${upLabel} ${formatRate(up)}`}>
        <ArrowUp size={11} style={{ color: "#f97316" }} aria-hidden />
        {formatRate(up)}
      </p>
    </div>
  );
}

/** "11th Gen Intel(R) Core(TM) i5-11400H @ 2.70GHz" → "Intel Core i5-11400H". */
export function shortCpu(name: string): string {
  return (
    name
      .replace(/\(R\)|\(TM\)|CPU|Processor|\d+(th|st|nd|rd) Gen/gi, "")
      .replace(/@.*$/, "")
      .replace(/\s+\d+-Core/i, "")
      .replace(/\s+/g, " ")
      .trim() || name
  );
}
