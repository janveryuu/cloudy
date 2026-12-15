import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./agents";
import { friendly } from "./errors";

export interface WifiNetwork {
  ssid: string;
  signal: number;
  secure: boolean;
  known: boolean;
  connected: boolean;
  profile: string;
}

export interface WifiState {
  available: boolean;
  on: boolean;
  connected: WifiNetwork | null;
  networks: WifiNetwork[];
  namesHidden: boolean;
  wired: boolean;
}

export interface Radios {
  wifi: boolean | null;
  bluetooth: boolean | null;
}

/** Signal bars 0..4 from a 0..100 quality, like the Windows tray. */
export function bars(signal: number): number {
  if (signal <= 0) return 0;
  if (signal <= 25) return 1;
  if (signal <= 50) return 2;
  if (signal <= 75) return 3;
  return 4;
}

/**
 * Wi-Fi state while mounted: refreshed every `everyMs`, with a scan on open so
 * the list is fresh a few seconds later.
 */
export function useWifi(everyMs = 4000, active = true) {
  const [state, setState] = useState<WifiState | null>(null);
  const [radios, setRadios] = useState<Radios | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const refresh = useCallback((scan = false) => {
    if (!isTauri()) return;
    void invoke<WifiState>("net_wifi", { scan })
      .then((s) => alive.current && setState(s))
      .catch(() => undefined);
    void invoke<Radios>("dock_radios")
      .then((r) => alive.current && setRadios(r))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    alive.current = true;
    if (!active) return;
    refresh(true);
    const id = window.setInterval(() => refresh(false), everyMs);
    return () => {
      alive.current = false;
      window.clearInterval(id);
    };
  }, [refresh, everyMs, active]);

  const connect = useCallback(async (n: WifiNetwork) => {
    setBusy(n.ssid);
    setError(null);
    try {
      setState(await invoke<WifiState>("net_wifi_connect", { profile: n.profile || n.ssid }));
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(null);
    }
  }, []);

  const disconnect = useCallback(async () => {
    setBusy("disconnect");
    setError(null);
    try {
      setState(await invoke<WifiState>("net_wifi_disconnect"));
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(null);
    }
  }, []);

  const setRadio = useCallback(
    async (kind: "wifi" | "bluetooth", on: boolean) => {
      setBusy(kind);
      setError(null);
      // Optimistic: the tile flips at once.
      setRadios((r) => (r ? { ...r, [kind]: on } : r));
      try {
        setRadios(await invoke<Radios>("dock_radio_set", { kind, on }));
        window.setTimeout(() => refresh(true), 1200);
      } catch (e) {
        setError(friendly(e));
        refresh(false);
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  return { state, radios, busy, error, refresh, connect, disconnect, setRadio };
}

export const openSettings = (uri: string) => void invoke("dock_launch", { target: uri }).catch(() => undefined);
