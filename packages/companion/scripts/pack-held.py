"""The eight drawings of a cat in your hand, cut out already, as one sheet and its table (src/living-world/room/held-table.mjs).
usage: pack-held.py <folder with {name}-{scruff,hug}.png>
grip: where your hand has him in the cut-out; tall: how high he is drawn, of his standing height (his head as big as in his own
drawings); head: how far across the picture its middle is. Measured by hand 2026-12-28."""
import json, sys
from PIL import Image

SIZE = 340
CATS = {
    'dd': ('director', {'scruff': ((87, 234), 1.38, .52), 'hug': ((195, 690), 1.52, .39)}),
    'xx': ('xianxian', {'scruff': ((121, 232), 1.44, .57), 'hug': ((205, 690), 1.48, .42)}),
    'yy': ('yanyan', {'scruff': ((100, 251), 1.42, .53), 'hug': ((200, 658), 1.58, .39)}),
    'ss': ('naigai', {'scruff': ((80, 264), 1.33, .45), 'hug': ((167, 749), 1.41, .37)}),
}
sheet, x, table = Image.new('RGBA', (1600, SIZE)), 0, {}
for cat, (name, poses) in CATS.items():
    table[cat] = {}
    for how, (grip, tall, head) in poses.items():
        im = Image.open(f'{sys.argv[1]}/{name}-{how}.png').convert('RGBA')
        k = SIZE / im.height
        w = round(im.width * k)
        sheet.paste(im.resize((w, SIZE), Image.LANCZOS), (x, 0))
        table[cat][how] = dict(tile=[x, 0, w, SIZE], grip=[round(grip[0] * k), round(grip[1] * k)], tall=tall, head=head)
        x += w + 4
sheet.crop((0, 0, x, SIZE)).save('assets/skins/room/held.webp', quality=88, alpha_quality=90, method=6)
with open('src/living-world/room/held-table.mjs', 'w') as f:
    f.write('// Written by scripts/pack-held.py: a cat in your hand, by the scruff or on it (assets/skins/room/held.webp).\nexport const HELD = {\n')
    for cat, poses in table.items():
        f.write(f'  {cat}: {{\n')
        for how, t in poses.items():
            f.write(f"    {how}: {{ tile: {t['tile']}, grip: {t['grip']}, tall: {t['tall']}, head: {t['head']} }},\n")
        f.write('  },\n')
    f.write('};\n')
