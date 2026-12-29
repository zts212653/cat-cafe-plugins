#!/usr/bin/env python3
"""Slice a living-cat world pack into per-clip .webp sheets while preserving every original frame index.

One slicer, two scale tiers (desktop 0.37 / web 0.60; director stays 0.45):
- Original `world.frames` length and every frame index stay 100% identical (keeps room/heads.mjs & joins intact).
- Every `props` tile, single-frame `hub-*`, and any frame shared across multiple clips go into a tiny resident
  `core-base.webp` (atlas 0).
- Every multi-frame clip's own unique frames are packed tightly into its own `<clip>.webp` sheet so the runtime
  loads only active clips and closes idle decoded bitmaps.
- Unused frames (not referenced by any clip) become 1x1 placeholders on atlas 0 so zero texture bytes are wasted
  while preserving every frame index.

Usage:
  python3 slice-pack.py --src <dir> --out <dir> --scale <float> [--mjs <name.mjs>] [--skip-frames clip=a,b,c]
"""
import argparse
import hashlib
import json
import math
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from PIL import Image


def load_source(src_dir, mjs_name=None):
    if mjs_name:
        mjs_path = os.path.join(src_dir, mjs_name)
        js = (
            f"import({json.dumps(mjs_path)}).then(m => "
            "process.stdout.write(JSON.stringify(m.default || Object.values(m)[0])))"
        )
        out = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout
        return json.loads(out)
    with open(os.path.join(src_dir, "world.json"), "r", encoding="utf-8") as f:
        return json.load(f)


def safe_sheet_name(clip_name):
    return "c-" + re.sub(r"[^A-Za-z0-9._-]+", "_", clip_name) + ".webp"


def pack_rects(items, max_width=2048, pad=2):
    """Simple shelf packer preserving insertion order; returns (sheet_img, placements)."""
    if not items:
        im = Image.new("RGBA", (2, 2), (0, 0, 0, 0))
        return im, []
    # Sort tallest-first for compact packing while keeping output mapped by original key
    ordered = sorted(enumerate(items), key=lambda kv: (-kv[1].height, -kv[1].width))
    x = 0
    y = 0
    row_h = 0
    max_x = 0
    coords = [None] * len(items)
    for idx, im in ordered:
        w, h = im.size
        if x > 0 and x + w > max_width:
            x = 0
            y += row_h + pad
            row_h = 0
        coords[idx] = (x, y, w, h)
        x += w + pad
        if x - pad > max_x:
            max_x = x - pad
        if h > row_h:
            row_h = h
    sheet_w = max(2, max_x)
    sheet_h = max(2, y + row_h)
    sheet = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
    for im, (px, py, _, _) in zip(items, coords):
        sheet.paste(im, (px, py))
    return sheet, coords


