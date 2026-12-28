import { describe, expect, it } from "vitest";
import { BUDGETS, PetEngine } from "@cloudy/pet-rig";
import { chooseBudget, glassDelay } from "./budget";

describe("desktop load shedding", () => {
  it("respects explicit choices and backs off on battery or small machines", () => {
    expect(chooseBudget("smooth", true, 2, 2)).toBe(BUDGETS.smooth);
    expect(chooseBudget("saver", false, 16, 16)).toBe(BUDGETS.saver);
    expect(chooseBudget("auto", false, 4, 16)).toBe(BUDGETS.saver);
    expect(chooseBudget("auto", false, 12, 4)).toBe(BUDGETS.saver);
    expect(chooseBudget("auto", true, 12, 16)).toBe(BUDGETS.saver);
    expect(chooseBudget("auto", false, 12, 16)).toBe(BUDGETS.auto);
    expect(BUDGETS.auto.calmMs).toBeGreaterThan(BUDGETS.smooth.calmMs);
    expect(BUDGETS.auto.activeMs).toBe(BUDGETS.smooth.activeMs);
  });

  it("uses fewer captures on static backgrounds", () => {
    expect(glassDelay(8)).toBeGreaterThan(glassDelay(0));
  });

  it("wakes sleeping pet frames for input and unsubscribes on unmount", () => {
    const pet = new PetEngine();
    let wakes = 0;
    const off = pet.onInput(() => wakes++);
    pet.key();
    expect(wakes).toBe(1);
    expect(pet.takeUrgent()).toBe(true);
    off();
    pet.key();
    expect(wakes).toBe(1);
  });
});
