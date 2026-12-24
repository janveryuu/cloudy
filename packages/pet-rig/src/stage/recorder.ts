/** Test helper: a fake canvas for Node, which has none. */

/** A 2D context that records calls and rejects anything but finite numbers. */
export function recorder() {
  const calls: string[] = [];
  const log: string[] = [];
  let depth = 0;
  const gradient = { addColorStop: () => undefined };
  const matrix = { a: 4, b: 0, c: 0, d: 4 };
  const ctx = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        for (const a of args) if (typeof a === "number" && !Number.isFinite(a)) throw new Error(`${key}(${args.join()})`);
        if (key === "save") depth++;
        if (key === "restore") depth--;
        if (depth < 0) throw new Error("restore without save");
        calls.push(key);
        log.push(`${key}(${args.map((a) => (typeof a === "number" ? a.toFixed(3) : typeof a)).join()})`);
        return key.startsWith("create") ? gradient : key === "getTransform" ? matrix : undefined;
      };
    },
    set(target, key: string, v) {
      if (typeof v === "number" && !Number.isFinite(v)) throw new Error(`${key} = ${v}`);
      target[key] = v;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, log, depth: () => depth };
}

class FakePath {
  rect() {}
  roundRect() {}
  ellipse() {}
  moveTo() {}
  lineTo() {}
  addPath() {}
}
class FakeImage {
  complete = true;
  naturalWidth = 8;
  naturalHeight = 8;
  src = "";
}

export function fakeCanvas() {
  Object.assign(globalThis, {
    Path2D: FakePath,
    Image: FakeImage,
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => recorder().ctx }) },
  });
}
