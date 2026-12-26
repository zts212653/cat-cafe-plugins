// 看猫就知道家里在干嘛 (F336 第四刀; the owner 12-24: 「我感觉还是呆板了点」): the Host's body-household is counts and times; from him
// alone you can tell that something waits for you or that something just came in, and he does not nag.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGAIN_MS, BACK_MS, BACK_STAY_MS, CALLS, NUDGES, STAY_MS } from '../src/living-world/visit.mjs';
import { saved, until, world, WORLD } from './living-world-fixture.mjs';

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
/** what he brought lies there */
const laid = kind => i => !!i.thing && !i.thing.held && i.thing.kind === kind;
const reaching = i => i.react === 'call' && i.clip === 'fs-retain', watching = i => i.react === 'call' && i.clip === 'fs-sniff';
/** how often his paw goes out in ms */
function reaches(w, ms) { let n = 0, on = false; w.run(ms, () => { const q = reaching(w.brain.info()); if (q && !on) n++; on = q; }); return n; }
/** the calls he makes in ms (his paw goes out; twice in one call), each counted once, with their times from now */
function calls(w, ms) {
  const at = [], t0 = w.now(); let last = -Infinity;
  w.run(ms, () => { if (!reaching(w.brain.info())) return; if (w.now() - last > 4000) at.push(w.now() - t0); last = w.now(); });
  return at;
}
/** what of his toys he hides, sitting there */
function hidden(w) {
  const { T, S, cat } = w.brain, x0 = cat.fx - 0.4 * S.size, x1 = cat.fx + 0.4 * S.size, on = (a, b) => b > x0 && a < x1, i = w.brain.info();
  return [T.ball && on(T.ball.x, T.ball.x) && 'ball', T.box && on(T.box.x - 0.3 * S.size, T.box.x + 0.3 * S.size) && 'box', i.sheet && on(...i.sheet) && 'sheet', i.thing && !i.thing.held && on(i.thing.x, i.thing.x) && 'what he brought'].filter(Boolean);
}

test('something waits for you: he comes to beside your pointer, sits facing you and calls with his paw', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, reaching), `seed ${seed}: he calls`);
    assert.ok(w.fromYou() > 1 && w.fromYou() < 2, `seed ${seed}: beside your pointer, not under it (${w.fromYou().toFixed(1)})`);
    assert.equal(Math.sign(0.7 * w.engine.view.W - w.brain.cat.fx), w.brain.cat.facing, 'his paw goes out to the side your pointer is on');
    let aside = 0, watched = 0; w.run(45000, () => { const i = w.brain.info(); if (!i.react && !front(i)) aside += 16; if (watching(i)) watched += 16; });
    assert.ok(aside < 200, `seed ${seed}: he keeps facing you (${aside} ms not)`);
    assert.ok(watched > 12000 && watched < 32000, `seed ${seed}: an eye on your pointer now and again (${watched} ms of 45 s)`);
    assert.ok(laid('ask')(w.brain.info()), 'the 「?」 by him');
  }
});

test('he does not nag: a few calls further and further apart, then he goes, and not again for the same thing', () => {
  for (const seed of [1, 2, 3]) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, i => i.visit));
    const at = calls(w, STAY_MS.ask + 30000), gaps = at.slice(1).map((t, i) => t - at[i]);
    assert.equal(at.length, CALLS.length);
    assert.ok(gaps[0] > 20000 && gaps[0] < 45000, `the second is not at once, and not when you have forgotten the first (${gaps[0]} ms)`);
    gaps.slice(1).forEach((gap, i) => assert.ok(gap > gaps[i], `each wait longer than the last (${gaps})`));
    assert.equal(w.brain.info().visit, null, 'then he leaves you alone');
    assert.deepEqual(calls(w, AGAIN_MS + 60000), [], 'the same thing is told once');
  }
});

test('the first time he calls twice over, later once', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, i => i.react === 'call'));
    assert.equal(reaches(w, 15000), 2, `seed ${seed}`);
    assert.equal(reaches(w, STAY_MS.ask - 25000), CALLS.length - 1, `seed ${seed}: one each`);
  }
});

test('your pointer goes to his other side: he turns to it, and his paw goes out there', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed }), W = w.engine.view.W;
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, reaching));
    const { fx, facing } = w.brain.cat;
    w.run(3000); w.engine.pointerMove(fx - facing * 0.2 * W, 400);
    let wrong = 0;
    assert.ok(until(w, 35000, i => watching(i) && w.brain.cat.facing === -facing), `seed ${seed}: his eye is on it there`);
    w.run(40000, () => { if (reaching(w.brain.info()) && w.brain.cat.facing === facing) wrong += 16; });
    assert.equal(wrong, 0, `seed ${seed}: he never reaches away from you`);
    assert.ok(Math.abs(w.brain.cat.fx - fx) < 2, 'where he sat');
  }
});

test('he sits on none of his toys, before you and where he goes after it', () => {
  // real Host 12-24: he sat down on the paper ball beside your pointer; 「球被身子挡住拿不到」, the owner 11-28
  for (const seed of SEEDS) for (const thing of ['askedAt', 'deliveredAt']) for (const toy of ['ball', 'box', 'paper']) {
    const free = desk({ seed });
    free.tell({ [thing]: 100 });
    assert.ok(until(free, 40000, i => i.visit && i.settled && !free.brain.cat.react && free.fromYou() < 2.5));
    const spot = free.brain.cat.fx / free.engine.view.W;   // where he would sit: there it lies now
    const w = desk({ seed });
    w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.2 }, ball: null, paper: null, [toy]: { x: spot, h: 0, ceil: false } }));
    w.tell({ [thing]: 100 });
    assert.ok(until(w, 35000, i => (thing === 'askedAt' ? reaching(i) : i.settled && laid('paper')(i) && w.fromYou() < 4)), `seed ${seed} ${toy} ${thing}: he comes`);
    assert.deepEqual(hidden(w), [], `seed ${seed} ${toy} ${thing}: before you`);
    assert.ok(w.fromYou() < 4, `seed ${seed} ${toy}: still by you (${w.fromYou().toFixed(1)})`);
    w.tell();
    assert.ok(until(w, 40000, i => !i.visit && i.settled && !i.react));
    if (w.brain.info().seg !== 'box') assert.deepEqual(hidden(w), [], `seed ${seed} ${toy} ${thing}: and after it`);
  }
});

