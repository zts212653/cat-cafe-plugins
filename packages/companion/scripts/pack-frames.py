"""Each cat's own frame, and what is his on it (src/frames.css), cut out of the drawings on plain green.
usage: pack-frames.py <folder with director, xianxian, yanyan, naigai, naigai-dollop .png> <yanyan-ahoge.png>
Prints for each frame what frames.css has to know: where its plain edges begin (t r b l), in px of the drawing and of the picture."""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd

DRAWN, AHOGE, OUT, WIDE = sys.argv[1], sys.argv[2], 'assets/skins/frames/', 760
CREAM, INK, CARAMEL = (255, 250, 242), (62, 60, 62), (206, 150, 100)
# the frame, his thing on the same sheet (name, where, how wide), where the plain edges begin (t r b l); measured by hand 2026-12-28
FRAMES = {
    'director': ((52, 111, 1484, 712), ('clap', (54, 824, 1482, 931), 700), (70, 64, 64, 92)),
    'xianxian': ((56, 38, 1479, 606), ('ball', (596, 654, 935, 987), 160), (110, 150, 150, 110)),
    'yanyan': ((26, 29, 1508, 743), None, (205, 185, 180, 205)),
    'naigai': ((13, 48, 1519, 664), ('foam', (33, 730, 1501, 1006), 700), (210, 210, 210, 210)),
}


def ungreen(path):
    c = np.asarray(Image.open(path).convert('RGB')).astype(float)
    key = np.median(c[:12].reshape(-1, 3), 0)
    more = c[..., 1] - np.maximum(c[..., 0], c[..., 2])
    a = 1 - np.clip((more - 8) / (key[1] - max(key[0], key[2]) - 16), 0, 1)
    a[a < .06] = 0
    f = np.clip(np.where(a[..., None] > 0, (c - (1 - a[..., None]) * key) / np.maximum(a[..., None], .06), 0), 0, 255)
    edge = (nd.distance_transform_edt(a > .02) <= 4) & (a > 0)
    lo, hi = np.minimum(f[edge, 0], f[edge, 2]), np.maximum(f[edge, 0], f[edge, 2])
    f[edge, 1] = np.minimum(f[edge, 1], lo + .55 * (hi - lo))
    return Image.fromarray(np.dstack([f, a * 255]).round().astype('uint8'), 'RGBA')


def rim(im, d, colour):
    """a light edge round it, so that ink is seen on a dark desktop too"""
    big = Image.new('RGBA', (im.width + 2 * d + 4, im.height + 2 * d + 4))
    big.paste(im, (d + 2, d + 2))
    a = np.asarray(big)[..., 3] / 255.
    w = np.clip(d + .5 - nd.distance_transform_edt(a < .5), 0, 1)
    under = Image.fromarray(np.dstack([np.full(a.shape, v, 'uint8') for v in colour] + [(w * 255).round().astype('uint8')]), 'RGBA')
    under.alpha_composite(big)
    return under


def biggest(mask):
    lab, n = nd.label(mask)
    return lab == 1 + int(np.argmax(nd.sum(mask, lab, range(1, n + 1))))


def tuft():
    """his ahoge as on his head: silver with an inked edge, and its star big enough to be seen"""
    c = np.asarray(ungreen(AHOGE)).astype(float)
    seen = c[..., 3] > 0
    gold = nd.binary_dilation(biggest((c[..., 0] > 150) & (c[..., 0] - c[..., 2] > 60) & seen), iterations=4) & seen
    hair, star = c.copy(), c.copy()
    hair[gold, 3] = 0
    hair[~biggest(hair[..., 3] > 60), 3] = 0
    star[~gold, 3] = 0
    hair[..., :3] = np.clip(np.array([236, 233, 230]) + (hair[..., :3].mean(2, keepdims=True) - 45) * .35, 0, 255)
    hair, star = (Image.fromarray(v.round().astype('uint8'), 'RGBA') for v in (hair, star))
    h, s = hair.getbbox(), star.getbbox()
    star = star.crop(s)
    star = rim(rim(star.resize((round(star.width * 2.6), round(star.height * 2.6)), Image.LANCZOS), 6, INK), 6, CREAM)
    both = Image.new('RGBA', (700, 700))
    both.alpha_composite(rim(rim(hair.crop(h), 7, INK), 7, CREAM), (100, 200))
    both.alpha_composite(star, (round((s[0] + s[2]) / 2 - h[0] + 122 - star.width / 2), round((s[1] + s[3]) / 2 - h[1] + 204 - star.height / 2)))
    return both.crop(both.getbbox())


def save(im, wide, name, quality):
    im = im.resize((wide, round(im.height * wide / im.width)), Image.LANCZOS)
    im.save(f'{OUT}{name}.webp', quality=quality, alpha_quality=92, method=6)
    print(name, im.size)


for cat, (box, thing, edge) in FRAMES.items():
    sheet = ungreen(f'{DRAWN}/{cat}.png')
    im = sheet.crop(box)
    if cat == 'yanyan':
        im, edge = rim(im, 8, CREAM), tuple(v + 10 for v in edge)
    save(im, WIDE, cat, 94)
    print('  edges in the drawing', edge, 'in the picture', [round(v * WIDE / im.width) for v in edge])
    if thing:
        save(sheet.crop(thing[1]), thing[2], f'{cat}-{thing[0]}', 92)
save(tuft(), 200, 'yanyan-tuft', 92)
drop = ungreen(f'{DRAWN}/naigai-dollop.png')
drop = drop.crop(drop.getbbox())
drop.thumbnail((230, 230), Image.LANCZOS)
drop = rim(drop, 5, CARAMEL)
save(drop, drop.width, 'naigai-dollop', 92)
