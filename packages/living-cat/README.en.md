# `@clowder-ai/living-cat`

[中文说明](README.md)

Pure-browser, zero-dependency ESM living-cat body engine and on-demand clip-sheet loader. Code only — no cat artwork is bundled in this package.

## Contents

- `src/cat.mjs`: `Cat` body state machine (pose-graph transitions, `dx`-fitted walking, parabolic jumps adapting to `hop-over` or `jump-up`/`jump-down`, data-driven `skipFrames`, and `drawCatFrame`).
- `src/sheets.mjs`: `createAtlasPool` and `createSheetCache` for on-demand clip atlas loading and shared-budget LRU eviction (`bitmap.close()`), accepting an injected `loadImage` loader so `connect-src 'none'` static surfaces need no `fetch`.
- `scripts/slice-pack.py`: single slicer producing per-clip `.webp` sheets from one high-resolution source pack at configurable scales while preserving original frame indices.
