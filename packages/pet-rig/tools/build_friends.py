"""Cut the Store friends into jointed parts (ears, tails, wings, eyes...).

Reads the master cutouts in assets/store/premium/sprites and the rigs below.
Every opaque pixel goes to the smallest part whose outline holds it; what is
left is the body. A part also grows a little under the parts in front of it, so
a turning tail or head never opens a gap. Eyes are lifted off and the face is
painted over beneath them, so they can blink and look around.

Writes:
  packages/pet-rig/src/items/friends/<id>.webp   one sheet of parts per friend
  packages/pet-rig/src/items/friends/parts.ts    where each part sits (generated)

Run from the repo root:  python packages/pet-rig/tools/build_friends.py
"""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "assets" / "store" / "premium"
OUT = ROOT / "packages" / "pet-rig" / "src" / "items" / "friends"
PX_PER_UNIT = 14


def box(u0, v0, u1, v1):
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


# Coordinates run 0..10 across and down the image. Parts are listed back to
# front as (name, outline, pivot, parent); "body" takes everything unclaimed.
# grow: how far a part reaches under its neighbours, pet units. bare: parts
# nothing grows under, because they shrink or slide away.
RIGS = {
    "kitten": {
        "parts": [
            ("tail", [(7.3, 5.6), (10, 5.6), (10, 9.8), (7.2, 9.8), (7.2, 6.2)], (7.3, 9.0), None),
            ("body", None, (4.6, 9.5), None),
            ("paw", box(2.15, 8.0, 3.55, 9.8), (2.9, 8.1), None),
            ("bell", box(2.6, 6.45, 4.1, 7.85), (3.35, 6.6), None),
            ("earL", [(1.0, 0), (3.7, 0), (4.0, 1.9), (1.9, 3.1), (1.0, 3.1)], (2.8, 2.7), "head"),
            ("earR", [(5.7, 2.1), (5.9, 0.5), (8.7, 0.5), (8.7, 4.2), (7.5, 4.1)], (6.6, 3.2), "head"),
            ("head", [(0, 0), (10, 0), (10, 5.6), (7.4, 5.7), (6.6, 6.2), (5, 6.5), (3, 6.45), (2, 6.2), (0, 5.8)], (4.2, 6.3), None),
        ],
        "eyes": [(2.2, 3.4, 3.25, 5.0), (4.7, 3.7, 5.65, 5.35)],
    },
    "duckling": {
        "parts": [
            ("scarf", box(7.1, 4.0, 9.4, 6.35), (7.2, 5.9), None),
            ("footL", box(1.5, 8.75, 4.1, 10), (2.8, 8.8), None),
            ("footR", box(4.4, 8.75, 7.3, 10), (5.8, 8.8), None),
            ("body", None, (4.6, 9), None),
            ("wing", [(5.6, 6.2), (6.4, 5.75), (7.9, 5.9), (8.5, 6.7), (8.3, 7.7), (7.2, 8.3), (5.9, 8.1), (5.3, 7.1)], (5.9, 6.9), None),
            ("tuft", [(2.7, 0), (6.3, 0), (6.2, 2.5), (2.9, 2.6)], (4.7, 2.5), "head"),
            ("head", [(0, 0), (8, 0), (8, 4.3), (7.4, 5.4), (6, 5.9), (4, 6.2), (2.4, 6.05), (0.8, 5.5), (0, 5)], (4.4, 6.0), None),
            ("beak", [(1.4, 4.2), (2.4, 3.95), (3.8, 4.1), (4.35, 4.8), (3.9, 5.6), (2.6, 5.7), (1.4, 5.1)], (3.0, 4.5), "head"),
        ],
        "eyes": [(1.5, 3.2, 2.45, 4.35), (4.25, 3.45, 5.3, 4.95)],
    },
    "owl": {
        "parts": [
            ("wingL", [(0, 4.9), (1.5, 5.2), (2.0, 6.4), (2.2, 8.4), (0, 8.4)], (1.8, 5.8), None),
            ("body", None, (4.4, 9.3), None),
            ("wingR", [(7.0, 5.6), (8.2, 4.5), (10, 4.6), (10, 9.2), (8, 9.0), (6.6, 8.1), (5.85, 7.2), (5.85, 6.0)], (7.2, 5.6), None),
            ("head", [(0, 0), (9.7, 0), (9.7, 4.3), (8.2, 4.5), (7.2, 5.5), (6.2, 6.1), (4, 6.6), (2, 6.0), (1.1, 5.4), (0, 4.6)], (4.3, 5.9), None),
        ],
        "eyes": [(1.7, 3.4, 3.35, 4.8), (4.75, 3.7, 6.65, 5.1)],
        "back": "head",
    },
    "robot": {
        "bare": ["legL", "legM", "legR"],
        "parts": [
            ("legL", box(0.8, 7.9, 2.95, 9.9), (2.2, 8.1), None),
            ("legR", box(7.0, 8.0, 9.3, 9.9), (7.8, 8.1), None),
            ("legM", box(4.35, 8.0, 6.0, 9.95), (5.15, 8.1), None),
            ("antenna", [(4.9, 0), (9.1, 0), (9.1, 1.9), (7, 2.2), (6.9, 3.1), (5.0, 3.1)], (5.9, 3.0), None),
            ("body", None, (4.8, 8.3), None),
            ("dish", [(7.6, 5.4), (8.4, 4.7), (9.9, 5), (9.9, 7.1), (8.2, 7.2), (7.6, 6.5)], (8.6, 5.95), None),
            ("mouth", box(3.5, 6.1, 4.9, 6.8), (4.2, 6.4), None),
        ],
        "eyes": [(2.6, 5.1, 3.45, 6.4), (5.0, 5.1, 5.85, 6.4)],
        "glow": True,
    },
    "parrot": {
        "parts": [
            ("tail", [(7.0, 3.9), (10, 3.9), (10, 8.2), (7.7, 8.1), (7.1, 6.4)], (7.3, 7.3), None),
            ("wingL", box(0.7, 5.3, 2.05, 8.5), (2.0, 5.7), None),
            ("body", None, (3.9, 9.2), None),
            ("wingR", [(5.0, 5.2), (6.4, 5.2), (7.6, 6.0), (8.2, 9.2), (6.4, 8.9), (5.2, 7.6), (4.6, 6.4)], (5.5, 5.7), None),
            ("crest", [(0, 0), (4.1, 0), (4.1, 1.6), (2.5, 2.3), (1.7, 4.3), (0, 4.3)], (3.1, 2.0), "head"),
            ("head", [(1.5, 4.4), (1.5, 1.0), (4, 0.6), (7.2, 1.2), (7.2, 4.7), (6, 5.1), (4.9, 5.6), (3.2, 5.8), (1.9, 5.4)], (3.8, 5.6), None),
            ("beak", [(4.3, 3.2), (5.0, 2.5), (6.0, 2.7), (6.3, 3.6), (6.1, 4.7), (5.0, 4.9), (4.4, 4.2)], (5.3, 3.1), "head"),
        ],
        "eyes": [(3.2, 3.1, 4.25, 4.55), (5.3, 2.0, 6.2, 3.0)],
    },
    "frog": {
        "parts": [
            ("legR", [(7.1, 5.4), (8, 4.7), (10, 5), (10, 9.8), (6.9, 9.8)], (8.2, 8.6), None),
            ("body", None, (4.2, 9.3), None),
            ("throat", [(1.2, 5.8), (2.6, 4.5), (4.6, 4.5), (6.4, 5.9), (5.0, 7.3), (4.6, 8.4), (3.2, 8.4), (2.5, 7.2)], (3.8, 6.2), None),
        ],
        "eyes": [(1.4, 1.05, 2.6, 3.0), (4.65, 1.05, 6.1, 3.1)],
    },
    "friend_moth": {
        "parts": [
            ("wingD", [(5.0, 5.2), (6.5, 5.1), (8.4, 5.9), (9.8, 7.4), (9.8, 9.5), (6.6, 9.3), (6.3, 7.8), (5.2, 6.8)], (5.3, 6.2), None),
            ("wingU", [(4.4, 2.6), (6, 0.6), (10, 0.6), (10, 4.4), (8.4, 6.0), (6.5, 5.15), (5.0, 5.2)], (5.1, 4.9), None),
            ("antL", [(0, 0), (3.15, 0), (3.15, 3.2), (1.9, 3.4), (1.5, 2.6), (0, 2.6)], (2.5, 3.3), None),
            ("antR", [(3.15, 3.6), (3.2, 1.2), (4.4, 0), (6.5, 0), (6.5, 2.2), (4.6, 2.2), (3.8, 3.8)], (3.4, 3.5), None),
            ("body", None, (2.8, 6), None),
        ],
        "eyes": [(1.15, 4.0, 1.85, 5.45), (2.7, 4.15, 3.5, 5.6)],
    },
    "friend_snail": {
        "bare": ["stalkL", "stalkR", "lid"],
        "parts": [
            ("body", None, (3.2, 9.2), None),
            ("shell", [(3.0, 3.0), (3.6, 2.4), (10, 2.4), (10, 7.3), (8.2, 7.1), (7.8, 8.0), (6.5, 8.35), (4.8, 8.2), (3.6, 7.4), (2.95, 6)], (5.4, 8.1), None),
            ("lid", [(3.4, 0), (7.4, 0), (7.4, 3.0), (6.4, 3.25), (4.4, 3.25), (3.4, 2.9)], (5.4, 3.0), "shell"),
            ("stalkL", [(0.1, 3.0), (1.55, 3.0), (1.5, 5.1), (0.9, 5.3), (0.1, 4.6)], (1.25, 5.2), None),
            ("stalkR", [(1.85, 3.1), (3.1, 3.1), (2.95, 5.0), (2.2, 5.2), (1.9, 4.5)], (2.5, 5.1), None),
        ],
        "eyes": [(0.4, 3.4, 1.05, 4.25, "stalkL"), (2.05, 3.5, 2.7, 4.35, "stalkR")],
    },
    "friend_fox": {
        "parts": [
            ("tail", [(6.0, 4.2), (10, 4.2), (10, 10), (6.1, 10), (6.4, 8), (5.95, 6.6)], (6.5, 9.2), None),
            ("body", None, (3.6, 9.5), None),
            ("earL", [(0.5, 1.2), (2.4, 1.2), (2.6, 2.6), (2.0, 3.7), (0.9, 4.3), (0.5, 3.6)], (1.7, 3.7), "head"),
            ("earR", [(4.9, 1.3), (7.2, 1.3), (7.2, 4.3), (6.1, 4.9), (4.9, 3.6)], (5.6, 4.1), "head"),
            ("head", [(0, 0), (7.2, 0), (7.2, 4.4), (6, 5.8), (4.8, 6.35), (2.5, 6.6), (1, 6.2), (0, 5.4)], (3.3, 6.2), None),
            ("flame", box(2.9, 0, 4.7, 1.9), (3.7, 1.9), "head"),
        ],
        "eyes": [(1.4, 4.35, 2.05, 5.4), (3.0, 4.5, 3.8, 5.65)],
    },
    "friend_otter": {
        "grow": 1.9,
        "parts": [
            ("tail", box(7.75, 5.9, 10, 9.4), (7.9, 8.6), None),
            ("body", None, (4, 9.4), None),
            ("footL", [(0.1, 7), (2.5, 7), (2.7, 8.5), (2.4, 9.8), (0.1, 9.8)], (1.6, 9.1), None),
            ("footR", [(4.2, 7.2), (6.4, 7.0), (6.8, 8.4), (6.4, 9.9), (4.2, 9.9)], (5.4, 9.3), None),
            ("head", [(0, 0), (8.2, 0), (8.2, 3), (7.3, 4.8), (6.2, 5.3), (5, 5.5), (1.5, 5.1), (0, 4.4)], (3.8, 5.0), None),
            ("shell", [(1.6, 5.0), (2.4, 4.3), (4.2, 4.3), (5.1, 5.0), (5.1, 5.7), (4.3, 6.4), (4.2, 7.4), (2.5, 7.4), (2.0, 6.0)], (3.3, 5.8), None),
        ],
        "eyes": [(1.75, 2.2, 2.55, 3.55), (4.45, 2.45, 5.4, 3.75)],
    },
    "friend_axolotl": {
        "parts": [
            ("tail", [(7.0, 6.0), (7.5, 4.6), (8.2, 3.5), (10, 3.5), (10, 8.3), (7.7, 8.3), (7.6, 7.2)], (7.3, 6.9), None),
            ("legL", box(1.5, 7.7, 3.05, 9.6), (2.6, 7.9), None),
            ("body", None, (5.4, 7.4), None),
            ("legB", box(6.0, 7.3, 7.7, 9.9), (6.9, 7.5), None),
            ("legF", box(3.65, 7.4, 5.25, 9.9), (4.5, 7.6), None),
            ("gillL1", [(1.1, 0), (3.1, 0), (2.9, 2.9), (2.1, 3.6), (1.4, 3)], (2.2, 3.4), "head"),
            ("gillL2", [(0, 2.2), (1.3, 2.2), (2.0, 3.7), (1.45, 5), (0, 4.7)], (1.6, 4.5), "head"),
            ("gillL3", [(0, 5.0), (1.35, 5.0), (1.6, 6.6), (0, 7)], (1.5, 6.0), "head"),
            ("gillR3", [(5.0, 5.4), (6.9, 5.5), (7.0, 7.2), (5.2, 7.0)], (5.1, 6.0), "head"),
            ("gillR2", [(5.2, 4.0), (6.4, 3), (7.8, 2.6), (7.7, 5), (5.3, 5.5)], (5.2, 4.8), "head"),
            ("gillR1", [(4.4, 3.2), (5.4, 0.2), (6.9, 0.2), (6.7, 3), (5.2, 4.0)], (4.9, 3.7), "head"),
            ("head", [(1.3, 3.4), (3, 2.2), (4.5, 2.6), (5.2, 4), (5.25, 5.6), (4.9, 6.7), (3.5, 7.2), (2, 7.0), (1.4, 6)], (3.8, 6.3), None),
        ],
        "eyes": [(1.55, 4.35, 2.2, 5.8), (3.45, 4.5, 4.25, 5.95)],
    },
    "friend_puffin": {
        "parts": [
            ("footL", box(1.5, 8.35, 4.2, 9.9), (2.9, 8.5), None),
            ("footR", box(4.4, 8.35, 7.3, 9.9), (5.7, 8.5), None),
            ("body", None, (4.6, 8.5), None),
            ("wing", [(5.1, 5.2), (7.2, 4.8), (8.6, 5.3), (10, 6.2), (10, 7.3), (8, 8.2), (6.2, 7.8), (5, 6.8)], (6, 5.5), None),
            ("head", [(0, 0), (8.8, 0), (8.8, 4), (7.2, 4.9), (5, 5.0), (3, 5.0), (0, 4.9)], (5, 4.8), None),
            ("beak", [(0, 3.4), (2, 1.7), (3.0, 1.8), (3.5, 2.8), (3.45, 4.8), (0, 4.8)], (3.3, 3.5), "head"),
        ],
        "eyes": [(4.3, 2.4, 5.35, 3.7)],
    },
    "friend_jelly": {
        "parts": [
            ("ribbonL", [(1.2, 6.1), (3.75, 6.1), (3.75, 9.2), (1.2, 9.2)], (3.2, 6.2), None),
            ("ribbonM", [(3.85, 6.0), (6.1, 6.0), (6.0, 10), (3.4, 10)], (4.8, 6.1), None),
            ("ribbonR", [(6.25, 6.0), (8.3, 6.0), (8.3, 9.2), (6.25, 9.2)], (7.0, 6.1), None),
            ("body", None, (5, 5), None),
        ],
        "eyes": [(2.95, 2.8, 3.8, 3.95), (4.95, 2.8, 5.85, 3.9)],
    },
    "friend_turtle": {
        "grow": 0.5,
        "parts": [
            ("flipL", box(0.4, 8.05, 2.7, 9.6), (2.5, 8.4), None),
            ("flipB", [(7.5, 7.3), (10, 7.6), (10, 9.1), (7.9, 9.1)], (7.9, 8.0), None),
            ("body", None, (5.4, 8.3), None),
            ("flipF", [(3.95, 7.2), (5.2, 7.3), (6.7, 9.9), (4.4, 9.9), (3.9, 8.5)], (4.5, 7.6), None),
            ("head", [(0, 5), (1.2, 4.8), (3.2, 4.8), (4.0, 5.8), (4.0, 7.6), (3.4, 8.05), (0.3, 8.05)], (3.8, 7.3), None),
        ],
        "eyes": [(0.55, 6.15, 1.15, 7.1), (2.1, 6.25, 2.9, 7.3)],
    },
    "friend_manta": {
        "parts": [
            ("tail", [(5.6, 0), (8.5, 0), (8.5, 3.6), (6.9, 4.35), (6.0, 3.9), (5.8, 3)], (6.2, 3.9), None),
            ("wingL", [(0, 3.6), (3.6, 4.3), (3.05, 8.2), (0, 9.9)], (3.3, 6.4), None),
            ("wingR", [(10, 3.6), (6.9, 4.4), (6.4, 5), (6.45, 8.0), (10, 9.9)], (6.45, 6.4), None),
            ("body", None, (4.8, 6.8), None),
        ],
        "eyes": [(3.3, 6.7, 4.1, 7.9), (5.15, 6.7, 5.95, 7.9)],
    },
    "friend_firefly": {
        "parts": [
            ("wingR2", [(7.3, 5.5), (8, 4.7), (9.4, 4.8), (9.4, 6.8), (7.5, 6.8)], (7.2, 6.0), None),
            ("wingR", [(5.4, 3.4), (7, 1), (10, 0.5), (10, 3.4), (7.9, 5.4), (5.9, 5.7), (5.5, 5.0)], (5.7, 5.0), None),
            ("wingL", [(0, 2.4), (2.35, 2.4), (2.1, 3.8), (1.7, 5.5), (0, 4.8)], (2.0, 4.7), None),
            ("antL", [(1.5, 0), (3.0, 0), (3.35, 2.85), (2.7, 2.95), (1.5, 1.7)], (3.1, 2.9), None),
            ("antR", [(3.5, 2.85), (4.2, 0), (5.5, 0), (5.5, 1.8), (4.3, 1.8), (3.8, 2.95)], (3.65, 2.9), None),
            ("lamp", [(5.4, 5.8), (7.8, 5.7), (7.8, 9.6), (5.0, 9.6), (4.9, 7.9), (5.3, 7)], (5.4, 6.9), None),
            ("body", None, (3.6, 6), None),
        ],
        "eyes": [(2.05, 4.3, 2.6, 5.3), (3.55, 4.3, 4.1, 5.3)],
    },
}