test('your card was open in the middle of his call: his paw goes down at once', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, reaching));
    w.run(1000);
    w.tell();
    assert.ok(until(w, 1600, i => !i.react), `seed ${seed}: not the rest of it first`);
    assert.deepEqual(calls(w, 30000), []);
  }
});

test('stroked or picked up while he calls or watches your pointer: he answers your hand', () => {
  for (const seed of [1, 2, 3]) for (const doing of [reaching, watching]) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, doing));
    const b = w.engine.anchorRect(), at = [b.x + b.width / 2, b.y + b.height * 0.6];
    w.engine.pointerMove(...at); w.engine.pointerDown(...at);
    assert.ok(until(w, 2500, i => i.react && i.react !== 'call'), `seed ${seed}: ${w.brain.info().react}`);
    w.engine.pointerUp();
    assert.ok(until(w, 90000, i => i.react === 'call'), `seed ${seed}: then he goes on`);
  }
});

test('unanswered, he leaves you ten minutes, also with the next thing', () => {
  const w = desk();
  w.tell({ askedAt: 100 });
  assert.ok(until(w, 30000, i => i.visit));
  assert.ok(until(w, STAY_MS.ask + 30000, i => !i.visit));
  w.tell({ askedAt: 200 });
  w.run(AGAIN_MS - 10000, () => assert.equal(w.brain.info().visit, null));
  assert.ok(until(w, 60000, i => i.visit), 'then he comes about it');
});

test('your card was open, or it is decided: he goes off to a place of his own, and the next thing brings him at once', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, i => i.react === 'call'));
    const { fx } = w.brain.info();
    w.tell();
    assert.ok(until(w, 5000, i => !i.settled && !i.react), `seed ${seed}: up and off`);
    assert.ok(until(w, 40000, i => i.settled && Math.abs(i.fx - fx) > w.brain.S.size), `seed ${seed}: somewhere else`);
    w.tell({ askedAt: 200 });
    assert.ok(until(w, 60000, i => i.react === 'call'), `seed ${seed}: the next one`);
  }
});

test('something came in: he comes back with a letter from beyond the edge, puts it down and sits by it without calling; seen, he takes it out again', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed }), { W } = w.engine.view, off = i => i.fx < 0 || i.fx > W;
    w.tell({ deliveredAt: 100 });
    let shown = false;
    assert.ok(until(w, 30000, i => { shown ||= !!i.thing && !off(i); return shown || (i.thing && off(i)); }) && !shown, `seed ${seed}: it is not there till he is out of sight`);
    assert.ok(until(w, 30000, laid('paper')));
    const { x } = w.brain.info().thing;
    assert.equal(w.brain.info().clip, 'hub-CROUCH', 'his head is down over it');
    assert.ok(until(w, 6000, front), 'then he turns to you');
    let called = false, moved = false;
    w.run(6000, () => { const i = w.brain.info(); called ||= i.react === 'call'; moved ||= !laid('paper')(i) || i.thing.x !== x; });
    assert.deepEqual([called, moved], [false, false], `seed ${seed}: it lies there as he put it down`);
    assert.ok(Math.abs(x - w.brain.cat.fx) < w.brain.S.size, 'by him');
    w.tell();
    assert.ok(until(w, 15000, i => i.thing.held) && w.brain.info().clip === 'hub-CROUCH', `seed ${seed}: his head goes down for it`);
    assert.ok(until(w, 30000, i => { shown ||= !i.thing && !off(i); return shown || !i.thing; }) && !shown, `seed ${seed}: it goes out with him`);
    assert.ok(until(w, 30000, i => i.settled && !off(i)), 'and he comes back to a place of his');
    w.run(20000, () => assert.equal(w.brain.info().sheet, null, `seed ${seed}: no sheet of his own right after`));
  }
});

test('a letter not read yet: now and then he puts his nose to it, pushes it a little and looks up at you; not when you are away', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed }), pushed = [];
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 40000, i => laid('paper')(i) && front(i)));
    let { x } = w.brain.info().thing, down = false;
    const watch = () => { const i = w.brain.info(); if (!laid('paper')(i)) return; if (i.thing.x !== x) { assert.equal(i.clip, 'hub-CROUCH', `seed ${seed}: his head is down on it`); assert.ok(Math.abs(i.thing.x - x) < 8); x = i.thing.x; } if (i.clip === 'hub-CROUCH' && !down) pushed.push(w.now()); down = i.clip === 'hub-CROUCH'; assert.notEqual(i.react, 'call'); };
    const up = []; w.run(STAY_MS.paper - 8000, () => { watch(); if (pushed.length > up.length && front(w.brain.info())) up.push(w.now()); });
    assert.equal(pushed.length, NUDGES.length, `seed ${seed}`); assert.ok(pushed[2] - pushed[1] > pushed[1] - pushed[0], 'further and further apart');
    pushed.forEach((t, i) => assert.ok(up[i] - t < 6000, `seed ${seed}: then he faces you (${up[i] - t} ms)`));
  }
  const w = desk(); w.tell({ deliveredAt: 100 }); assert.ok(until(w, 40000, i => laid('paper')(i) && front(i)));
  w.tell({ deliveredAt: 100, here: false }); w.run(120000, () => assert.notEqual(w.brain.info().clip, 'hub-CROUCH'));
});

