// The resting island in every state of island-shots.json: the page in Edge
// next to the native one, fed the same events. Build both first (pnpm build in
// apps/desktop). Usage: node scripts/island-shots.mjs [--still] [name...]
// --still: as with animations turned off in Windows.
// Pictures and the report land in dist/bench/island-shots.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withEdge } from "./edge.mjs";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const from = join(root, "apps/desktop/dist");
const out = join(root, "dist/bench/island-shots");
const crate = join(root, "crates/cloudy-stage");
const still = process.argv.includes("--still");
const only = process.argv.slice(2).filter((a) => a !== "--still");

const art = `data:image/png;base64,${readFileSync(join(from, "apple-touch-icon.png")).toString("base64")}`;
const all = JSON.parse(readFileSync(join(root, "scripts/island-shots.json"), "utf8").replaceAll('"@art"', JSON.stringify(art)));
const shots = all.shots
  .filter((s) => !only.length || only.includes(s.name))
  .map((s) => ({
    ...s,
    answers: {
      ...all.answers,
      machine: { battery: false, cores: 8, memory: 16, reducedMotion: still, dark: true, clock: "h:mm tt", locale: "en-US", usZone: false },
      island_mode: s.floating ? "floating" : "notch",
      ...s.answers,
      settings_get: { ...all.answers.settings_get, ...s.settings },
    },
  }));
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "web"), { recursive: true });
writeFileSync(join(out, "script.json"), JSON.stringify({ shots }));

/** Stands in for the desktop core inside the page. */
function core(answers, floating) {
  // The pages share one storage: answer for each.
  const get = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) {
    return key === "cloudy.island.mode" ? (floating ? "floating" : "notch") : get.call(this, key);
  };
  const heard = {};
  const kept = new Map();
  let id = 0;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "island" }, currentWebview: { windowLabel: "island", label: "island" } },
    transformCallback: (f) => (kept.set(++id, f), id),
    unregisterCallback: (i) => kept.delete(i),
    convertFileSrc: (p) => p,
    invoke: async (cmd, args) => {
      if (cmd === "plugin:event|listen") return (heard[args.event] ??= []).push(args.handler);
      if (cmd === "diagnostics_log") console.error(args.message);
      return answers[cmd] ?? null;
    },
  };
  window.__emit = (event, payload) => {
    const now = JSON.parse(JSON.stringify(payload).replace(/"@in:(-?\d+)"/g, (_, n) => Date.now() + Number(n)));
    (heard[event] ?? []).forEach((h) => kept.get(h)?.({ event, id: h, payload: now }));
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function shoot(open, url, shot) {
  const { send, run, close } = await open("about:blank");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 680, height: 520, deviceScaleFactor: 1.5, mobile: false });
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: still ? "reduce" : "no-preference" }, { name: "prefers-color-scheme", value: "dark" }] });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${core})(${JSON.stringify(shot.answers)}, ${!!shot.floating})` });
  await send("Page.navigate", { url: `${url}index.html?window=island` });
  for (let i = 0; i < 100 && !(await run("!!document.querySelector('[role=region]')")); i++) await wait(50);
  await wait(400);
  for (const [event, payload] of shot.events) {
    await run(`__emit(${JSON.stringify(event)}, ${JSON.stringify(payload)})`);
    await wait(60);
  }
  await wait(shot.after ?? 1800);
  const { data } = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 680, height: 200, scale: 1 } });
  writeFileSync(join(out, "web", `${shot.name}.png`), Buffer.from(data, "base64"));
  await close();
}

execFileSync("cargo", ["build", "--release", "--example", "island", "--quiet"], { cwd: crate, stdio: "inherit" });
await withEdge(from, null, async ({ url, open }) => {
  const queue = [...shots];
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let s; (s = queue.shift()); ) await shoot(open, url, s);
  }));
});
await new Promise((ok, no) => spawn(join(crate, "target/release/examples/island.exe"), [from, join(out, "script.json"), join(out, "native")], { stdio: "inherit" }).on("exit", (c) => (c ? no(new Error(`native island: exit ${c}`)) : ok())));
execFileSync("python", [join(root, "scripts/native-shots.py"), out], { stdio: "inherit" });
