# Turns the site's photo into a picture of a stone engraving: the dark shapes cut deep, the sky and water as
# engraver's lines that thicken with the tone, all in the grey of the stone and lit from the upper left.
# Usage: python3 tools/engraving/engrave.py <photo> public/sim/zhangjiajie/engraving.webp "CADEN SUN"  (needs Pillow and numpy)
import sys, numpy as np
from PIL import Image, ImageFilter, ImageDraw, ImageFont
src, out = sys.argv[1], sys.argv[2]
W, H = 768, 1024
im = Image.open(src).convert("L")
# Crop to the slab's shape, keeping the figure and the tree.
w, h = im.size
m = 46
pw, ph = W - 2 * m, H - 150 - m
ch = int(w * ph / pw)
photo = im.crop((0, h - ch, w, h)).resize((pw, ph), Image.LANCZOS)
im = Image.new("L", (W, H), 128); im.paste(photo, (m, m))
g = np.asarray(im.filter(ImageFilter.GaussianBlur(1.2)), dtype=np.float32) / 255
soft = np.asarray(im.filter(ImageFilter.GaussianBlur(5)), dtype=np.float32) / 255
rng = np.random.default_rng(7)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
# The silhouettes: cut deep and flat.
dark = np.clip((0.27 - g) / 0.07, 0, 1)
# Engraver's lines: level across the picture, bending a little with the tone, wider where the picture is darker.
tone = np.clip((soft - 0.3) / 0.55, 0, 1) ** 0.8
period = 8.0
phase = (yy + 5 * np.sin(xx / 70) + 14 * soft) / period
wave = 0.5 + 0.5 * np.cos(phase * 2 * np.pi)
width = 0.06 + 0.6 * (1 - tone)
line = np.clip((wave - (1 - width)) / 0.14, 0, 1) * (1 - dark)
depth = np.maximum(dark, 0.5 * line)
# A border round the picture, and room for the name under it.
frame = np.zeros((H, W), np.float32)
inner = (xx > m) & (xx < W - m) & (yy > m) & (yy < H - 150)
depth = np.where(inner, depth, 0)
edge = Image.new("L", (W, H), 0); d = ImageDraw.Draw(edge)
d.rectangle([m - 12, m - 12, W - m + 12, H - 150 + 12], outline=255, width=5)
for name in ["/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf"]:
    try: font = ImageFont.truetype(name, 50); break
    except OSError: font = None
text = sys.argv[3]
box = d.textbbox((0, 0), text, font=font)
d.text(((W - box[2] + box[0]) / 2 - box[0], H - 112), text, fill=200, font=font)
depth = np.maximum(depth, np.asarray(edge.filter(ImageFilter.GaussianBlur(0.8)), np.float32) / 255)
depth_img = Image.fromarray((depth * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1))
dep = np.asarray(depth_img, np.float32) / 255
# Lit from the upper left: the cut's far edges catch the light and its near edges are in shadow.
gx = np.roll(dep, -1, 1) - np.roll(dep, 1, 1)
gy = np.roll(dep, -1, 0) - np.roll(dep, 1, 0)
light = (gx + gy) * 1.5
# The stone: grey granite, mottled and speckled, and darker with dirt in the cuts.
mottle = np.asarray(Image.fromarray((rng.random((H // 16, W // 16)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC).filter(ImageFilter.GaussianBlur(6)), np.float32) / 255
speck = rng.random((H, W)).astype(np.float32)
base = 0.6 + 0.1 * (mottle - 0.5) + 0.07 * (speck - 0.5)
shade = base * (1 - 0.34 * dep) + light
rgb = np.stack([shade * 1.0, shade * 0.985, shade * 0.95], -1)
Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8)).save(out, quality=72, method=6)
print(out)
