"""
Build the pet sprite rig from the reference PNGs in assets/pets/ref.

Each reference is sampled onto its pixel grid, split into separately movable
parts (ears, tails, feet, eyes, mouth...), and the body behind every part is
filled so parts can move without leaving holes. Output:

  packages/pet-rig/src/sprites/data.ts     part images (PNG data URIs) + layout
  apps/desktop/public/pet-refs/<look>.png  cropped reference for Pet Lab

Run from the repo root:  python packages/pet-rig/tools/extract_sprites.py
Coordinates below are grid cells (x, y) of each pet's sampled grid.
"""
import base64
import io
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(__file__))
from pixelgrid import load_rgb, pixelate, render  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
REF = os.path.join(ROOT, "assets", "pets", "ref")
OUT_TS = os.path.join(ROOT, "packages", "pet-rig", "src", "sprites", "data.ts")
OUT_REFS = os.path.join(ROOT, "apps", "desktop", "public", "pet-refs")
DEBUG = os.environ.get("SPRITE_DEBUG")  # folder for comparison sheets


def R(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


FOLD = [(40, 8), (54, 8), (66, 12), (80, 13), (82, 26), (86, 34), (84, 41), (78, 38), (64, 32), (52, 26), (44, 18)]

# under: the layer that gets filled behind the part. feature: only dark ink
# and what it encloses (eyes, mouth) is taken, not the skin around it.
LOOKS = {
    "tangerine": dict(
        s=4, colors=40, px=2, cx=47.5,
        # The crown of the head, shown only when a hat hides the curl.
        cap=[(38, 16), (44, 14), (56, 14), (62, 16), (66, 18), (72, 22), (72, 30), (38, 30)],
        parts=[
            ("eyeL", R(27, 31, 40, 50), dict(feature=True)),
            ("eyeR", R(55, 31, 68, 50), dict(feature=True)),
            ("mouth", R(40, 44, 54, 53), dict(feature=True)),
            ("curl", [(40, 0), (67, 0), (67, 15), (71, 18), (68, 23), (61, 27), (45, 27), (40, 23)], {}),
            ("armL", R(0, 44, 11, 58), {}),
            ("armR", R(84, 44, 95, 58), {}),
            ("foot1", R(15, 64, 27, 72), {}),
            ("foot2", R(32, 64, 44, 72), {}),
            ("foot3", R(51, 64, 63, 72), {}),
            ("foot4", R(68, 64, 81, 72), {}),
        ],
    ),
    "axolotl": dict(
        s=3.6, colors=40, px=2, cx=51,
        parts=[
            ("eyeL", R(26, 25, 42, 42), dict(feature=True)),
            ("eyeR", R(60, 25, 76, 42), dict(feature=True)),
            ("mouth", R(44, 34, 57, 46), dict(feature=True)),
            ("gillL", [(4, 0), (25, 0), (28, 12), (27, 18), (21, 22), (19, 28), (18, 47), (3, 47), (0, 25)], {}),
            ("gillR", [(76, 0), (97, 0), (103, 20), (106, 32), (99, 48), (85, 48), (83, 28), (80, 21), (75, 14)], {}),
            ("tail", [(80, 46), (106, 43), (106, 62), (99, 70), (90, 75), (73, 75), (73, 70), (77, 63), (80, 56)], {}),
            ("pawL", R(26, 52, 41, 66), dict(fill=R(26, 52, 41, 66))),
            ("pawR", R(60, 52, 75, 66), dict(fill=R(60, 52, 75, 66))),
        ],
    ),
    "bunny": dict(
        s=3.6, colors=40, px=2, cx=51,
        parts=[
            ("eyeL", R(29, 22, 45, 43), dict(feature=True)),
            ("eyeR", R(61, 22, 77, 43), dict(feature=True)),
            ("mouth", R(44, 42, 61, 50), dict(feature=True)),
            ("earL", [(0, 12), (8, 8), (20, 8), (25, 11), (23, 24), (20, 36), (18, 50), (4, 50), (0, 40)], {}),
            ("earR", [(70, 1), (84, 0), (93, 9), (101, 20), (106, 30), (106, 41), (89, 41), (84, 30), (79, 20), (72, 12)], {}),
            ("pawL", R(25, 52, 45, 68), {}),
            ("pawR", R(60, 52, 80, 68), {}),
            ("footL", R(25, 72, 43, 82), {}),
            ("footR", R(63, 72, 81, 82), {}),
        ],
    ),
    "vanilla": dict(
        s=11.7, colors=40, px=3, cx=47.5,
        parts=[
            ("eyeL", R(24, 35, 39, 50), dict(feature=True)),
            ("eyeR", R(59, 35, 73, 50), dict(feature=True)),
            ("mouth", R(42, 45, 54, 51), dict(feature=True)),
            ("fold", FOLD, dict(fill=FOLD)),
            ("mittenL", [(0, 46), (17, 46), (19, 52), (19, 67), (2, 67), (0, 58)], {}),
            ("mittenR", [(78, 46), (95, 46), (95, 67), (77, 67), (76, 52)], {}),
            ("footL", R(20, 67, 35, 76), {}),
            ("footR", R(61, 67, 76, 76), {}),
        ],
    ),
    "seal": dict(
        s=11.8, colors=40, px=3, cx=39,
        parts=[
            ("eyeL", R(17, 26, 31, 40), dict(feature=True)),
            ("eyeR", R(49, 26, 62, 40), dict(feature=True)),
            ("mouth", R(30, 39, 48, 45), dict(feature=True)),
            ("tail", [(78, 23), (93, 23), (100, 33), (100, 47), (84, 48), (80, 42), (77, 34)], {}),
            ("flipL", R(4, 44, 25, 59), dict(fill=R(8, 40, 25, 56))),
            ("flipR", R(53, 44, 74, 59), dict(fill=R(53, 40, 72, 56))),
        ],
    ),
    "pup": dict(
        s=8.6, colors=40, px=4, cx=47,
        parts=[
            ("eyeL", R(21, 41, 39, 51), dict(feature=True, under="head")),
            ("eyeR", R(56, 41, 75, 51), dict(feature=True, under="head")),
            ("mouth", R(36, 56, 59, 62), dict(feature=True, under="head")),
            ("earL", [(2, 0), (27, 0), (34, 10), (33, 16), (24, 22), (18, 36), (4, 36), (1, 20)], dict(under="head")),
            ("earR", [(69, 0), (92, 0), (95, 20), (92, 36), (77, 36), (71, 22), (62, 16), (62, 10)], dict(under="head")),
            ("tail", [(82, 63), (103, 63), (103, 80), (98, 92), (93, 106), (81, 106), (79, 90), (82, 78)], {}),
            ("pawL", R(21, 89, 48, 115), dict(fill=R(21, 86, 48, 110))),
            ("pawR", R(48, 89, 74, 115), dict(fill=R(48, 86, 74, 110))),
            ("head", [(0, 0), (103, 0), (103, 63), (80, 63), (80, 74), (0, 74)], dict(fill=R(14, 58, 82, 74))),
        ],
    ),
    "turtle": dict(
        s=11.7, colors=40, px=3, cx=40,
        parts=[
            ("eyeL", R(9, 19, 22, 33), dict(feature=True, under="head")),
            ("eyeR", R(34, 19, 47, 33), dict(feature=True, under="head")),
            ("mouth", R(21, 33, 35, 39), dict(feature=True, under="head")),
            ("tail", [(76, 41), (87, 41), (87, 50), (80, 54), (76, 50)], {}),
            ("legFL", R(7, 46, 24, 65), {}),
            ("legFR", R(38, 49, 55, 65), {}),
            ("legB", R(54, 52, 77, 63), {}),
            ("head", [(0, 0), (52, 0), (52, 12), (50, 47), (44, 50), (38, 49), (23, 50), (10, 48), (0, 40)], dict(fill=R(18, 40, 46, 50))),
            ("shell", [(49, 9), (63, 9), (73, 14), (79, 24), (83, 40), (81, 50), (76, 54), (52, 54), (46, 47)], {}),
        ],
    ),
    "mouse": dict(
        s=8.6, colors=40, px=4, cx=55,
        parts=[
            ("eyeL", R(31, 42, 46, 59), dict(feature=True)),
            ("eyeR", R(66, 42, 81, 59), dict(feature=True)),
            ("mouth", R(45, 59, 64, 67), dict(feature=True)),
            ("earL", [(1, 2), (40, 2), (44, 18), (36, 26), (30, 30), (25, 44), (10, 44), (2, 36), (0, 20)], {}),
            ("earR", [(70, 2), (108, 2), (111, 20), (108, 40), (94, 44), (85, 36), (78, 28), (70, 22), (68, 14)], {}),
            ("tail", [(90, 80), (107, 80), (109, 92), (105, 105), (96, 107), (90, 104), (91, 98), (95, 90), (90, 88)], {}),
            ("armL", R(32, 77, 50, 93), {}),
            ("armR", R(60, 77, 78, 93), {}),
            ("footL", R(28, 103, 46, 117), {}),
            ("footR", R(64, 103, 82, 117), {}),
        ],
    ),
}

# Pet units: feet rest on y = 8; sprites fit a 26 x 19.5 box.
MAX_W, MAX_H, FLOOR = 26.0, 19.5, 8.0


def poly_mask(shape, poly):
    img = Image.new("L", (shape[1], shape[0]), 0)
    # Polygon vertices are cell corners; fill cells whose centres fall inside.
    ImageDraw.Draw(img).polygon([(x - 0.5, y - 0.5) for x, y in poly], fill=1)
    return np.asarray(img).astype(bool)


def drop_specks(layer, min_cells=15):
    occ = layer >= 0
    seen = np.zeros_like(occ)
    out = layer.copy()
    h, w = occ.shape
    for sj, si in zip(*np.where(occ)):
        if seen[sj, si]:
            continue
        comp, stack = [], [(sj, si)]
        seen[sj, si] = True
        while stack:
            j, i = stack.pop()
            comp.append((j, i))
            for y, x in ((j + 1, i), (j - 1, i), (j, i + 1), (j, i - 1)):
                if 0 <= y < h and 0 <= x < w and occ[y, x] and not seen[y, x]:
                    seen[y, x] = True
                    stack.append((y, x))
        if len(comp) < min_cells:
            for j, i in comp:
                out[j, i] = -1
    return out


def lum(c):
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


def feature_mask(g, pal, box):
    """Dark ink in box plus anything it fully encloses (highlights, irises)."""
    h, w = g.shape
    dark = np.zeros_like(g, bool)
    valid = g >= 0
    lums = np.array([lum(c) for c in pal])
    dark[valid] = lums[g[valid]] < 95
    dark &= box
    ys, xs = np.where(box)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    sub = dark[y0:y1, x0:x1]
    outside = np.zeros_like(sub)
    stack = [(j, i) for j in range(sub.shape[0]) for i in (0, sub.shape[1] - 1)] + \
            [(j, i) for i in range(sub.shape[1]) for j in (0, sub.shape[0] - 1)]
    while stack:
        j, i = stack.pop()
        if j < 0 or i < 0 or j >= sub.shape[0] or i >= sub.shape[1] or outside[j, i] or sub[j, i]:
            continue
        outside[j, i] = True
        stack += [(j + 1, i), (j - 1, i), (j, i + 1), (j, i - 1)]
    m = np.zeros_like(dark)
    m[y0:y1, x0:x1] = ~outside
    m &= valid
    # Take the soft edge too: neighbours clearly darker than the local skin.
    rest = box & valid & ~m
    skin = np.bincount(g[rest]).argmax() if rest.any() else None
    if skin is not None:
        sl = lum(pal[skin])
        near = np.zeros_like(m)
        near[1:] |= m[:-1]; near[:-1] |= m[1:]; near[:, 1:] |= m[:, :-1]; near[:, :-1] |= m[:, 1:]
        soft = near & rest & (lums[np.where(valid, g, 0)] < sl - 35)
        m |= soft
    return m


def hull(layer):
    """Cells inside the layer's silhouette (row span AND column span)."""
    occ = layer >= 0
    h, w = occ.shape
    rows = np.zeros_like(occ)
    cols = np.zeros_like(occ)
    for j in range(h):
        xs = np.where(occ[j])[0]
        if xs.size:
            rows[j, xs.min(): xs.max() + 1] = True
    for i in range(w):
        ys = np.where(occ[:, i])[0]
        if ys.size:
            cols[ys.min(): ys.max() + 1, i] = True
    return rows & cols


LUM = None  # palette luminance for the sheet being built


def inpaint(layer, holes):
    """Fill holes by growing the most common neighbouring colour inward."""
    layer = layer.copy()
    todo = holes & (layer < 0)
    h, w = layer.shape
    for _ in range(200):
        if not todo.any():
            break
        new = layer.copy()
        for j, i in zip(*np.where(todo)):
            nb = [layer[y, x] for y, x in ((j - 1, i), (j + 1, i), (j, i - 1), (j, i + 1),
                                           (j - 1, i - 1), (j - 1, i + 1), (j + 1, i - 1), (j + 1, i + 1))
                  if 0 <= y < h and 0 <= x < w and layer[y, x] >= 0]
            if nb:
                light = [k for k in nb if LUM[k] >= 95] if LUM is not None else nb
                new[j, i] = np.bincount(light or nb).argmax()
        todo &= new < 0
        layer = new
    return layer


def png_uri(layer, pal):
    ys, xs = np.where(layer >= 0)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    crop = layer[y0:y1, x0:x1]
    rgba = np.zeros(crop.shape + (4,), np.uint8)
    for k, c in enumerate(pal):
        sel = crop == k
        rgba[sel, :3] = c
        rgba[sel, 3] = 255
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=True)
    return dict(x=int(x0), y=int(y0), w=int(x1 - x0), h=int(y1 - y0),
                src="data:image/png;base64," + base64.b64encode(buf.getvalue()).decode())


