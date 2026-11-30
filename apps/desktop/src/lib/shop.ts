import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./agents";

export interface ShopState {
  owned: string[];
  equipped: string[];
}

const EMPTY: ShopState = { owned: [], equipped: [] };

/** Owned and equipped accessories, kept in sync across windows. */
export function useShop(): ShopState {
  const [state, setState] = useState<ShopState>(EMPTY);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    invoke<ShopState>("shop_state")
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    const un = listen<ShopState>("shop://state", ({ payload }) => setState(payload));
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, []);
  return state;
}
