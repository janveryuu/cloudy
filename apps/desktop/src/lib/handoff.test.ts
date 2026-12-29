import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { exportLegacyData, importLegacyData } from "./handoff";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => undefined) }));

const data = new Map<string, string>();
beforeEach(() => {
  data.clear();
  vi.mocked(invoke).mockReset();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  vi.stubGlobal("location", { reload: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

it("exports the legacy position without reviving previously transferred island entries", async () => {
  data.set("cloudy.pet.position.v2", '{"x":40,"y":50}');
  data.set("cloudy.handoff.sent", "1");
  data.set("cloudy.island.shelf", "old");
  data.set("unrelated", "private");
  await exportLegacyData();
  expect(invoke).toHaveBeenCalledWith("storage_handoff_put", { entries: [["cloudy.pet.position.v2", '{"x":40,"y":50}']] });
});

it("keeps the newer island values and reloads once for missing preferences", async () => {
  data.set("cloudy.island.mode", "floating");
  vi.mocked(invoke).mockResolvedValueOnce("[]").mockResolvedValueOnce("notch").mockResolvedValueOnce(null);
  await importLegacyData("island");
  await vi.waitFor(() => expect(location.reload).toHaveBeenCalledTimes(1));
  expect(data.get("cloudy.island.mode")).toBe("floating");
  expect(data.get("cloudy.island.shelf")).toBe("[]");
});
