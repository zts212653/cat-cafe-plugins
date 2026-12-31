// The four cats of 猫猫球 together (12-27), on a clock turned by hand: 小导演 with his own engine, 宪宪, 砚砚 and 奶盖 beside him.
// MINUTES=10 OUT=dir node --test test/living-room.browser.mjs runs longer and leaves pictures. What they do is thrown with fixed
// dice, so a run can be repeated; SEED=n throws others.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { test } from 'node:test';
import { openBody } from './body-browser-fixture.mjs';
import { hands } from './hands-fixture.mjs';

const SCREEN = { width: 1496, height: 938 }, STAND = 60, DOCK = 60, MINUTES = Number(process.env.MINUTES) || 3, OUT = process.env.OUT;
if (OUT) mkdirSync(OUT, { recursive: true });

async function openRoom(read = { kind: 'scene', status: 'not_found' }) {
  const body = await openBody(read, SCREEN, { fast: true, deviceScaleFactor: OUT ? 2 : 1 });
  await body.page.evaluate(({ width, height, stand, dock }) => {
    window.__emit({ kind: 'body-area', width, height, standHeight: stand });
    window.__emit({ kind: 'body-surroundings', dock, typing: false });
  }, { ...SCREEN, stand: STAND, dock: DOCK });
  await body.until(() => window.__xxRoom().cats.length === 3);
  if (OUT) await body.page.addStyleTag({ content: 'html{background:linear-gradient(#e9edf2,#d5dce4)!important}' }).catch(() => {});
  const shot = async name => { if (OUT) { await body.page.evaluate(() => { document.documentElement.style.background = '#dde3ea'; }); await body.page.screenshot({ path: `${OUT}/${name}.png` }); } };
  return { ...body, ...hands(body.page, ms => run(body.page, ms)), shot };
}

/** in the page: looks at every frame for a cat that jumps, sits in another or is cut off, and at what the Host may press */
function watchRoom() {
  const R = window.__xxRoom(), J = window.__J = { jumps: [], sit: 0, inside: {}, two: 0, cut: {}, rects: 0, area: 0 }, was = new Map();
  window.__watch = () => {
    for (const c of R.cats) {
      if (!Number.isFinite(c.x + c.y)) throw new Error(`no place: ${c.id} ${c.busy}`);
      const last = was.get(c), w = last && R.t - last.t < 70 ? last : null, moved = w && Math.hypot(c.x - w.x, c.y - w.y);
      if (w && !c.fly && !w.fly && moved > 0.13 * R.S) J.jumps.push([Math.round(R.t), c.id, c.busy, w.clip, c.clip, Math.round(moved)]);
      was.set(c, { t: R.t, x: c.x, y: c.y, clip: c.clip, fly: !!c.fly });
      if (c.on) { const q = c.rect(), over = Math.round(Math.max(-q.x, q.x + q.w - R.W)); if (over > 1) J.cut[`${c.id} ${c.clip}`] = over; }
    }
    const down = R.all.filter(c => !c.moving && !c.on);
    for (const a of down) for (const b of down) if (a.id < b.id) {
      const A = a.rect(), B = b.rect(), over = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x), k = `${a.id} ${a.busy} ${b.id} ${b.busy}`;
      J.sit += 16; if (over > 0.45 * Math.min(A.w, B.w)) J.inside[k] = (J.inside[k] || 0) + 16;
    }
    for (const a of R.cats) for (const b of R.cats) if (a.id < b.id && a.on && a.on === b.on) J.two += 16;
    const hit = window.__sent.findLast(c => c.kind === 'body.hit'); J.rects = Math.max(J.rects, hit.rects.length); J.area = Math.max(J.area, hit.rects.reduce((s, r) => s + r.width * r.height, 0));
  };
}

