// The four cats of 猫猫球 together (12-27), on a clock turned by hand: 小导演 with his own engine, 宪宪, 砚砚 and 奶盖 beside him.
// MINUTES=10 OUT=dir node --test test/living-room.browser.mjs runs longer and leaves pictures.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { test } from 'node:test';
import { openBody } from './body-browser-fixture.mjs';

const SCREEN = { width: 1496, height: 938 }, STAND = 60, DOCK = 60, MINUTES = Number(process.env.MINUTES) || 3, OUT = process.env.OUT;
if (OUT) mkdirSync(OUT, { recursive: true });

async function openRoom(read = { kind: 'scene', status: 'not_found' }) {
  const body = await openBody(read, SCREEN, { fast: true, deviceScaleFactor: OUT ? 2 : 1 });
  await body.page.evaluate(({ width, height, stand, dock }) => {
    window.__emit({ kind: 'body-area', width, height, standHeight: stand });
    window.__emit({ kind: 'body-surroundings', dock, typing: false });
  }, { ...SCREEN, stand: STAND, dock: DOCK });
  await body.page.waitForFunction(() => (window.__run(16), window.__xxRoom().cats.length === 3), null, { polling: 20 });
  if (OUT) await body.page.addStyleTag({ content: 'html{background:linear-gradient(#e9edf2,#d5dce4)!important}' }).catch(() => {});
  const shot = async name => { if (OUT) { await body.page.evaluate(() => { document.documentElement.style.background = '#dde3ea'; }); await body.page.screenshot({ path: `${OUT}/${name}.png` }); } };
  return { ...body, shot };
}

