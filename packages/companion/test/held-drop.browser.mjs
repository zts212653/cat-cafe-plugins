// Where a cat you carry comes down (alpha.70): under your hand, also when you let go before he has come up to it, and back on his
// own board when your hand hardly left it. Two boards on each edge of the screen, the clock turned by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALL, openGang } from './gang-fixture.mjs';

const UPPER = 0.35, LOWER = 0.8, FRAME = 16;

async function openQuiet() {
  const g = await openGang(ALL), { page, run } = g;
  await g.emit({ kind: 'body-preferences', behaviorEnabled: false });
  const room = await page.evaluate(() => { const R = window.__xxRoom(); return { S: R.S, W: R.W, floor: R.T, bottom: R.B, boards: R.shelves.map(s => ({ x: s.x, y: s.y, w: s.w })) }; });
  /** he sits there, on that board or at that x on the floor, and the others out of the way, of the places `clear` (x) too */
  const seat = async (id, { board = null, x = 0, clear = [] }) => { await g.seat({ [id]: board === null ? x : { board } }, { facing: 1, clear }); await run(200); };
  const look = id => page.evaluate(who => {
    const R = window.__xxRoom(), c = R.cats.find(q => q.id === who) ?? R.guests[0], r = c.held ? c.held.rect : c.falling ? R.held.fallRect(c.falling) : c.rect();
    return { x: r.x + r.w / 2, top: r.y, bottom: r.y + r.h, held: !!c.held, how: c.held?.how ?? null, busy: !!(c.fly || c.falling), board: c.on ? R.shelves.indexOf(c.on) : null };
  }, id);
  /** you have him, at that part of his height */
  const grab = async (id, part) => { const p = await g.reach(id, [part]); await page.mouse.down(); return p; };
  const drag = async ([x0, y0], [x1, y1], ms) => {
    for (let n = Math.max(1, Math.round(ms / FRAME)), i = 1; i <= n; i++) { await page.mouse.move(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n); await run(FRAME); }
  };
  /** the frames until he stands somewhere */
  const follow = async id => {
    const way = [await look(id)];
    for (let i = 0; i < 120; i++) { await run(FRAME); way.push(await look(id)); if (i > 2 && !way.at(-1).held && !way.at(-1).busy) break; }
    return way;
  };
  const letGo = async id => { const first = await look(id); await page.mouse.up(); return [first, ...await follow(id)]; };
  return { ...g, room, seat, look, grab, drag, follow, letGo };
}
/** The longest he goes from one frame to the next. From one drawing to another (hanging, then sitting) one edge of him moves by
 * itself, by as much as 42 px; he has gone somewhere only as far as both do. */
const stride = way => Math.max(...way.slice(1).map((p, i) => Math.hypot(p.x - way[i].x, Math.min(Math.abs(p.top - way[i].top), Math.abs(p.bottom - way[i].bottom)))));

