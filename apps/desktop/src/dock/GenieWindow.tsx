import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { isTauri } from "../lib/agents";
import { genieFrame, genieRows, toDockFrame } from "./genie";
import { useSettings } from "../lib/settings";
import { sideId, sideOf } from "./orient";

interface PlayEvent {
  seq: number;
  restore: boolean;
  width: number;
  height: number;
  from: [number, number, number, number];
  to: [number, number, number, number];
  /** Title-bar minimise: paint in place, then wait for `genie://go`. */
  hold: boolean;
}

const MIN_MS = 520;
const RESTORE_MS = 460;
const ROWS = 96;

const VERT = `#version 300 es
in vec2 aUV;
uniform vec4 uFrom;
uniform vec4 uTo;
uniform vec2 uRes;
uniform float uP;
uniform float uSide;
out vec2 vUV;
${genieRows}
${genieFrame}
void main() {
  // uFrom/uTo arrive in the dock's frame (see toDockFrame); turn the result back.
  vec2 xy = fromDockFrame(uSide, genieVertex(aUV, uFrom, uTo, uP));
  gl_Position = vec4(xy.x / uRes.x * 2.0 - 1.0, 1.0 - xy.y / uRes.y * 2.0, 0.0, 1.0);
  vUV = frameUV(uSide, aUV);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uTex;
uniform vec2 uTexSize;
uniform float uRadius;
uniform float uP;
out vec4 o;
void main() {
  // Frames arrive as BGRA.
  vec3 c = texture(uTex, vUV).bgr;
  // Windows 11 rounds window corners; match it so the hand-off is seamless.
  vec2 px = vUV * uTexSize;
  vec2 q = abs(px - uTexSize * 0.5) - uTexSize * 0.5 + vec2(uRadius);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
  float a = clamp(0.5 - d / max(fwidth(d), 0.0001), 0.0, 1.0);
  a *= 1.0 - smoothstep(0.88, 1.0, uP) * 0.6;
  o = vec4(c * a, a);
}`;

/**
 * Full-screen, click-through overlay that plays the genie effect for a
 * window minimised to (or restored from) the dock.
 */
export function GenieWindow() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [settings] = useSettings();
  const side = sideId(sideOf(settings["dock.position"]));
  const sideRef = useRef(side);
  useEffect(() => {
    sideRef.current = side;
  }, [side]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !isTauri()) return;
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) return;
    const prog = link(gl, VERT, FRAG);
    if (!prog) return;
    gl.useProgram(prog);

    // Two vertices per row: a strip the shader bends into the genie shape.
    const uv = new Float32Array((ROWS + 1) * 4);
    for (let r = 0; r <= ROWS; r++) {
      const v = r / ROWS;
      uv.set([0, v, 1, v], r * 4);
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "aUV");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let raf = 0;
    let playing = 0;
    /** Resolves a held animation: true = go, false = cancelled. */
    const held = new Map<number, (go: boolean) => void>();
    const early = new Set<number>();

    const size = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const draw = (ev: PlayEvent, p: number) => {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const side = sideRef.current;
      gl.uniform4f(u("uFrom"), ...toDockFrame(side, ev.from));
      gl.uniform4f(u("uTo"), ...toDockFrame(side, ev.to));
      gl.uniform1f(u("uSide"), side);
      gl.uniform2f(u("uRes"), canvas.clientWidth, canvas.clientHeight);
      gl.uniform1f(u("uP"), p);
      gl.uniform2f(u("uTexSize"), ev.width, ev.height);
      gl.uniform1f(u("uRadius"), Math.max(4, (8 * ev.width) / Math.max(1, ev.from[2])));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, (ROWS + 1) * 2);
    };

    const clear = () => {
      // Release the monitor-sized drawing buffer and snapshot between plays.
      canvas.width = canvas.height = 1;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    };

    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

    const play = async (ev: PlayEvent) => {
      playing = ev.seq;
      cancelAnimationFrame(raf);
      size();
      let buf: ArrayBuffer;
      try {
        buf = await invoke<ArrayBuffer>("genie_frame", { seq: ev.seq });
      } catch {
        void invoke("genie_done", { seq: ev.seq });
        return;
      }
      if (playing !== ev.seq) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ev.width, ev.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(buf));
      const start = ev.restore ? 1 : 0;
      draw(ev, start);
      // Two frames: the first is on screen before the real window disappears.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (playing !== ev.seq) return;
      if (ev.hold) {
        // The real window is still there under this exact image; wait until it minimises.
        const go = early.delete(ev.seq) || (await new Promise<boolean>((r) => {
          held.set(ev.seq, r);
          void invoke("genie_ready", { seq: ev.seq });
        }));
        if (!go || playing !== ev.seq) {
          if (playing === ev.seq) clear();
          return;
        }
      } else {
        void invoke("genie_ready", { seq: ev.seq });
      }
      const dur = ev.restore ? RESTORE_MS : MIN_MS;
      const t0 = performance.now();
      const frame = (now: number) => {
        if (playing !== ev.seq) return;
        const t = Math.min(1, (now - t0) / dur);
        const k = ease(t);
        draw(ev, ev.restore ? 1 - k : k);
        if (t < 1) {
          raf = requestAnimationFrame(frame);
        } else {
          if (!ev.restore) clear();
          void invoke("genie_done", { seq: ev.seq }).finally(() => {
            // Restore keeps the last frame until the real window covers it.
            window.setTimeout(() => { if (playing === ev.seq) clear(); }, ev.restore ? 120 : 0);
          });
        }
      };
      raf = requestAnimationFrame(frame);
    };

    const settle = (seq: number, go: boolean) => {
      const r = held.get(seq);
      held.delete(seq);
      if (r) r(go);
      else if (go) early.add(seq);
      if (!go && playing === seq) {
        playing = 0;
        clear();
      }
    };
    const win = getCurrentWebviewWindow();
    const uns = [
      win.listen<PlayEvent>("genie://play", ({ payload }) => void play(payload)),
      win.listen<number>("genie://go", ({ payload }) => settle(payload, true)),
      win.listen<number>("genie://cancel", ({ payload }) => settle(payload, false)),
    ];
    return () => {
      cancelAnimationFrame(raf);
      for (const un of uns) void un.then((f) => f());
    };
  }, []);

  return <canvas ref={canvasRef} className="block h-full w-full" aria-hidden />;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram | null {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const v = mk(gl.VERTEX_SHADER, vs);
  const f = mk(gl.FRAGMENT_SHADER, fs);
  const p = gl.createProgram();
  if (!v || !f || !p) return null;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
}