/** He has brought the letter, sat by it for his STAY_MS and gone off; it lies there unread. */
function unread(o = {}) {
  const w = desk(o); w.tell({ deliveredAt: 100 });
  assert.ok(until(w, 40000, laid('paper'))); assert.ok(until(w, STAY_MS.paper + 20000, i => !i.visit), 'he goes off');
  return w;
}
// the owner mostly looks up in passing, and what lay there two minutes he had missed (real desktop 12-25: 「见我没动静又把信叼走」)
test('a letter you have not seen stays: he goes off to his own life, comes back now and then to sit by it, further and further apart, and fetches it once you have seen it', () => {
  for (const seed of SEEDS) {
    const w = unread({ seed }), { x } = w.brain.info().thing, h = w.brain.S.size, back = []; let on = false, far = 0, drafts = 0, on2 = false, places = new Set(), gone = 0;
    w.run(BACK_MS[0] + BACK_MS[1] + BACK_MS[2] + 3 * BACK_STAY_MS + 90000, () => {
      const i = w.brain.info(); if (!laid('paper')(i) || Math.abs(i.thing.x - x) > 40) gone++;
      if (i.visit && !on) back.push({ t: w.now(), sat: 0, down: 0 }); on = !!i.visit;
      if (on && i.settled && Math.abs(i.fx - i.thing.x) < 1.1 * h) back.at(-1).sat += 16;
      if (on && i.clip === 'hub-CROUCH') back.at(-1).down += 16;
      if (!on) { if (Math.abs(i.fx - i.thing.x) > 1.5 * h) far += 16; if (i.draft && !on2) drafts++; on2 = i.draft; if (i.settled) places.add(Math.round(i.fx / 50)); }
      assert.notEqual(i.react, 'call');
    });
    assert.equal(gone, 0, `seed ${seed}: it lies where he put it`);
    assert.equal(back.length, 3, `seed ${seed}: he comes back`);
    for (const b of back) { assert.ok(b.sat > 0.6 * BACK_STAY_MS && b.sat <= BACK_STAY_MS, `seed ${seed}: sits by it a while (${b.sat} ms)`); assert.ok(b.down > 100 && b.down < 1500, `seed ${seed}: his nose to it once (${b.down} ms)`); }
    assert.ok(back[2].t - back[1].t > back[1].t - back[0].t + 60000, 'further and further apart');
    assert.ok(far > 0.7 * (BACK_MS[0] + BACK_MS[1]) && drafts > 0 && places.size > 2, `seed ${seed}: between them he is about his own life (${Math.round(far / 1000)} s off, ${drafts} drafts, ${places.size} places)`);
    w.tell(); let shown = false; const { W } = w.engine.view;
    assert.ok(until(w, 40000, i => i.thing?.held), `seed ${seed}: seen, he fetches it`);
    assert.ok(until(w, 40000, i => { shown ||= !i.thing && i.fx > 0 && i.fx < W; return !i.thing; }) && !shown, `seed ${seed}: and takes it out`);
    w.run(BACK_MS[2] + 60000, () => assert.ok(!w.brain.info().visit && !w.brain.info().thing));
  }
});

test('while an unread letter lies there he does not sit down on it', () => {
  for (const seed of SEEDS) for (const px of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    const w = unread({ seed, px }); let on = 0;
    w.run(BACK_MS[0] - 30000, () => { const i = w.brain.info(); if (i.settled && !i.play && !i.react && i.seg === 'floorL' && Math.abs(i.fx - i.thing.x) < 0.4 * w.brain.S.size) on += 16; });
    assert.equal(on, 0, `seed ${seed}, your pointer at ${px}`);
  }
});

test('he does not lie down on his ball: lying he is wider than sitting, and it was gone under him', () => {
  // seen blind 12-25: 「小猫刚一趴下，纸团就瞬间不见了」
  let lay = 0;
  for (const seed of [...SEEDS, 7, 8, 9, 10]) {
    const w = desk({ seed }); let on = 0;
    for (let k = 0; k < 6; k++) { w.engine.give('ball'); w.run(60000, () => { const i = w.brain.info(), b = i.ball; if (!['LOAF', 'NAP'].includes(i.hub) || !i.settled) return; lay += 16; if (b && !b.held && !b.ceil && !b.v && Math.abs(b.x - i.fx) < 0.48 * w.brain.S.size) on += 16; }); }
    assert.equal(on, 0, `seed ${seed}`);
  }
  assert.ok(lay > 100000, `he does lie down (${lay} ms)`);
});

test('his ball by him while he sits by the letter: he does not get up for that', () => {
  // he would have lain down, set out for somewhere else instead and was called back at once (奶盖 12-25)
  for (let seed = 1; seed <= 12; seed++) {
    const w = desk({ seed }); w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.2 }, ball: { x: 0.03, h: 0, ceil: false }, paper: null })); w.engine.pointerMove(0.7 * w.engine.view.W, 300);
    w.tell({ deliveredAt: 100 }); assert.ok(until(w, 40000, i => laid('paper')(i) && front(i)));
    const { cat, S } = w.brain; w.brain.ballState().x = cat.fx - cat.facing * 0.48 * S.size; let up = 0, down = 0, was = null;
    w.run(STAY_MS.paper - 5000, () => { const { clip } = w.brain.info(); if (clip !== was) { if (clip === 'ss-to-ws' || clip === 'fs-to-ws') up++; if (clip === 'hub-CROUCH') down++; } was = clip; });
    assert.equal(up, down, `seed ${seed}: only to put his nose to it`); assert.equal(down, NUDGES.length);
  }
});

test('a skin that does not climb, in a window too narrow to go anywhere else: he stays where he is', () => {
  // he asked himself for another place for ever (奶盖 12-25)
  const clips = Object.fromEntries(Object.entries(WORLD.clips).filter(([name]) => !['ws-to-climb', 'climb', 'shimmy', 'climb-to-hang', 'hang-drop'].includes(name)));
  for (const at of [90, 120, 150]) for (const seed of SEEDS) {
    const w = desk({ seed, px: null, data: { ...WORLD, clips } }); w.engine.layout(240, 860, 150); w.engine.pointerMove(60, 300); w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 40000, laid('paper'))); assert.ok(until(w, 150000, i => !i.visit)); assert.ok(until(w, 30000, i => i.settled));
    const { cat, S, T } = w.brain, fl = T.list.find(q => q.id === 'floorL'); cat.fx = at; S.idle.spot = { key: 'here', seg: 'floorL', off: at - fl.x0 };   // a play left him on the letter
    w.run(60000); assert.ok(w.brain.info().thing);
  }
});

