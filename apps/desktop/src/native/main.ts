import "./install";
import { host, tidyStrings } from "./canvas";
import { dispatch } from "./core";
import { DockStage } from "./dock";
import { IslandStage } from "./island";
import { PetStage } from "./pet";
import { runTimers } from "./timers";

/** Everything Cloudy draws while no browser is open. Built by vite.native.config.ts. */

const pet = new PetStage();
const island = new IslandStage();
const docks = new DockStage();

Object.assign(globalThis, {
  __event: dispatch,
  /** Runs what is due. Milliseconds until the next call, or -1 to wait for an event. */
  __frame: () => {
    const timers = runTimers();
    tidyStrings();
    const waits = [timers, pet.frame(host().now()), island.frame(host().now()), docks.frame(host().now())].filter((w) => w >= 0);
    return waits.length ? Math.min(...waits) : -1;
  },
});
