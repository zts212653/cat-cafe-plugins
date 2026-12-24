// He is alive while nothing is asked of him (the owner 12-24: 「我感觉还是呆板了点」; opus55's second look the same day): his ball does
// not come out of nothing, he does not tread on his sheet, he hardly ever holds still between his loops.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saved, until, world, WORLD } from './living-world-fixture.mjs';

const SEEDS = [1, 2, 3, 4, 5, 6];
const alone = (seed, scene = {}) => { const w = world({ seed }); w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.5 }, ball: null, paper: null, ...scene })); return w; };

test('a ball of his own rolls in from the edge he faces and stops before his paws; he bats it there', () => {
  let came = 0;
  for (const seed of SEEDS) {
    const w = alone(seed), W = w.engine.view.W; let was = null, batted = 0;
    for (let n = 0; n < 6; n++) { w.brain.extrasNext({ ball: true, settle: false, groom: false }); w.run(60000, () => {
      const i = w.brain.info(), b = i.ball;
      if (b && !was) { came++; assert.ok(b.x < 5 || b.x > W - 5, `seed ${seed}: in over the edge (${b.x})`); assert.equal(Math.sign(b.x - i.fx), i.facing, 'on the side he faces'); }
      if (b && was && !i.play) assert.ok(Math.abs(b.x - was.x) < 60, `seed ${seed}: never somewhere else at once`);
      if (i.clip === 'ball-bat') batted++;
      was = b;
    }); }
    assert.ok(batted, `seed ${seed}: he plays with it`);
  }
  assert.ok(came >= SEEDS.length);
});

test('his ball lies somewhere else: he goes after it there, no second one comes', () => {
  let played = 0;
  for (const seed of SEEDS) {
    const w = alone(seed, { ball: { x: 0.9, h: 0, ceil: false } }), { x } = w.brain.ballState();
    // two minutes: longer than that it does not lie about
    if (!until(w, 118000, i => { if (!w.brain.S.idle?.ball) { w.brain.draftNext(false); w.brain.extrasNext({ ball: true, settle: false, groom: false }); } return i.play?.startsWith('ball'); })) continue;
    played++;
    assert.equal(w.brain.ballState().x, x, `seed ${seed}: the one that lay there`);
    assert.ok(until(w, 40000, i => !i.play && Math.abs(i.fx - i.ball.x) < 2.5 * i.size), `seed ${seed}: by it`);
  }
  assert.ok(played >= 4, `${played} of ${SEEDS.length}`);
});

test('his way leads over the sheet by him: it is gone before he is on it', () => {
  let went = 0;
  for (const seed of SEEDS) for (const [at, to] of [[0.3, 1200], [0.7, 1200], [0.6, 150], [0.4, 150]]) {
    const w = alone(seed); w.brain.walkTo(at * w.engine.view.W);
    assert.ok(until(w, 20000, i => i.settled)); w.engine.give('draft');
    assert.ok(until(w, 20000, i => i.draft) && until(w, 30000, i => !i.draft && i.settled && i.sheet));
    const [x0, x1] = w.brain.info().sheet, { fx } = w.brain.cat;
    w.brain.walkTo(to);
    const over = ((x0 + x1) / 2 - fx) * (to - (x0 + x1) / 2) > 0; went += over;
    assert.ok(until(w, 20000, i => { if (over && i.sheet && Math.abs(i.fx - (x0 + x1) / 2) < 0.5 * (x1 - x0)) assert.fail(`seed ${seed}: he treads on it`); return i.settled && Math.abs(i.fx - to) < 60; }));
  }
  assert.ok(went > 4, `${went} ways led over it`);
});

test('while he waits for the sheet to go your hand and a toy reach him at once', () => {
  let waited = 0;
  for (const seed of SEEDS) for (const toy of [false, true]) {
    const w = alone(seed); w.brain.walkTo(0.3 * w.engine.view.W);
    assert.ok(until(w, 20000, i => i.settled)); w.engine.give('draft');
    assert.ok(until(w, 20000, i => i.draft) && until(w, 30000, i => !i.draft && i.settled && i.sheet && i.hub === 'FS'));
    const [x0, x1] = w.brain.info().sheet, { fx } = w.brain.cat, side = Math.sign((x0 + x1) / 2 - fx);
    w.brain.walkTo(fx + side * 500);
    if (!until(w, 3000, i => i.kind === 'hub' && i.hub === 'FS' && w.brain.cat.holdMs > 300)) continue;
    waited++;
    if (toy) { w.engine.give('ball'); assert.ok(until(w, 200, i => i.play), `seed ${seed}: the toy`); continue; }
    const b = w.engine.anchorRect(), at = [b.x + b.width / 2, b.y + b.height * 0.6];
    w.engine.pointerMove(...at); w.engine.pointerDown(...at);
    assert.ok(until(w, 200, i => i.react), `seed ${seed}: your hand`);
  }
  assert.ok(waited > 4, `${waited}`);
});

test('his way ends on a sheet lying further off: it goes too, from whichever side he comes', () => {
  for (const seed of SEEDS) for (const from of [0.25, 0.75]) {
    const w = alone(seed, { pose: { hub: 'SS', facing: from < 0.5 ? 'right' : 'left', x: from }, paper: { x: 0.5 } }); w.run(100);
    const [x0, x1] = w.brain.info().sheet; w.brain.walkTo(from < 0.5 ? x0 + 0.3 * (x1 - x0) : x1 - 0.3 * (x1 - x0));
    assert.ok(until(w, 20000, i => { assert.ok(!i.sheet || i.fx < x0 - 40 || i.fx > x1 + 40, `seed ${seed}: he treads on it (${i.fx}, ${i.sheet})`); return i.settled && i.fx > x0 && i.fx < x1; }));
  }
});

