// 看猫就知道家里在干嘛 (F336 第四刀; the owner 12-24: 「我感觉还是呆板了点」): the Host's body-household is counts and times; from him
// alone you can tell that something waits for you or that something just came in, and he does not nag.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGAIN_MS, CALLS, STAY_MS } from '../src/living-world/visit.mjs';
import { saved, until, world } from './living-world-fixture.mjs';

const news = (over = {}) => ({ here: true, working: 0, askedAt: 0, deliveredAt: 0, ...over });
const SEEDS = [1, 2, 3, 4, 5, 6];
/** He sits at x of the floor, your pointer rests at px; nothing goes on at home yet. */
function desk({ x = 0.2, px = 0.7, seed = 7, ...rest } = {}) {
  const w = world({ seed, ...rest });
  w.brain.S.planeHigh = 0;
  w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x }, ball: null, paper: null }));
  w.engine.setHousehold(news());
  w.run(1200);
  if (px != null) w.engine.pointerMove(px * w.engine.view.W, 300);
  w.tell = over => w.engine.setHousehold(news(over));
  w.fromYou = () => Math.abs(w.brain.cat.fx - px * w.engine.view.W) / w.brain.S.size;
  return w;
}
const front = i => i.settled && i.hub === 'FS';
/** the calls he makes in ms, each counted once, with their times from now */
function calls(w, ms) {
  const at = [], t0 = w.now(); let on = false;
  w.run(ms, () => { const c = w.brain.info().react === 'call'; if (c && !on) at.push(w.now() - t0); on = c; });
  return at;
}

test('something waits for you: he comes to beside your pointer, sits facing you and calls with his paw', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, i => i.react === 'call'), `seed ${seed}: he calls`);
    assert.ok(w.fromYou() > 1 && w.fromYou() < 2, `seed ${seed}: beside your pointer, not under it (${w.fromYou().toFixed(1)})`);
    assert.ok(until(w, 5000, i => !i.react));
    let aside = 0; w.run(25000, () => { const i = w.brain.info(); if (!i.react && !front(i)) aside += 16; });
    assert.ok(aside < 200, `seed ${seed}: he keeps facing you (${aside} ms not)`);
    assert.equal(w.brain.info().sheet, null, 'no sheet: nothing came in');
  }
});

test('he does not nag: a few calls further and further apart, then he goes, and not again for the same thing', () => {
  for (const seed of [1, 2, 3]) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, i => i.visit));
    const at = calls(w, STAY_MS.ask + 5000), gaps = at.slice(1).map((t, i) => t - at[i]);
    assert.equal(at.length, CALLS.length);
    gaps.slice(1).forEach((gap, i) => assert.ok(gap > gaps[i], `each wait longer than the last (${gaps})`));
    assert.equal(w.brain.info().visit, null, 'then he leaves you alone');
    assert.deepEqual(calls(w, AGAIN_MS + 60000), [], 'the same thing is told once');
  }
});

test('unanswered, he leaves you ten minutes, also with the next thing', () => {
  const w = desk();
  w.tell({ askedAt: 100 });
  assert.ok(until(w, 20000, i => i.visit));
  assert.ok(until(w, STAY_MS.ask + 5000, i => !i.visit));
  w.tell({ askedAt: 200 });
  w.run(AGAIN_MS - 10000, () => assert.equal(w.brain.info().visit, null));
  assert.ok(until(w, 60000, i => i.visit), 'then he comes about it');
});

test('your card was open, or it is decided: he goes off to a place of his own, and the next thing brings him at once', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, i => i.react === 'call'));
    const { fx } = w.brain.info();
    w.tell();
    assert.ok(until(w, 5000, i => !i.settled && !i.react), `seed ${seed}: up and off`);
    assert.ok(until(w, 40000, i => i.settled && Math.abs(i.fx - fx) > w.brain.S.size), `seed ${seed}: somewhere else`);
    w.tell({ askedAt: 200 });
    assert.ok(until(w, 60000, i => i.react === 'call'), `seed ${seed}: the next one`);
  }
});

test('something came in: he puts a sheet down and sits by it without calling; when he goes it goes too', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 20000, i => i.clip === 'hub-CROUCH' || i.clip === 'ws-to-crouch'), `seed ${seed}: head down over it`);
    assert.ok(until(w, 3000, i => i.sheet));
    const [x0, x1] = w.brain.info().sheet;
    assert.ok(until(w, 6000, front), 'then he turns to you');
    let called = false, moved = false;
    w.run(20000, () => { const i = w.brain.info(); called ||= i.react === 'call'; moved ||= !i.sheet || i.sheet[0] !== x0 || i.draft; });
    assert.deepEqual([called, moved], [false, false], `seed ${seed}: it lies there as he put it down`);
    assert.ok(Math.min(Math.abs(x0 - w.brain.cat.fx), Math.abs(x1 - w.brain.cat.fx)) < w.brain.S.size, 'by him');
    w.tell();
    assert.ok(until(w, 20000, i => !i.sheet), `seed ${seed}: gone with him`);
    w.run(20000, () => assert.equal(w.brain.info().sheet, null, `seed ${seed}: no sheet of his own right after`));
  }
});

test('a thing that waits and a thing that came in: one visit, the sheet and the calls', () => {
  const w = desk();
  w.tell({ askedAt: 100, deliveredAt: 90 });
  assert.ok(until(w, 20000, i => i.sheet));
  assert.ok(until(w, 10000, i => i.react === 'call'));
  assert.ok(w.brain.info().sheet);
});

