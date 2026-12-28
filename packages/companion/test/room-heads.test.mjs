import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('every drawing of the four has its head measured (scripts/measure-heads.py after an atlas changes)', async () => {
  const text = await readFile(new URL('../src/living-world/room/heads.mjs', import.meta.url), 'utf8');
  for (const [cat, skin] of Object.entries({ dd: 'xianxian-director', xx: 'xianxian-base', yy: 'yanyan', ss: 'naigai' })) {
    const world = JSON.parse(await readFile(new URL(`../assets/skins/${skin}/world.json`, import.meta.url), 'utf8'));
    assert.equal(text.match(new RegExp(`  ${cat}: '([A-U]+)',`))?.[1].length, world.frames.length, skin);
  }
});
