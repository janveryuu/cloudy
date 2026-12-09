/**
 * WebGL2 renderer for the dock's body.
 *
 * The bar is a signed-distance shape: a pill, smoothly merged with a short,
 * wide ellipse that rises out of the top edge wherever the cursor is (the
 * "liquid bulge"). One shader draws every theme:
 *
 * - matte: flat fill, very fine grain, soft top light, 1px rim highlight
 *   that follows the bulge;
 * - glass: the desktop wallpaper (the window can't see behind itself, so the
 *   wallpaper is supplied as a texture and mapped to screen space) refracted
 *   through a curved rim, with chromatic edge split, slight frost, specular
 *   rim light and stronger lensing inside the bulge.
 *
 * It only draws when asked; nothing runs while the dock is still.
 */

export interface ShapeState {
  /** Bar rectangle, CSS px relative to the window. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  radius: number;
  /** Bulge centre x (CSS px), amount 0..1, half-width and lift (CSS px). */
  bumpX: number;
  bumpAmt: number;
  bumpHalfW: number;
  bumpLift: number;
  fill: [number, number, number];
  /** 0 = matte, 1 = glass (fractions while cross-fading). */
  glass: number;
  highlight: number;
  shadow: number;
}

export interface WallMapping {
  /** uv = cssPos * a + b */
  a: [number, number];
  b: [number, number];
  tile: boolean;
  bg: [number, number, number];
}

const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uDpr;
uniform vec4 uRect;
uniform float uRadius;
uniform vec4 uBump;
uniform vec3 uFill;
uniform float uGlass;
uniform float uHighlight;
uniform float uShadow;
uniform sampler2D uWall;
uniform float uHasWall;
uniform vec2 uWallA;
uniform vec2 uWallB;
uniform float uTile;
uniform vec3 uBg;
// Dock on a side edge: the shape is drawn in a turned frame (see orient.ts),
// but the wallpaper/backdrop is mapped in real window space.
uniform float uSide;
uniform float uLh;
out vec4 o;

