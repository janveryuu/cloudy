import { describe, expect, it } from "vitest";
import { PetScene } from "../PetScene";
import { PetEngine } from "../engine";
import { CATALOG } from "../Accessories";
import { paintScene, parseTransform, withAlpha } from "./painter";

/** A 2D context that records calls and rejects anything but finite numbers. */
function recorder() {
  const calls: string[] = [];
  let depth = 0;
  const gradient = { addColorStop: () => undefined };
  const ctx = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        for (const a of args) if (typeof a === "number" && !Number.isFinite(a)) throw new Error(`${key}(${args.join()})`);
        if (key === "save") depth++;
        if (key === "restore") depth--;
        calls.push(key);
        return key.startsWith("create") ? gradient : undefined;
      };
    },
    set(target, key: string, v) {
      target[key] = v;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, depth: () => depth };
}

class FakePath {
  rect() {}
  roundRect() {}
  ellipse() {}
  moveTo() {}
  lineTo() {}
  addPath() {}
}
class FakeImage {
  complete = true;
  naturalWidth = 8; naturalHeight = 8;
  src = "";
}
Object.assign(globalThis, { Path2D: FakePath, Image: FakeImage });

describe("painter", () => {
  it("reads SVG transforms", () => {
    expect(parseTransform("translate(1 -2) rotate(30, 4 5) scale(2)")).toEqual([
      ["translate", [1, -2]],
      ["rotate", [30, 4, 5]],
      ["scale", [2]],
    ]);
  });

  it("adds opacity to hex colours", () => {
    expect(withAlpha("#ff8000", 0.5)).toBe("rgba(255,128,0,0.5)");
    expect(withAlpha("#fff", 1)).toBe("#fff");
  });

  const statuses = ["idle", "thinking", "reading", "searching", "running", "writing", "delegating", "compacting", "needs-you", "done", "error"] as const;
  it.each(statuses)("paints %s with every item, leaving the canvas state balanced", (status) => {
    const engine = new PetEngine();
    engine.setAgent(status, "high");
    let pose = engine.tick(0);
    for (let i = 0; i < 60; i++) pose = engine.tick(1 / 30);
    for (const item of CATALOG.items) {
      const { ctx, calls, depth } = recorder();
      paintScene(ctx, PetScene({ pose, uid: "t", prev: null, equipped: [item.id] }), { t: pose.time, scale: 4, reducedMotion: false });
      expect(depth()).toBe(0);
      expect(calls).toContain("drawImage");
    }
  });
});