test('four cats share the floor: nobody jumps, sits in another or is cut off, and each is really drawn', async () => {
  const { page, errors, shot } = await openRoom();
  try {
    await page.evaluate(watchRoom);
    const seen = await page.evaluate(async minutes => {
      const R = window.__xxRoom(), guest = R.guests[0], J = window.__J;
      await window.__runAsync(minutes * 60000, null, window.__watch);
      const n = {}; for (const s of R.says) n[`${s.kind} ${s.a ?? ''} ${s.b ?? ''}`] = (n[`${s.kind} ${s.a ?? ''} ${s.b ?? ''}`] || 0) + 1;
      return { ...J, jumps: J.jumps.slice(0, 8), jumpCount: J.jumps.length, insideShare: Object.values(J.inside).reduce((a, b) => a + b, 0) / J.sit, says: n, guest: [guest.here, Math.round(guest.x), guest.hub] };
    }, MINUTES);
    await shot('1-together');
    if (process.env.MINUTES || OUT) console.log(JSON.stringify(seen, null, 1).replace(/\n\s{2,}/g, ' '));
    assert.equal(seen.jumpCount, 0, `a cat changes place without walking: ${JSON.stringify(seen.jumps)}`);
    assert.equal(seen.two, 0, 'one shelf, one cat');
    assert.deepEqual(seen.cut, {}, 'nobody on a shelf is cut off by the edge of the screen');
    assert.ok(seen.insideShare < 0.1, `they sit in one another ${(100 * seen.insideShare).toFixed(1)}% of the time: ${JSON.stringify(seen.inside)}`);
    assert.ok(seen.rects <= 8, `the Host takes 8 places to press (${seen.rects})`);
    assert.ok(seen.area <= 0.15 * SCREEN.width * (SCREEN.height - DOCK), 'and 15% of the work area');
    const painted = await page.evaluate(() => {
      const g = document.getElementById('world').getContext('2d'), d = devicePixelRatio;
      return window.__xxRoom().all.map(c => { const r = c.rect(), x = Math.max(0, r.x), p = g.getImageData(x * d, r.y * d, Math.max(1, r.w * d), Math.max(1, r.h * d)).data; let n = 0; for (let i = 3; i < p.length; i += 4) if (p[i] > 200) n++; return [c.id, Math.round(400 * n / p.length)]; });
    });
    for (const [id, share] of painted) assert.ok(share > 22, `${id} is drawn where he is (${share}% of his place)`);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

const run = (page, ms) => page.evaluate(t => window.__runAsync(t), ms);
const lastHit = page => page.evaluate(() => window.__sent.filter(c => c.kind === 'body.hit').at(-1).rects);
const covers = (rects, [x, y]) => rects.some(r => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);

/** finds an unobstructed click point on the basket (clear of cats, 小导演, and 小导演's own props) and opens it */
async function openBasket(page) {
  let spot = null;
  for (let i = 0; i < 20 && !spot; i++) {
    spot = await page.evaluate(() => {
      const R = window.__xxRoom(), b = R.basketAt(), own = window.__own?.() ?? [];
      for (const v of [0.55, 0.25, 0.78])
        for (const u of [0.5, 0.2, 0.8, 0.35, 0.65]) {
          const x = b.x + b.width * u, y = b.y + b.height * v;
          const onOwn = own.some(r => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
          if (!onOwn && R.under(x, y) === R.basket && !R.guests.some(g => g.hit(x, y))) return [x, y];
        }
      return null;
    });
    if (!spot) await run(page, 1200);
  }
  assert.ok(spot, 'some of the basket is free of cats and props');
  await page.mouse.move(...spot); await page.mouse.down(); await page.mouse.up(); await run(page, 100);
  assert.equal(await page.evaluate(() => !!window.__xxRoom().basket.open), true);
}

test('the basket: open it, pull things out, put them back; what lies about is kept in the scene and comes back', async () => {
  const { page, errors, shot, sent, find } = await openRoom();
  let kept;
  try {
    await run(page, 4000);
    const state = () => page.evaluate(() => { const R = window.__xxRoom(); return { x: R.basket.x, y: R.basket.y, open: !!R.basket.open, things: R.things().map(o => o.kind), out: R.out, cats: R.cats.length }; });
    const first = await state(), at = [first.x, first.y - 20], cell = 46, columns = 7;
    const order = ['dot', 'cup', 'can', 'wand', 'fish', 'mat', 'ball', 'plane', 'box', 'draft', 'tree', 'tidy', 'home'];
    assert.deepEqual(first.things, ['tree', 'tree', 'tree', 'tree', 'tree'], 'the first time: five shelves on the edges, the toys in the basket');
    assert.ok(covers(await lastHit(page), at), 'the basket is a place to press');
    const k = await page.evaluate(() => window.__xxRoom().card()); assert.deepEqual([k.w, k.h], [columns * cell + 12, 2 * cell + 12], 'no bigger than two rows of a Dock');
    assert.ok(k.x + k.w < SCREEN.width - 12, 'and beside the post at the edge, not on it');
    const item = (id, i = order.indexOf(id)) => [k.x + 6 + cell * (i % columns + 0.5), k.y + 6 + cell * (Math.floor(i / columns) + 0.5)];
    const open = () => openBasket(page);
    const drag = async (from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 }); await page.mouse.move(...to, { steps: 4 }); await run(page, 50); await page.mouse.up(); await run(page, 1500); };
    await open(); await shot('2-card');
    await drag(item('mat'), [700, 700]); await open(); await drag(item('fish'), [900, 650]); await open(); await drag(item('wand'), [500, 760]);
    assert.deepEqual((await state()).things.filter(k => k !== 'tree').sort(), ['fish', 'mat', 'wand']);
    await run(page, 9000); await shot('3-toys');
    const rects = await lastHit(page); assert.ok(rects.length <= 8);
    kept = (await sent('scene.report')).at(-1).snapshot;
    assert.deepEqual(kept.pose.room.things.map(o => o.k).filter(k => k !== 'tree').sort(), ['fish', 'mat', 'wand'], 'kept with the scene, in the field the page owns');
    assert.ok(['FS', 'SS', 'LOAF', 'NAP'].includes(kept.pose.hub), 'beside 小导演\'s own pose');
    // where nobody lies on it, nor a toy: a press on a cat is the cat's
    await page.mouse.move(700, 300);
    const mat = await find('none of the mat is free', () => { const m = window.__xxRoom().mat; return [0.4, -0.4, 0.3, -0.3, 0.15, -0.15].map(u => [m.x + m.w * u, m.y]).find(p => window.__top(...p) === 'mat' && !window.__xxRoom().all.some(c => c.hit(...p))); }, null, 3000);
    await drag(mat, at); assert.ok(!(await state()).things.includes('mat'), 'dragged back in: put away');
    // 小导演's own toys come out of the same basket: a click gives him one, the paper ball can be dragged out and thrown
    const his = () => page.evaluate(() => { const c = window.__xxCat(); return { ball: c.ball && { ...c.ball }, box: c.box }; });
    await open(); await page.mouse.move(...item('box')); await page.mouse.down(); await page.mouse.up(); await run(page, 800);
    assert.ok((await his()).box, 'a click on the box: he has one');
    await open(); await page.mouse.move(...item('ball')); await page.mouse.down();
    await page.mouse.move(800, 500, { steps: 6 }); await run(page, 50);
    const held = (await his()).ball; assert.ok(held?.held && Math.abs(held.x - 800) < 4, `the paper ball is in your hand: ${JSON.stringify(held)}`);
    await page.mouse.move(700, 480, { steps: 3 }); await page.mouse.up(); await run(page, 1500);
    const thrown = (await his()).ball; assert.ok(thrown && !thrown.held && thrown.x < 790, `and flies when you let go: ${JSON.stringify(thrown)}`);
    // 「玩具都收好」: one press, and nothing lies about; the shelves stay
    for (let n = 0; n < 6 && (await page.evaluate(() => window.__xxCat().play)); n++) await run(page, 5000);
    await open(); await page.mouse.move(...item('tidy')); await run(page, 50); await shot('2b-name'); await page.mouse.down(); await page.mouse.up(); await run(page, 1500);
    assert.deepEqual([(await state()).things.filter(k => k !== 'tree'), (await his()).ball], [[], null], 'all toys are back in the basket');
    assert.equal((await state()).things.length, 5);
    await open(); await page.mouse.move(...item('home')); await page.mouse.down(); await page.mouse.up(); await run(page, 40000);
    assert.deepEqual([(await state()).out, (await state()).cats], [true, 0], 'the little house: all three walk home');
    assert.equal((await sent('scene.report')).at(-1).snapshot.pose.room.out, true, 'and that is kept too');
    assert.equal((await page.evaluate(() => window.__xxCat())).ready, true, '小导演 stays');
    await open(); await page.mouse.move(...item('home')); await page.mouse.down(); await page.mouse.up(); await run(page, 12000);
    assert.equal((await state()).cats, 3, 'pressed again: they come back'); await shot('4-back');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  const again = await openRoom({ kind: 'scene', status: 'found', revision: 3, snapshot: kept });
  try {
    await run(again.page, 500);
    const things = await again.page.evaluate(() => window.__xxRoom().things().map(o => [o.kind, +(o.x / innerWidth).toFixed(2)]));
    assert.deepEqual(things.map(t => t[0]).sort(), kept.pose.room.things.map(o => o.k).sort(), 'opened again: everything lies where it lay');
    for (const o of kept.pose.room.things) if (o.x !== undefined) assert.ok(things.some(([k, x]) => k === o.k && Math.abs(x - o.x) < 0.03), `${o.k} at ${o.x}`);
    assert.deepEqual(again.errors, []);
  } finally { await again.page.close(); }
});

/** opens the basket on an unobstructed spot and clicks a thing in it */
async function takeOut(page, id) {
  await openBasket(page);
  const thing = await page.evaluate(who => {
    const R = window.__xxRoom(), k = R.card(), i = R.kinds.findIndex(q => q[0] === who);
    return [k.x + 6 + k.c * (i % R.columns + 0.5), k.y + 6 + k.row * (Math.floor(i / R.columns) + 0.5)];
  }, id);
  await page.mouse.move(...thing); await page.mouse.down(); await page.mouse.up(); await run(page, 60);
}

// a hand with a laser pointer: sweeps, shakes about one place, rests, sometimes up the edge; the same every time
function handPath(W, T, S, seed = 7) {
  let a = seed; const rnd = () => ((a = (a * 16807) % 2147483647) / 2147483647); let x = W / 2, y = T, X = x, Y = y, x0 = x, y0 = y, t = 0, dur = 1, rest = 0, shake = 0;
  return dt => { t += dt; if (t > dur + rest) { t = 0; x0 = X; y0 = Y; const far = rnd() < 0.3; X = Math.min(W - 120, Math.max(120, x0 + (rnd() < 0.5 ? -1 : 1) * (far ? 300 + 400 * rnd() : 60 + 200 * rnd()))); Y = T + 20 - S * (rnd() < 0.6 ? 0.5 * rnd() : 2.2 * rnd()); dur = 250 + Math.abs(X - x0) * 1.4; rest = 400 + 1800 * rnd(); shake = rnd() < 0.6 ? 30 : 0; } const u = Math.min(1, t / dur), e = u * u * (3 - 2 * u); x = x0 + (X - x0) * e + (u === 1 ? shake * Math.sin(t / 90) : 0); y = y0 + (Y - y0) * e; return [x, y]; };
}

test('the red dot is your pointer: they run after it and leap at it, each until he has seen through it', async () => {
  const { page, errors, shot } = await openRoom();
  try {
    await run(page, 4000); await page.evaluate(watchRoom); await takeOut(page, 'dot');
    // a minute, and on till each of the three has had his leaps: your hand is quick, and how often one gets near it is luck
    const seen = await page.evaluate(async ([hand, W]) => {
      const R = window.__xxRoom(), J = window.__J, el = document.getElementById('world'), go = (0, eval)(`(${hand})`)(W, R.T, R.S), leaps = {}, was = {}; let t = 0, hits = 0, last = 0;
      if (!R.dot) return { dot: false };
      await window.__runAsync(300000, () => t >= 60000 && hits && ['xx', 'yy', 'ss'].every(id => leaps[id] >= 2), () => {
        t += 16; const [x, y] = go(16);
        if (t % 32 === 0) el.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
        for (const c of R.cats) { const at = c.busy === 'dot' && (!!c.fly || c.clip === 'poke-high'); if (at && !was[c.id]) leaps[c.id] = (leaps[c.id] || 0) + 1; was[c.id] = at; }
        if (R.dot && R.dot.hit > last) { hits++; last = R.dot.hit; }
        window.__watch();
      });
      return { dot: true, leaps, hits, jumps: J.jumps.slice(0, 5), two: J.two, rects: J.rects, inside: Object.values(J.inside).reduce((a, b) => a + b, 0) / J.sit };
    }, [handPath.toString(), SCREEN.width]);
    if (OUT) console.log(JSON.stringify(seen));
    await shot('5-dot');
    assert.ok(seen.dot, 'one click in the basket, and it is on');
    for (const id of ['xx', 'yy', 'ss']) assert.ok(seen.leaps[id] >= 2, `all three go for it, again and again: ${JSON.stringify(seen.leaps)}`);
    assert.ok(seen.hits >= 1, 'and get it now and then');
    assert.ok(seen.inside < 0.2, `not all in one heap (${seen.inside.toFixed(2)})`);
    assert.deepEqual([seen.jumps, seen.two], [[], 0]);
    assert.equal(await page.evaluate(async () => { await window.__runAsync(27000); return window.__xxRoom().dot; }), null, 'your hand lies still: it goes out by itself');
    await takeOut(page, 'dot'); assert.ok(await page.evaluate(() => !!window.__xxRoom().dot));
    await takeOut(page, 'dot'); assert.equal(await page.evaluate(() => window.__xxRoom().dot), null, 'and once more in the basket puts it away');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('who has had enough of the dot lies down in nobody', async () => {
  const { page, errors } = await openRoom();
  try {
    await run(page, 4000);
    const both = await page.evaluate(async () => {
      const R = window.__xxRoom(), yy = R.cats.find(c => c.id === 'yy'), dd = R.guests[0];
      window.__seat({ yy: 400, dd: 900 });
      // he goes for a dot, and it is out before he has taken a step: he is done with it, right where he is, in 小导演
      R.dot = { x: 1200, y: R.T };
      let game; do game = yy.mind.choose(); while (game.name !== 'dot');
      R.dot = null;
      window.__seat({ yy: 700, dd: 700, ss: 200, xx: 1200 });
      yy.want(game, true);
      let ms = 0;
      await window.__runAsync(20000, null, () => { if (!yy.moving && !yy.fly && Math.abs(yy.mid - dd.mid) < 0.5 * dd.half) ms += 16; });
      return ms;
    });
    assert.ok(both > 0 && both < 6000, `he sits in him for ${both} ms, then makes room`);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('who only sits there makes room for who sits in him, whatever brought him to that place', async () => {
  const { page, errors } = await openRoom();
  try {
    await run(page, 4000);
    const both = await page.evaluate(async () => {
      const R = window.__xxRoom(), yy = R.cats.find(c => c.id === 'yy'), dd = R.guests[0], all = {};
      for (const name of ['rest', 'visit', 'wander', 'over', 'down', 'enter', 'space']) {
        window.__seat({ yy: 700, dd: 700, ss: 200, xx: 1200 });
        yy.want({ name, *go() { yield* yy.to('SS'); for (;;) yield* yy.rest(); } }, true);
        all[name] = 0;
        await window.__runAsync(20000, () => Math.abs(yy.mid - dd.mid) > 0.8 * (yy.half + dd.half), () => { all[name] += 16; });
      }
      return all;
    });
    for (const [name, ms] of Object.entries(both)) assert.ok(ms < 12000, `after ${name} he stays in him: ${JSON.stringify(both)}`);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

for (const goes of [false, true])
  test(`he stays under your hand though somebody sits in him, till it ${goes ? 'goes' : 'has lain there a while'}`, async () => {
    const { page, reach, errors } = await openRoom();
    try {
      await run(page, 4000);
      await page.evaluate(() => {
        const yy = window.__xxRoom().cats.find(c => c.id === 'yy');
        window.__seat({ yy: 520, dd: 900, ss: 180, xx: 1250 });
        yy.want({ name: 'visit', *go() { yield* yy.to('SS'); for (;;) yield* yy.rest(); } }, true);
      });
      await reach('yy');
      const under = await page.evaluate(async goes => {
        const R = window.__xxRoom(), yy = R.cats.find(c => c.id === 'yy'), did = new Set();
        R.guests[0].setDown(yy.x + 0.43 * yy.tall, R.H);
        await window.__runAsync(20000, () => R.t - R.rest.t > (goes ? 5000 : 14500), () => { did.add(yy.busy); });
        return { did: [...did], in: yy.mind.crowded() };
      }, goes);
      assert.ok(under.in && !under.did.includes('space'), `he goes from under your hand: ${JSON.stringify(under)}`);
      if (goes) await page.mouse.move(700, 60);
      const after = await page.evaluate(async () => {
        const R = window.__xxRoom(), yy = R.cats.find(c => c.id === 'yy');
        await window.__runAsync(20000, () => yy.busy === 'space');
        return yy.busy;
      });
      assert.equal(after, 'space', 'then he makes room');
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });

test('the tin brings everybody into one row; the cup does not stay on its shelf', async () => {
  const { page, errors, shot, sent } = await openRoom();
  try {
    await run(page, 4000); await page.evaluate(watchRoom); await takeOut(page, 'can'); await shot('6-can');
    const row = await page.evaluate(async () => {
      const R = window.__xxRoom(); await window.__runAsync(11000, null, window.__watch);
      return R.can && R.all.map(c => ({ id: c.id, off: Math.round(c.x - R.can.at.get(c)), tall: c.tall, on: !!c.on, moving: !!c.moving, x: Math.round(c.x) }));
    });
    await shot('7-row'); if (OUT) console.log(JSON.stringify(row));
    assert.equal(row?.length, 4);
    for (const c of row) assert.ok(!c.on && !c.moving && Math.abs(c.off) < 0.75 * c.tall, `${c.id} sits in his place: ${JSON.stringify(c)}`);
    assert.equal(await page.evaluate(async () => { await window.__runAsync(20000, null, window.__watch); return window.__xxRoom().can; }), null, 'eaten: the tin goes');
    await takeOut(page, 'cup');
    const on = await page.evaluate(async () => { await window.__runAsync(900, null, window.__watch); const o = window.__xxRoom().cups[0]; return !!o?.on; });
    assert.ok(on, 'a click puts it on a shelf'); await shot('8-cup');
    assert.ok((await sent('scene.report')).at(-1).snapshot.pose.room.things.some(o => o.k === 'cup' && o.up), 'kept with its shelf');
    const end = await page.evaluate(async () => {
      const R = window.__xxRoom(), o = R.cups[0]; let t = 0;
      // who goes up there, and when, is his own affair
      while (!o.down && t < 1200000) { await window.__runAsync(500, null, window.__watch); t += 500; }
      const by = o.by?.id; let z = 0; for (let q = 0; q < 280; q++) { await window.__runAsync(16, null, window.__watch); z = Math.max(z, o.z); }
      return { t, by, down: o.down, z, rest: o.z, floor: o.y >= R.T, jumps: window.__J.jumps.slice(0, 5), two: window.__J.two };
    });
    if (OUT) console.log(JSON.stringify(end)); await shot('9-down');
    assert.ok(end.down && end.by && end.z > 0 && end.rest === 0 && end.floor, `somebody pushes it, and it falls to the floor: ${JSON.stringify(end)}`);
    assert.deepEqual([end.jumps, end.two], [[], 0]);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('a hand that passes goes through them, one that stays may stroke; the edges step back for your hand and your typing', async () => {
  const { page, errors } = await openRoom();
  try {
    await run(page, 5000);
    const again = ['dd', 'xx', 'yy', 'ss']; let tries = 0;
    while (again.length) {
      const id = again.shift(); await page.mouse.move(700, 300); await run(page, 1200);
      let on = null;
      for (let i = 0; i < 40 && !on; i++) {   // on the floor if he can be found there, on his shelf if he stays up
        on = await page.evaluate(([who, up]) => { const c = window.__xxRoom().all.find(q => q.id === who && !q.moving && (up || !q.on)); if (!c) return null; const r = c.rect(); for (const v of [0.6, 0.7, 0.5, 0.8]) for (const u of [0.5, 0.4, 0.6, 0.3]) if (c.hit(r.x + u * r.w, r.y + v * r.h)) return [r.x + u * r.w, r.y + v * r.h]; return null; }, [id, i > 12]);
        if (!on) await run(page, 1500);
      }
      assert.ok(on, `${id} sits still some time`);
      const of = () => page.evaluate(([who, x, y]) => { const c = window.__xxRoom().all.find(q => q.id === who); return { see: c.see, yours: c.yours, under: c.hit(x, y) }; }, [id, ...on]);
      await page.mouse.move(...on); await run(page, 100);
      const passing = await of();
      if ((!passing.under || passing.see > 0.95) && tries++ < 6) { again.unshift(id); continue; }   // he turned over just then: the hand was on nothing
      assert.ok(passing.see < 0.6 && !passing.yours, `${id}: seen through while the hand passes ${JSON.stringify(passing)}`);
      if (id === 'dd') assert.ok(!covers(await lastHit(page), on), 'and the press goes to what is behind him');
      await run(page, 500);
      const stays = await of();
      if (!stays.under && tries++ < 6) { again.unshift(id); continue; }
      assert.equal(stays.yours, true, `${id}: the hand stays, he is there`);
      const middle = await page.evaluate(who => { const r = window.__xxRoom().all.find(q => q.id === who).rect(); return [r.x + r.w / 2, r.y + r.h / 2]; }, id);
      assert.ok(covers(await lastHit(page), middle), `${id}: a press is his now`);
    }
    const edge = side => page.evaluate(s => window.__xxRoom().edge.find(e => e.side === s).see, side);
    await page.mouse.move(700, 300); await run(page, 1500); assert.deepEqual([await edge(-1), await edge(1)], [1, 1]);
    await page.mouse.move(SCREEN.width - 6, 500); await run(page, 300);
    assert.ok(await edge(1) < 0.4 && await edge(-1) > 0.9, 'your hand at the scroll bar: that edge is hardly there');
    await page.mouse.move(700, 300); await run(page, 1500);
    await page.evaluate(() => window.__emit({ kind: 'body-surroundings', dock: 60, typing: true })); await run(page, 600);
    assert.ok(await edge(1) < 0.5 && await edge(-1) < 0.5, 'you type: both step back');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('小导演 keeps what he can do among them: on his box, on the mat, and his sheet goes with the toys', async () => {
  const { page, errors, sent, find, click } = await openRoom();
  try {
    await run(page, 4000);
    const his = () => page.evaluate(() => { const c = window.__xxRoom().all.concat(window.__guest ?? []).find(q => q.id === 'dd'); return c && (window.__guest = c, { see: c.see, yours: c.yours, here: c.here }); });
    await his();   // the room lists him while he is on the floor: from here on we keep him
    const on = () => page.evaluate(() => { const r = window.__guest.rect(); for (const v of [0.6, 0.5, 0.7]) for (const u of [0.5, 0.4, 0.6]) { const p = [r.x + u * r.w, r.y + v * r.h]; if (window.__guest.hit(...p)) return p; } return null; });
    // on the mat: a click opens his card, though the mat lies there too
    await page.evaluate(async () => { const R = window.__xxRoom(), g = window.__guest; R.home(true); await window.__runAsync(500); R.put('mat', g.mid); await window.__runAsync(2500); });
    const both = () => find('he and the mat do not lie over one another', () => { const R = window.__xxRoom(), r = window.__guest.rect(); if (window.__guest.moving) return null; for (let y = Math.round(R.mat.y) + 3; y > R.mat.y - 20; y -= 1) for (let x = Math.round(r.x) + 8; x < r.x + r.w - 8; x += 3) if ([-4, 0, 4].every(d => window.__guest.hit(x + d, y)) && R.under(x, y) === R.mat) return [x, y]; return null; }, null, 300);
    const menus = (await sent('body.menu')).length;
    await page.mouse.move(...await both()); await run(page, 400); await click(await both()); await run(page, 100);
    assert.equal((await sent('body.menu')).length, menus + 1, 'he is in front: the click is his');
    // on his box: your hand on him still finds him
    await page.mouse.move(700, 300); await run(page, 800); await takeOut(page, 'box');
    let up = false; for (let i = 0; i < 60 && !up; i++) { await run(page, 500); up = await page.evaluate(() => !window.__guest.here && !window.__guest.moving && window.__xxCat().seg === 'box'); }
    assert.ok(up, 'he is on his box');
    let there = null; for (let i = 0; i < 20 && !there; i++) { there = await on(); if (!there) await run(page, 400); }
    await page.mouse.move(...there); await run(page, 700);
    const g = await his() ?? await page.evaluate(() => ({ yours: window.__guest.yours, see: window.__guest.see }));
    assert.equal(g.yours, true, 'your hand stays: he is there, on the box too'); assert.ok(g.see > 0.9);
    const r = await page.evaluate(() => { const q = window.__guest.rect(); return [q.x + q.w / 2, q.y + q.h / 2]; });
    assert.ok(covers(await lastHit(page), r), 'and a press is his');
    // his sheet goes with the rest
    await page.mouse.move(700, 300); await run(page, 800); await takeOut(page, 'draft'); await run(page, 2500);
    for (let n = 0; n < 40 && await page.evaluate(() => { const c = window.__xxCat(); return !!(c.play || c.draft || c.clip === 'fs-draft' || !c.paper); }); n++) await run(page, 1500);
    assert.ok(await page.evaluate(() => window.__xxCat().paper), 'a sheet lies about');
    await takeOut(page, 'tidy'); await run(page, 1500);
    assert.equal(await page.evaluate(() => window.__xxCat().paper), null, 'put away with the toys');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('a cup let go at a board stands on it; what you take out before the first read is back stays', async () => {
  const { page, errors } = await openRoom();
  try {
    await run(page, 4000); await page.evaluate(() => window.__xxRoom().home(true)); await run(page, 300);
    for (const off of [-20, -4, 0, 5, 14]) {
      await openBasket(page);
      const p = await page.evaluate(() => { const R = window.__xxRoom(), k = R.card(), i = R.kinds.findIndex(q => q[0] === 'cup'), s = R.shelves.find(q => q.side < 0); return { cup: [k.x + 6 + k.c * (i % R.columns + 0.5), k.y + 6 + k.row * (Math.floor(i / R.columns) + 0.5)], s: [s.x, s.y] }; });
      await page.mouse.move(...p.cup); await page.mouse.down(); await page.mouse.move(600, 500, { steps: 4 }); await page.mouse.move(p.s[0], p.s[1] + off, { steps: 4 }); await run(page, 50); await page.mouse.up(); await run(page, 900);
      assert.ok(await page.evaluate(() => { const o = window.__xxRoom().cups.at(-1), y = o.on?.y; window.__xxRoom().away(o); return y !== undefined; }), `let go ${off} px from the board: on it`);
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  const early = await openBody(undefined, SCREEN, { fast: true, deferRead: true });
  try {
    await early.page.evaluate(async ({ width, height, stand }) => { window.__emit({ kind: 'body-area', width, height, standHeight: stand }); await window.__runAsync(1500); const R = window.__xxRoom(); R.put('mat', 700); R.pointerDown(R.mat.x + 40, R.mat.y); R.pointerMove(R.mat.x + 90, R.mat.y); R.pointerUp(); }, { ...SCREEN, stand: STAND });
    await early.page.evaluate(async () => { window.__finishRead({ kind: 'scene', status: 'not_found' }); for (let i = 0; i < 20; i++) await Promise.resolve(); await window.__runAsync(500); });
    const now = await early.page.evaluate(() => window.__xxRoom().things().map(o => o.kind));
    assert.ok(now.includes('mat') && now.filter(k => k === 'tree').length === 5, `the mat stays, and the edges are there: ${now}`);
    assert.ok((await early.sent('scene.report')).at(-1).snapshot.pose.room.things.some(o => o.k === 'mat'), 'and the first scene saved says so');
    assert.deepEqual(early.errors, []);
  } finally { await early.page.close(); }
});

test('a cat on a shelf interrupted while the jump sheet reloads keeps his shelf and never walks in mid-air', async () => {
  const { page, errors } = await openRoom();
  try {
    await run(page, 4000);
    const res = await page.evaluate(async () => {
      const R = window.__xxRoom();
      const c = R.cats.find(q => q.id === 'xx');
      // he picks a board and climbs up to it by himself; till he sits there nobody else goes about, in his way or onto that board
      R.behavior = false;
      window.__seat({ xx: 0.72 * R.W, ss: 0.54 * R.W, yy: 0.42 * R.W, dd: 0.28 * R.W });
      c.want({ name: 'tree', go: () => c.mind.up() }, true);
      if (!await window.__runAsync(60000, () => c.on && !c.fly && !c.moving && c.hub === 'SS')) return { fail: 'never climbed onto shelf' };
      R.behavior = true;
      const shelf = c.on;
      const shelfY = shelf.y;
      await window.__runAsync(2000);
      // Force evict non-core hop-over just as idle LRU sweep does
      c.W.sheets.sweep(true);
      const evicted = !c.W.sheets.hasClip('hop-over');
      // Ask him to jump down, step synchronously until he reaches hop() waiting on hop-over (no await -> sheet still in flight)
      c.want({ name: 'down', go: () => c.mind.down() });
      // his own jump sheet: the sweep emptied everybody's, so somebody else's may be on its way long before he is at the edge
      const sheets = c.W.sheets, need = sheets.needClip; let asked = false;
      sheets.needClip = name => { asked ||= name === 'hop-over'; return need(name); };
      for (let n = 0; n < 2000 && !asked; n++) window.__run(16);
      const waitingWithOn = asked && c.on === shelf && !c.fly && !sheets.hasClip('hop-over');
      // Interrupt while hop-over is still loading
      c.want({ name: 'rest', go: () => c.mind.stay() });
      window.__run(64);
      const keptAfterCut = c.on === shelf;
      // Let him keep living for 10 simulated seconds: must stay on shelf or properly jump down to floor (never walk in mid-air!)
      let walkedInAir = false;
      for (let i = 0; i < 40; i++) {
        await window.__runAsync(250);
        if (!c.on && !c.fly && c.y < R.T - 10) walkedInAir = true;
      }
      return { evicted, waitingWithOn, keptAfterCut, walkedInAir, shelfY, endY: c.y, endOn: !!c.on };
    });
    assert.equal(res.fail, undefined, res.fail);
    assert.equal(res.evicted, true, 'hop-over evicted before down()');
    assert.equal(res.waitingWithOn, true, 'still marked on shelf while waiting for jump sheet');
    assert.equal(res.keptAfterCut, true, 'still marked on shelf after CUT during sheet wait');
    assert.equal(res.walkedInAir, false, `never walked in mid-air (${JSON.stringify(res)})`);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