float sdBox(vec2 p, vec2 c, vec2 h, float r) {
  vec2 q = abs(p - c) - h + vec2(r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
float sdEll(vec2 p, vec2 c, vec2 ab) {
  vec2 q = (p - c) / ab;
  return (length(q) - 1.0) * min(ab.x, ab.y);
}
float sdf(vec2 p) {
  vec2 c = (uRect.xy + uRect.zw) * 0.5;
  vec2 h = (uRect.zw - uRect.xy) * 0.5;
  float d = sdBox(p, c, h, uRadius);
  if (uBump.y > 0.001) {
    float lift = uBump.w * uBump.y;
    vec2 ab = vec2(uBump.z, 16.0);
    vec2 ec = vec2(uBump.x, uRect.y + ab.y - lift);
    d = smin(d, sdEll(p, ec, ab), 22.0 * uBump.y + 0.001);
  }
  return d;
}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
vec3 wall(vec2 p, float bias) {
  vec2 w = uSide > 1.5 ? vec2(p.y, p.x) : uSide > 0.5 ? vec2(uLh - p.y, p.x) : p;
  vec2 uv = w * uWallA + uWallB;
  if (uTile > 0.5) uv = fract(uv);
  bool outside = uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0;
  vec3 col = texture(uWall, uv, bias).rgb;
  return (uHasWall < 0.5 || outside) ? uBg : col;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  if (p.y < uRect.y - 36.0 || p.x < uRect.x - 28.0 || p.x > uRect.z + 28.0 || p.y > uRect.w + 24.0) {
    o = vec4(0.0);
    return;
  }
  float d = sdf(p);
  float w = max(fwidth(d), 0.0001);
  float inside = clamp(0.5 - d / w, 0.0, 1.0);

  // Tight contact shadow: hugs the outline so it can't pool at the ends.
  float sd = sdf(p - vec2(0.0, 1.0));
  float shadowA = uShadow * 0.35 * (1.0 - smoothstep(-1.0, 3.0, sd));

  if (inside <= 0.0 && shadowA <= 0.002) {
    o = vec4(0.0);
    return;
  }

  vec2 e = vec2(0.6, 0.0);
  vec2 g = vec2(sdf(p + e.xy) - sdf(p - e.xy), sdf(p + e.yx) - sdf(p - e.yx));
  vec2 n = g / max(length(g), 1e-4);
  float depth = max(-d, 0.0);
  float edge = 1.0 - clamp(depth / 12.0, 0.0, 1.0);
  float barH = uRect.w - uRect.y;
  float vy = clamp((p.y - uRect.y) / barH, -0.6, 1.0);

  // ---- matte
  vec3 matte = uFill * (1.0 + 0.045 * (0.5 - vy));
  matte += (hash(floor(p * uDpr)) - 0.5) * 0.016;
  // A faint sheen on the raised bulge so it reads as material, not a sticker.
  float bulgeZone = uBump.y * smoothstep(uBump.z * 1.4, 0.0, abs(p.x - uBump.x)) * smoothstep(8.0, -10.0, p.y - uRect.y);
  matte = mix(matte, matte * 1.08 + 0.02, bulgeZone * 0.5);

  // ---- glass
  float lens = edge * edge;
  vec2 q = p + n * (lens * 15.0);
  // Extra lensing under the bulge: magnify around its centre.
  vec2 bc = vec2(uBump.x, uRect.y + 6.0);
  q = mix(q, bc + (q - bc) * 0.86, bulgeZone);
  float split = lens * 1.6;
  vec3 gcol;
  gcol.r = wall(q + n * split, 0.7).r;
  gcol.g = wall(q, 0.7).g;
  gcol.b = wall(q - n * split, 0.7).b;
  gcol = mix(gcol, vec3(1.0), 0.07);
  float rim = pow(edge, 3.0);
  float light = clamp(dot(n, normalize(vec2(-0.3, -1.0))), 0.0, 1.0);
  float under = clamp(dot(n, vec2(0.0, 1.0)), 0.0, 1.0);
  gcol += rim * (light * 0.5 + 0.05);
  gcol -= rim * under * 0.08;

  vec3 col = mix(matte, gcol, uGlass);

  // 1px inner highlight along the top rim (follows the bulge).
  float hl = smoothstep(1.4, 0.0, depth) * clamp(-n.y, 0.0, 1.0);
  col = mix(col, vec3(1.0), hl * uHighlight * (1.0 - uGlass * 0.4));
  // Hairline on the lower rim to seat the bar.
  float lo = smoothstep(1.2, 0.0, depth) * under;
  col *= 1.0 - lo * 0.12;

  vec4 shape = vec4(col * inside, inside);
  o = shape + vec4(0.0, 0.0, 0.0, shadowA) * (1.0 - shape.a);
}`;

type Uniforms = Record<
  | "uRes"
  | "uDpr"
  | "uRect"
  | "uRadius"
  | "uBump"
  | "uFill"
  | "uGlass"
  | "uHighlight"
  | "uShadow"
  | "uWall"
  | "uHasWall"
  | "uWallA"
  | "uWallB"
  | "uTile"
  | "uBg"
  | "uSide"
  | "uLh",
  WebGLUniformLocation | null
>;

export class LiquidShape {
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private uniforms: Uniforms | null = null;
  private texture: WebGLTexture | null = null;
  private bitmap: ImageBitmap | null = null;
  private live = false;
  private mapping: WallMapping = { a: [0, 0], b: [0, 0], tile: false, bg: [0.5, 0.5, 0.5] };
  private lost = false;
  private last: ShapeState | null = null;
  /** 0 bottom, 1 left, 2 right (see orient.ts). */
  private side = 0;
  private readonly onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
  };
  private readonly onRestored = () => {
    this.lost = false;
    this.init();
    if (this.bitmap) this.upload(this.bitmap);
    if (this.last) this.draw(this.last);
  };

  constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.onRestored);
  }

  /** False when WebGL2 isn't available; the caller falls back to CSS. */
  init(): boolean {
    const gl = this.canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "low-power",
    });
    if (!gl) return false;
    this.gl = gl;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    const program = gl.createProgram();
    if (!program) return false;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    this.program = program;
    gl.useProgram(program);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const names = ["uRes", "uDpr", "uRect", "uRadius", "uBump", "uFill", "uGlass", "uHighlight", "uShadow", "uWall", "uHasWall", "uWallA", "uWallB", "uTile", "uBg", "uSide", "uLh"] as const;
    this.uniforms = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)])) as Uniforms;
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    // 1x1 placeholder so sampling is always valid.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
    gl.uniform1i(this.uniforms.uWall, 0);
    gl.disable(gl.BLEND);
    return true;
  }

  get ready(): boolean {
    return !!this.gl && !!this.program && !this.lost;
  }

  /** Match the canvas backing store to its CSS size. */
  resize(cssW: number, cssH: number, dpr: number) {
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  setWallpaper(bitmap: ImageBitmap | null, mapping: WallMapping) {
    this.mapping = mapping;
    if (bitmap !== this.bitmap || this.live) {
      this.live = false;
      this.bitmap?.close();
      this.bitmap = bitmap;
      if (bitmap) this.upload(bitmap);
    }
    if (this.gl && this.texture) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      const wrap = mapping.tile ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    }
  }

  setSide(side: number) {
    this.side = side;
  }

  /** Live screen strip behind the dock (RGBA rows), covering the whole canvas. */
  setBackdrop(px: Uint8Array, w: number, h: number) {
    const gl = this.gl;
    if (!gl || !this.texture) return;
    this.bitmap?.close();
    this.bitmap = null;
    // The capture covers the real window; a turned canvas has its sides swapped.
    const turned = this.side !== 0;
    const cw = Math.max(1, turned ? this.canvas.clientHeight : this.canvas.clientWidth);
    const ch = Math.max(1, turned ? this.canvas.clientWidth : this.canvas.clientHeight);
    this.mapping = { a: [1 / cw, 1 / ch], b: [0, 0], tile: false, bg: this.mapping.bg };
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.live = true;
  }

  private upload(bitmap: ImageBitmap) {
    const gl = this.gl;
    if (!gl || !this.texture) return;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  draw(s: ShapeState) {
    this.last = s;
    const gl = this.gl;
    const u = this.uniforms;
    if (!gl || !u || this.lost) return;
    const dpr = this.canvas.width / Math.max(1, this.canvas.clientWidth || this.canvas.width);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform4f(u.uRect, s.x0, s.y0, s.x1, s.y1);
    gl.uniform1f(u.uRadius, s.radius);
    gl.uniform4f(u.uBump, s.bumpX, s.bumpAmt, s.bumpHalfW, s.bumpLift);
    gl.uniform3f(u.uFill, s.fill[0], s.fill[1], s.fill[2]);
    gl.uniform1f(u.uGlass, s.glass);
    gl.uniform1f(u.uHighlight, s.highlight);
    gl.uniform1f(u.uShadow, s.shadow);
    gl.uniform1f(u.uHasWall, this.bitmap || this.live ? 1 : 0);
    gl.uniform2f(u.uWallA, this.mapping.a[0], this.mapping.a[1]);
    gl.uniform2f(u.uWallB, this.mapping.b[0], this.mapping.b[1]);
    gl.uniform1f(u.uTile, this.mapping.tile ? 1 : 0);
    gl.uniform3f(u.uBg, this.mapping.bg[0], this.mapping.bg[1], this.mapping.bg[2]);
    gl.uniform1f(u.uSide, this.side);
    gl.uniform1f(u.uLh, this.canvas.clientHeight);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.bitmap?.close();
    this.bitmap = null;
    const gl = this.gl;
    if (gl) {
      if (this.texture) gl.deleteTexture(this.texture);
      if (this.program) gl.deleteProgram(this.program);
    }
    this.gl = null;
  }
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
}

/**
 * Where the wallpaper image sits on screen, as an affine map from the dock
 * window's CSS pixels to texture uv.
 */
export function wallMapping(opts: {
  position: string;
  monitor: [number, number, number, number];
  image: [number, number];
  windowOrigin: [number, number];
  dpr: number;
  bg: [number, number, number];
}): WallMapping {
  const [mx, my, mw, mh] = opts.monitor;
  const [iw, ih] = opts.image;
  let dw = mw;
  let dh = mh;
  let ox = mx;
  let oy = my;
  if (opts.position === "fill" || opts.position === "span" || opts.position === "fit") {
    const s = opts.position === "fit" ? Math.min(mw / iw, mh / ih) : Math.max(mw / iw, mh / ih);
    dw = iw * s;
    dh = ih * s;
    ox = mx + (mw - dw) / 2;
    oy = my + (mh - dh) / 2;
  } else if (opts.position === "center") {
    dw = iw;
    dh = ih;
    ox = mx + (mw - iw) / 2;
    oy = my + (mh - ih) / 2;
  } else if (opts.position === "tile") {
    dw = iw;
    dh = ih;
  }
  return {
    a: [opts.dpr / dw, opts.dpr / dh],
    b: [(opts.windowOrigin[0] - ox) / dw, (opts.windowOrigin[1] - oy) / dh],
    tile: opts.position === "tile",
    bg: opts.bg,
  };
}