def luma(a):
    return a[..., 0] * 0.299 + a[..., 1] * 0.587 + a[..., 2] * 0.114


def eye_mask(rgb, rect, w, h, glow):
    """The eye inside its rectangle: dark pixels, plus highlights between them."""
    x0, y0, x1, y1 = [round(q * s / 10) for q, s in zip(rect[:4], (w, h, w, h))]
    m = np.zeros((h, w), bool)
    part = rgb[y0:y1, x0:x1].astype(float)
    dark = (part[..., 1] > 150) if glow else (luma(part) < 58)
    # Keep the biggest blob only: a neighbouring outline is not the eye.
    lab, n = ndimage.label(dark)
    if n > 1:
        dark = lab == 1 + int(np.argmax(ndimage.sum(dark, lab, range(1, n + 1))))
    for row in dark:
        xs = np.flatnonzero(row)
        if len(xs):
            row[xs[0] : xs[-1] + 1] = True
    # A highlight on the rim: a small bright spot inside the eye's own frame.
    ys, xs = np.nonzero(dark)
    frame = np.zeros_like(dark)
    frame[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1] = True
    lab, n = ndimage.label(frame & (luma(part) > 205))
    for k in range(1, n + 1):
        if (lab == k).sum() < 0.22 * frame.sum() and (ndimage.binary_dilation(lab == k, iterations=3) & dark).any():
            dark |= lab == k
    m[y0:y1, x0:x1] = ndimage.binary_closing(dark, iterations=3) | dark
    return m


