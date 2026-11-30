/**
 * Tiny synthesized sound effects (Web Audio, no files). Soft and short by
 * design: a desktop companion must never be loud. Callers check the
 * "sounds.enabled" setting before playing.
 */

export type Sfx = "done" | "bell" | "levelup" | "boing" | "pop" | "gulp" | "coin";

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(a: AudioContext, freq: number, start: number, dur: number, type: OscillatorType, gain = 0.06, glideTo?: number) {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, a.currentTime + start);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, a.currentTime + start + dur);
  g.gain.setValueAtTime(0, a.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, a.currentTime + start + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + start);
  o.stop(a.currentTime + start + dur + 0.02);
}

const lastPlayed = new Map<Sfx, number>();

export function play(sfx: Sfx) {
  // Never stack the same sound within 250 ms.
  const now = performance.now();
  if (now - (lastPlayed.get(sfx) ?? 0) < 250) return;
  lastPlayed.set(sfx, now);
  const a = audio();
  if (!a) return;
  switch (sfx) {
    case "done":
      tone(a, 784, 0, 0.18, "sine");
      tone(a, 1046.5, 0.12, 0.32, "sine");
      break;
    case "bell":
      tone(a, 1318.5, 0, 0.5, "triangle", 0.045);
      tone(a, 1318.5, 0.28, 0.5, "triangle", 0.03);
      break;
    case "levelup":
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(a, f, i * 0.09, 0.22, "triangle", 0.05));
      break;
    case "boing":
      tone(a, 220, 0, 0.22, "sine", 0.06, 520);
      break;
    case "pop":
      tone(a, 660, 0, 0.07, "sine", 0.04, 990);
      break;
    case "gulp":
      tone(a, 300, 0, 0.12, "sine", 0.05, 180);
      tone(a, 280, 0.16, 0.12, "sine", 0.04, 170);
      break;
    case "coin":
      tone(a, 987.77, 0, 0.08, "square", 0.025);
      tone(a, 1318.5, 0.07, 0.2, "square", 0.025);
      break;
  }
}
