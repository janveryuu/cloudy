import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { readSettings, subscribeSettings } from "./settings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("./agents", () => ({ isTauri: () => true }));

it("shares a single read, preserves changes during startup and ignores repeated notifications", async () => {
  let finish!: (value: Record<string, string>) => void;
  vi.mocked(invoke).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  vi.mocked(listen).mockResolvedValue(() => undefined);
  const a = vi.fn();
  const b = vi.fn();
  const off = subscribeSettings(a);
  const offB = subscribeSettings(b);
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  expect(listen).toHaveBeenCalledTimes(1);
  const changed = vi.mocked(listen).mock.calls[0]![1];
  const event = { id: 1, event: "settings://changed", payload: { key: "perf.mode", value: "saver" } };
  changed(event);
  finish({ "perf.mode": "smooth", lang: "fil" });
  await vi.waitFor(() => expect(readSettings().loaded).toBe(true));
  expect(readSettings().values["perf.mode"]).toBe("saver");
  expect(readSettings().values.lang).toBe("fil");
  const count = a.mock.calls.length;
  changed(event);
  expect(a).toHaveBeenCalledTimes(count);
  off();
  changed({ ...event, payload: { ...event.payload, value: "auto" } });
  expect(a).toHaveBeenCalledTimes(count);
  expect(b).toHaveBeenCalledTimes(count + 1);
  offB();
});