test('a delivery while he already sits before you: he stands up and puts it down there', () => {
  const w = desk();
  w.tell({ askedAt: 100 });
  assert.ok(until(w, 20000, i => i.react === 'call'));
  const { fx } = w.brain.info();
  w.tell({ askedAt: 100, deliveredAt: 110 });
  assert.ok(until(w, 15000, i => i.sheet));
  assert.ok(Math.abs(w.brain.info().fx - fx) < w.brain.S.size);
});

test('you are away: he stays where he is, and comes when you are back; away meanwhile, he waits for you', () => {
  const w = desk();
  w.tell({ askedAt: 100, here: false });
  w.run(60000, () => assert.equal(w.brain.info().visit, null));
  w.tell({ askedAt: 100 });
  assert.ok(until(w, 60000, i => i.react === 'call'), 'he comes once you are back');
  w.tell({ askedAt: 100, here: false });
  assert.deepEqual(calls(w, 2 * STAY_MS.ask).slice(1), [], 'nobody there to call');
  assert.ok(w.brain.info().visit, 'he is still there');
  w.tell({ askedAt: 100 });
  assert.equal(calls(w, 5000).length, 1, 'and calls again when you sit down');
});

test('自主活动 off: he does none of it, and turned off meanwhile he stops', () => {
  const w = desk();
  w.engine.setBehaviorEnabled(false);
  w.tell({ askedAt: 100, deliveredAt: 100, working: 3 });
  w.run(60000, () => { const i = w.brain.info(); assert.equal(i.visit, null); assert.equal(i.sheet, null); });
  w.engine.setBehaviorEnabled(true);
  assert.ok(until(w, 60000, i => i.visit));
  w.engine.setBehaviorEnabled(false);
  w.run(20000);
  assert.deepEqual(calls(w, 60000), []);
});

test('a toy meanwhile: he plays with you first, then goes on with what he came for', () => {
  for (const seed of [1, 2, 3, 4]) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, i => i.react === 'call'));
    w.engine.give('ball');
    assert.ok(until(w, 5000, i => i.play), `seed ${seed}: the ball first`);
    assert.ok(until(w, 60000, i => !i.play && !i.gift));
    assert.ok(until(w, 60000, i => i.react === 'call'), `seed ${seed}: then you are called again`);
  }
});

test('wherever it finds him he gets there: on his box, up the wall, by the edge, with no pointer seen yet', () => {
  for (const seed of [1, 2, 3]) {
    const box = desk({ seed, x: 0.4 });
    box.engine.give('box');
    assert.ok(until(box, 20000, i => i.seg === 'box' && i.settled));
    box.tell({ askedAt: 100 });
    assert.ok(until(box, 40000, i => i.react === 'call' && i.seg === 'floorL'), `seed ${seed}: down from the box`);
    const wall = desk({ seed, x: 0.1 });
    wall.brain.wallTrip(-1);
    assert.ok(until(wall, 20000, i => i.wall));
    wall.tell({ askedAt: 100 });
    assert.ok(until(wall, 60000, i => i.react === 'call' && i.seg === 'floorL'), `seed ${seed}: down from the wall`);
    for (const px of [0.02, 0.99, null]) {
      const w = desk({ seed, x: 0.9, px });
      w.tell({ deliveredAt: 100 });
      assert.ok(until(w, 40000, i => i.sheet), `seed ${seed}: pointer ${px}`);
      const [x0, x1] = w.brain.info().sheet;
      assert.ok(x0 >= 0 && x1 <= w.engine.view.W, 'the whole sheet on screen');
    }
  }
});

test('told before his saved scene is read: put back where that has him, he comes to you from there', () => {
  // a restart with something waiting (real Host 12-24): he had set out, was put back at the far side and called from there
  for (const seed of SEEDS) for (const thing of ['askedAt', 'deliveredAt']) {
    const w = world({ seed });
    w.engine.setHousehold(news({ [thing]: 100 }));
    w.run(700);
    assert.ok(w.brain.info().visit, 'already on his way');
    w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.8 }, ball: null, paper: null }));
    w.engine.pointerMove(0.25 * w.engine.view.W, 300);
    const far = () => Math.abs(w.brain.cat.fx - 0.25 * w.engine.view.W) / w.brain.S.size;
    if (thing === 'askedAt') assert.ok(until(w, 25000, i => i.react === 'call'), `seed ${seed}: he calls`);
    else assert.ok(until(w, 25000, i => i.visit && i.settled && i.sheet), `seed ${seed}: he brings it`);
    assert.ok(far() < 2, `seed ${seed} ${thing}: before you (${far().toFixed(1)} heights off)`);
  }
});

test('reduced motion: he is simply there, the sheet by him, and gone again', () => {
  const w = desk({ reducedMotion: () => true });
  w.tell({ deliveredAt: 100 });
  w.run(1000);
  assert.ok(w.brain.info().sheet);
  assert.ok(w.fromYou() < 2);
  w.tell();
  w.run(6000);
  assert.equal(w.brain.info().sheet, null);
});

test('with cats at work he studies his draft more often than with nobody at work; an older Host changes nothing', () => {
  const studied = household => {
    let n = 0;
    for (const seed of SEEDS) { const w = world({ seed }); if (household) w.engine.setHousehold(household); w.run(1_200_000); n += w.brain.motion().drafts.length; }
    return n;
  };
  const busy = studied(news({ working: 5 })), idle = studied(news()), unknown = studied(null);
  assert.ok(busy > 1.6 * idle, `${busy} against ${idle}`);
  assert.equal(studied(news({ working: null })), unknown, 'not known yet: as he lived before');
});
