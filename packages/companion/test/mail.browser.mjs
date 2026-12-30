// What you see of a message to one of them (the owner 12-28: 「没有反应的我就不知道我这消息到底发给你们没有，还是这个消息在半路走丢了，也不知道你们是收到消息开始干了
// 没有」), and how you carry him out of your way (「像提着你们的后脖颈把你们提起来，或者是拖着你的大屁股把你抱起来」).
// OUT=dir node --test test/mail.browser.mjs leaves pictures.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ALL, OUT, SCREEN, STAND, openGang, shot } from './gang-fixture.mjs';

const ID = { director: 'dd', xianxian: 'xx', yanyan: 'yy', naigai: 'ss' };
// any small picture will do for a sticker
const STICKER = (await readFile(new URL('../assets/skins/room/cup.webp', import.meta.url))).toString('base64');

async function open() {
  const g = await openGang(ALL);
  const turn = (who, letters, working = false, ended = null) => g.emit({ kind: 'body-turn', who, letters, working, ended });
  /** what lies there for him */
  const mail = who => g.page.evaluate(id => {
    const R = window.__xxRoom(), q = R.mail.items.find(i => i.id === id), c = R.all.find(i => i.id === id) ?? R.held.cat;
    return q ? { kind: q.m.kind, phase: q.m.phase, stamped: q.m.stamped != null, open: !!q.m.open, x: q.m.x, y: q.m.y, more: q.more, off: Math.abs(q.m.x - c.x), clip: c.clip } : null;
  }, ID[who]);
  const until = (who, test, ms = 20000) => g.page.evaluate(([id, body, most]) => {
    const is = new Function('q', 'c', `return ${body}`);
    return window.__runAsync(most, () => { const R = window.__xxRoom(); return is(R.mail.items.find(i => i.id === id)?.m ?? null, R.cats.find(i => i.id === id) ?? R.guests[0]); });
  }, [ID[who], test, ms]);
  /** everybody sits still in a place of his own */
  const settle = async () => {
    await g.emit({ kind: 'body-preferences', behaviorEnabled: false });
    await g.run(20000);
    await g.page.evaluate(() => {
      const R = window.__xxRoom(), dd = R.guests[0], free = [0.15, 0.35, 0.55, 0.75].map(u => u * R.W).sort((a, b) => Math.abs(b - dd.x) - Math.abs(a - dd.x));
      R.cats.forEach((c, i) => { Object.assign(c, { x: free[i], y: R.T + 0.5 * (R.B - R.T), on: null, fly: null, air: 0, glide: null, moving: false, hub: 'SS', facing: c.x > R.W / 2 ? -1 : 1 }); c.show('hub-SS', 0); c.want({ name: 'rest', go: () => c.mind.stay() }, true); });
      R.basket.x = R.W - 70;
    });
    await g.run(500);
  };
  const near = async (who, name) => { const h = await g.head(ID[who]); await shot(g.page, name, { x: Math.max(0, Math.min(SCREEN.width - 380, h.x - 190)), y: SCREEN.height - 300, width: 380, height: 300 }); };
  return { ...g, turn, mail, until, settle, near };
}

