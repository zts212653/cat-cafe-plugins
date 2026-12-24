// 看猫就知道家里在干嘛 (F336 第四刀; the owner 12-24: 「我感觉还是呆板了点」): the Host's body-household is counts and times; from him
// alone you can tell that something waits for you or that something just came in, and he does not nag.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGAIN_MS, CALLS, STAY_MS } from '../src/living-world/visit.mjs';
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
  return [T.ball && on(T.ball.x, T.ball.x) && 'ball', T.box && on(T.box.x - 0.3 * S.size, T.box.x + 0.3 * S.size) && 'box', i.sheet && on(...i.sheet) && 'sheet'].filter(Boolean);
}

test('something waits for you: he comes to beside your pointer, sits facing you and calls with his paw', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, reaching), `seed ${seed}: he calls`);
    assert.ok(w.fromYou() > 1 && w.fromYou() < 2, `seed ${seed}: beside your pointer, not under it (${w.fromYou().toFixed(1)})`);
    assert.equal(Math.sign(0.7 * w.engine.view.W - w.brain.cat.fx), w.brain.cat.facing, 'his paw goes out to the side your pointer is on');
    let aside = 0, watched = 0; w.run(45000, () => { const i = w.brain.info(); if (!i.react && !front(i)) aside += 16; if (watching(i)) watched += 16; });
    assert.ok(aside < 200, `seed ${seed}: he keeps facing you (${aside} ms not)`);
    assert.ok(watched > 12000 && watched < 32000, `seed ${seed}: an eye on your pointer now and again (${watched} ms of 45 s)`);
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
    assert.ok(until(w, 20000, i => i.react === 'call'));
    assert.equal(reaches(w, 15000), 2, `seed ${seed}`);
    assert.equal(reaches(w, STAY_MS.ask - 25000), CALLS.length - 1, `seed ${seed}: one each`);
  }
});

test('your pointer goes to his other side: he turns to it, and his paw goes out there', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed }), W = w.engine.view.W;
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, reaching));
    const { fx, facing } = w.brain.cat;
    w.run(3000); w.engine.pointerMove(fx - facing * 0.2 * W, 400);
    let wrong = 0;
    assert.ok(until(w, 25000, i => watching(i) && w.brain.cat.facing === -facing), `seed ${seed}: his eye is on it there`);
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
    assert.ok(until(free, 25000, i => i.visit && i.settled && !free.brain.cat.react && free.fromYou() < 2.5));
    const spot = free.brain.cat.fx / free.engine.view.W;   // where he would sit: there it lies now
    const w = desk({ seed });
    w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.2 }, ball: null, paper: null, [toy]: { x: spot, h: 0, ceil: false } }));
    w.tell({ [thing]: 100 });
    assert.ok(until(w, 25000, i => (thing === 'askedAt' ? reaching(i) : i.settled && i.sheet && w.fromYou() < 4)), `seed ${seed} ${toy} ${thing}: he comes`);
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
    assert.ok(until(w, 20000, reaching));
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
    assert.ok(until(w, 20000, doing));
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

test('his own sheet lay by him: it goes as he sets out, and one comes with him', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.2 }, ball: null, paper: { x: 0.24 } }));
    w.run(500);
    assert.ok(w.brain.info().sheet, 'his own');
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 9000, i => i.visit));
    assert.equal(w.brain.info().sheet, null, `seed ${seed}: put away`);
    assert.ok(until(w, 20000, i => i.sheet));
    assert.ok(w.fromYou() < 2.2, `seed ${seed}: this one is before you`);
  }
});

test('a thing that waits and a thing that came in: one visit, the sheet and the calls', () => {
  const w = desk();
  w.tell({ askedAt: 100, deliveredAt: 90 });
  assert.ok(until(w, 20000, i => i.sheet));
  assert.ok(until(w, 10000, i => i.react === 'call'));
  assert.ok(w.brain.info().sheet);
});