test('an unread letter and something begins to wait for you: at once, the letter goes first; settled, he brings it again', () => {
  for (const seed of SEEDS) {
    const w = unread({ seed }); w.run(20000);
    w.tell({ deliveredAt: 100, askedAt: 200 });
    assert.ok(until(w, 70000, i => { assert.ok(!(i.thing?.kind === 'ask' && !i.thing.held) || laid('ask')(i)); return reaching(i); }), `seed ${seed}: he calls, no ten minutes later`);
    assert.ok(laid('ask')(w.brain.info()));
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 60000, i => laid('paper')(i) && front(i)), `seed ${seed}: the letter again`);
  }
});

test('the next thing comes in while a letter lies there: the same letter does for both, and he is back by it sooner', () => {
  for (const seed of SEEDS) {
    const w = unread({ seed }); assert.ok(until(w, BACK_MS[0] + 20000, i => i.visit)); assert.ok(until(w, 2 * BACK_STAY_MS, i => !i.visit));
    w.run(60000); w.tell({ deliveredAt: 150 }); const { x } = w.brain.info().thing;
    let alone = 0; assert.ok(until(w, BACK_MS[0] + 20000, i => { assert.ok(laid('paper')(i) && i.thing.x === x); alone += 16; return i.visit; }), `seed ${seed}`);
    assert.ok(alone > BACK_MS[0] - 90000, `seed ${seed}: he has not just been there (${alone} ms)`);
  }
});

test('an unread letter: you are away, it waits; back, he comes to it at once', () => {
  const w = unread(); w.tell({ deliveredAt: 100, here: false });
  w.run(BACK_MS[0] + BACK_MS[1], () => { const i = w.brain.info(); assert.ok(!i.visit && laid('paper')(i)); });
  w.tell({ deliveredAt: 100 }); assert.ok(until(w, 45000, i => i.visit && i.settled && Math.abs(i.fx - i.thing.x) < 1.1 * w.brain.S.size));
});

test('an unread letter: 自主活动 off, it goes, and he brings it again when that is on; put into another scene, likewise', () => {
  const w = unread(); w.engine.setBehaviorEnabled(false); w.run(2000); assert.equal(w.brain.info().thing, null);
  w.run(BACK_MS[0] + 60000, () => assert.ok(!w.brain.info().visit && !w.brain.info().thing));
  w.engine.setBehaviorEnabled(true); assert.ok(until(w, 60000, laid('paper')));
  const v = unread(); v.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.2 }, ball: null, paper: null })); v.engine.pointerMove(900, 300);
  assert.ok(until(v, 3000, i => !i.thing)); assert.ok(until(v, 60000, laid('paper')));
});

test('an unread letter stays on the floor and on screen: his window changes size, you play with him, motion is reduced', () => {
  for (const seed of SEEDS) {
    let still = false; const w = unread({ seed, reducedMotion: () => still });
    for (const [width, size] of [[900, 150], [560, 94], [1440, 150]]) {
      w.engine.layout(width, 800, size); w.run(3000); const r = w.brain.thingRect();
      assert.ok(laid('paper')(w.brain.info()) && r.x >= 0 && r.x + r.w <= width, `seed ${seed}: ${width} wide`);
    }
    for (const gift of ['ball', 'plane', 'draft', 'box']) { w.engine.give(gift); w.run(25000); assert.ok(laid('paper')(w.brain.info()), `seed ${seed}: ${gift}`); }
    still = true; w.run(2000); assert.ok(laid('paper')(w.brain.info()) && !w.brain.info().visit, `seed ${seed}: reduced motion`);
    assert.ok(until(w, BACK_MS[0] + 5000, i => i.visit)); w.run(1000); { const i = w.brain.info(); assert.ok(Math.abs(i.fx - i.thing.x) < 1.1 * w.brain.S.size, `seed ${seed}: he is by it`); assert.equal(Math.sign(i.thing.x - i.fx), w.brain.cat.facing); }
    w.tell(); w.run(1000); assert.equal(w.brain.info().thing, null, `seed ${seed}: seen, it is gone`);
  }
});

test('his own sheet lay by him: it goes as he sets out, and is never what he brings', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.2 }, ball: null, paper: { x: 0.24 } }));
    w.run(500);
    assert.ok(w.brain.info().sheet, 'his own');
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 9000, i => i.visit));
    w.run(40000, () => assert.equal(w.brain.info().sheet, null, `seed ${seed}: put away`));
    assert.ok(laid('paper')(w.brain.info()) && w.fromYou() < 2.2, `seed ${seed}: the letter is before you`);
  }
});

test('a thing that waits and a thing that came in: the question first, and once it is settled the letter', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100, deliveredAt: 90 });
    assert.ok(until(w, 30000, reaching) && laid('ask')(w.brain.info()), `seed ${seed}`);
    w.tell({ deliveredAt: 90 });
    assert.ok(until(w, 60000, i => laid('paper')(i) && front(i)), `seed ${seed}: then the letter`);
    assert.deepEqual(calls(w, 20000), []);
  }
});

test('something begins to wait for you while the letter lies there, or while he brings it: he takes it away, comes with the 「?」, and brings the letter after', () => {
  for (const seed of SEEDS) for (const when of [laid('paper'), i => i.thing?.held && i.fx > 150 && i.fx < 1290]) {
    const w = desk({ seed }), both = [];
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 30000, when));
    w.tell({ deliveredAt: 100, askedAt: 200 });
    assert.ok(until(w, 60000, i => { both.push(i.thing?.kind); return reaching(i); }), `seed ${seed}: he calls`);
    assert.ok(laid('ask')(w.brain.info()));
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 60000, laid('paper')), `seed ${seed}: the letter again`);
    w.tell();
    assert.ok(until(w, 60000, i => !i.visit && !i.thing && i.settled && !i.react));
  }
});

