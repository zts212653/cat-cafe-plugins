// 猫猫团伙 (the owner 12-27: 「点开 某只咪 打字可能就是给他们发消息，他们在群里回的也会有气泡给我」): who is out on the desktop, a click on each of
// them, what they say over their heads, and the card beside the one that was pressed.
// OUT=dir node --test test/gang.browser.mjs leaves pictures.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createPreviewServer } from '../scripts/preview.mjs';
import { ALL, OUT, SCREEN, STAND, openGang, shot } from './gang-fixture.mjs';

test('each of them goes home and comes back by himself, 小导演 too', async () => {
  const g = await openGang(ALL);
  try {
    let now = await g.state();
    assert.deepEqual([now.cats, now.director], [['ss', 'xx', 'yy'], true]);
    await g.emit({ kind: 'body-gang', here: ['xianxian', 'naigai'] });
    // on their own feet: 小导演 is not gone at once, and his place changes by steps
    const steps = await g.page.evaluate(() => {
      const R = window.__xxRoom(), dd = R.guests[0], last = { x: dd.x }, far = [];
      const gone = window.__run(90000, () => dd.away && R.cats.length === 2, () => { if (dd.here) { far.push(Math.abs(dd.x - last.x)); last.x = dd.x; } });
      return { gone, most: Math.max(...far), frames: far.length };
    });
    assert.equal(steps.gone, true, 'both are at home within a minute and a half');
    assert.ok(steps.frames > 30 && steps.most < 0.5 * STAND, `he walks out (${JSON.stringify(steps)})`);
    await g.run(500);
    now = await g.state();
    assert.deepEqual([now.cats, now.director, now.bare], [['ss', 'xx'], false, false]);
    assert.deepEqual(now.anchor, now.basket, 'without 小导演 the Host is shown the basket');
    assert.ok(now.hits.some(r => JSON.stringify(r) === JSON.stringify(now.anchor)), 'which is a place to press, so the window counts as drawn');
    await shot(g.page, '1-two-out');
    await g.emit({ kind: 'body-gang', here: ALL });
    assert.equal(await g.page.evaluate(() => { const R = window.__xxRoom(), dd = R.guests[0]; return window.__run(60000, () => dd.here && dd.x > 0 && dd.x < R.W && R.cats.length === 3); }), true, 'and they come back in');
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('all at home: only the basket is left, and a press on it calls them', async () => {
  const g = await openGang(ALL);
  try {
    await g.emit({ kind: 'body-gang', here: [] });
    assert.equal(await g.page.evaluate(() => window.__run(120000, () => window.__xxRoom().bare)), true, 'everybody has left');
    await g.run(3000);
    const now = await g.state();
    assert.deepEqual(now.hits, [now.basket], 'the only place to press');
    assert.ok(now.see.every(v => v === 0), 'the cat tree is gone from the edges too');
    const drawn = await g.page.evaluate(() => {
      const c = document.getElementById('world'), p = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, b = window.__xxRoom().basketAt(), d = devicePixelRatio; let out = 0;
      for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (p[4 * (y * c.width + x) + 3] > 8 && !(x / d > b.x - 14 && x / d < b.x + b.width + 14 && y / d > b.y - 14)) out++;
      return out;
    });
    assert.equal(drawn, 0, 'nothing else is painted');
    const b = now.basket;
    await g.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await g.run(300);
    await shot(g.page, '2-only-the-basket');
    await g.press(b.x + b.width / 2, b.y + b.height / 2);
    assert.deepEqual((await g.sent('body.gang.rest')).at(-1), { kind: 'body.gang.rest', resting: false });
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('who sits before the basket is pressed, not the basket behind him; beside him it opens', async () => {
  const g = await openGang(ALL);
  try {
    await g.emit({ kind: 'body-preferences', behaviorEnabled: false });
    await g.run(20000);
    for (const [id, who] of [['dd', 'director'], ['yy', 'yanyan']]) {
      await g.still(id);
      const [on, beside] = await g.page.evaluate(who => {
        const R = window.__xxRoom(), dd = R.guests[0], away = dd.x > R.W / 2 ? 0.3 : 0.7;
        R.cats.forEach((c, i) => { Object.assign(c, { x: (c.id === who ? away : 0.45 + 0.05 * i) * R.W, y: R.B - 1 - i, on: null, fly: null, air: 0, glide: null, moving: false, hub: 'SS' }); c.show('hub-SS', 0); c.want({ name: 'rest', go: () => c.mind.stay() }, true); });
        const c = who === 'dd' ? dd : R.cats.find(q => q.id === who), r = c.rect(), S = R.S;
        R.basket.x = r.x + r.w / 2 + 0.25 * S;
        const spots = [];
        for (let y = R.basket.y - 0.7 * S; y < R.basket.y - 0.1 * S; y += 5) for (let x = R.basket.x - 0.5 * S; x < R.basket.x + 0.5 * S; x += 5) spots.push([x, y]);
        const all = is => p => [[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9]].every(([i, j]) => c.hit(p[0] + i, p[1] + j) === is), off = p => Math.hypot(p[0] - r.x - r.w / 2, p[1] - r.y - 0.6 * r.h);
        spots.sort((a, b) => off(a) - off(b));
        return [spots.find(all(true)), spots.findLast(all(false))];
      }, id);
      await g.run(100);
      assert.ok(on && beside, 'he covers a part of it');
      const open = () => g.page.evaluate(() => !!window.__xxRoom().basket.open), cards = (await g.sent('body.gang.menu')).length;
      await g.emit({ kind: 'body-line', who, name: '宪宪', text: '来啦！' });
      await g.run(100);
      await g.press(...on);
      assert.deepEqual([(await g.line()).length, await open()], [0, false], `${who}: the first press takes his words`);
      await g.press(...on);
      assert.deepEqual([(await g.sent('body.gang.menu')).length, (await g.sent('body.gang.menu')).at(-1)?.who, await open()], [cards + 1, who, false], 'the next one is for his card');
      // you come and click at once: it is still him you see there
      await g.page.mouse.move(700, 100);
      await g.run(1500);
      await g.page.mouse.move(...on);
      await g.page.mouse.down();
      await g.page.mouse.up();
      await g.run(50);
      assert.deepEqual([(await g.sent('body.gang.menu')).length, await open()], [cards + 2, false], `${who}: at once`);
      await g.press(...beside);
      assert.equal(await open(), true, `${who}: the basket where it is to be seen`);
      await g.press(...beside);
      assert.equal(await open(), false);
    }
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('a press on one of them asks for his card, with where he is; the basket sends them all home', async () => {
  const g = await openGang(ALL);
  try {
    // everybody rests in a place of his own: nobody walks into the press
    await g.emit({ kind: 'body-preferences', behaviorEnabled: false });
    await g.run(20000);
    await g.page.evaluate(() => {
      const R = window.__xxRoom(), dd = R.guests[0], free = [0.15, 0.35, 0.55, 0.75, 0.9].map(u => u * R.W).sort((a, b) => Math.abs(b - dd.x) - Math.abs(a - dd.x));
      R.cats.forEach((c, i) => { Object.assign(c, { x: free[i], y: R.B - 1 - i, on: null, fly: null, air: 0, glide: null, moving: false, hub: 'SS' }); c.show('hub-SS', 0); c.want({ name: 'rest', go: () => c.mind.stay() }, true); });
      R.basket.x = free[3];
    });
    await g.run(500);
    // the owner 12-27: 「皮肤可能是小导演的 但是具体路由到的未必是小导演」: his name is the one of who lives in him
    await g.emit({ kind: 'body-gang', here: ALL, names: { xianxian: '云朵', somebody: 'x', yanyan: 5 } });
    await g.page.evaluate(() => { const p = CanvasRenderingContext2D.prototype, fill = p.fillText; p.fillText = function (s, ...at) { (window.__written ??= []).push(s); return fill.call(this, s, ...at); }; });
    const written = async ms => { await g.page.evaluate(() => { window.__written = []; }); await g.run(ms); return [...new Set(await g.page.evaluate(() => window.__written))]; };
    for (const [id, who] of [['xx', 'xianxian'], ['dd', 'director'], ['ss', 'naigai']]) {
      const at = await g.still(id), on = await g.page.evaluate(who => {
        const R = window.__xxRoom(), c = who === 'dd' ? R.guests[0] : R.cats.find(q => q.id === who), r = c.rect();
        for (const v of [0.7, 0.6, 0.8, 0.5]) for (const u of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7]) { const p = [r.x + u * r.w, r.y + v * r.h]; if (R.all.every(q => q.hit(...p) === (q === c)) && [[8, 0], [-8, 0], [0, 8], [0, -8]].every(([i, j]) => c.hit(p[0] + i, p[1] + j))) return p; }
        return null;
      }, id);
      await g.press(...on);
      const over = async () => { await g.page.mouse.move(on[0] + 3, on[1]); return written(400); };
      if (id === 'xx') {
        assert.deepEqual(await over(), ['云朵']);
        await g.emit({ kind: 'body-line', who, name: '云朵', text: '来啦！' });
        await g.run(100);
        assert.deepEqual(await over(), [], 'what he says begins with his name: it is not written again under it');
        // the owner 12-28: 「点了你好几下，居然还没有收走你的小纸条」: a press on him takes his words away too, and only that
        await g.press(...on);
        assert.deepEqual(await g.line(), [], 'the words are gone');
        assert.equal((await g.sent('body.gang.menu')).length, 1, 'no card with it');
        await g.press(...on);
        assert.equal((await g.sent('body.gang.menu')).length, 2, 'the next press is for his card again');
      }
      if (id === 'ss') assert.deepEqual(await over(), ['奶盖'], 'nobody was named for him: the name of the body');
      const asked = (await g.sent('body.gang.menu')).at(-1);
      assert.equal(asked?.who, who);
      const { rect } = asked;
      assert.ok(at.x > rect.x && at.x < rect.x + rect.width && rect.width < 4 * STAND, 'beside him');
    }
    assert.deepEqual(await g.sent('body.menu'), [], 'the one menu of all is gone');
    const { basket: b } = await g.state();
    await g.press(b.x + b.width / 2, b.y + b.height / 2);
    const home = await g.page.evaluate(() => { const R = window.__xxRoom(), k = R.card(), i = R.kinds.findIndex(([id]) => id === 'home'); return [k.x + 6 + k.c * (i % R.columns + 0.5), k.y + 6 + k.row * (Math.floor(i / R.columns) + 0.5)]; });
    await g.press(...home);
    assert.deepEqual((await g.sent('body.gang.rest')).at(-1), { kind: 'body.gang.rest', resting: true });
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('what one of them says stands over his head until it is pressed away', async () => {
  const g = await openGang(ALL);
  try {
    let at = await g.still('xx');
    const say = '来啦！那张图我看过了，猫爬架再往左挪一点就不挡你打字了，要我现在就改吗？';
    await g.emit({ kind: 'body-line', who: 'xianxian', name: '宪宪', text: say });
    await g.run(600);
    let [open] = await g.line();
    at = await g.head('xx');
    assert.equal(open.text, `宪宪${say}`);
    assert.equal(open.mark, false);
    // beside the edge of the screen it stops there, and its tail points at him
    const middle = Math.abs(open.x + open.w / 2 - at.x) < 1.2 * STAND, edge = open.x <= 8 || open.x + open.w >= SCREEN.width - 8;
    assert.ok((middle || edge) && open.y + open.h <= at.y + 4, `over his head (${JSON.stringify([open, at])})`);
    assert.ok((await g.state()).hits.some(r => Math.abs(r.x - open.x) <= 1 && Math.abs(r.y - open.y) <= 1), 'a place to press');
    await shot(g.page, '3-says');
    // you are typing: words never fold into a mark; they slide to the nearer side and stay there until pressed
    await g.emit({ kind: 'body-surroundings', dock: 0, typing: true });
    await g.run(1500);
    await g.page.waitForTimeout(260);
    [open] = await g.line();
    assert.deepEqual([open.mark, open.text], [false, `宪宪${say}`]);
    const parked = await g.page.evaluate(() => {
      const b = document.querySelector('#lines > button.line');
      const tail = b?.querySelector(':scope > .tail');
      return { aside: b?.hasAttribute('data-aside'), tailOpacity: tail ? getComputedStyle(tail).opacity : null };
    });
    assert.equal(parked.aside, true, 'slides aside while typing');
    assert.equal(parked.tailOpacity, '0', 'tail hides when parked aside');
    assert.ok(open.x <= 60 || open.x + open.w >= SCREEN.width - 24, `parked at screen side (${JSON.stringify(open)})`);
    await shot(g.page, '4-while-typing');
    const click = async l => { await g.page.mouse.click(l.x + l.w / 2, l.y + l.h / 2); await g.run(100); };
    // typing stops: stays parked aside, does not jump back over his head
    const beforeStop = { x: open.x, y: open.y };
    await g.emit({ kind: 'body-surroundings', dock: 0, typing: false });
    await g.run(6000);
    [open] = await g.line();
    assert.ok(Math.abs(open.x - beforeStop.x) <= 2 && Math.abs(open.y - beforeStop.y) <= 2, 'stays parked aside after typing stops');
    // another one speaks, a third answers without words: what was said before still stands there
    await g.emit({ kind: 'body-line', who: 'naigai', name: '奶盖', text: '收到，这就去瞄一眼。' });
    await g.emit({ kind: 'body-line', who: 'director', name: '宪宪', text: null });
    await g.run(600);
    const apart = three => { for (const a of three) for (const b of three) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'none lies on another'); };
    const three = await g.line();
    assert.deepEqual(three.map(l => l.mark), [false, false, true]);
    apart(three);
    await shot(g.page, '5-three');
    // no time takes the words, nor the conversation open in Café, nor his next answer without any; the mark goes
    await g.page.mouse.move(700, 300);
    await g.run(700000);
    assert.deepEqual((await g.line()).map(l => l.text), [`宪宪${say}`, '奶盖收到，这就去瞄一眼。'], 'nearly twelve minutes later');
    await g.emit({ kind: 'body-line', who: 'xianxian', name: '宪宪', text: null });
    await g.emit({ kind: 'body-line', who: 'director', name: '宪宪', text: null });
    await g.run(100);
    await g.emit({ kind: 'body-lines-read' });
    await g.run(100);
    const left = await g.line();
    assert.deepEqual(left.map(l => [l.text, l.mark]), [[`宪宪${say}`, false], ['奶盖收到，这就去瞄一眼。', false]]);
    apart(left);
    // a press takes away the one that was pressed, and opens nothing
    await click(left[0]);
    assert.deepEqual((await g.line()).map(l => l.text), ['奶盖收到，这就去瞄一眼。']);
    assert.deepEqual(await g.sent('body.gang.open'), []);
    // something newer from the same one takes its place
    await g.emit({ kind: 'body-line', who: 'naigai', name: '奶盖', text: '看完啦。' });
    await g.run(100);
    assert.deepEqual((await g.line()).map(l => l.text), ['奶盖看完啦。']);
    await g.emit({ kind: 'body-gang', here: ['director', 'xianxian', 'yanyan'] });
    assert.deepEqual(await g.line(), [], 'who goes home says nothing any more');
    // a mark without words leads to the conversation
    await g.emit({ kind: 'body-line', who: 'yanyan', name: '砚砚', text: null });
    await g.run(600);
    await click((await g.line()).at(-1));
    await g.run(100);
    assert.equal((await g.sent('body.gang.open')).length, 1);
    assert.deepEqual(await g.line(), [], 'it stands there');
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

// ---- the card
let browser, server, origin;
before(async () => {
  server = createPreviewServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(done => server.close(done)); });

const GANG = { kind: 'gang', title: '猫猫团伙', resting: false, bodies: [
  { id: 'director', onDesktop: true, resident: { name: '宪宪', model: 'Opus 5.5', mention: '@opus55', voice: false, face: null } },
  { id: 'xianxian', onDesktop: true, resident: { name: '宪宪', model: 'Opus 5.6', mention: '@opus56', voice: true, face: null } },
  { id: 'yanyan', onDesktop: true, resident: null },
  { id: 'naigai', onDesktop: true, resident: { name: '奶盖', model: 'Gemini 4 Neon', mention: '@gemini-neon', voice: false, face: null } },
] };
async function openCard(gang) {
  const page = await browser.newPage({ viewport: { width: 420, height: 640 }, deviceScaleFactor: OUT ? 2 : 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(value => { if (value) window.__gang = value; }, gang);
  await page.goto(`${origin}/index.html?cat=living&pending=1&autoTranscript=0&appAssist=0`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    window.__requests = [];
    const bridge = window.clowderCompanion, original = bridge.request.bind(bridge);
    bridge.request = command => { window.__requests.push(structuredClone(command)); return original(command); };
  });
  const press = async who => { await page.evaluate(id => window.__previewEmit({ kind: 'view-open', panel: 'menu', who: id }), who); await page.waitForFunction(() => !document.getElementById('menu').hidden); await page.waitForTimeout(80); };
  const seen = () => page.evaluate(() => { const up = id => document.getElementById(id).checkVisibility(); return { name: document.getElementById('gang-name').textContent, model: document.getElementById('gang-model').textContent, to: document.getElementById('gang-to').textContent, write: up('gang-message'), choose: up('gang-choose'), call: up('begin'), focus: document.activeElement?.id, rows: [...document.querySelectorAll('#menu button')].filter(b => b.checkVisibility()).map(b => b.innerText.replace(/\s+/g, ' ').trim()) }; });
  const asked = kind => page.evaluate(k => window.__requests.filter(c => c.kind === k), kind);
  const shut = () => page.waitForFunction(() => document.getElementById('menu').hidden);
  return { page, errors, press, seen, asked, shut };
}

test('for minutes on end, in whatever they are doing: none lies on another, and each points at a head', async () => {
  const g = await openGang(ALL);
  try {
    const seen = await g.page.evaluate(async all => {
      const R = window.__xxRoom(), lies = [], off = { director: [], yanyan: [] }, root = document.getElementById('lines');
      let frames = 0;
      // two minutes, and on till both have walked with words over them often enough: who walks when is not the same in every run
      const walked = () => Object.values(off).every(o => o.length > 20);
      for (let i = 0; i < 1500 || (!walked() && i < 15000); i++) {
        if (i % 100 === 0) all.forEach((who, n) => window.__emit({ kind: 'body-line', who, name: who, text: n === (i / 100) % 4 ? '来啦！那张图我看过了，猫爬架再往左挪一点就不挡你打字了。' : null }));
        await window.__runAsync(80);
        const L = [...root.children].filter(b => !b.hidden).map(b => ({ who: b.querySelector('b').textContent, tail: parseFloat(b.style.getPropertyValue('--tail')), r: b.getBoundingClientRect() }));
        for (const a of L) for (const b of L) if (a.who < b.who && a.r.x < b.r.right && b.r.x < a.r.right && a.r.y < b.r.bottom && b.r.y < a.r.bottom) lies.push([i, a.who, b.who]);
        frames += L.length > 1;
        // the front end of him: as he walks his head is there, however high his tail stands
        for (const [who, him] of [['director', R.guests[0]], ['yanyan', R.cats.find(c => c.id === 'yy')]]) {
          const l = L.find(q => q.who === who), r = him?.rect();
          if (l && him.moving && r.w > 1.2 * 90 && r.x > 80 && r.x + r.w < R.W - 80 && (him.clip ?? 'walk').startsWith('walk')) off[who].push((him.facing > 0 ? r.x + r.w - l.r.x - l.tail : l.r.x + l.tail - r.x) / r.w);
        }
      }
      return { lies, off, frames };
    }, ALL);
    assert.ok(seen.frames > 1000, `several at once (${seen.frames})`);
    assert.deepEqual(seen.lies, []);
    for (const [who, off] of Object.entries(seen.off)) {
      const past = off.sort((a, b) => a - b).at(Math.floor(off.length * 0.9));
      assert.ok(off.length > 20 && past < 0.42, `${who} is pointed at from his front end: ${past} (${off.length})`);
    }
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('the card is the one of the cat that was pressed: write to him, or leave open who answers', async () => {
  const { page, errors, press, seen, asked, shut } = await openCard(GANG);
  try {
    await press('naigai');
    let now = await seen();
    assert.deepEqual([now.name, now.model, now.to, now.write, now.call, now.focus], ['奶盖', 'Gemini 4 Neon', '@奶盖', true, false, 'gang-message']);
    if (OUT) await page.screenshot({ path: `${OUT}/6-card.png` });
    await page.keyboard.type('在干嘛呢？');
    await press('xianxian');
    now = await seen();
    assert.deepEqual([now.name, now.model, now.call], ['宪宪', 'Opus 5.6', true], 'the same card, now his; he can take a call');
    assert.equal(await page.inputValue('#gang-message'), '在干嘛呢？', 'what you were writing is still there');
    if (OUT) await page.screenshot({ path: `${OUT}/7-card-voice.png` });
    await page.keyboard.press('Enter');
    await shut();
    await press('naigai');
    assert.equal(await page.inputValue('#gang-message'), '');
    await page.click('#gang-to');
    assert.equal((await seen()).to, 'Anyone');
    await page.keyboard.type('今天谁有空');
    await page.keyboard.press('Enter');
    await shut();
    await press('naigai');
    assert.equal((await seen()).to, '@奶盖', 'the next one is his again');
    await page.keyboard.type('@云朵 画一张');
    await page.keyboard.press('Enter');
    await shut();
    assert.deepEqual((await asked('text')).map(c => c.text), ['@opus56 在干嘛呢？', '今天谁有空', '@云朵 画一张']);
    assert.deepEqual(await asked('conversation.draft.save'), [], 'what is half written in Café is not touched');
    // his answer is over his head: no letter opens by itself
    await page.evaluate(() => window.__pushConversation({ id: 'his-answer', role: 'assistant', text: '刚醒', name: '宪宪', inputMessageIds: [window.__lastPreviewMessageId], responsePhase: 'final', body: { revision: 'r', complete: true, continuation: null } }));
    await page.waitForTimeout(3500);
    assert.equal(await page.evaluate(() => document.getElementById('chat').hidden), true);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

// the owner 12-28: 「你们每一只猫的那个框框得不一样」
test('each has his own frame, on his card and round what he says', async () => {
  const drawn = (page, from) => page.evaluate(q => getComputedStyle(document.querySelector(q), '::before').borderImageSource.match(/frames\/(\w+)\.webp/)?.[1], from);
  const { page, errors, press, shut } = await openCard(GANG);
  try {
    for (const who of ALL) {
      await press(who);
      assert.equal(await drawn(page, '#menu > .edge'), who);
      const at = await page.evaluate(() => {
        const box = q => document.querySelector(q).getBoundingClientRect(), menu = box('#menu'), frame = box('#menu > .edge');
        return { over: frame.top - menu.top, frame: [frame.x + frame.width / 2, frame.top + 6], above: [frame.x + frame.width / 2, menu.top + 3], w: menu.width, h: menu.height,
          out: [...document.querySelectorAll('#menu :is(button, input, b)')].some(e => { const r = e.getBoundingClientRect(); return e.checkVisibility() && (r.right > frame.right || r.left < frame.left || r.bottom > frame.bottom || r.top < frame.top); }) };
      });
      assert.ok(at.over > 30 && at.w <= 420 && at.h <= 500 && !at.out, `${who}: room above for what is his on it, all the rest inside (${JSON.stringify(at)})`);
      await page.mouse.click(...at.frame);
      assert.equal(await page.isVisible('#menu'), true, 'the frame is his card');
      await page.mouse.click(...at.above);
      await shut();
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  const g = await openGang(ALL);
  try {
    for (const who of ALL) await g.emit({ kind: 'body-line', who, name: who, text: '收到。' });
    await g.run(300);
    for (const who of ALL) assert.equal(await drawn(g.page, `.line[data-who="${who}"] > .edge`), who);
    assert.equal(await g.page.locator('.line > .tail').count(), 4);
    await g.emit({ kind: 'body-surroundings', dock: 0, typing: true });
    await g.run(1200);
    assert.deepEqual(
      [await g.page.locator('.edge').count(), await g.page.locator('.mark').count(), await g.page.locator('.line[data-aside]').count()],
      [4, 0, 4],
      'words keep their frames and slide aside instead of folding into marks while typing',
    );
    await g.emit({ kind: 'body-line', who: 'director', name: '小导演', text: null });
    await g.run(200);
    // a no-word line does not overwrite existing words, so only an idle cat gets a mark
    await g.page.click('.line[data-who="director"]');
    await g.run(100);
    await g.emit({ kind: 'body-line', who: 'director', name: '小导演', text: null });
    await g.run(200);
    assert.deepEqual([await g.page.locator('.edge').count(), await g.page.locator('.mark').count()], [3, 1], 'no-word reply still renders as a mark');
    assert.deepEqual(g.errors, []);
  } finally { await g.page.close(); }
});

test('sent: what is his on the frame plays, then the card goes; another card opened meanwhile stays', async () => {
  const { page, press, shut } = await openCard(GANG);
  const plays = () => page.evaluate(() => document.getElementById('menu').getAnimations({ subtree: true }).map(a => a.animationName).filter(Boolean));
  try {
    await press('director');
    await page.keyboard.type('开拍');
    await page.keyboard.press('Enter');
    assert.deepEqual(await plays(), ['clap']);
    await shut();
    await press('director');
    assert.deepEqual(await plays(), [], 'once');
    await page.keyboard.type('再来一条');
    await page.keyboard.press('Enter');
    await press('naigai');
    await page.waitForTimeout(900);
    assert.equal(await page.isVisible('#menu'), true);
    await page.evaluate(() => { window.__previewUnconfirmNextText = true; });
    await page.keyboard.type('还在吗');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('menu-status').checkVisibility() && !document.getElementById('menu').classList.contains('sent'));
  } finally { await page.close(); }
});

test('while it plays he goes on: into the settings, or with a second message that does not get there', async () => {
  const { page, press } = await openCard(GANG);
  try {
    await press('naigai');
    await page.keyboard.type('一句');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('gang-message').value === '');
    await page.click('#gang-more');
    await page.waitForTimeout(900);
    assert.equal(await page.isVisible('#settings'), true, 'the settings he opened stay');
    await press('naigai');
    await page.keyboard.type('两句');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('gang-message').value === '');
    // the second is still on its way when the first has played
    await page.evaluate(() => { const bridge = window.clowderCompanion, asked = bridge.request.bind(bridge); bridge.request = async c => { if (c.kind === 'text') { window.__previewUnconfirmNextText = true; await new Promise(done => setTimeout(done, 1200)); } return asked(c); }; });
    await page.keyboard.type('三句');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('menu-status').checkVisibility());
    assert.equal(await page.inputValue('#gang-message'), '三句', 'what did not go is still before him');
  } finally { await page.close(); }
});

test('not sent: the card and the words stay', async () => {
  const { page, press, asked } = await openCard(GANG);
  try {
    await press('naigai');
    await page.evaluate(() => { window.__previewUnconfirmNextText = true; });
    await page.keyboard.type('还在吗');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('menu-status').checkVisibility());
    assert.equal(await page.inputValue('#gang-message'), '还在吗');
    if (OUT) await page.screenshot({ path: `${OUT}/8-card-not-sent.png` });
    await page.click('#gang-send');
    await page.waitForFunction(() => document.getElementById('menu').hidden);
    const [first, second] = await asked('text');
    assert.equal(first.clientMessageId, second.clientMessageId, 'the same message once more, not a second one');
  } finally { await page.close(); }
});

// the owner 12-28: 「你这里得支持贴图片，也得支持传附件」
test('a picture is pasted, files are chosen, and they go with his words', async () => {
  const { page, errors, press, asked, shut } = await openCard(GANG);
  const paste = (name, type, size) => page.evaluate(([name, type, size]) => {
    const data = new DataTransfer(), canvas = document.createElement('canvas');
    canvas.width = 96; canvas.height = 64;
    const g = canvas.getContext('2d'); g.fillStyle = '#c9d8cf'; g.fillRect(0, 0, 96, 64); g.fillStyle = '#b05f45'; g.arc(48, 32, 20, 0, 7); g.fill();
    const bytes = size ? new Uint8Array(size).map((_, i) => i % 251) : Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), c => c.charCodeAt(0));
    data.items.add(new File([bytes], name, { type }));
    document.getElementById('gang-message').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [name, type, size]);
  const files = () => page.evaluate(() => [...document.querySelectorAll('.gang-file')].map(f => f.title));
  try {
    await press('xianxian');
    const low = await page.evaluate(() => document.getElementById('menu').getBoundingClientRect().height);
    assert.equal(await page.isDisabled('#gang-send'), true, 'nothing to send yet');
    await paste('image.png', 'image/png');
    // the system's own window takes the focus: the Host is told, so that the card stays
    const chooser = page.waitForEvent('filechooser');
    await page.click('#gang-attach');
    assert.deepEqual(await asked('gang.pick'), [{ kind: 'gang.pick', open: true }]);
    await (await chooser).setFiles([{ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') }, { name: 'model.gguf', mimeType: 'model/gguf', buffer: Buffer.from('x') }]);
    assert.deepEqual((await asked('gang.pick')).at(-1), { kind: 'gang.pick', open: false });
    assert.deepEqual(await files(), ['image.png', 'plan.pdf', 'model.gguf']);
    await page.waitForTimeout(200);
    if (OUT) await page.screenshot({ path: `${OUT}/9-card-files.png` });
    const box = await page.evaluate(() => { const r = document.getElementById('menu').getBoundingClientRect(); return { h: r.height, over: [...document.querySelectorAll('#gang-compose *')].some(e => e.checkVisibility() && e.getBoundingClientRect().right > r.right) }; });
    assert.ok(box.h > low + 30 && !box.over, `the card grows with them, and nothing sticks out (${JSON.stringify([low, box])})`);
    await page.click('[aria-label="Remove model.gguf"]');
    await page.fill('#gang-message', '看这个');
    await page.keyboard.press('Enter');
    await shut();
    const sent = await asked('gang.file'), [letter] = await asked('gang.send');
    assert.deepEqual(sent.map(f => [f.name, f.mediaType, f.at, f.of]), [['image.png', 'image/png', 0, 1], ['plan.pdf', 'application/pdf', 0, 1], ['model.gguf', 'application/octet-stream', 0, 1]]);
    assert.equal(sent[1].data, Buffer.from('%PDF').toString('base64'));
    assert.deepEqual([letter.text, letter.files], ['@opus56 看这个', [sent[0].id, sent[1].id]]);
    assert.deepEqual(await asked('text'), [], 'once');
    // the next card is empty again; a picture alone is a message too, and a big one goes in pieces
    await press('naigai');
    assert.deepEqual([await files(), await page.inputValue('#gang-message')], [[], '']);
    await paste('film.mp4', 'video/mp4', 2_500_000);
    await page.click('#gang-send');
    await shut();
    const pieces = (await asked('gang.file')).filter(f => f.name === 'film.mp4');
    assert.deepEqual(pieces.map(p => [p.at, p.of, p.data.length <= 1_400_000]), [[0, 3, true], [1, 3, true], [2, 3, true]]);
    assert.equal(Buffer.concat(pieces.map(p => Buffer.from(p.data, 'base64'))).length, 2_500_000);
    assert.equal((await asked('gang.send')).at(-1).text, '@gemini-neon');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('with files, not sent: all of it stays on the card, and is one message when it is pressed again', async () => {
  const { page, press, asked } = await openCard(GANG);
  try {
    await press('naigai');
    await page.evaluate(() => { let n = 0; window.__gangSend = c => (n++ ? undefined : { kind: 'delivery', delivery: 'unconfirmed', clientMessageId: c.clientMessageId, messageId: null, callId: null }); });
    await page.setInputFiles('#gang-file-input', Array.from({ length: 6 }, (_, i) => ({ name: `${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from('a') })));
    assert.equal(await page.locator('.gang-file').count(), 5, 'five at a time');
    assert.match(await page.textContent('#menu-status'), /Up to 5/);
    await page.fill('#gang-message', '帮我看看');
    await page.click('#gang-send');
    await page.waitForFunction(() => document.getElementById('menu-status').textContent.includes('尚未确认'));
    assert.deepEqual([await page.locator('.gang-file').count(), await page.inputValue('#gang-message')], [5, '帮我看看']);
    if (OUT) await page.screenshot({ path: `${OUT}/10-card-files-not-sent.png` });
    await page.click('#gang-send');
    await page.waitForFunction(() => document.getElementById('menu').hidden);
    const [first, second] = await asked('gang.send');
    assert.equal(first.clientMessageId, second.clientMessageId, 'the same message once more');
  } finally { await page.close(); }
});

test('taken off the card while it is on its way: it does not go; put on it meanwhile: it stays for the next one', async () => {
  const { page, errors, press, asked, shut } = await openCard(GANG);
  const file = (name, size = 1) => ({ name, mimeType: 'text/plain', buffer: Buffer.alloc(size, 'a') });
  const files = () => page.evaluate(() => [...document.querySelectorAll('.gang-file')].map(f => f.title));
  try {
    await press('naigai');
    // the second piece of the big one is held back
    await page.evaluate(() => { window.__gangFile = c => (c.name === 'big.txt' && c.at === 1 ? new Promise(done => { window.__go = () => done({ kind: 'ok' }); }) : undefined); });
    await page.setInputFiles('#gang-file-input', [file('small.txt'), file('big.txt', 2_500_000)]);
    await page.fill('#gang-message', '看小的');
    await page.waitForFunction(() => window.__go);
    await page.click('#gang-send');
    await page.click('[aria-label="Remove big.txt"]');
    // and while the letter itself is on its way another one comes on the card
    await page.evaluate(() => { window.__gangSend = c => new Promise(done => { window.__sent = () => done({ kind: 'delivery', delivery: 'accepted', clientMessageId: c.clientMessageId, messageId: 'm', callId: null }); }); });
    await page.evaluate(() => window.__go());
    await page.waitForFunction(() => window.__sent);
    await page.setInputFiles('#gang-file-input', [file('next.txt')]);
    await page.evaluate(() => window.__sent());
    await shut();
    const small = (await asked('gang.file')).find(f => f.name === 'small.txt'), [letter] = await asked('gang.send');
    assert.deepEqual(letter.files, [small.id], 'only what was still on the card');
    assert.equal((await asked('gang.file')).filter(f => f.name === 'big.txt').length, 2, 'the rest of it is not sent on');
    await press('naigai');
    assert.deepEqual(await files(), ['next.txt']);
    // everything taken off, and not a word: nothing goes
    await page.evaluate(() => { window.__go = null; window.__gangFile = c => (c.name === 'only.txt' ? new Promise(done => { window.__go = () => done({ kind: 'ok' }); }) : undefined); });
    await page.click('[aria-label="Remove next.txt"]');
    await page.setInputFiles('#gang-file-input', [file('only.txt')]);
    await page.waitForFunction(() => window.__go);
    await page.click('#gang-send');
    await page.click('[aria-label="Remove only.txt"]');
    await page.evaluate(() => window.__go());
    await page.waitForTimeout(150);
    assert.equal((await asked('gang.send')).length, 1);
    assert.equal(await page.isVisible('#gang-card'), true);
    await page.setInputFiles('#gang-file-input', [file('huge.txt', 10 * 1024 * 1024 + 1)]);
    assert.match(await page.textContent('#menu-status'), /over 10 MB/);
    assert.deepEqual(await files(), []);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('the Host hears that he looks for a file before the system window opens', async () => {
  const { page, press } = await openCard(GANG);
  try {
    await press('naigai');
    await page.evaluate(() => {
      window.__order = [];
      const bridge = window.clowderCompanion, asked = bridge.request.bind(bridge), input = document.getElementById('gang-file-input');
      bridge.request = async command => { const reply = await asked(command); if (command.kind === 'gang.pick') window.__order.push('the Host has it'); return reply; };
      input.click = () => window.__order.push('the window opens');
    });
    await page.click('#gang-attach');
    await page.waitForFunction(() => window.__order.length === 2);
    assert.deepEqual(await page.evaluate(() => window.__order), ['the Host has it', 'the window opens']);
  } finally { await page.close(); }
});

test('home, the conversation, and a body nobody lives in', async () => {
  const { page, errors, press, seen, asked, shut } = await openCard(GANG);
  try {
    await press('naigai');
    const fullH = await page.evaluate(() => document.getElementById('menu').getBoundingClientRect().height);
    await page.click('#gang-home');
    // Card stays open as a single compact "Went home" + "Undo" row so misclicks are immediately reversible.
    await page.waitForFunction(() => document.getElementById('gang-went-home').checkVisibility());
    assert.equal(await page.isVisible('#menu'), true, 'card stays open after Send home');
    assert.equal(await page.isVisible('#gang-main'), false, 'main card body is replaced by the Undo row');
    assert.equal(await page.textContent('#gang-went-home-text'), 'Went home');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'gang-undo');
    const undoH = await page.evaluate(() => document.getElementById('menu').getBoundingClientRect().height);
    assert.ok(undoH < fullH - 20, `Undo row shrinks card cleanly (${undoH} vs ${fullH})`);
    assert.deepEqual((await asked('gang.write')).map(c => c.body), [{ id: 'naigai', onDesktop: false }]);
    // Clicking Undo calls him straight back and restores his card.
    await page.click('#gang-undo');
    await page.waitForFunction(() => document.getElementById('gang-main').checkVisibility());
    assert.equal(await page.isVisible('#gang-went-home'), false);
    assert.deepEqual((await asked('gang.write')).map(c => c.body), [
      { id: 'naigai', onDesktop: false },
      { id: 'naigai', onDesktop: true },
    ]);
    // Sending home again and clicking elsewhere (view-dismiss) closes the card and clears the Undo strip.
    await page.click('#gang-home');
    await page.waitForFunction(() => document.getElementById('gang-went-home').checkVisibility());
    await page.evaluate(() => window.__previewEmit({ kind: 'view-dismiss' }));
    await shut();
    await press('naigai');
    assert.equal(await page.isVisible('#gang-main'), true, 'reopening shows normal card');
    assert.equal(await page.isVisible('#gang-went-home'), false);
    await press('yanyan');
    const now = await seen();
    assert.deepEqual([now.name, now.write, now.choose, now.focus], ['砚砚', false, true, 'gang-choose']);
    if (OUT) await page.screenshot({ path: `${OUT}/9-card-empty.png` });
    await page.click('#gang-choose');
    await shut();
    await press('director');
    await page.click('#menu [data-action="history"]');
    await shut();
    assert.equal((await asked('conversation.open')).length, 2);
    await press('director');
    await page.click('#gang-more');
    await page.waitForFunction(() => !document.getElementById('settings').hidden);
    assert.equal(await page.isVisible('#settings-gang-open'), true);
    assert.equal(await page.isVisible('#settings-partner-open'), false);
    await page.click('#settings-back');
    await page.waitForFunction(() => !document.getElementById('menu').hidden);
    assert.equal((await seen()).model, 'Opus 5.5', 'back on his card');
    // he moves in: the open card hears it
    await page.evaluate(() => { window.__gang.bodies[0].resident = { name: '云朵', model: 'Gemini', mention: '@gemini-cloud', voice: false, face: null }; window.__previewEmit({ kind: 'gang-changed' }); });
    await page.waitForFunction(() => document.getElementById('gang-name').textContent === '云朵');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('typing slides words to screen sides across viewports without folding, stays parked after typing stops, and spawns new words directly aside', async () => {
  const TINY_WEBP = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  const viewports = [
    { width: 1440, height: 860, dock: 60 },
    { width: 1512, height: 982, dock: 60 },
    { width: 1728, height: 1117, dock: 60 },
  ];
  for (const vp of viewports) {
    const g = await openGang(ALL, { width: vp.width, height: vp.height });
    try {
      await g.emit({ kind: 'body-gang', here: ALL, names: {}, stickers: Object.fromEntries(ALL.map(who => [who, [TINY_WEBP]])) });
      await g.emit({ kind: 'body-surroundings', dock: vp.dock, typing: false });
      await g.emit({ kind: 'body-line', who: 'xianxian', name: '宪宪', text: '我先把截图和样式都放进桌边草稿里了，你随时瞄一眼。' });
      await g.emit({ kind: 'body-line', who: 'naigai', name: '奶盖', text: '测试都跑绿啦，打字的时候我俩乖乖挪到屏幕边上不挡你。' });
      await g.run(500);
      const words = () => g.page.evaluate(() =>
        [...document.querySelectorAll('#lines > button.line')].filter(b => !b.hidden).map(b => {
          const r = b.getBoundingClientRect();
          const tail = b.querySelector(':scope > .tail');
          return {
            who: b.dataset.who,
            text: b.textContent,
            mark: b.classList.contains('mark'),
            aside: b.hasAttribute('data-aside'),
            hasEdge: Boolean(b.querySelector(':scope > .edge')),
            tailOpacity: tail ? getComputedStyle(tail).opacity : null,
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
          };
        }),
      );
      const before = await words();
      assert.equal(before.length, 2);
      assert.equal(await g.page.locator('#lines > button.sticker:not([hidden])').count(), 2, `${vp.width}: stickers visible before typing`);

      await g.emit({ kind: 'body-surroundings', dock: vp.dock, typing: true });
      await g.run(120);
      const mid = await words();
      assert.equal(mid.length, 2, `${vp.width}: words stay unfolded mid-slide`);
      await g.run(1800);
      await g.page.waitForTimeout(260);

      const settled = await words();
      assert.equal(settled.length, 2);
      assert.equal(await g.page.locator('#lines > button.sticker:not([hidden])').count(), 0, `${vp.width}: stickers hide while typing/aside`);
      for (const l of settled) {
        assert.deepEqual([l.mark, l.aside, l.hasEdge, l.tailOpacity], [false, true, true, '0'], `${vp.width}/${l.who}: aside frame contract`);
        const onLeft = l.x >= 8 && l.x <= 60;
        const onRight = l.x + l.w >= vp.width - 24 && l.x + l.w <= vp.width - 8;
        assert.ok(onLeft || onRight, `${vp.width}/${l.who}: must park on left or right edge (${JSON.stringify(l)})`);
        assert.ok(l.y + l.h <= vp.height - vp.dock - 2 * STAND + 8, `${vp.width}/${l.who}: must stay above dock + cat heads (${JSON.stringify(l)})`);
      }

      // A new word arriving mid-typing spawns directly at the aside side without jumping from over his head.
      await g.emit({ kind: 'body-line', who: 'yanyan', name: '砚砚', text: '打字时新来的话也直接落在边上。' });
      await g.run(60);
      const added = await g.page.evaluate(() => {
        const b = document.querySelector('#lines > button.line[data-who="yanyan"]');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { aside: b.hasAttribute('data-aside'), mark: b.classList.contains('mark'), x: r.x, y: r.y, w: r.width, h: r.height };
      });
      assert.ok(added && added.aside && !added.mark, `${vp.width}: mid-typing line spawns directly aside`);
      assert.ok(added.x <= 60 || added.x + added.w >= vp.width - 24, `${vp.width}: mid-typing line starts at edge (${JSON.stringify(added)})`);

      await g.run(800);
      const allThree = await words();
      assert.equal(allThree.length, 3);
      for (const a of allThree) {
        for (const b of allThree) {
          if (a !== b) {
            assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${vp.width}: stacked aside words must not overlap`);
          }
        }
      }
      await shot(g.page, `desk-typing-${vp.width}x${vp.height}`);

      // Typing ends: words remain parked aside 6s later (never jump back over heads), stickers stay hidden.
      const parkedPos = allThree.map(l => [Math.round(l.x), Math.round(l.y)]);
      await g.emit({ kind: 'body-surroundings', dock: vp.dock, typing: false });
      await g.run(6000);
      const afterStop = await words();
      assert.deepEqual(afterStop.map(l => [Math.round(l.x), Math.round(l.y)]), parkedPos, `${vp.width}: stays parked after typing stops`);
      assert.equal(await g.page.locator('#lines > button.sticker:not([hidden])').count(), 0, `${vp.width}: stickers remain hidden while parked aside`);

      // Clicking a parked word dismisses it directly without opening Café.
      await g.page.mouse.click(afterStop[0].x + afterStop[0].w / 2, afterStop[0].y + afterStop[0].h / 2);
      await g.run(100);
      assert.equal((await words()).length, 2, `${vp.width}: click dismisses aside word`);
      assert.deepEqual(await g.sent('body.gang.open'), []);
      assert.deepEqual(g.errors, []);
    } finally {
      await g.page.close();
    }
  }
});

test('a Host without it: the one card there was', async () => {
  const { page, press, asked } = await openCard(null);
  try {
    await press();
    assert.equal(await page.isVisible('#gang-card'), false);
    assert.equal(await page.isVisible('#menu-name'), true);
    assert.equal(await page.isVisible('#name-card-actions [data-action="write"]'), true);
    assert.deepEqual(await asked('gang.write'), []);
  } finally { await page.close(); }
});
