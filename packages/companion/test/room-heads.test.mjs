import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { headIn } from '../src/living-world/room/heads.mjs';

test('every drawing of the four has its head measured (scripts/measure-heads.py after an atlas changes)', async () => {
  const text = await readFile(new URL('../src/living-world/room/heads.mjs', import.meta.url), 'utf8');
  for (const [cat, skin] of Object.entries({ dd: 'xianxian-director', xx: 'xianxian-base', yy: 'yanyan', ss: 'naigai' })) {
    const world = JSON.parse(await readFile(new URL(`../assets/skins/${skin}/world.json`, import.meta.url), 'utf8'));
    assert.equal(text.match(new RegExp(`  ${cat}: '([A-U]+)',`))?.[1].length, world.frames.length, skin);
  }
});

// The owner 12-29: 「一走路就看地上」. Half of 宪宪's round had the head down, and five of his other strides had it down all the way.
test('宪宪 walks with the head up, start to stop', async () => {
  const { frames, clips } = JSON.parse(await readFile(new URL('../assets/skins/xianxian-base/world.json', import.meta.url), 'utf8'));
  const top = i => frames[i][5], standing = top(clips['hub-ST'].frames[0]);   // canvas px, his ears highest
  for (const [name, clip] of Object.entries(clips).filter(([, c]) => c.kind === 'walk' && c.look == null)) {
    const low = Math.max(...clip.frames.map(top)) - standing;
    assert.ok(low <= 10, `${name}: his head sinks ${low} px under where it is when he stands`);
  }
  // what he does on the way leaves from a drawing with the head up, so nothing drops at the join
  for (const [name, clip] of Object.entries(clips).filter(([, c]) => (c.alt ?? c.look) != null)) {
    const from = top(clips.walk.frames[clip.alt ?? clip.look]), first = top(clip.frames[0]);
    assert.ok(Math.abs(first - from) <= 6, `${name}: ${from} to ${first} where it begins`);
  }
});

// low on all fours his back and his tail stand higher than his head; what he says stood over them while 小导演 went for the paper ball
test('crouching, pouncing and at a run his head is in the front half of him', async () => {
  for (const [cat, skin, names] of [['dd', 'xianxian-director', ['crouch-wait', 'launch', 'ball-pounce', 'gallop', 'skid']], ['xx', 'xianxian-base', ['hop-over', 'carry-put']], ['yy', 'yanyan', ['hop-over', 'carry-put']]]) {
    const { clips } = JSON.parse(await readFile(new URL(`../assets/skins/${skin}/world.json`, import.meta.url), 'utf8'));
    for (const name of names) for (const [i, frame] of clips[name].frames.entries()) assert.ok(headIn(cat, frame) >= 0.6, `${cat} ${name} ${i}: ${headIn(cat, frame)}`);
  }
});
