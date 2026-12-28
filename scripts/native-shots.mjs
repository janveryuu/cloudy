// Draws every pet, action and item in Edge and with the native painter, then
// compares them. Usage: node scripts/native-shots.mjs [--no-build] [--size=330]
// Pictures and the report land in dist/bench/shots-out.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
  const page = `<!doctype html><link rel="stylesheet" href="/assets/${css}"><script type="module" src="/shots.js"></script>`;
  const types = { ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".woff2": "font/woff2" };
  const server = createServer((q, r) => {
    const path = new URL(q.url, "http://x").pathname;
    if (path === "/") return r.writeHead(200, { "content-type": "text/html" }).end(page);
    try {
      const file = readFileSync(join(from, path));
      r.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" }).end(file);
    } catch {
      r.writeHead(404).end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const profile = mkdtempSync(join(tmpdir(), "cloudy-shots-"));
  const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--force-device-scale-factor=1", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  try {
    const port = await new Promise((ok, no) => {
      let log = "";
      edge.stderr.on("data", (d) => {
        log += d;
        const m = /ws:\/\/[^:]+:(\d+)\//.exec(log);
        if (m) ok(m[1]);
      });
      setTimeout(() => no(new Error("Edge did not start")), 15000).unref();
    });
    const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?http://127.0.0.1:${server.address().port}/`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const waiting = new Map();
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      waiting.get(m.id)?.(m);
    };
    const run = (expression) =>
      new Promise((ok, no) => {
        const n = ++id;
        waiting.set(n, (m) => (m.result?.exceptionDetails ? no(new Error(m.result.exceptionDetails.exception?.description ?? "failed")) : ok(m.result?.result?.value)));
        ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
      });
    for (let i = 0; i < 50 && !(await run("typeof __ready === 'function'")); i++) await new Promise((r) => setTimeout(r, 100));
    await run("__ready()");
    const { names } = JSON.parse(await run("__shots()"));
    for (let i = 0; i < names.length; i += 20) {
      const urls = await run(`[${names.slice(i, i + 20).map((_, k) => i + k)}].map(__shot)`);
      urls.forEach((u, k) => writeFileSync(join(out, "web", `${names[i + k]}.png`), Buffer.from(u.split(",")[1], "base64")));
    }
    console.log(`${names.length} pictures from Edge`);
    ws.close();
  } finally {
    edge.kill();
    server.close();
    await new Promise((r) => setTimeout(r, 500));
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Edge may still hold a file for a moment; the temp folder gets cleaned anyway.
    }
  }
}

const native = () =>
  new Promise((ok, no) => {
    spawn(join(crate, "target/release/examples/shots.exe"), [from, join(out, "native")], { stdio: "inherit" }).on("exit", (c) => (c ? no(new Error(`native painter: exit ${c}`)) : ok()));
  });
await Promise.all([web(), native()]);
execFileSync("python", [join(root, "scripts/native-shots.py"), out], { stdio: "inherit" });