test('a toy where the letter should lie: he puts it on his other side, or sits elsewhere; it is never lost', () => {
  // it rolls there while he comes; his head went down and nothing was laid (奶盖 12-24)
  for (const seed of SEEDS) for (const both of [false, true]) {
    const free = desk({ seed }); free.tell({ deliveredAt: 100 });
    assert.ok(until(free, 30000, laid('paper')));
    const { fx } = free.brain.cat, mid = free.brain.info().thing.x, h = free.brain.S.size;
    const w = desk({ seed }), start = { hub: 'SS', facing: 'right', x: 0.2 };
    w.engine.restoreScene(saved({ pose: start, ball: { x: 0.03, h: 0, ceil: false }, paper: null, ...(both ? { box: { x: 0.95 } } : {}) }));
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 30000, i => i.thing?.held && Math.abs(w.brain.cat.fx - fx) < 0.6 * h));
    w.brain.ballState().x = mid;
    if (both) w.brain.T.box.x = 2 * fx - mid;
    let down = 0;
    assert.ok(until(w, 40000, i => { if (i.clip === 'hub-CROUCH') down += 16; return laid('paper')(i); }), `seed ${seed} both ${both}: the letter is there`);
    assert.ok(down < 700, `seed ${seed} both ${both}: his head goes down once, with it (${down} ms)`);
    assert.ok(Math.abs(w.brain.info().thing.x - w.brain.ballState().x) > 0.2 * h, 'not on the ball');
    assert.equal(Math.abs(w.brain.cat.fx - fx) < 1, !both, `seed ${seed} both ${both}: ${both ? 'elsewhere' : 'there, on his other side'}`);
    assert.ok(until(w, 6000, i => i.settled && i.visit), 'he sits by it');
  }
});

test('no room for the letter on either side, and the next place only a step away: he does not get stuck on it', () => {
  // whether to go elsewhere and whether he is there had two yardsticks: between them he asked himself for ever (奶盖 12-24)
  for (const width of [560, 640, 760]) for (const seed of SEEDS) for (let k = 0; k < 24; k++) {
    const w = desk({ seed, px: null });
    w.engine.layout(width, 860, 150); w.engine.pointerMove((0.1 + 0.8 * (k / 23)) * width, 300);
    w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.1 + 0.1 * (k % 9) }, ball: { x: 0.03, h: 0, ceil: false }, paper: null, box: { x: 0.8 } }));
    w.run(300);
    w.tell({ deliveredAt: 100 });
    until(w, 30000, i => i.thing && i.fx > 0 && i.fx < width && (i.clip === 'walk-stop' || i.clip === 'walk-stop-far'));
    const { cat, S, T } = w.brain, side = 0.6 * S.size;
    w.brain.ballState().x = cat.fx + cat.facing * side; if (T.box) T.box.x = cat.fx - cat.facing * 1.1 * S.size;
    assert.ok(until(w, 60000, i => i.settled && !i.play && !i.gift), `width ${width} seed ${seed} k ${k}: he sits down`);
    let walked = 0; w.run(20000, () => { if (w.brain.cat.walk) walked += 16; });
    assert.ok(walked < 12000, `width ${width} seed ${seed} k ${k}: no pacing (${walked} ms)`);
  }
});

test('he goes after your ball or plane: the letter stays where it lies, and he comes back to it', () => {
  for (const seed of SEEDS) for (const gift of ['ball', 'plane']) {
    const w = desk({ seed });
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 30000, i => laid('paper')(i) && i.settled));
    const { x } = w.brain.info().thing;
    w.engine.give(gift);
    assert.ok(until(w, 4000, i => i.play), `seed ${seed} ${gift}: at once`);
    assert.ok(until(w, 60000, i => !i.play && !i.gift && i.settled && Math.abs(i.fx - x) < 1.1 * w.brain.S.size), `seed ${seed} ${gift}: by it again`);
    assert.equal(w.brain.info().thing.x, x);
  }
});

test('a toy while he has it in his mouth: he lets go of it there, plays, and comes back for it', () => {
  for (const seed of SEEDS) for (const [thing, kind] of [['askedAt', 'ask'], ['deliveredAt', 'paper']]) for (const seen of [false, true]) {
    const w = desk({ seed }), { W } = w.engine.view;
    w.tell({ [thing]: 100 });
    assert.ok(until(w, 30000, i => i.thing?.held && i.fx > 0.15 * W && i.fx < 0.85 * W && (!seen || i.clip === 'walk')));
    if (seen) w.tell();
    w.engine.give('ball');
    assert.ok(until(w, 300, i => i.thing && !i.thing.held), `seed ${seed} ${kind}: at once`);
    w.run(600);
    assert.ok(w.brain.thingRect().y + w.brain.thingRect().h > w.engine.view.H - 12, 'it has fallen to the floor');
    assert.ok(until(w, 6000, i => i.play), `seed ${seed} ${kind}: he plays`);
    if (seen) assert.ok(until(w, 90000, i => !i.thing && i.fx < 0 || i.fx > W), `seed ${seed} ${kind}: and takes it out after`);
    else assert.ok(until(w, 90000, i => !i.play && i.settled && laid(kind)(i) && Math.abs(i.fx - i.thing.x) < 1.1 * w.brain.S.size), `seed ${seed} ${kind}: and sits by it after`);
  }
});

