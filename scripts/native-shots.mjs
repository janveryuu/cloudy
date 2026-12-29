// Draws every pet, action and item in Edge and with the native painter, then
// compares them. Usage: node scripts/native-shots.mjs [--no-build] [--size=330]
// Pictures and the report land in dist/bench/shots-out.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withEdge } from "./edge.mjs";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const from = join(root, "dist/bench/shots");
const out = join(root, "dist/bench/shots-out");
const crate = join(root, "crates/cloudy-stage");

const size = process.argv.find((a) => a.startsWith("--size="))?.slice(7);
if (size) process.env.VITE_SHOT_SIZE = size;

if (!process.argv.includes("--no-build")) {
  execFileSync("pnpm", ["exec", "vite", "build", "--config", "vite.native.config.ts", "--mode", "shots", "--logLevel", "warn"], { cwd: join(root, "apps/desktop"), stdio: "inherit", shell: true });
  execFileSync("cargo", ["build", "--release", "--example", "shots", "--quiet"], { cwd: crate, stdio: "inherit" });
}
mkdirSync(join(out, "web"), { recursive: true });

async function web() {
  const css = readdirSync(join(from, "assets")).find((f) => f.endsWith(".css"));
  await withEdge(from, `<!doctype html><link rel="stylesheet" href="/assets/${css}"><script type="module" src="/shots.js"></script>`, async ({ url, open }) => {
    const { run } = await open(url);
    for (let i = 0; i < 50 && !(await run("typeof __ready === 'function'")); i++) await new Promise((r) => setTimeout(r, 100));
    await run("__ready()");
    const { names } = JSON.parse(await run("__shots()"));
    for (let i = 0; i < names.length; i += 20) {
      const urls = await run(`[${names.slice(i, i + 20).map((_, k) => i + k)}].map(__shot)`);
      urls.forEach((u, k) => writeFileSync(join(out, "web", `${names[i + k]}.png`), Buffer.from(u.split(",")[1], "base64")));
    }
    console.log(`${names.length} pictures from Edge`);
  });
}

const native = () =>
  new Promise((ok, no) => {
    spawn(join(crate, "target/release/examples/shots.exe"), [from, join(out, "native")], { stdio: "inherit" }).on("exit", (c) => (c ? no(new Error(`native painter: exit ${c}`)) : ok()));
  });
await Promise.all([web(), native()]);
execFileSync("python", [join(root, "scripts/native-shots.py"), out], { stdio: "inherit" });
