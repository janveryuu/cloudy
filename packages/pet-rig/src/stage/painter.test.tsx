import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { PetScene } from "../PetScene";
import { PetEngine } from "../engine";
import { CATALOG } from "../Accessories";
import { paintScene, parseTransform, withAlpha } from "./painter";
import { fakeCanvas, recorder } from "./recorder";

fakeCanvas();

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

  it("draws the friend and the aura for real, and holds them still when motion is reduced", () => {
    const engine = new PetEngine();
    engine.setFriend({ id: "kitten", home: -18, reach: 11, half: 5 });
    const frame = (reduced: boolean) => {
      const pose = { ...engine.tick(1 / 30), reducedMotion: reduced };
      const { ctx, log } = recorder();
      for (const front of [false, true]) paintScene(ctx, (PetScene({ pose, uid: "t", prev: null, equipped: ["kitten", "aura_ember"] }).props as { children: ({ props?: { front?: boolean; id?: string } } | null)[] }).children.filter((c) => c?.props?.id && (c.props.front ?? front) === front) as ReactNode, { t: pose.time, scale: 4, reducedMotion: reduced });
      return log.join();
    };
    expect(frame(false)).not.toBe(frame(false));
    expect(frame(true)).toBe(frame(true));
  });
});
