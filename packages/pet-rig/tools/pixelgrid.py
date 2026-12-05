"""Turn an upscaled pixel-art PNG into a clean cell grid with a small palette."""
import numpy as np
from PIL import Image, ImageDraw

KEY = (255, 0, 255)


def load_rgb(path):
    a = np.asarray(Image.open(path).convert("RGBA")).astype(np.int32)
    rgb = a[..., :3].copy()
    rgb[a[..., 3] < 128] = KEY
    return rgb


def _cost(rgb, s, ox, oy):
    H, W, _ = rgb.shape
    nx, ny = int((W - ox) / s), int((H - oy) / s)
    ii, jj = np.arange(nx), np.arange(ny)

    def at(fx, fy):
        X = np.clip((ox + (ii + fx) * s).astype(int), 0, W - 1)
        Y = np.clip((oy + (jj + fy) * s).astype(int), 0, H - 1)
        return rgb[Y][:, X]

    c = at(0.5, 0.5)
    return sum(np.abs(at(fx, fy) - c).sum(axis=2).mean() for fx, fy in ((.2, .2), (.8, .2), (.2, .8), (.8, .8)))


def pixelate(path, s, ncolors):
    """Sample the image on an s-pixel grid (best phase), quantised to ncolors.

    Returns (grid, palette) where grid[j, i] is a palette index or -1 for clear.
    """
    rgb = load_rgb(path)
    steps = np.linspace(0, s, 8, endpoint=False)
    _, ox, oy = min((_cost(rgb, s, ox, oy), ox, oy) for ox in steps for oy in steps)
    im = Image.fromarray(rgb.astype(np.uint8))
    q = im.quantize(colors=ncolors + 1, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    pal = np.array(q.getpalette()[: 3 * (ncolors + 1)]).reshape(-1, 3)
    qa = np.asarray(q)
    H, W = qa.shape
    nx, ny = int((W - ox) / s), int((H - oy) / s)
    g = np.zeros((ny, nx), int)
    for j in range(ny):
        for i in range(nx):
            x0 = int(ox + (i + .25) * s); x1 = max(x0 + 1, int(ox + (i + .75) * s))
            y0 = int(oy + (j + .25) * s); y1 = max(y0 + 1, int(oy + (j + .75) * s))
            g[j, i] = np.bincount(qa[y0:y1, x0:x1].ravel()).argmax()
    key = int(np.argmin(np.abs(pal - np.array(KEY)).sum(axis=1)))
    g[g == key] = -1
    # crop to content
    ys, xs = np.where(g >= 0)
    g = g[ys.min(): ys.max() + 1, xs.min(): xs.max() + 1]
    return g, pal


def render(g, pal, k=8, bg=(40, 40, 40)):
    img = np.zeros(g.shape + (3,), np.uint8); img[:] = bg
    for i, c in enumerate(pal):
        img[g == i] = c
    return Image.fromarray(img).resize((g.shape[1] * k, g.shape[0] * k), Image.NEAREST)


def ruler(g, pal, k=10):
    im = render(g, pal, k)
    d = ImageDraw.Draw(im)
    for x in range(0, g.shape[1], 5):
        d.line([(x * k, 0), (x * k, im.height)], fill=(0, 255, 255) if x % 10 == 0 else (0, 120, 120), width=1)
        if x % 10 == 0: d.text((x * k + 2, 2), str(x), fill=(255, 255, 0))
    for y in range(0, g.shape[0], 5):
        d.line([(0, y * k), (im.width, y * k)], fill=(0, 255, 255) if y % 10 == 0 else (0, 120, 120), width=1)
        if y % 10 == 0: d.text((2, y * k + 2), str(y), fill=(255, 255, 0))
    return im
