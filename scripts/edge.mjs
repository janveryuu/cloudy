// Opens a folder of built files in a hidden Edge and hands over a way to drive it.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

/** `index`: the page at "/", if it isn't a file. `work({ url, open, run, send })`. */
export async function withEdge(folder, index, work) {
  const server = createServer((q, r) => {
    const path = new URL(q.url, "http://x").pathname;
    if (path === "/" && index) return r.writeHead(200, { "content-type": "text/html" }).end(index);
    try {
      const file = readFileSync(join(folder, path));
      r.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(file);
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
    const url = `http://127.0.0.1:${server.address().port}/`;
    const browser = await connect((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl);
    /** A page of its own: `send` speaks the DevTools protocol, `run` evaluates and awaits. */
    const open = async (address) => {
      // In its own window: Edge holds back the animations of tabs in the background.
      const { targetId } = await browser.send("Target.createTarget", { url: address, newWindow: true });
      const page = await connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
      return { ...page, close: () => browser.send("Target.closeTarget", { targetId }) };
    };
    return await work({ url, open });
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

async function connect(address) {
  const ws = new WebSocket(address);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method, params = {}) =>
    new Promise((ok, no) => {
      waiting.set(++id, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  const run = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "failed");
    return r.result?.value;
  };
  return { send, run };
}