/** what one picture of him is made of, in order: 'thing' (what he brings you) and 'him' */
function layers(w) {
  const at = WORLD.atlases.indexOf('director-things.webp'), out = [];
  const g = new Proxy({}, { get: (_, name) => (name === 'drawImage' ? image => out.push(image.index === at ? 'thing' : 'him') : () => ({ addColorStop() {} })), set: () => true });
  w.engine.draw(g); return out;
}
test('putting it down and taking it up he does not stay with his nose on the floor: under 0.45 s, 0.55 s pushing a letter along', () => {
  const { mouth } = WORLD.clips['ws-to-crouch'], floor = Math.max(...mouth.map(m => m[1])) - 6, down = i => i.clip === 'hub-CROUCH' || (i.clip === 'ws-to-crouch' && mouth[i.i][1] >= floor);
  for (const seed of SEEDS) for (const thing of ['askedAt', 'deliveredAt']) {
    const w = desk({ seed }), dips = []; let was = null;
    const look = () => {
      const i = w.brain.info(); if (!down(i)) { was = null; return; }
      if (!was) dips.push(was = { ms: 0, most: 450 });
      const lies = !!i.thing && !i.thing.held;
      if (lies && was.lies && i.thing.x !== was.x) was.most = 550;
      was.ms += 16; was.lies = lies; was.x = i.thing?.x;
    };
    w.tell({ [thing]: 100 }); w.run(30000, look); w.tell(); w.run(20000, look);
    assert.ok(dips.length >= 2 && dips.every(d => d.ms < d.most), `seed ${seed} ${thing}: ${dips.map(d => `${d.ms} of ${d.most}`).join(', ')} ms`);
  }
});

test('turning round on his way he takes his time: 0.7 s or more', () => {
  const took = (w, ms) => { const all = []; let was = false; w.run(ms, () => { const i = w.brain.info(), on = i.clip === 'ws-turn'; if (on && !was) all.push(0); if (on) all.push(all.pop() + 16); was = on; }); return all; };
  const walks = SEEDS.flatMap(seed => { const w = desk({ seed, x: 0.6, px: 0.2 }); w.tell({ askedAt: 100 }); const a = took(w, 30000); w.tell(); return a.concat(took(w, 20000)); });
  assert.ok(walks.length >= 6 && Math.min(...walks) >= 700 && Math.max(...walks) < 1500, walks.join(', '));
});

// The owner's desktop's own window, filmed 12-24: as he turned to carry the sign away it was gone for half a second, and then there again.
test('he turns round with it: there on every drawing, it goes round with his head, behind him while his back is to you', () => {
  for (const seed of SEEDS) for (const thing of ['askedAt', 'deliveredAt']) {
    const w = desk({ seed }), size = w.brain.S.size; let turned = 0, behind = 0, last = null;
    w.tell({ [thing]: 100 });
    const look = () => {
      const i = w.brain.info(); if (!i.thing?.held || i.clip !== 'ws-turn') { last = null; return; }
      const r = w.brain.thingRect(); assert.ok(r, `seed ${seed} ${thing}: gone on drawing ${i.i} of his turn`);
      const x = r.x + r.w / 2 - w.brain.cat.fx; if (last != null) assert.ok(Math.abs(x - last) < 0.2 * size, `seed ${seed} ${thing}: jumps ${Math.round(Math.abs(x - last))} px on drawing ${i.i}`);
      const drawn = layers(w); assert.equal(drawn.length, 2); if (drawn[0] === 'thing') behind++;
      last = x; turned++;
    };
    w.run(40000, look); w.tell(); w.run(20000, look);
    assert.ok(turned > 20, `seed ${seed} ${thing}: he turns with it (${turned} ticks)`);
    assert.ok(behind > 0.15 * turned && behind < 0.5 * turned, `seed ${seed} ${thing}: behind him for part of the turn (${behind} of ${turned})`);
  }
});

test('a toy or a sheet for him while he is beyond the edge: he comes in for it', () => {
  for (const seed of SEEDS) for (const gift of ['ball', 'draft', 'plane', 'box']) for (const after of [0, 700, 1500, 2600]) {
    const w = desk({ seed, x: 0.1 }), { W } = w.engine.view, inside = i => i.fx > 40 && i.fx < W - 40;
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 30000, i => i.fx < 20)); w.run(after); w.engine.give(gift);
    let out = 0; w.run(12000, () => { const i = w.brain.info(); if (!inside(i) && (i.draft || i.settled)) out += 16; });
    assert.equal(out, 0, `seed ${seed} ${gift} ${after}: he does not sit out there`);
    assert.ok(until(w, 90000, i => laid('paper')(i) && i.settled && inside(i)), `seed ${seed} ${gift} ${after}: then the letter`);
  }
});

test('a toy or a sheet for him as he comes back from taking it away: not beyond the edge either', () => {
  for (const seed of SEEDS) for (const gift of ['ball', 'draft', 'plane', 'box']) for (const after of [0, 400, 900, 1500]) {
    const w = desk({ seed, x: 0.1 }), { W } = w.engine.view, inside = i => i.fx > 40 && i.fx < W - 40;
    w.tell({ deliveredAt: 100 }); assert.ok(until(w, 40000, i => laid('paper')(i) && front(i)));
    w.tell(); assert.ok(until(w, 40000, i => !i.thing)); w.run(after); w.engine.give(gift);
    w.run(15000, () => { const i = w.brain.info(); assert.ok(inside(i) || !(i.draft || i.settled || i.play), `seed ${seed} ${gift} ${after}: ${i.clip} at ${Math.round(i.fx)}`); });
  }
});

test('his sheet given out there and his box before he sits down to it: neither makes him forget the letter', () => {
  for (const seed of SEEDS) for (const x of [0.1, 0.9]) for (const after of [0, 300, 900, 1500, 2100]) {
    const w = desk({ seed, x, px: x }); w.engine.layout(560, 860, 150); w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 30000, i => i.fx < 20 || i.fx > 540)); w.engine.give('draft');
    assert.ok(until(w, 30000, () => w.brain.S.idle.giftDraft)); w.run(after); w.engine.give('box');
    assert.ok(until(w, 90000, i => laid('paper')(i) && i.settled), `seed ${seed}, at ${x}, ${after} ms`);
  }
});