def hexc(c):
    return "#%02X%02X%02X" % tuple(int(v) for v in c)


def build(name, cfg):
    g, pal = pixelate(os.path.join(REF, name + ".png"), cfg["s"], cfg["colors"])
    h, w = g.shape
    rest = g.copy()
    layers = {}
    under = {}
    taken = {}
    for pname, poly, opt in cfg["parts"]:
        box = poly_mask(g.shape, poly)
        m = feature_mask(g, pal, box) if opt.get("feature") else box & (rest >= 0)
        m &= rest >= 0
        layer = np.full_like(g, -1)
        layer[m] = rest[m]
        rest[m] = -1
        layers[pname] = layer
        taken[pname] = m
        under[pname] = opt.get("under", "body")
    layers["body"] = rest
    # Stray fragments left at part borders would stretch the fills; drop them.
    for pname in list(layers):
        if pname not in {p for p, _, o in cfg["parts"] if o.get("feature")}:
            layers[pname] = drop_specks(layers[pname])
    global LUM
    LUM = np.array([lum(c) for c in pal])
    feats = {p for p, _, o in cfg["parts"] if o.get("feature")}
    extra = {p: poly_mask(g.shape, o["fill"]) for p, _, o in cfg["parts"] if "fill" in o}
    # Fill behind each part in the layer it sits on: eyes and mouth with the
    # surrounding skin, other parts by growing the body colour inward.
    for _ in range(2):
        for pname, m in taken.items():
            u = under[pname]
            tgt = layers[u]
            holes = m & (hull(tgt) | extra.get(pname, np.zeros_like(m)))
            if pname in feats:
                ys, xs = np.where(m)
                ring = np.zeros_like(m)
                ring[max(0, ys.min() - 3): ys.max() + 4, max(0, xs.min() - 3): xs.max() + 4] = True
                ring &= ~m & (tgt >= 0)
                cand = tgt[ring]
                cand = cand[LUM[cand] >= 120] if (LUM[cand] >= 120).any() else cand
                if cand.size:
                    tgt = tgt.copy()
                    tgt[holes & (tgt < 0)] = np.bincount(cand).argmax()
                layers[u] = tgt
            else:
                layers[u] = inpaint(tgt, holes)

    # Colours for drawn expressions.
    valid = g >= 0
    cap = None
    if "cap" in cfg:
        cap = np.full_like(g, -1)
        inside = poly_mask(g.shape, cfg["cap"])
    lums = np.array([lum(c) for c in pal])
    counts = np.bincount(g[valid], minlength=len(pal))
    dark = [k for k in np.argsort(-counts) if lums[k] < 70]
    ink = hexc(pal[dark[0]]) if dark else "#2A1A1A"
    eyes = [p for p in ("eyeL", "eyeR") if p in layers]
    # Skin: commonest colour right around the eyes in the layer under them.
    u = under["eyeL"]
    ring = np.zeros_like(valid)
    for p in eyes:
        ys, xs = np.where(taken[p])
        ring[max(0, ys.min() - 3): ys.max() + 4, max(0, xs.min() - 3): xs.max() + 4] = True
    sk = layers[u][ring & (layers[u] >= 0)]
    skin = hexc(pal[np.bincount(sk[lums[sk] > 120] if (lums[sk] > 120).any() else sk).argmax()])

    if cap is not None:
        # Skin with an ink rim along the top, like the rest of the outline.
        rgb = lambda c: np.abs(np.asarray(pal, int) - [int(c[i: i + 2], 16) for i in (1, 3, 5)]).sum(1).argmin()  # noqa: E731
        cap[inside] = rgb(skin)
        for i in np.where(inside.any(0))[0]:
            top = np.where(inside[:, i])[0].min()
            cap[top: top + cfg["px"], i] = rgb(ink)
        layers["cap"] = cap

    u_ = min(MAX_W / w, MAX_H / h)
    out = dict(
        w=w, h=h, u=round(u_, 5), ox=round(-cfg["cx"] * u_, 4), oy=round(FLOOR - h * u_, 4),
        px=cfg["px"], ink=ink, skin=skin,
        parts={p: png_uri(l, pal) for p, l in layers.items() if (l >= 0).any()},
    )
    if DEBUG:
        os.makedirs(DEBUG, exist_ok=True)
        recon = np.full_like(g, -1)
        order = ["body"] + [p for p, _, _ in cfg["parts"]][::-1]
        for p in order:
            l = layers[p]
            recon[l >= 0] = l[l >= 0]
        k = 6
        tiles = [render(g, pal, k), render(recon, pal, k), render(layers["body"], pal, k)]
        sheet = Image.new("RGB", (sum(t.width for t in tiles) + 20, tiles[0].height), (40, 40, 40))
        x = 0
        for t in tiles:
            sheet.paste(t, (x, 0)); x += t.width + 10
        sheet.save(os.path.join(DEBUG, f"cmp_{name}.png"))
    # Cropped reference for side-by-side checks in Pet Lab.
    src = Image.open(os.path.join(REF, name + ".png")).convert("RGBA")
    a = np.asarray(src)
    ys, xs = np.where(a[..., 3] >= 128)
    crop = src.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    crop.thumbnail((256, 256), Image.LANCZOS)
    os.makedirs(OUT_REFS, exist_ok=True)
    crop.save(os.path.join(OUT_REFS, name + ".png"), optimize=True)
    print(f"{name}: grid {w}x{h}, unit {u_:.4f}, parts {', '.join(out['parts'])}")
    return out


def main():
    data = {name: build(name, cfg) for name, cfg in LOOKS.items()}
    os.makedirs(os.path.dirname(OUT_TS), exist_ok=True)
    with open(OUT_TS, "w", encoding="utf-8", newline="\n") as f:
        f.write("// Generated by packages/pet-rig/tools/extract_sprites.py. Do not edit.\n")
        f.write('import type { SpriteSheet } from "./types";\n\n')
        f.write("export const SPRITES: Record<string, SpriteSheet> = ")
        f.write(json.dumps(data, separators=(",", ":")))
        f.write(";\n")
    print("wrote", OUT_TS, f"{os.path.getsize(OUT_TS) / 1024:.0f} KB")


if __name__ == "__main__":
    main()