test('a toy where the sheet should lie: he puts it on his other side, or sits elsewhere; it is never lost', () => {
  // it rolls there while he comes; his head went down and nothing was laid (奶盖 12-24)
  for (const seed of SEEDS) for (const both of [false, true]) {
    const free = desk({ seed }); free.tell({ deliveredAt: 100 });
    assert.ok(until(free, 20000, i => i.sheet));
    const { fx } = free.brain.cat, mid = (free.brain.info().sheet[0] + free.brain.info().sheet[1]) / 2, h = free.brain.S.size;
    const w = desk({ seed }), start = { hub: 'SS', facing: 'right', x: 0.2 };
    w.engine.restoreScene(saved({ pose: start, ball: { x: 0.03, h: 0, ceil: false }, paper: null, ...(both ? { box: { x: 0.95 } } : {}) }));
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 20000, () => Math.abs(w.brain.cat.fx - fx) < 0.6 * h));
    w.brain.ballState().x = mid;
    if (both) w.brain.T.box.x = 2 * fx - mid;
    let down = 0;
    assert.ok(until(w, 40000, i => { if (i.clip === 'hub-CROUCH') down += 16; return i.sheet; }), `seed ${seed} both ${both}: the sheet is there`);
    assert.ok(down < 700, `seed ${seed} both ${both}: his head goes down once, with it (${down} ms)`);
    const [x0, x1] = w.brain.info().sheet, ball = w.brain.ballState().x;
    assert.ok(x1 < ball || x0 > ball, 'not on the ball');
    assert.equal(Math.abs(w.brain.cat.fx - fx) < 1, !both, `seed ${seed} both ${both}: ${both ? 'elsewhere' : 'there, on his other side'}`);
    assert.ok(until(w, 6000, i => i.settled && i.visit), 'he sits by it');
  }
});

test('no room for the sheet on either side, and the next place only a step away: he does not get stuck on it', () => {
  // whether to go elsewhere and whether he is there had two yardsticks: between them he asked himself for ever (奶盖 12-24)
  for (const width of [560, 640, 760]) for (const seed of SEEDS) for (let k = 0; k < 24; k++) {
    const w = desk({ seed, px: null });
    w.engine.layout(width, 860, 150); w.engine.pointerMove((0.1 + 0.8 * (k / 23)) * width, 300);
    w.engine.restoreScene(saved({ pose: { hub: 'SS', facing: 'right', x: 0.1 + 0.1 * (k % 9) }, ball: { x: 0.03, h: 0, ceil: false }, paper: null, box: { x: 0.8 } }));
    w.run(300);
    w.tell({ deliveredAt: 100 });
    until(w, 15000, i => i.clip === 'ws-turn' || i.clip === 'walk-stop' || i.clip === 'walk-stop-far');
    const { cat, S, T } = w.brain, side = 0.6 * S.size;
    w.brain.ballState().x = cat.fx + cat.facing * side; if (T.box) T.box.x = cat.fx - cat.facing * 1.1 * S.size;
    assert.ok(until(w, 60000, i => i.settled && !i.play && !i.gift), `width ${width} seed ${seed} k ${k}: he sits down`);
    let walked = 0; w.run(20000, () => { if (w.brain.cat.walk) walked += 16; });
    assert.ok(walked < 12000, `width ${width} seed ${seed} k ${k}: no pacing (${walked} ms)`);
  }
});

test('he goes after your ball and sits down elsewhere: the sheet he brought is there again', () => {
  let again = 0;
  for (const seed of SEEDS) for (const gift of ['ball', 'plane']) {
    const w = desk({ seed });
    w.tell({ deliveredAt: 100 });
    assert.ok(until(w, 20000, i => i.sheet && i.settled));
    let gone = 0, last = 0, none = 0;
    w.engine.give(gift);
    w.run(100000, () => { const i = w.brain.info(); if (!i.sheet && last) gone++; last = !!i.sheet; none = i.visit && i.settled && i.seg === 'floorL' && !i.sheet && !i.play && !i.gift ? none + 16 : 0; assert.ok(none < 8000, `seed ${seed} ${gift}: sitting there without it`); });
    again += gone;
  }
  assert.ok(again > 0, 'it did go with his old place in some of these');
});