test('flung over a board: he lands on it, though you let go before he was up at your hand', async () => {
  const g = await openQuiet();
  try {
    const b = g.room.boards[0], over = [b.x, b.y - 100];
    for (const id of ['xx', 'yy', 'ss']) for (const part of [UPPER, LOWER]) for (const ms of [48, 160, 320, 1000]) {
      const what = `${id} by ${part}, ${ms} ms`;
      await g.seat(id, { x: b.x - 300, clear: [b.x] });
      await g.drag(await g.grab(id, part), over, ms);
      const way = await g.letGo(id);
      assert.equal(way.at(-1).board, 0, `${what}: on the board under your hand (${JSON.stringify(way.at(-1))})`);
      assert.ok(stride(way) < 90, `${what}: he goes there, he is not there at once (${Math.round(stride(way))} px in a frame)`);
    }
    // the system takes the pointer from you: the same as letting go
    await g.seat('xx', { x: b.x - 300, clear: [b.x] });
    await g.drag(await g.grab('xx', LOWER), over, 48);
    await g.page.evaluate(() => document.querySelector('canvas').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 })));
    await g.run(FRAME);
    assert.equal(await g.page.evaluate(() => window.__xxRoom().held.cat), null, 'the pointer is gone from your hand');
    assert.equal((await g.follow('xx')).at(-1).board, 0, 'the pointer cancelled: on the board all the same');
    await g.page.mouse.up();
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('flung along the floor: he comes down where you let go, 小导演 too', async () => {
  const g = await openQuiet();
  try {
    for (const id of ['xx', 'dd']) for (const part of [UPPER, LOWER]) for (const ms of [48, 320]) {
      const what = `${id} by ${part}, ${ms} ms`;
      await g.seat(id, { x: 300, clear: [820] });
      const from = await g.grab(id, part), to = [from[0] + 520, g.room.bottom - 250];
      await g.drag(from, to, ms);
      const end = (await g.letGo(id)).at(-1);
      assert.ok(Math.abs(end.x - to[0]) < 0.6 * g.room.S, `${what}: let go at ${Math.round(to[0])}, down at ${Math.round(end.x)}`);
      await g.run(2500);
    }
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('on his board, held a while and let go in the same place: he keeps it', async () => {
  const g = await openQuiet();
  try {
    for (const id of ['xx', 'yy', 'ss']) for (const part of [UPPER, LOWER]) for (const [how, dx, dy, ms] of [['a nudge', 6, -6, 48], ['held for a second', 6, 6, 1200], ['a long press', 0, 0, 900]]) {
      const what = `${id} by ${part}, ${how}`;
      await g.seat(id, { board: 0 });
      const p = await g.grab(id, part);
      await g.drag(p, [p[0] + dx, p[1] + dy], ms);
      const way = await g.letGo(id);
      assert.ok(way[0].held, `${what}: you had him`);
      assert.equal(way.at(-1).board, 0, `${what}: he is on his board again (${JSON.stringify(way.at(-1))})`);
      assert.ok(stride(way) < 40, `${what}: without a leap (${Math.round(stride(way))} px in a frame)`);
    }
    // and off it when you do take him away
    await g.seat('xx', { board: 0 });
    const p = await g.grab('xx', UPPER);
    await g.drag(p, [p[0] - 300, p[1]], 400);
    assert.equal((await g.letGo('xx')).at(-1).board, null, 'carried off, he is on the floor');
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('each of the four comes up to your hand from where he sat, by either end', async () => {
  const g = await openQuiet();
  try {
    for (const id of ['xx', 'yy', 'ss', 'dd']) for (const part of [UPPER, LOWER]) {
      await g.seat(id, { x: 700, clear: [1100] });
      const from = await g.grab(id, part), to = [from[0] + 400, from[1] - 300], way = [await g.look(id)];
      await g.page.mouse.move(...to); // your hand is far off already
      for (let i = 0; i < 60; i++) { await g.run(FRAME); way.push(await g.look(id)); }
      assert.ok(stride(way) < 90, `${id} by ${part}: ${Math.round(stride(way))} px in a frame`);
      assert.ok(Math.abs(way.at(-1).x - to[0]) < 0.6 * g.room.S, `${id} by ${part}: up at your hand in the end`);
      await g.letGo(id); await g.run(2500);
    }
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('it is where you pressed that says how he goes up, however fast your hand is off', async () => {
  const g = await openQuiet();
  try {
    for (const [part, how] of [[UPPER, 'scruff'], [LOWER, 'hug']]) for (const ms of [FRAME, 48, 600]) {
      await g.seat('xx', { x: 600 });
      const p = await g.grab('xx', part);
      await g.drag(p, [p[0] + 200, p[1] - 300], ms);
      assert.equal((await g.look('xx')).how, how, `pressed at ${part}, ${ms} ms`);
      await g.letGo('xx');
    }
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('once you let go your hand is free: it takes the next one, and he still lands where you let go of him', async () => {
  const g = await openQuiet();
  try {
    const b = g.room.boards[0];
    for (const part of [UPPER, LOWER]) for (const gap of [1, 5, 10, 20, 40]) {
      const what = `by ${part}, the next one after ${gap} frames`;
      await g.seat('xx', { x: b.x - 300, clear: [b.x] });
      await g.drag(await g.grab('xx', part), [b.x, b.y - 100], 48);
      await g.page.mouse.up();
      await g.again('yy'); await g.run(gap * FRAME);
      const yy = await g.again('yy'); await g.page.mouse.down();
      await g.drag(yy, [yy[0], yy[1] - 200], 64);
      assert.equal(await g.page.evaluate(() => window.__xxRoom().held.cat?.id), 'yy', `${what}: he is in your hand`);
      const way = await g.follow('xx');
      assert.equal(way.at(-1).board, 0, `${what}: the first one is on his board (${JSON.stringify(way.at(-1))})`);
      assert.ok(stride(way) < 90, `${what}: without a leap (${Math.round(stride(way))} px in a frame)`);
      assert.equal((await g.letGo('yy')).at(-1).held, false, `${what}: and the next one comes down too`);
    }
    // two of them let go over the same board in one frame, so they get there together: one has it, the other goes on down
    await g.seat('xx', { x: b.x - 300, clear: [b.x] });
    await g.grab('xx', UPPER); await g.page.mouse.up();
    for (const id of ['xx', 'yy']) {
      await g.again(id); await g.page.mouse.down(); await g.page.mouse.move(b.x, b.y - 200, { steps: 3 }); await g.page.mouse.up();
    }
    assert.equal(await g.page.evaluate(() => window.__xxRoom().held.loose.length), 2, 'both are on their way');
    await g.run(4000);
    assert.equal([(await g.look('xx')).board, (await g.look('yy')).board].filter(q => q === 0).length, 1, 'one cat on a board');
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('小导演 falls as himself, whomever you pick up and drop meanwhile', async () => {
  const g = await openQuiet();
  try {
    await g.seat('dd', { x: 700 });
    const from = await g.grab('dd', UPPER);
    await g.drag(from, [from[0], 60], 400); await g.run(400); await g.page.mouse.up();
    await g.until(() => window.__xxRoom().guests[0].falling);
    const own = await g.look('dd');
    const ss = await g.again('ss'); await g.page.mouse.down(); await g.drag(ss, [ss[0] + 8, ss[1] - 8], 32); await g.page.mouse.up();
    let seen = 0;
    for (let i = 0; i < 40; i++) { await g.run(FRAME); const q = await g.look('dd'); if (!q.busy) break; seen++; assert.ok(Math.abs(q.bottom - q.top - own.bottom + own.top) < 1, `frame ${i}: he is drawn ${Math.round(q.bottom - q.top)} px high, not ${Math.round(own.bottom - own.top)}`); }
    assert.ok(seen > 5, `the other one was dropped while he fell (${seen} frames)`);
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('the place you took somebody away from stays free, though a friend lies at its edge', async () => {
  const g = await openQuiet();
  try {
    await g.seat('xx', { x: 160, clear: [1000] });
    const from = await g.grab('xx', UPPER);
    await g.drag(from, [1000, 400], 320);
    await g.letGo('xx');
    // ss lies down beside it, and yy leaps over him, into it
    const over = await g.page.evaluate(async () => {
      window.__seat({ yy: 430, ss: 290, xx: 1000, dd: 1250 });
      const R = window.__xxRoom(), [yy, ss] = ['yy', 'ss'].map(id => R.cats.find(c => c.id === id)), there = () => R.held.shuns(yy.x, 0.5 * yy.tall);
      let sat = 0;
      ss.want({ name: 'lie', *go() { yield* ss.to('LOAF'); for (;;) yield 1000; } }, true);
      await window.__runAsync(3000);
      yy.want({ name: 'over', go: () => yy.mind.across(ss) }, true);
      await window.__runAsync(60000, null, () => { if (there() && !yy.moving && !yy.fly) sat += 16; });
      return { sat, there: there(), x: Math.round(yy.x) };
    });
    assert.ok(over.sat > 0 && over.sat < 4000 && !over.there, `he came down in it, and went on past his friend (${JSON.stringify(over)})`);
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});
