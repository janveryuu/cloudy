"""Compares dist/bench/shots-out/web with .../native. Run by native-shots.mjs."""
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageStat

out = Path(sys.argv[1])
rows = []
for web in sorted((out / "web").glob("*.png")):
    pair = []
    for side in ("web", "native"):
        im = Image.open(out / side / web.name).convert("RGBA")
        pair.append(Image.alpha_composite(Image.new("RGBA", im.size, (128, 150, 170, 255)), im).convert("RGB"))
    diff = ImageChops.difference(*pair).convert("L")
    mean = ImageStat.Stat(diff).mean[0]
    # Edges land a hair apart between painters; a smoothed difference shows real ones.
    soft = ImageChops.difference(*(p.filter(ImageFilter.BoxBlur(2)) for p in pair)).convert("L")
    off = sum(soft.histogram()[16:]) / (soft.width * soft.height) * 100
    rows.append((off, mean, web.stem, pair, diff))
rows.sort(key=lambda r: (-r[0], -r[1]))
print(f"{len(rows)} compared; mean difference {sum(r[1] for r in rows) / len(rows):.3f} of 255; "
      f"visibly off pixels: worst {rows[0][0]:.2f}%, over 0.5%: {sum(r[0] > 0.5 for r in rows)}")
for off, mean, name, *_ in rows[:14]:
    print(f"  {off:6.2f}%  mean {mean:5.2f}  {name}")
w, h = rows[0][3][0].size
n = min(8, len(rows))
sheet = Image.new("RGB", (w * 3, (h + 14) * n), "white")
for i, (off, _, name, pair, diff) in enumerate(rows[:n]):
    y = i * (h + 14)
    ImageDraw.Draw(sheet).text((4, y + 1), f"{name}  {off:.2f}%   (Edge | native | difference x4)", fill="black")
    for k, im in enumerate((*pair, diff.point(lambda v: min(255, v * 4)).convert("RGB"))):
        sheet.paste(im, (k * w, y + 14))
sheet.save(out / "worst.png")