test('a letter comes to each of them, he stamps it and reads it, and it goes when he has answered', async () => {
  const g = await open();
  try {
    await g.settle();
    await g.emit({ kind: 'body-gang', here: ALL, names: {}, stickers: Object.fromEntries(ALL.map(who => [who, [STICKER]])) });
    for (const who of ALL) {
      await g.page.mouse.move(700, 300);
      await g.turn(who, 1);
      await g.run(400);
      assert.equal((await g.mail(who)).phase, 'fly', 'on its way at once');
      if (OUT) await shot(g.page, `${who}-1-on-its-way`);
      assert.equal(await g.until(who, "q?.phase === 'lies'"), true);
      let m = await g.mail(who);
      assert.deepEqual([m.kind, m.stamped], ['sealed', false], 'it lies before him, and he has not begun');
      assert.ok(m.off < 1.2 * STAND, `at his feet (${JSON.stringify(m)})`);
      await g.run(1500);
      await g.near(who, `${who}-2-sealed`);
      await g.turn(who, 0, true);
      assert.equal(await g.until(who, 'q?.stamped != null', 9000), true, 'the paw print: he has begun');
      await g.run(260);
      await g.near(who, `${who}-3-stamped`);
      await g.run(5000);
      m = await g.mail(who);
      assert.deepEqual([m.kind, m.phase, m.stamped], ['work', 'lies', true]);
      await g.near(who, `${who}-4-at-work`);
      await g.turn(who, 0);
      await g.emit({ kind: 'body-line', who, name: '宪宪', text: '橘子！分你一个。' });
      await g.run(900);
      assert.equal(await g.mail(who), null, 'answered');
      const stuck = await g.page.evaluate(() => [...document.querySelectorAll('.sticker')].filter(b => !b.hidden).map(b => { const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width]; }));
      assert.equal(stuck.length, 1, 'his sticker beside him');
      const at = await g.head(ID[who]);
      assert.ok(Math.abs(stuck[0][0] - at.x) < 1.6 * STAND, `beside his head (${JSON.stringify([stuck, at])})`);
      await g.near(who, `${who}-5-answered`);
      assert.ok((await g.state()).hits.some(r => Math.abs(r.x + r.width / 2 - stuck[0][0]) < 2 && Math.abs(r.y + r.height / 2 - stuck[0][1]) < 2), 'a place to press');
      await g.page.mouse.click(stuck[0][0], stuck[0][1]);
      await g.run(50);
      assert.deepEqual([(await g.line()).length, await g.page.evaluate(() => document.querySelectorAll('.sticker').length)], [0, 0], 'one press takes both');
    }
    assert.deepEqual(await g.sent('body.gang.menu'), [], 'and opens nothing');
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('what you write while he is at it comes flying too, and lies behind his letter till he has read that as well', async () => {
  const g = await open();
  try {
    await g.settle();
    const late = who => g.page.evaluate(id => { const q = window.__xxRoom().mail.items.find(i => i.id === id); return q && { late: !!q.late, more: q.more }; }, ID[who]);
    for (const who of ['yanyan', 'director']) {
      await g.page.mouse.move(700, 300);
      await g.turn(who, 1);
      await g.run(200);
      await g.turn(who, 0, true);
      assert.equal(await g.until(who, 'q?.stamped != null', 9000), true);
      await g.run(1500);
      assert.deepEqual(await late(who), { late: false, more: 0 }, 'the one he is at');
      await g.turn(who, 1, true);
      await g.run(400);
      assert.deepEqual(await late(who), { late: true, more: 0 }, 'on its way at once');
      if (OUT) await shot(g.page, `${who}-late-1-on-its-way`);
      await g.run(600);
      assert.deepEqual(await late(who), { late: false, more: 1 }, 'it lies behind the other');
      await g.near(who, `${who}-late-2-waits`);
      await g.run(3000);
      assert.deepEqual(await late(who), { late: false, more: 1 }, 'and stays');
      await g.turn(who, 0, true);
      await g.run(100);
      assert.deepEqual(await late(who), { late: false, more: 0 }, 'he has read it');
      // he reads the next one before it has come down: you see it come all the same
      await g.turn(who, 1, true);
      await g.run(200);
      await g.turn(who, 0, true);
      await g.run(200);
      assert.deepEqual(await late(who), { late: true, more: 0 });
      await g.run(700);
      assert.deepEqual(await late(who), { late: false, more: 0 });
      // and one that is under way when it is all over goes with the rest
      await g.turn(who, 1, true);
      await g.run(100);
      await g.turn(who, 0);
      await g.run(600);
      assert.equal(await g.mail(who), null);
    }
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('it did not get there, or he broke off: a paper ball, and a press on it sends the same once more', async () => {
  const g = await open();
  try {
    await g.settle();
    for (const [who, ended] of [['xianxian', 'undelivered'], ['naigai', 'failed'], ['director', 'failed']]) {
      await g.page.mouse.move(700, 200);
      if (ended === 'failed') { await g.turn(who, 0, true); assert.equal(await g.until(who, 'q?.stamped != null', 9000), true); await g.run(1500); }
      await g.turn(who, 0, false, ended);
      await g.run(500);
      if (OUT) await g.near(who, `ball-${who}-1`);
      assert.equal(await g.until(who, "q?.kind === 'ball' && q.phase === 'lies'"), true);
      const m = await g.mail(who);
      await g.near(who, `ball-${who}-2`);
      const at = [m.x, m.y - 15];
      assert.ok((await g.state()).hits.some(r => at[0] > r.x && at[0] < r.x + r.width && at[1] > r.y && at[1] < r.y + r.height), 'a place to press');
      await g.press(...at);
      await g.run(100);
      assert.deepEqual((await g.sent('body.gang.again')).at(-1), { kind: 'body.gang.again', who });
      await g.run(500);
      assert.equal(await g.mail(who), null, 'off it goes');
      await g.turn(who, 1);
      await g.run(200);
      assert.deepEqual((({ kind, phase }) => ({ kind, phase }))(await g.mail(who)), { kind: 'sealed', phase: 'fly' }, 'a letter again');
      await g.turn(who, 0);
      await g.run(2500);
      assert.equal(await g.mail(who), null);
    }
    assert.equal((await g.sent('body.gang.again')).length, 3);
    // the Host could not send it: the ball stays
    await g.page.evaluate(() => { const bridge = window.clowderCompanion, ask = bridge.request; bridge.request = async c => { const r = await ask(c); return c.kind === 'body.gang.again' ? { kind: 'error', code: 'unavailable' } : r; }; });
    await g.turn('yanyan', 0, false, 'undelivered');
    await g.until('yanyan', "q?.kind === 'ball' && q.phase === 'lies'");
    const m = await g.mail('yanyan');
    await g.press(m.x, m.y - 15);
    await g.run(1500);
    assert.equal((await g.mail('yanyan')).kind, 'ball');
    // you have read in Café how it ended
    await g.turn('yanyan', 0);
    await g.run(600);
    assert.equal(await g.mail('yanyan'), null);
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('asleep he sleeps on beside it; several wait on one heap; out of food it stays shut, stopped it just goes', async () => {
  const g = await open();
  try {
    await g.settle();
    await g.page.evaluate(() => { const c = window.__xxRoom().cats.find(q => q.id === 'xx'); c.want({ name: 'nap', *go() { yield* c.to('NAP'); for (;;) yield* c.rest(); } }, true); });
    assert.equal(await g.until('xianxian', 'c.asleep'), true);
    await g.turn('xianxian', 3);
    await g.run(4000);
    let m = await g.mail('xianxian');
    assert.deepEqual([m.kind, m.phase, m.more, m.clip.startsWith('NAP') || m.clip === 'hub-NAP'], ['sealed', 'lies', 2, true]);
    await g.near('xianxian', 'asleep-1');
    await g.turn('xianxian', 2, true);
    assert.equal(await g.until('xianxian', 'q?.stamped != null', 9000), true, 'he wakes for it');
    await g.run(3000);
    await g.near('xianxian', 'asleep-2');
    await g.turn('xianxian', 0, false, 'resumes');
    await g.run(2000);
    m = await g.mail('xianxian');
    assert.deepEqual([m.kind, m.stamped], ['sealed', false], 'he goes on with it by himself: nothing to send twice');
    await g.turn('xianxian', 0, false, 'stopped');
    await g.run(600);
    assert.equal(await g.mail('xianxian'), null);
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

for (const [who, part] of [['naigai', 0.25], ['xianxian', 0.75], ['yanyan', 0.25], ['director', 0.75]])
  test(`${who} lies on what you want to press: you pick him up and carry him away`, async () => {
    const g = await open();
    try {
      await g.settle();
      const from = await g.still(ID[who]), on = [from.x, from.y + part * from.h];
      const under = await g.page.evaluate(([id, x, y]) => { const R = window.__xxRoom(), c = R.all.find(q => q.id === id), r = c.rect(); for (const du of [0, -8, 8, -16, 16, -24, 24]) if (c.hit(x + du, y) && y < r.y + r.h) return [x + du, y]; return null; }, [ID[who], ...on]);
      assert.ok(under, 'a place on him');
      await g.emit({ kind: 'body-line', who, name: '宪宪', text: '这里有我呢。' });
      await g.page.mouse.move(...under);
      await g.run(400);
      await g.page.mouse.down();
      await g.run(400);
      const held = () => g.page.evaluate(() => { const R = window.__xxRoom(); return R.held.cat && { id: R.held.cat.id, ...R.held.cat.held.rect }; });
      assert.equal((await held())?.id, ID[who], 'a long press lifts him');
      const to = [from.x > SCREEN.width / 2 ? 420 : SCREEN.width - 420, 430];
      /** how far his words are from over his head */
      const astray = async () => { const [w] = await g.line(), head = await g.page.evaluate(() => { const R = window.__xxRoom(); return { x: R.held.cat.held.head, top: R.held.cat.held.rect.y }; }); return Math.max(Math.abs(w.x + w.w / 2 - head.x), w.y + w.h - head.top); };
      for (let i = 1; i <= 20; i++) { await g.page.mouse.move(under[0] + (to[0] - under[0]) * i / 20, under[1] + (to[1] - under[1]) * i / 20); await g.run(16); assert.ok(await astray() < 4, `his words go with him (${i})`); if (i === 12 && OUT) await shot(g.page, `carry-${who}-1`, { x: Math.max(0, (await held()).x - 160), y: Math.max(0, (await held()).y - 120), width: 420, height: 420 }); }
      const now = await g.state();
      assert.ok(now.hits.some(r => to[0] > r.x && to[0] < r.x + r.width && to[1] > r.y && to[1] < r.y + r.height), 'your hand has him');
      assert.ok(!now.hits.some(r => on[0] > r.x && on[0] < r.x + r.width && on[1] > r.y && on[1] < r.y + r.height), 'and what was under him can be pressed already');
      await g.run(400); // from under his rump he comes up to your hand more slowly than it moves
      const [words] = await g.line();
      assert.ok(Math.abs(words.x + words.w / 2 - to[0]) < 0.6 * STAND && words.y < 430 && await astray() < 4, 'up at your hand, and his words with him');
      await g.page.mouse.up();
      await g.run(150);
      if (OUT) await shot(g.page, `carry-${who}-2`, { x: to[0] - 210, y: SCREEN.height - 560, width: 420, height: 560 });
      await g.run(2500);
      const landed = await g.head(ID[who]);
      assert.ok(Math.abs(landed.x - to[0]) < 1.4 * STAND && landed.y + landed.h > SCREEN.height - 0.8 * STAND, `on the floor under it (${JSON.stringify(landed)})`);
      if (OUT) await shot(g.page, `carry-${who}-3`, { x: to[0] - 210, y: SCREEN.height - 300, width: 420, height: 300 });
      assert.deepEqual(await g.sent('body.gang.menu'), [], 'no card opens');
      assert.equal((await g.line()).length, 1, 'and his words are not taken away');
      // for minutes nobody sits down there again
      await g.page.mouse.move(700, 100);
      await g.emit({ kind: 'body-preferences', behaviorEnabled: true });
      const back = await g.page.evaluate(async ([x0, x1]) => {
        const R = window.__xxRoom(), sat = {};
        for (let i = 0; i < 3000; i++) { await window.__runAsync(96); for (const c of R.all) if (!c.moving && !c.fly && !c.on) { const r = c.rect(), mid = r.x + r.w / 2; if (mid > x0 && mid < x1) sat[c.id] = (sat[c.id] ?? 0) + 96; } }
        return sat;
      }, [from.x - from.w / 2, from.x + from.w / 2]);
      for (const [id, ms] of Object.entries(back)) assert.ok(ms < 15000, `${id} sat there for ${ms} ms of five minutes`);
      assert.deepEqual(g.errors, []);
    } finally { await g.page.close(); }
  });

test('from the cat tree and onto it; a light click is still a call', async () => {
  const g = await open();
  try {
    await g.settle();
    const board = await g.page.evaluate(() => { const R = window.__xxRoom(), s = R.shelves.toSorted((a, b) => b.y - a.y).find(q => !R.taken().includes(q)); return { x: s.x, y: s.y, side: s.side }; });
    const from = await g.still('ss');
    await g.page.mouse.move(from.x, from.y + 0.5 * from.h);
    await g.run(300);
    await g.page.mouse.down();
    await g.page.mouse.move(from.x + 12, from.y + 0.5 * from.h - 12);
    await g.run(32);
    assert.equal(await g.page.evaluate(() => window.__xxRoom().held.cat?.id), 'ss', 'a press that moves lifts him at once');
    await g.page.mouse.move(board.x, board.y - 60, { steps: 8 });
    await g.run(200);
    await g.page.mouse.up();
    await g.run(2500);
    const up = await g.page.evaluate(() => { const c = window.__xxRoom().cats.find(q => q.id === 'ss'); return { on: !!c.on, y: c.y, x: c.x, w: c.rect() }; });
    assert.ok(up.on && Math.abs(up.y - board.y) < 2, `he stands on the board (${JSON.stringify([up, board])})`);
    if (OUT) await shot(g.page, 'tree', { x: board.side > 0 ? SCREEN.width - 420 : 0, y: Math.max(0, board.y - 250), width: 420, height: 400 });
    // and a letter finds him up there
    await g.turn('naigai', 0, true);
    assert.equal(await g.until('naigai', 'q?.stamped != null', 9000), true);
    await g.run(2500);
    if (OUT) await shot(g.page, 'tree-letter', { x: board.side > 0 ? SCREEN.width - 420 : 0, y: Math.max(0, board.y - 250), width: 420, height: 400 });
    const r = up.w;
    await g.press(r.x + r.w / 2, r.y + 0.6 * r.h);
    assert.equal((await g.sent('body.gang.menu')).at(-1)?.who, 'naigai');
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});