def resize_crop(atlas_im, x, y, w, h, ratio):
    crop = atlas_im.crop((x, y, x + w, y + h))
    if abs(ratio - 1.0) < 1e-6:
        return crop
    nw = max(1, round(w * ratio))
    nh = max(1, round(h * ratio))
    return crop.resize((nw, nh), Image.LANCZOS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="Source pack directory containing world.json (or --mjs) + atlases")
    ap.add_argument("--out", required=True, help="Output directory for sliced world.json and per-clip .webp sheets")
    ap.add_argument("--scale", type=float, required=True, help="Target scale (e.g. 0.37 desktop, 0.6 web, 0.45 director)")
    ap.add_argument("--mjs", default=None, help="Optional .mjs data file name in --src instead of world.json")
    ap.add_argument("--quality", type=int, default=84, help="WebP quality (default 84)")
    ap.add_argument("--alpha-quality", type=int, default=90, help="WebP alpha quality (default 90)")
    ap.add_argument("--method", type=int, default=5, help="WebP compression method 0..6 (default 5)")
    ap.add_argument(
        "--skip-frames",
        action="append",
        default=[],
        help="Optional clip=i1,i2,... data-driven skipFrames annotation (e.g. hop-over=14,15,...,30)",
    )
    args = ap.parse_args()

    src_data = load_source(args.src, args.mjs)
    src_scale = float(src_data["scale"])
    ratio = min(1.0, args.scale / src_scale)
    target_scale = round(src_scale * ratio, 6)
    if abs(target_scale - args.scale) < 1e-4:
        target_scale = args.scale

    # Load source atlases
    src_atlases = [
        Image.open(os.path.join(args.src, name)).convert("RGBA")
        for name in src_data["atlases"]
    ]

    clips = src_data["clips"]
    frames = src_data["frames"]
    props = src_data.get("props") or {}

    # Map each frame index to the set of clips referencing it
    frame_clips = {}
    for clip_name, clip in clips.items():
        for fi in clip.get("frames", []):
            frame_clips.setdefault(fi, set()).add(clip_name)

    # Decide which frames go into atlas 0 (`core-base.webp`):
    # 1. All single-frame `hub-*` clips
    # 2. Any frame shared by >1 clips (e.g. director's 37 shared frames)
    # 3. All `props` tiles
    core_frame_indices = []
    core_frame_set = set()
    clip_own_frames = {}

    for fi, owners in sorted(frame_clips.items()):
        if len(owners) > 1:
            core_frame_indices.append(fi)
            core_frame_set.add(fi)
        else:
            only = next(iter(owners))
            if only.startswith("hub-") and len(clips[only].get("frames", [])) <= 2:
                core_frame_indices.append(fi)
                core_frame_set.add(fi)
            else:
                clip_own_frames.setdefault(only, []).append(fi)

    # Prepare output directory (remove stale .webp files first)
    os.makedirs(args.out, exist_ok=True)
    for existing in os.listdir(args.out):
        if existing.endswith(".webp"):
            os.remove(os.path.join(args.out, existing))

    new_frames = [None] * len(frames)
    new_atlases = ["core-base.webp"]
    save_jobs = []

    # 1. Build atlas 0 (`core-base.webp`): 1x1 transparent corner + core hub/shared frames
    core_items = [Image.new("RGBA", (2, 2), (0, 0, 0, 0))]  # index 0 = placeholder for unused frames
    core_frame_slots = []
    for fi in core_frame_indices:
        ax, ay, w, h, ox, oy, aid = frames[fi]
        im = resize_crop(src_atlases[aid], ax, ay, w, h, ratio)
        core_frame_slots.append((fi, ox, oy, len(core_items)))
        core_items.append(im)

    core_sheet, core_coords = pack_rects(core_items, max_width=2048, pad=2)
    save_jobs.append((core_sheet, os.path.join(args.out, "core-base.webp")))
    ph_x, ph_y, _, _ = core_coords[0]

    for fi, ox, oy, slot in core_frame_slots:
        nx, ny, nw, nh = core_coords[slot]
        new_frames[fi] = [nx, ny, nw, nh, ox, oy, 0]

    # 1b. Keep props tiles on their own dedicated tiny resident sheet (`props.webp`)
    # so tests and draw layers can cleanly distinguish prop sprites from cat body frames.
    new_props = {}
    prop_items = []
    prop_slots = []
    for prop_name, prop in props.items():
        prop_copy = json.loads(json.dumps(prop))
        tile = prop_copy.get("tile")
        if tile and len(tile) >= 4:
            px, py, pw, ph = tile[0], tile[1], tile[2], tile[3]
            paid = tile[4] if len(tile) > 4 else 0
            im = resize_crop(src_atlases[paid], px, py, pw, ph, ratio)
            prop_slots.append((prop_name, prop_copy, len(prop_items)))
            prop_items.append(im)
        else:
            new_props[prop_name] = prop_copy

    if prop_items:
        props_aid = len(new_atlases)
        new_atlases.append("props.webp")
        props_sheet, props_coords = pack_rects(prop_items, max_width=2048, pad=2)
        save_jobs.append((props_sheet, os.path.join(args.out, "props.webp")))
        for prop_name, prop_copy, slot in prop_slots:
            nx, ny, nw, nh = props_coords[slot]
            prop_copy["tile"] = [nx, ny, nw, nh, props_aid]
            new_props[prop_name] = prop_copy

    # 2. Build one dedicated .webp sheet per multi-frame clip (sorted deterministically)
    for clip_name in sorted(clip_own_frames.keys()):
        fis = clip_own_frames[clip_name]
        sheet_name = safe_sheet_name(clip_name)
        aid = len(new_atlases)
        new_atlases.append(sheet_name)
        items = []
        meta = []
        for fi in fis:
            ax, ay, w, h, ox, oy, src_aid = frames[fi]
            items.append(resize_crop(src_atlases[src_aid], ax, ay, w, h, ratio))
            meta.append((fi, ox, oy))
        sheet_im, coords = pack_rects(items, max_width=2048, pad=2)
        save_jobs.append((sheet_im, os.path.join(args.out, sheet_name)))
        for (fi, ox, oy), (nx, ny, nw, nh) in zip(meta, coords):
            new_frames[fi] = [nx, ny, nw, nh, ox, oy, aid]

    # 3. Fill unused frame slots with 1x1 placeholder on atlas 0 so frame indices never shift
    for fi in range(len(frames)):
        if new_frames[fi] is None:
            _, _, _, _, ox, oy, _ = frames[fi]
            new_frames[fi] = [ph_x, ph_y, 1, 1, ox, oy, 0]

    # Save all WebP sheets in parallel
    def _save(job):
        im, dest = job
        im.save(
            dest,
            format="WEBP",
            quality=args.quality,
            alpha_quality=args.alpha_quality,
            method=args.method,
        )
        return dest, im.width * im.height * 4, os.path.getsize(dest)

    with ThreadPoolExecutor(max_workers=8) as ex:
        saved = list(ex.map(_save, save_jobs))

    # Build output world.json preserving all original fields & clip metadata
    out_data = json.loads(json.dumps(src_data))
    out_data["scale"] = target_scale
    out_data["atlases"] = new_atlases
    out_data["frames"] = new_frames
    if "props" in out_data or new_props:
        out_data["props"] = new_props

    # Apply optional data-driven skipFrames annotations
    for spec in args.skip_frames:
        if "=" not in spec:
            raise ValueError(f"invalid --skip-frames {spec!r}; expected clip=i1,i2,...")
        cname, raw_list = spec.split("=", 1)
        if cname not in out_data["clips"]:
            raise ValueError(f"--skip-frames references unknown clip {cname!r}")
        out_data["clips"][cname]["skipFrames"] = [int(v) for v in raw_list.split(",") if v.strip()]

    # Strip any local workspace source path before writing public pack metadata
    out_data.pop("source", None)

    # Strict invariants check before writing world.json
    assert len(out_data["frames"]) == len(src_data["frames"]), "frame count changed!"
    for cname, orig_c in src_data["clips"].items():
        assert out_data["clips"][cname]["frames"] == orig_c["frames"], f"clip {cname} frame indices changed!"

    world_path = os.path.join(args.out, "world.json")
    with open(world_path, "w", encoding="utf-8") as f:
        json.dump(out_data, f, separators=(",", ":"))

    total_bytes = sum(s[2] for s in saved) + os.path.getsize(world_path)
    total_decoded = sum(s[1] for s in saved)
    print(
        json.dumps(
            {
                "out": args.out,
                "scale": target_scale,
                "frames": len(new_frames),
                "sheets": len(new_atlases),
                "diskMB": round(total_bytes / 1e6, 2),
                "totalDecodedMB": round(total_decoded / 1e6, 1),
            }
        )
    )


if __name__ == "__main__":
    main()