test('a press on what he brought is one on him: it opens his menu', () => {
  const w = desk();
  w.tell({ deliveredAt: 100 });
  assert.ok(until(w, 40000, i => laid('paper')(i) && front(i)));
  const r = w.brain.thingRect(), at = [r.x + r.w / 2, r.y + r.h / 2];
  assert.ok(w.engine.hitRects().some(q => at[0] > q.x && at[0] < q.x + q.width && at[1] > q.y && at[1] < q.y + q.height && q.width < r.w + 3), 'a region of its own');
  assert.ok(w.engine.menuHit(...at));
  assert.equal(w.engine.pointerDown(...at), 'cat');
  assert.equal(w.engine.pointerUp(), 'click');
});

test('his window changes size on the way: he goes on with it, and it lands on screen', () => {
  for (const seed of SEEDS) for (const at of [2000, 6000, 8000, 11000, 14000, 20000]) {
    const w = desk({ seed });
    w.tell({ deliveredAt: 100 }); w.run(at);
    w.engine.layout(900, 600, 150);
    assert.ok(until(w, 40000, i => laid('paper')(i) && front(i)), `seed ${seed} at ${at}`);
    const r = w.brain.thingRect(); assert.ok(r.x >= 0 && r.x + r.w <= 900);
    w.tell();
    assert.ok(until(w, 60000, i => !i.thing && i.settled && i.fx > 0 && i.fx < 900), `seed ${seed} at ${at}: taken away`);
  }
});

test('a sheet you give him while something waits: he studies it, then calls you again', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, reaching));
    w.engine.give('draft');
    assert.ok(until(w, 30000, i => i.draft), `seed ${seed}: he studies it`);
    assert.ok(until(w, 90000, i => !i.draft && reaching(i)), `seed ${seed}: then you are called`);
  }
});

test('something comes in while he calls you: the question stays before you alone', () => {
  const w = desk();
  w.tell({ askedAt: 100 });
  assert.ok(until(w, 30000, i => i.react === 'call'));
  const { fx } = w.brain.info();
  w.tell({ askedAt: 100, deliveredAt: 110 });
  w.run(40000, () => assert.ok(laid('ask')(w.brain.info())));
  assert.equal(w.brain.info().fx, fx);
});

test('you are away: he stays where he is, and comes when you are back; away meanwhile, he waits for you', () => {
  const w = desk();
  w.tell({ askedAt: 100, here: false });
  w.run(60000, () => assert.equal(w.brain.info().visit, null));
  w.tell({ askedAt: 100 });
  assert.ok(until(w, 60000, reaching), 'he comes once you are back');
  w.tell({ askedAt: 100, here: false });
  w.run(12000);   // that call to its end
  assert.deepEqual(calls(w, 2 * STAY_MS.ask), [], 'nobody there to call');
  assert.ok(w.brain.info().visit, 'he is still there');
  w.tell({ askedAt: 100 });
  assert.equal(calls(w, 8000).length, 1, 'and calls again when you sit down');
});

test('自主活动 off: he does none of it, and turned off meanwhile he stops', () => {
  const w = desk();
  w.engine.setBehaviorEnabled(false);
  w.tell({ askedAt: 100, deliveredAt: 100, working: 3 });
  w.run(60000, () => { const i = w.brain.info(); assert.equal(i.visit, null); assert.equal(i.thing, null); });
  w.engine.setBehaviorEnabled(true);
  assert.ok(until(w, 60000, i => i.visit));
  w.engine.setBehaviorEnabled(false);
  w.run(30000);
  assert.deepEqual(calls(w, 60000), []);
  const { thing, fx } = w.brain.info();
  assert.ok(!thing && fx > 0 && fx < w.engine.view.W, 'nothing of it is left, and he is on screen');
});

test('a toy meanwhile: he plays with you first, then goes on with what he came for', () => {
  for (const seed of [1, 2, 3, 4]) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, i => i.react === 'call'));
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
      assert.ok(until(w, 40000, laid('paper')), `seed ${seed}: pointer ${px}`);
      const r = w.brain.thingRect();
      assert.ok(r.x >= 0 && r.x + r.w <= w.engine.view.W, 'the whole letter on screen');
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
    if (thing === 'askedAt') assert.ok(until(w, 35000, i => i.react === 'call'), `seed ${seed}: he calls`);
    else assert.ok(until(w, 35000, i => i.settled && laid('paper')(i)), `seed ${seed}: he brings it`);
    assert.ok(far() < 2, `seed ${seed} ${thing}: before you (${far().toFixed(1)} heights off)`);
  }
});

test('reduced motion: he is simply there, the letter or the 「?」 by him, and gone again', () => {
  for (const [thing, kind] of [['askedAt', 'ask'], ['deliveredAt', 'paper']]) {
    const w = desk({ reducedMotion: () => true });
    w.tell({ [thing]: 100 });
    w.run(1000);
    assert.ok(laid(kind)(w.brain.info()));
    assert.ok(w.fromYou() < 2);
    w.tell();
    w.run(1000);
    assert.equal(w.brain.info().thing, null);
    assert.ok(w.brain.info().fx > 0 && w.brain.info().fx < w.engine.view.W);
  }
});

test('reduced motion and a sheet from you he has not studied yet: that keeps him from nothing', () => {
  // he studies it once there is motion again; till then he had come for nothing, or stayed for ever
  const w = desk({ reducedMotion: () => true });
  w.engine.give('draft'); w.run(1000); w.tell({ askedAt: 100 }); w.run(1000); assert.ok(laid('ask')(w.brain.info()));
  w.run(STAY_MS.ask + 1000); assert.equal(w.brain.info().visit, null); assert.equal(w.brain.info().thing, null);
});