test('you have seen what he brought: the sheet goes as he gets up, and he is never on it', () => {
  for (const seed of SEEDS) for (const px of [0.3, 0.5, 0.7]) {
    const w = alone(seed, { pose: { hub: 'SS', facing: 'right', x: 0.15 } }), tell = at => w.engine.setHousehold({ here: true, working: 0, askedAt: 0, deliveredAt: at });
    tell(0); w.engine.pointerMove(px * w.engine.view.W, 300); w.run(300); tell(100);
    assert.ok(until(w, 25000, i => i.sheet && i.settled)); w.run(6000);
    const [x0, x1] = w.brain.info().sheet, { fx } = w.brain.cat;
    tell(0);
    assert.ok(until(w, 6000, i => !i.sheet), `seed ${seed}: gone`);
    assert.ok(Math.abs(w.brain.cat.fx - fx) < 2, `seed ${seed}: before he sets out`);
    const t = w.now();
    assert.ok(until(w, 9000, () => Math.abs(w.brain.cat.fx - fx) > 4));
    const over = Math.sign(w.brain.cat.fx - fx) === Math.sign((x0 + x1) / 2 - fx);
    assert.ok(!over || w.now() - t > 450, `seed ${seed}: it has faded before he walks there`);
  }
});

test('between his loops he is on one drawing for a frame or two, not a second', () => {
  let still = 0, all = 0, longest = 0;
  for (const seed of SEEDS) { const w = alone(seed); let run = 0; w.run(600000, () => { all += 16; if (w.brain.info().kind === 'hub') { still += 16; run += 16; longest = Math.max(longest, run); } else run = 0; }); }
  assert.ok(still / all < 0.05, `${(100 * still / all).toFixed(1)} % of the time`);
  assert.ok(longest < 1000, `${longest} ms`);
});

test('when he moves on he goes somewhere else, also from where a play left him', () => {
  for (const seed of SEEDS) {
    const w = alone(seed); let still = 0, worst = 0, x = 0;
    w.run(900000, () => { const { fx } = w.brain.cat; if (Math.abs(fx - x) > 40) { x = fx; still = 0; } else worst = Math.max(worst, still += 16); });
    assert.ok(worst < 100000, `seed ${seed}: ${Math.round(worst / 1000)} s in one place`);
  }
});

test('his idles come by their weight, not the same one twice while there is another; one without any never does', () => {
  const [V1, V2, V3] = ['FS_IDLE_V1', 'FS_IDLE_V2', 'FS_IDLE_V3'];
  const played = (weights = {}) => {
    const clips = Object.fromEntries(Object.entries(WORLD.clips).map(([id, c]) => [id, c.hub === 'FS' && c.kind === 'idle' ? { ...c, weight: +[V1, V2, V3].includes(id) } : c])), n = { [V1]: 0, [V2]: 0, [V3]: 0 }; let was = null, on = null, twice = 0;
    for (const id in weights) clips[id] = { ...clips[id], weight: weights[id] };
    const w = world({ seed: 1, data: { ...WORLD, clips } });
    w.run(900000, () => {
      const { clip, kind } = w.brain.info(), now = kind === 'idle' ? clip : null;
      if (now && now !== on) { if (now in n) { n[now]++; if (now === was) twice++; } was = now; }
      on = now;
    });
    return { ...n, twice };
  };
  const even = played(); assert.equal(even.twice, 0);
  for (const id of [V1, V2, V3]) assert.ok(even[id] > 10, JSON.stringify(even));
  const more = played({ [V1]: 4 }); assert.ok(more[V1] > 1.3 * more[V2] && more[V1] > 1.3 * more[V3], JSON.stringify(more));
  const without = played({ [V3]: 0 }); assert.equal(without[V3], 0); assert.ok(without[V2] > 10);
  const one = played({ [V2]: 0, [V3]: 0 }); assert.equal(one[V2] + one[V3], 0); assert.ok(one.twice > 10, JSON.stringify(one));
});

test('with four idles or more in a pose, two others come before one of them comes back, also when he has moved on', () => {
  const pool = {}; for (const [id, c] of Object.entries(WORLD.clips)) if (c.kind === 'idle' && c.weight !== 0) (pool[c.hub] = pool[c.hub] || []).push(id);
  const rich = Object.keys(pool).filter(hub => pool[hub].length > 3); assert.deepEqual(rich.sort(), ['FS', 'LOAF', 'SS']);
  for (const seed of SEEDS) {
    const w = alone(seed), before = {}; let on = null;
    w.run(600000, () => {
      const { clip, kind } = w.brain.info(), now = kind === 'idle' ? clip : null;
      if (now && now !== on && rich.includes(WORLD.clips[now].hub)) {
        const last = before[WORLD.clips[now].hub] || []; assert.ok(!last.includes(now), `seed ${seed}: ${now} after ${last}`);
        before[WORLD.clips[now].hub] = [now, last[0]];
      }
      on = now;
    });
    for (const hub of rich) assert.ok(before[hub], `seed ${seed}: ${hub}`);
  }
});

test('every pose he rests in has an idle, which starts and ends on its drawing and repeats none', () => {
  const idles = Object.entries(WORLD.clips).filter(([, c]) => c.kind === 'idle');
  for (const hub of ['FS', 'SS', 'LOAF', 'NAP', 'ST']) assert.ok(idles.some(([, c]) => c.hub === hub), hub);
  for (const [name, { frames, exits }] of idles) {
    assert.equal(new Set(frames).size, frames.length, `${name}: no drawing twice`);
    assert.ok(exits[0] === 0 && exits.at(-1) === frames.length - 1, `${name}: from its pose's drawing back to it`);
  }
});
