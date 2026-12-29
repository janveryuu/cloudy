import { BUDGETS } from "@cloudy/pet-rig";

export type PerfMode = "auto" | "smooth" | "saver";

export function chooseBudget(mode: PerfMode, battery: boolean, cores: number, memoryGiB: number) {
  if (mode === "smooth") return BUDGETS.smooth;
  if (mode === "saver" || battery || cores <= 4 || memoryGiB <= 4) return BUDGETS.saver;
  return BUDGETS.auto;
}

/** Keep motion responsive, then back off when several captures are identical. */
export function glassDelay(unchanged: number, smooth = false) {
  if (unchanged >= 4) return 500;
  if (unchanged >= 2) return 300;
  return smooth ? 100 : 200;
}