// 奶盖's review of #429: he was put down beyond the edge, or what he had in his mouth was not drawn and never done with, or it
// hung in the air
test('reduced motion set on the way: what he brings lies there by him at once, or is gone; he is on screen', () => {
  const on = w => { const { fx } = w.brain.cat; return fx > 40 && fx < w.engine.view.W - 40; };
  const rests = w => { const r = w.brain.thingRect(); return !!r && Math.abs(r.y + r.h - floor) < 1; };
  let floor;
  { const w = desk(); w.tell({ deliveredAt: 100 }); assert.ok(until(w, 40000, i => laid('paper')(i) && front(i))); const r = w.brain.thingRect(); floor = r.y + r.h; }
  for (const [thing, kind] of [['askedAt', 'ask'], ['deliveredAt', 'paper']]) for (let after = 0; after <= 16000; after += 700) {
    let still = false; const w = desk({ reducedMotion: () => still }), at = `${kind}, ${after} ms`;
    w.tell({ [thing]: 100 }); w.run(after); still = true; w.run(500);
    assert.ok(laid(kind)(w.brain.info()) && rests(w) && on(w), `${at} on his way with it: it lies there`);
    const { fx } = w.brain.cat; still = false; w.run(48); assert.ok(Math.abs(w.brain.cat.fx - fx) < 20 && rests(w), `${at}: moving again, he goes on from there`); still = true; w.run(16);
    w.run(STAY_MS[kind] + 2000);
    assert.ok(!w.brain.info().visit && on(w), `${at}: he does not stay for ever`); assert.equal(!!w.brain.info().thing, kind === 'paper', `${at}: the letter does`);
  }
  for (let after = 0; after <= 16000; after += 700) {
    let still = false; const w = desk({ reducedMotion: () => still });
    w.tell({ deliveredAt: 100 }); assert.ok(until(w, 40000, i => laid('paper')(i) && front(i)));
    w.tell(); w.run(after); still = true; w.run(500);
    assert.ok(!w.brain.info().thing && on(w), `${after} ms on his way out with it`);
  }
  for (const width of [420, 560, 700]) for (const x of [0.1, 0.5, 0.9]) {
    const w = desk({ x, reducedMotion: () => true }); w.engine.layout(width, 860, 150); w.engine.give('box'); w.run(100); w.brain.T.box.x = width / 2; w.tell({ askedAt: 100 }); w.run(1000);
    const r = w.brain.thingRect(); assert.ok(r && r.x >= 0 && r.x + r.w <= width, `a window ${width} wide, he at ${x}: all of it on screen`);
  }
  let still = false; const w = desk({ reducedMotion: () => still });
  w.tell({ deliveredAt: 100 }); assert.ok(until(w, 40000, i => i.thing?.held && i.fx > 200 && i.fx < w.engine.view.W - 200));
  w.engine.give('ball'); assert.ok(until(w, 3000, i => laid('paper')(i))); still = true; w.run(500);
  assert.ok(rests(w), 'let go of as he goes for the ball: down, not in the air');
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

const stands = i => i.clip === 'ST_IDLE_V1';

test('something waits for you: he looks about standing before you for one loop, then sits down and calls', () => {
  for (const seed of SEEDS) for (const px of [0.7, 0.1]) {
    const w = desk({ seed, px });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, stands), `seed ${seed}: he stands there`);
    assert.equal(Math.sign(px * w.engine.view.W - w.brain.cat.fx), w.brain.cat.facing, 'facing you');
    let stood = 0, on = true, times = 1;
    assert.ok(until(w, 9000, i => { const s = stands(i); if (s) stood += 16; if (s && !on) times++; on = s; return reaching(i); }), `seed ${seed}: and calls`);
    assert.equal(times, 1);
    assert.ok(stood > 2200 && stood < 3500, `${stood} ms`);
    w.run(60000, () => assert.ok(!stands(w.brain.info()), 'once in a visit'));
  }
});

test('he stands there only while something waits for you', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.run(120000, () => assert.ok(!stands(w.brain.info())));
    w.tell({ deliveredAt: 100 });
    w.run(60000, () => assert.ok(!stands(w.brain.info())));
  }
});

test('standing there he is still yours: a toy, your hand, a smaller window, the thing settled', () => {
  const held = w => { const b = w.engine.anchorRect(), at = [b.x + b.width / 2, b.y + b.height * 0.6]; w.engine.pointerMove(...at); w.engine.pointerDown(...at); };
  const meanwhile = {
    ball: [w => w.engine.give('ball'), i => i.play?.startsWith('ball')],
    hand: [held, i => i.react && i.react !== 'call'],
    window: [w => w.engine.layout(900, 600), i => i.react === 'call'],
    settled: [w => w.tell({ askedAt: 0 }), i => !i.visit],
  };
  for (const [what, [happens, then]] of Object.entries(meanwhile)) for (const seed of SEEDS) for (const after of [200, 1300, 2400]) {
    const w = desk({ seed }), when = `${what}, seed ${seed}, ${after} ms in`;
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, stands)); w.run(after); happens(w);
    assert.ok(until(w, 6000, then), `${when}: ${JSON.stringify(w.brain.info())}`);
    assert.ok(until(w, 3200, i => !stands(i)), when);
    w.engine.pointerUp(); w.run(30000);
    assert.ok(until(w, 30000, i => i.settled), `${when}: he goes on`);
  }
});

test('your hand on him there: he sits down to it at once, not after his loop', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 30000, stands)); w.run(300);
    const b = w.engine.anchorRect(), at = [b.x + b.width / 2, b.y + b.height * 0.6];
    w.engine.pointerMove(...at); w.engine.pointerDown(...at);
    assert.ok(until(w, 700, i => !stands(i)), `seed ${seed}`);
  }
});

test('reduced motion: he does not stand there first', () => {
  const w = desk({ reducedMotion: () => true });
  w.tell({ askedAt: 100 });
  w.run(20000, () => assert.ok(!stands(w.brain.info())));
  assert.ok(w.fromYou() < 2);
});

test('a standing idle of no weight is none: he sits down at once, as without one', () => {
  const clips = { ...WORLD.clips, ST_IDLE_V1: { ...WORLD.clips.ST_IDLE_V1, weight: 0 } };
  const w = desk({ data: { ...WORLD, clips } });
  w.tell({ askedAt: 100 });
  assert.ok(until(w, 30000, i => { assert.ok(!stands(i)); return reaching(i); }));
});
