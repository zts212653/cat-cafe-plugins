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
  /** he sits there, on that board or at that x on the floor, and the others sit out of the way */
  const seat = async (id, { board = null, x = 0 }) => {
    await page.evaluate(([who, b, at]) => {
      const R = window.__xxRoom(), s = R.shelves[b], sit = (c, place) => {
        c.life.return();
        Object.assign(c, { on: null, glide: null, moving: false, acc: 0, ms: 0, hub: 'SS', facing: 1, yours: false, gone: 0 }, place);
        c.show('hub-SS', 0);
        c.life = c.mind.life(0);
        c.want({ name: 'rest', go: () => c.mind.stay() }, true);
      };
      R.cats.filter(c => c.id !== who).forEach((c, i) => sit(c, { x: 640 + i * 130, y: R.T }));
      const c = R.cats.find(q => q.id === who);
      if (c) sit(c, s ? { x: c.mind.perch(s), y: s.y, on: s } : { x: at, y: R.T + 5 });
    }, [id, board, x]);
    await run(200);
  };
  const look = id => page.evaluate(who => {
    const R = window.__xxRoom(), c = R.cats.find(q => q.id === who) ?? R.guests[0], r = c.held ? R.held.rect : c.falling ? R.held.fallRect(c.falling) : c.rect();
    return { x: r.x + r.w / 2, top: r.y, bottom: r.y + r.h, held: !!c.held, how: c.held ? (R.held.key().includes('held-scoop') || R.held.key().includes('held-cradle') ? 'hug' : 'scruff') : null, busy: !!(c.fly || c.falling), board: c.on ? R.shelves.indexOf(c.on) : null };
  }, id);
  /** your hand on him, at that part of his height; it lies there till he is yours to take */
  const grab = async (id, part) => {
    for (let n = 0; n < 40; n++) {
      const [p, his] = await page.evaluate(([who, v]) => {
        const R = window.__xxRoom(), c = R.cats.find(q => q.id === who) ?? R.guests[0], r = c.rect(), y = r.y + v * r.h,
          x = [0.5, 0.4, 0.6, 0.3, 0.7].map(u => r.x + u * r.w).find(q => c.hit(q, y));
        return [[x, y], c.guest ? true : R.under(x, y) === c];
      }, [id, part]);
      await page.mouse.move(...p);
      if (n > 4 && his) { await page.mouse.down(); return p; }
      await run(100);
    }
    throw new Error(`${id} is never yours to take`);
  };
  const drag = async ([x0, y0], [x1, y1], ms) => {
    for (let n = Math.max(1, Math.round(ms / FRAME)), i = 1; i <= n; i++) { await page.mouse.move(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n); await run(FRAME); }
  };
  /** let go; the frames until he stands somewhere */
  const letGo = async id => {
    const way = [await look(id)];
    await page.mouse.up();
    for (let i = 0; i < 120; i++) { await run(FRAME); way.push(await look(id)); if (i > 2 && !way.at(-1).held && !way.at(-1).busy) break; }
    return way;
  };
  return { ...g, room, seat, look, grab, drag, letGo };
}
/** the longest he goes from one frame to the next */
const stride = way => Math.max(...way.slice(1).map((p, i) => Math.hypot(p.x - way[i].x, p.top - way[i].top)));

test('flung over a board: he lands on it, though you let go before he was up at your hand', async () => {
  const g = await openQuiet();
  try {
    const b = g.room.boards[0], over = [b.x, b.y - 100];
    for (const id of ['xx', 'yy', 'ss']) for (const part of [UPPER, LOWER]) for (const ms of [48, 160, 320, 1000]) {
      const what = `${id} by ${part}, ${ms} ms`;
      await g.seat(id, { x: b.x - 300 });
      await g.drag(await g.grab(id, part), over, ms);
      const way = await g.letGo(id);
      assert.equal(way.at(-1).board, 0, `${what}: on the board under your hand (${JSON.stringify(way.at(-1))})`);
      assert.ok(stride(way) < 90, `${what}: he goes there, he is not there at once (${Math.round(stride(way))} px in a frame)`);
    }
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('flung along the floor: he comes down where you let go, 小导演 too', async () => {
  const g = await openQuiet();
  try {
    for (const id of ['xx', 'dd']) for (const part of [UPPER, LOWER]) for (const ms of [48, 320]) {
      const what = `${id} by ${part}, ${ms} ms`;
      await g.seat(id, { x: 300 });
      const from = await g.grab(id, part), to = [from[0] < 700 ? from[0] + 520 : from[0] - 520, g.room.bottom - 250];
      await g.page.evaluate(([who, x]) => { const R = window.__xxRoom(); R.cats.filter(c => c.id !== who).forEach((c, i) => { c.x = x < 700 ? 1150 + i * 120 : 160 + i * 120; }); }, [id, to[0]]);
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

test('once you let go your hand is free: it moves on without him, and takes the next one', async () => {
  const g = await openQuiet();
  try {
    const b = g.room.boards[0];
    await g.seat('xx', { x: b.x - 300 });
    await g.drag(await g.grab('xx', LOWER), [b.x, b.y - 100], 48);
    await g.page.mouse.up();
    await g.page.mouse.move(300, 300); await g.run(FRAME);
    const yy = await g.page.evaluate(() => { const c = window.__xxRoom().cats.find(q => q.id === 'yy'), r = c.rect(); return [r.x + r.w / 2, r.y + 0.4 * r.h]; });
    await g.page.evaluate(() => { window.__xxRoom().cats.find(q => q.id === 'yy').yours = true; }); // your hand was on him a moment ago
    await g.page.mouse.move(...yy); await g.page.mouse.down();
    await g.drag(yy, [yy[0], yy[1] - 200], 64);
    assert.deepEqual([(await g.look('yy')).held, (await g.look('xx')).held], [true, false], 'one cat in your hand, the new one');
    await g.letGo('yy'); await g.run(2500);
    for (const id of ['xx', 'yy']) { const c = await g.look(id); assert.ok(!c.held && !c.busy, `${id} is down`); }
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});
