import { installCanvas } from "./canvas";
import { installTimers } from "./timers";

// Imported first, so the scenes find these when they load. In a real browser
// (picture comparisons only) the real ones stay.
if ("__host" in globalThis) {
  installCanvas();
  installTimers();
}