test('a sheet you give him while something waits: he studies it, then calls you again', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, reaching));
    w.engine.give('draft');
    assert.ok(until(w, 20000, i => i.draft), `seed ${seed}: he studies it`);
    assert.ok(until(w, 90000, i => !i.draft && reaching(i)), `seed ${seed}: then you are called`);
  }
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
  assert.ok(until(w, 60000, reaching), 'he comes once you are back');
  w.tell({ askedAt: 100, here: false });
  w.run(12000);   // that call to its end
  assert.deepEqual(calls(w, 2 * STAY_MS.ask), [], 'nobody there to call');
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

// a skin with an idle for standing there: 小导演 has none yet, so one of his front-sit loops stands in for it
const STANDS = { ...WORLD, clips: { ...WORLD.clips, ST_IDLE_V9: { ...WORLD.clips.FS_IDLE_V1, hub: 'ST' } } };
const stands = i => i.clip === 'ST_IDLE_V9';

test('something waits for you: he looks about standing before you for one loop, then sits down and calls', () => {
  for (const seed of SEEDS) for (const px of [0.7, 0.1]) {
    const w = desk({ seed, data: STANDS, px });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, stands), `seed ${seed}: he stands there`);
    assert.equal(Math.sign(px * w.engine.view.W - w.brain.cat.fx), w.brain.cat.facing, 'facing you');
    let stood = 0, on = true, times = 1;
    assert.ok(until(w, 9000, i => { const s = stands(i); if (s) stood += 16; if (s && !on) times++; on = s; return reaching(i); }), `seed ${seed}: and calls`);
    assert.equal(times, 1);
    assert.ok(stood > 2500 && stood < 3500, `${stood} ms`);
    w.run(60000, () => assert.ok(!stands(w.brain.info()), 'once in a visit'));
  }
});

test('he stands there only while something waits for you', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed, data: STANDS });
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
  for (const [what, [happens, then]] of Object.entries(meanwhile)) for (const seed of SEEDS) for (const after of [200, 1500, 2900]) {
    const w = desk({ seed, data: STANDS }), when = `${what}, seed ${seed}, ${after} ms in`;
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, stands)); w.run(after); happens(w);
    assert.ok(until(w, 6000, then), `${when}: ${JSON.stringify(w.brain.info())}`);
    assert.ok(until(w, 3200, i => !stands(i)), when);
    w.engine.pointerUp(); w.run(30000);
    assert.ok(until(w, 30000, i => i.settled), `${when}: he goes on`);
  }
});

test('your hand on him there: he sits down to it at once, not after his loop', () => {
  for (const seed of SEEDS) {
    const w = desk({ seed, data: STANDS });
    w.tell({ askedAt: 100 });
    assert.ok(until(w, 20000, stands)); w.run(300);
    const b = w.engine.anchorRect(), at = [b.x + b.width / 2, b.y + b.height * 0.6];
    w.engine.pointerMove(...at); w.engine.pointerDown(...at);
    assert.ok(until(w, 700, i => !stands(i)), `seed ${seed}`);
  }
});

test('reduced motion: he does not stand there first', () => {
  const w = desk({ data: STANDS, reducedMotion: () => true });
  w.tell({ askedAt: 100 });
  w.run(20000, () => assert.ok(!stands(w.brain.info())));
  assert.ok(w.fromYou() < 2);
});

test('a standing idle of no weight is none: he sits down at once, as without one', () => {
  const clips = { ...STANDS.clips, ST_IDLE_V9: { ...STANDS.clips.ST_IDLE_V9, weight: 0 } };
  const w = desk({ data: { ...STANDS, clips } });
  w.tell({ askedAt: 100 });
  assert.ok(until(w, 20000, i => { assert.ok(!stands(i)); return reaching(i); }));
});
