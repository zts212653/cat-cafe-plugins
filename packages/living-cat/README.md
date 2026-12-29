# `@clowder-ai/living-cat`

[English Guide](README.en.md)

活猫身体引擎与按动作按需装图模块（纯浏览器 ESM，零外部依赖，不包含任何猫图片资产）。

## 包含内容

- `src/cat.mjs`：活猫身体状态机（`Cat`）——姿势边过渡（`SS` / `FS` / `LOAF` / `NAP` / `ST`）、按 `dx` 步距规划的走路、抛物线跳跃（按包数据自适配 `hop-over` 或 `jump-up`/`jump-down`）、落地跳过帧（数据字段 `skipFrames`）与帧绘制（`drawCatFrame`）。
- `src/sheets.mjs`：按动作按需装图与共享 LRU 内存池（`createAtlasPool` / `createSheetCache`）——由调用方注入 `loadImage`（兼容无 `fetch` 的静态桌面页），常驻仅保留基础站坐趴睡、基本走路、转身与姿势过渡及道具图，其余动作按需加载、闲置自动 `close()` 释放。
- `scripts/slice-pack.py`：从同一份高分辨率原包按动作切成独立 `.webp` 图条并保持原始帧号不变，按参数输出不同缩放档位（桌面与网页共用一套切图逻辑）。