def nearest_fill(rgba, have, want):
    """Colours for `want` pixels, taken from the nearest `have` pixel."""
    dist, (iy, ix) = ndimage.distance_transform_edt(~have, return_indices=True)
    out = rgba.copy()
    out[want] = rgba[iy[want], ix[want]]
    return out, dist


def shrink(rgba, scale):
    """Downscale with premultiplied alpha, so edges keep their colour."""
    im = Image.fromarray(rgba)
    size = (max(1, round(im.width * scale)), max(1, round(im.height * scale)))
    a = rgba.astype(float)
    a[..., :3] *= a[..., 3:] / 255
    ch = [np.asarray(Image.fromarray(a[..., c].astype(np.float32)).resize(size, Image.Resampling.BOX)) for c in range(4)]
    out = np.zeros((size[1], size[0], 4), np.uint8)
    for c in range(3):
        out[..., c] = np.clip(ch[c] * 255 / np.maximum(ch[3], 1), 0, 255)
    out[..., 3] = np.clip(ch[3], 0, 255)
    return Image.fromarray(out)


def build(fid, rig, entry):
    img = np.asarray(Image.open(SRC / entry["image"]).convert("RGBA")).copy()
    h, w = img.shape[:2]
    unit = w / entry["placement"]["width"]
    grow = rig.get("grow", 0.75) * unit
    solid = img[..., 3] > 110
    img[..., 3] = np.where(solid, 255, 0)
    img[~solid] = 0

    # Lift the eyes off, then paint the face over the holes.
    eyes, hole = [], np.zeros((h, w), bool)
    for rect in rig["eyes"]:
        m = eye_mask(img[..., :3], rect, w, h, rig.get("glow", False)) & solid
        eyes.append((m, rect[4] if len(rect) > 4 else None))
        hole |= m
    names = [p[0] for p in rig["parts"]]
    owner = np.full((h, w), names.index("body"))
    claims = []
    for i, (_, outline, _, _) in enumerate(rig["parts"]):
        if outline:
            m = Image.new("1", (w, h))
            ImageDraw.Draw(m).polygon([(x * w / 10, y * h / 10) for x, y in outline], fill=1)
            claims.append((np.asarray(m), i))
    for m, i in sorted(claims, key=lambda c: -c[0].sum()):
        owner[m] = i
    if rig.get("glow"):
        mouth = names.index("mouth")
        m = (owner == mouth) & (img[..., 1] > 150)
        owner[(owner == mouth) & ~m] = names.index("body")
    # Beaks and the like lie over the face; their pixels never fill an eye hole.
    clean, _ = nearest_fill(img, solid & ~ndimage.binary_dilation(hole, iterations=4), ndimage.binary_dilation(hole, iterations=4) & solid)

    # Hidden growth stays well inside the outline, or it shows when a head tilts.
    inside = ndimage.distance_transform_edt(solid)
    pieces = []
    scale = PX_PER_UNIT / unit
    for i, (name, _, pivot, parent) in enumerate(rig["parts"]):
        own = solid & (owner == i)
        # Stray crumbs of a neighbour's outline stay with the neighbour.
        lab, n = ndimage.label(own)
        if n > 1:
            sizes = ndimage.sum(own, lab, range(1, n + 1))
            for k in np.flatnonzero(sizes < 0.02 * sizes.max()) + 1:
                own[lab == k] = False
        under = solid & (owner > i) & ~own & ~np.isin(owner, [names.index(n) for n in rig.get("bare", [])])
        out, dist = nearest_fill(clean, own, under)
        keep = own | (under & (dist < grow) & (inside > 0.2 * unit))
        out[~keep] = 0
        pieces.append([name, out, pivot, parent])
        if rig.get("back") == name:
            # The back of a turned head: plumage where the face was.
            rgb = clean[..., :3].astype(int)
            plume = own & (rgb[..., 0] - rgb[..., 1] > 45) & (rgb[..., 1] < 95) | own & (luma(rgb) < 45)
            face = own & ndimage.binary_dilation(ndimage.binary_opening(~plume & own, iterations=4), iterations=14)
            back = clean.copy()
            crown = np.median(clean[own & ~face & (luma(rgb) > 45)][:, :3], axis=0)
            yy, xx = np.mgrid[0:h, 0:w]
            # Rows of rounded feathers, darker lower down.
            fy, fx = 0.95 * unit, 1.15 * unit
            row = np.floor(yy / fy)
            u, v = (xx / fx + 0.5 * (row % 2)) % 1 - 0.5, (yy / fy) % 1
            edge = np.abs(v - (0.95 - 2.6 * u * u)) < 0.16
            tone = (1.06 - 0.3 * yy / h) * np.where(edge, 0.74, 1.0)
            for c in range(3):
                back[..., c] = np.where(face, np.clip(crown[c] * tone, 0, 255), back[..., c])
            back[~own] = 0
            pieces.append(["back", back, pivot, parent])
    face = "head" if "head" in names else "body"
    for k, (m, on) in enumerate(eyes):
        out = img.copy()
        out[~m] = 0
        ys, xs = np.nonzero(m)
        c = ((xs.min() + xs.max() + 1) / 2 / w * 10, (ys.min() + ys.max() + 1) / 2 / h * 10)
        pieces.append([f"eye{k}", out, c, on or face])

    # Pack: trimmed parts on shelves, one pixel apart.
    cut = []
    for name, rgba, pivot, parent in pieces:
        ys, xs = np.nonzero(rgba[..., 3])
        if not len(xs):
            raise SystemExit(f"{fid}: nothing cut for {name}")
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        small = shrink(np.pad(rgba[y0:y1, x0:x1], ((2, 2), (2, 2), (0, 0))), scale)
        cut.append((name, small, [x0 - 2, y0 - 2, x1 + 2, y1 + 2], pivot, parent))
    width = 320
    spots, x, y, shelf = {}, 1, 1, 0
    for name, im, *_ in sorted(cut, key=lambda c: -c[1].height):
        if x + im.width + 1 > width:
            x, y, shelf = 1, y + shelf + 1, 0
        spots[name] = (x, y)
        x += im.width + 1
        shelf = max(shelf, im.height)
    sheet = Image.new("RGBA", (width, y + shelf + 1))
    parts = []
    for name, im, (x0, y0, x1, y1), pivot, parent in cut:
        sheet.paste(im, spots[name])
        p = {
            "n": name,
            "s": [*spots[name], im.width, im.height],
            "b": [round(v, 4) for v in (x0 / w, y0 / h, (x1 - x0) / w, (y1 - y0) / h)],
            "p": [round(pivot[0] / 10, 4), round(pivot[1] / 10, 4)],
        }
        if parent:
            p["on"] = parent
        parts.append(p)
    sheet.save(OUT / f"{fid}.webp", "WEBP", quality=92, method=6, exact=True)
    return parts


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    entries = {e["id"]: e for e in json.loads((SRC / "manifest.json").read_text(encoding="utf-8"))["items"]}
    lines = ["// Generated by packages/pet-rig/tools/build_friends.py. Do not edit.", 'import type { FriendArt } from "./types";', ""]
    table = []
    with ThreadPoolExecutor(8) as pool:
        built = list(pool.map(lambda r: build(r[0], r[1], entries[r[0]]), RIGS.items()))
    for i, (fid, parts) in enumerate(zip(RIGS, built)):
        lines.append(f'import f{i} from "./{fid}.webp";')
        table.append(f"  {fid}: {{ src: f{i}, parts: {json.dumps(parts, separators=(',', ':'))} }},")
        print(fid, len(parts), "parts", (OUT / f"{fid}.webp").stat().st_size // 1024, "KiB")
    lines += ["", "export const FRIEND_ART: Record<string, FriendArt> = {", *table, "};", ""]
    (OUT / "parts.ts").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()