test('four cats share the floor: nobody jumps, sits in another or is cut off, and each is really drawn', async () => {
  const { page, errors, shot } = await openRoom();
  try {
    const seen = await page.evaluate(minutes => {
      const R = window.__xxRoom(), guest = R.guests[0], J = window.__J = { jumps: [], sit: 0, inside: {}, two: 0, cut: {}, rects: 0, area: 0, greet: 0 }, was = new Map();
      window.__watch = () => {
        for (const c of R.cats) {
          if (!Number.isFinite(c.x + c.y)) throw new Error(`no place: ${c.id} ${c.busy}`);
          const w = was.get(c), moved = w && Math.hypot(c.x - w.x, c.y - w.y);
          if (w && !c.fly && !w.fly && moved > 0.13 * R.S) J.jumps.push([Math.round(R.t), c.id, c.busy, w.clip, c.clip, Math.round(moved)]);
          was.set(c, { x: c.x, y: c.y, clip: c.clip, fly: !!c.fly });
          if (c.on) { const q = c.rect(), over = Math.round(Math.max(-q.x, q.x + q.w - R.W)); if (over > 1) J.cut[`${c.id} ${c.clip}`] = over; }
        }
        const down = R.all.filter(c => !c.moving && !c.on);
        for (const a of down) for (const b of down) if (a.id < b.id) {
          const A = a.rect(), B = b.rect(), over = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x), k = `${a.id} ${a.busy} ${b.id} ${b.busy}`;
          J.sit += 16; if (over > 0.45 * Math.min(A.w, B.w)) J.inside[k] = (J.inside[k] || 0) + 16;
        }
        for (const a of R.cats) for (const b of R.cats) if (a.id < b.id && a.on && a.on === b.on) J.two += 16;
        const hit = window.__sent.at(-1); if (hit?.kind === 'body.hit') { J.rects = Math.max(J.rects, hit.rects.length); J.area = Math.max(J.area, hit.rects.reduce((s, r) => s + r.width * r.height, 0)); }
      };
      window.__run(minutes * 60000, null, window.__watch);
      const n = {}; for (const s of R.says) n[`${s.kind} ${s.a ?? ''} ${s.b ?? ''}`] = (n[`${s.kind} ${s.a ?? ''} ${s.b ?? ''}`] || 0) + 1;
      return { ...J, jumps: J.jumps.slice(0, 8), jumpCount: J.jumps.length, insideShare: Object.values(J.inside).reduce((a, b) => a + b, 0) / J.sit, says: n, guest: [guest.here, Math.round(guest.x), guest.hub] };
    }, MINUTES);
    await shot('1-together');
    if (process.env.MINUTES || OUT) console.log(JSON.stringify(seen, null, 1).replace(/\n\s{2,}/g, ' '));
    assert.equal(seen.jumpCount, 0, `a cat changes place without walking: ${JSON.stringify(seen.jumps)}`);
    assert.equal(seen.two, 0, 'one shelf, one cat');
    assert.deepEqual(seen.cut, {}, 'nobody on a shelf is cut off by the edge of the screen');
    assert.ok(seen.insideShare < 0.05, `they sit in one another ${(100 * seen.insideShare).toFixed(1)}% of the time: ${JSON.stringify(seen.inside)}`);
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

const run = (page, ms) => page.evaluate(t => window.__run(t), ms);
const lastHit = page => page.evaluate(() => window.__sent.filter(c => c.kind === 'body.hit').at(-1).rects);
const covers = (rects, [x, y]) => rects.some(r => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);

test('the basket: open it, pull things out, put them back; what lies about is kept in the scene and comes back', async () => {
  const { page, errors, shot, sent } = await openRoom();
  let kept;
  try {
    await run(page, 4000);
    const state = () => page.evaluate(() => { const R = window.__xxRoom(); return { x: R.basket.x, y: R.basket.y, open: !!R.basket.open, things: R.things().map(o => o.kind), out: R.out, cats: R.cats.length }; });
    const first = await state(), at = [first.x, first.y - 20], cell = 64, width = 5 * cell + 16;
    assert.deepEqual(first.things, ['tree', 'tree', 'tree', 'tree', 'tree'], 'the first time: five shelves on the edges, the toys in the basket');
    assert.ok(covers(await lastHit(page), at), 'the basket is a place to press');
    const x0 = Math.min(SCREEN.width - width - 8, Math.max(8, first.x - width / 2)), item = i => [x0 + 8 + cell * (i + 0.5), first.y - 1.05 * STAND - 26 - cell / 2];
    const open = async () => { await page.mouse.move(...at); await page.mouse.down(); await page.mouse.up(); await run(page, 100); assert.equal((await state()).open, true); };
    const drag = async (from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 }); await page.mouse.move(...to, { steps: 4 }); await run(page, 50); await page.mouse.up(); await run(page, 1500); };
    await open(); await shot('2-card');
    await drag(item(1), [700, 700]); await open(); await drag(item(2), [900, 650]); await open(); await drag(item(0), [500, 760]);
    assert.deepEqual((await state()).things.filter(k => k !== 'tree').sort(), ['fish', 'mat', 'wand']);
    await run(page, 9000); await shot('3-toys');
    const rects = await lastHit(page); assert.ok(rects.length <= 8);
    kept = (await sent('scene.report')).at(-1).snapshot;
    assert.deepEqual(kept.pose.room.things.map(o => o.k).filter(k => k !== 'tree').sort(), ['fish', 'mat', 'wand'], 'kept with the scene, in the field the page owns');
    assert.ok(['FS', 'SS', 'LOAF', 'NAP'].includes(kept.pose.hub), 'beside 小导演\'s own pose');
    const mat = await page.evaluate(() => { const m = window.__xxRoom().mat; return [m.x + m.w * 0.4, m.y]; });
    await page.mouse.move(...mat); await run(page, 600);
    await drag(mat, at); assert.ok(!(await state()).things.includes('mat'), 'dragged back in: put away');
    await open(); await page.mouse.move(...item(4)); await page.mouse.down(); await page.mouse.up(); await run(page, 40000);
    assert.deepEqual([(await state()).out, (await state()).cats], [true, 0], 'the little house: all three walk home');
    assert.equal((await sent('scene.report')).at(-1).snapshot.pose.room.out, true, 'and that is kept too');
    assert.equal((await page.evaluate(() => window.__xxCat())).ready, true, '小导演 stays');
    await open(); await page.mouse.move(...item(4)); await page.mouse.down(); await page.mouse.up(); await run(page, 12000);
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

test('a hand that passes goes through them, one that stays may stroke; the edges step back for your hand and your typing', async () => {
  const { page, errors } = await openRoom();
  try {
    await run(page, 5000);
    for (const id of ['dd', 'xx', 'yy', 'ss']) {
      await page.mouse.move(700, 300); await run(page, 1200);
      let on = null;
      for (let i = 0; i < 40 && !on; i++) {
        on = await page.evaluate(who => { const c = window.__xxRoom().all.find(q => q.id === who && !q.moving && !q.on); if (!c) return null; const r = c.rect(); for (const v of [0.6, 0.7, 0.5, 0.8]) for (const u of [0.5, 0.4, 0.6, 0.3]) if (c.hit(r.x + u * r.w, r.y + v * r.h)) return [r.x + u * r.w, r.y + v * r.h]; return null; }, id);
        if (!on) await run(page, 1500);
      }
      assert.ok(on, `${id} sits still some time`);
      const of = () => page.evaluate(who => { const c = window.__xxRoom().all.find(q => q.id === who); return { see: c.see, yours: c.yours }; }, id);
      await page.mouse.move(...on); await run(page, 100);
      const passing = await of(); assert.ok(passing.see < 0.6 && !passing.yours, `${id}: seen through while the hand passes ${JSON.stringify(passing)}`);
      if (id === 'dd') assert.ok(!covers(await lastHit(page), on), 'and the press goes to what is behind him');
      await run(page, 500);
      assert.equal((await of()).yours, true, `${id}: the hand stays, he is there`);
      assert.ok(covers(await lastHit(page), on), `${id}: a press is his now`);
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
