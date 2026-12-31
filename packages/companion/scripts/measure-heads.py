#!/usr/bin/env python3
"""Where the head is in each drawing of the four cats: what one of them says stands over it (src/living-world/lines.mjs).

    python3 -I scripts/measure-heads.py      (writes src/living-world/room/heads.mjs; run it again after an atlas changes)

The middle of what is drawn in the top part of a frame, of what is as thick as a head only: a tail can stand higher than
the head, but it is thin. One letter per frame, in the order of world.json's frames: A the picture's left edge, K its middle, U its
right edge."""
import json
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CATS = {"dd": "xianxian-director", "xx": "xianxian-base", "yy": "yanyan", "ss": "naigai"}
TOP = 0.22  # of his standing height
THICK = (0.26, 0.2, 0.14)  # so thick is a head, seen from the side or low a little less
FRONT = 0.55  # on his feet his back can be as high as his head: there only what lies before this counts
# on all fours like in his walk, and lower: his back or his tail is the highest of him, and still no head
LOW = set(
    "hub-CROUCH ws-to-crouch crouch-wait launch ball-pounce pounce-to-ss leap-catch gallop run skid brake jump-down "
    "ws-to-climb-down climb-down-to-ws SS_IDLE_STRETCH hop-over carry-put".split()
)


def around(marks, size):
    """how many of `marks` lie in the square of `size` that starts at each place"""
    total = np.pad(marks.astype(np.int32).cumsum(0).cumsum(1), ((1, 0), (1, 0)))
    return total[size:, size:] - total[:-size, size:] - total[size:, :-size] + total[:-size, :-size]


def broad(drawn, least):
    """what is drawn, without everything narrower than `least` one way or the other"""
    whole = around(np.pad(drawn, least), least) == least * least  # a full square starts here
    return (around(np.pad(whole, ((least - 1, 0), (least - 1, 0))), least) > 0)[least:, least:][: drawn.shape[0], : drawn.shape[1]]


def heads(skin):
    folder = ROOT / "assets/skins" / skin
    world = json.loads((folder / "world.json").read_text())
    sheets = [np.asarray(Image.open(folder / name).convert("RGBA"))[:, :, 3] > 100 for name in world["atlases"]]
    stand = world["standH"] * world["scale"]
    clips = [clip for name, clip in world["clips"].items() if clip.get("kind") == "walk" or clip.get("hub") == "ST" or name in LOW]
    afoot = {frame for clip in clips for frame in clip["frames"]}
    letters = []
    for at, (x, y, w, h, _ox, _oy, *sheet) in enumerate(world["frames"]):
        drawn = sheets[sheet[0] if sheet else 0][y : y + h, x : x + w]
        for least in THICK:
            thick = broad(drawn, int(least * stand))
            if at in afoot:
                thick[:, : int(FRONT * w)] = False
            rows = np.flatnonzero(thick.any(1))
            if len(rows):
                break
        across = np.nonzero(thick[rows[0] : rows[0] + int(TOP * stand)])[1] if len(rows) else []
        letters.append(chr(65 + round(20 * float(np.mean(across)) / w)) if len(across) else "K")
    return "".join(letters)


lines = [f"  {cat}: '{heads(skin)}'," for cat, skin in CATS.items()]
(ROOT / "src/living-world/room/heads.mjs").write_text(
    "// Written by scripts/measure-heads.py from the atlases: where the head is in each frame, A its left edge ... U its right.\n"
    "const HEADS = {\n" + "\n".join(lines) + "\n};\n"
    "/** 0..1 across the picture as it is drawn on the sheet (he faces right there) */\n"
    "export const headIn = (cat, frame) => ((HEADS[cat]?.charCodeAt(frame) || 75) - 65) / 20;\n"
)
