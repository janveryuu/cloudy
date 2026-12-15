import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bluetooth, Cable, Check, Loader2, Lock, MapPin, RefreshCw, Settings2, Wifi, WifiOff } from "lucide-react";
import { SignalBars, Tile } from "../../components/controls";
import { bars, openSettings, useWifi, type WifiNetwork } from "../../lib/net";
import type { StringKey } from "../../lib/i18n";

type T = (k: StringKey, v?: Record<string, string | number>) => string;

/** Wi-Fi status line for a tile. */
export function wifiStatus(t: T, w: ReturnType<typeof useWifi>): string {
  const { state, radios } = w;
  if (!state || !radios) return t("loading");
  if (!state.available || radios.wifi === null) return state.wired ? t("net.wired") : t("quick.unavailable");
  if (!radios.wifi) return t("net.off");
  if (state.connected) return state.connected.ssid || t("net.connected");
  return state.wired ? t("net.wired") : t("net.notConnected");
}

/**
 * Wi-Fi and Bluetooth tiles with an inline list of nearby networks. Used at
 * the top of the dock's tray popover; the island's Quick Controls reuse it.
 */
export function NetworkSection({ t, startOpen = false }: { t: T; startOpen?: boolean }) {
  const w = useWifi();
  const { state, radios, busy, error, refresh, connect, disconnect, setRadio } = w;
  const [open, setOpen] = useState(startOpen);
  const wifiOn = !!radios?.wifi;
  const networks = state?.networks ?? [];

  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-2 gap-1.5">
        <Tile
          icon={wifiOn ? <Wifi size={15} aria-hidden /> : <WifiOff size={15} aria-hidden />}
          title={t("quick.wifi")}
          status={wifiStatus(t, w)}
          on={wifiOn}
          busy={busy === "wifi" || radios === null}
          disabled={radios !== null && radios.wifi === null}
          onToggle={() => void setRadio("wifi", !wifiOn)}
          onMore={() => {
            setOpen((o) => !o);
            refresh(true);
          }}
          moreLabel={t("net.showNetworks")}
        />
        <Tile
          icon={<Bluetooth size={15} aria-hidden />}
          title={t("quick.bluetooth")}
          status={radios === null ? t("loading") : radios.bluetooth === null ? t("quick.unavailable") : radios.bluetooth ? t("net.on") : t("net.off")}
          on={!!radios?.bluetooth}
          busy={busy === "bluetooth" || radios === null}
          disabled={radios !== null && radios.bluetooth === null}
          onToggle={() => void setRadio("bluetooth", !radios?.bluetooth)}
          onMore={() => openSettings("ms-settings:bluetooth")}
          moreLabel={t("net.bluetoothSettings")}
        />
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 38 }}
            className="overflow-hidden"
          >
            <div className="rounded-[14px] p-1" style={{ background: "var(--ui-well)" }}>
              <div className="flex items-center justify-between px-1.5 pb-0.5 pt-0.5">
                <p className="text-[11px] font-semibold" style={{ color: "var(--ui-muted)" }}>
                  {t("net.networks")}
                </p>
                <button type="button" onClick={() => refresh(true)} aria-label={t("net.refresh")} className="dock-icon-btn h-6! w-6!">
                  <RefreshCw size={12} aria-hidden />
                </button>
              </div>
              {!wifiOn ? (
                <p className="px-1.5 py-2 text-[11.5px]" style={{ color: "var(--ui-muted)" }}>
                  {t("net.turnOnHint")}
                </p>
              ) : state?.namesHidden ? (
                <div className="px-1.5 py-2">
                  <p className="text-[11.5px] leading-snug" style={{ color: "var(--ui-muted)" }}>
                    {t("net.namesHidden")}
                  </p>
                  <button type="button" onClick={() => openSettings("ms-settings:privacy-location")} className="dock-menu-item mt-1">
                    <MapPin size={13} aria-hidden />
                    <span className="flex-1">{t("net.locationSettings")}</span>
                  </button>
                </div>
              ) : state === null ? (
                <div className="flex flex-col gap-1.5 p-1.5">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className="dock-skeleton h-5 w-full" />
                  ))}
                </div>
              ) : networks.length === 0 ? (
                <p className="px-1.5 py-2 text-[11.5px]" style={{ color: "var(--ui-muted)" }}>
                  {t("net.searching")}
                </p>
              ) : (
                <ul className="flex max-h-[220px] flex-col overflow-y-auto" role="list">
                  {networks.map((n) => (
                    <NetworkRow key={n.ssid} n={n} t={t} busy={busy === n.ssid || (n.connected && busy === "disconnect")} onPick={() => (n.connected ? void disconnect() : n.known ? void connect(n) : openSettings("ms-settings:network-wifi"))} />
                  ))}
                </ul>
              )}
              {state?.wired && (
                <p className="flex items-center gap-1.5 px-1.5 pb-1 pt-1 text-[11px]" style={{ color: "var(--ui-muted)" }}>
                  <Cable size={12} aria-hidden />
                  {t("net.wired")}
                </p>
              )}
              {error && (
                <p role="alert" className="px-1.5 pb-1 text-[11.5px]" style={{ color: "#e5484d" }}>
                  {error}
                </p>
              )}
              <button type="button" className="dock-menu-item" onClick={() => openSettings("ms-settings:network-wifi")}>
                <Settings2 size={13} aria-hidden />
                <span className="flex-1">{t("net.settings")}</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function NetworkRow({ n, t, busy, onPick }: { n: WifiNetwork; t: T; busy: boolean; onPick: () => void }) {
  const hint = n.connected ? t("net.disconnect") : n.known ? t("net.join") : t("net.joinNew");
  return (
    <li>
      <button type="button" onClick={onPick} title={hint} aria-label={`${n.ssid}. ${n.connected ? t("net.connected") : ""} ${hint}`} className="dock-row group h-[34px]! gap-2">
        <span className="relative shrink-0" style={{ color: n.connected ? "var(--ui-accent)" : "var(--ui-text)" }}>
          <SignalBars level={bars(n.signal)} size={13} />
        </span>
        <span className="min-w-0 flex-1 text-start">
          <span className="block truncate text-[12.5px] font-medium leading-4">{n.ssid}</span>
          {(n.connected || n.known) && (
            <span className="block text-[10.5px] leading-3" style={{ color: "var(--ui-muted)" }}>
              {n.connected ? t("net.connected") : t("net.saved")}
            </span>
          )}
        </span>
        {n.secure && <Lock size={11} className="shrink-0" style={{ color: "var(--ui-muted)" }} aria-hidden />}
        {busy ? <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden /> : n.connected ? <Check size={13} strokeWidth={2.6} className="shrink-0" style={{ color: "var(--ui-accent)" }} aria-hidden /> : null}
      </button>
    </li>
  );
}
