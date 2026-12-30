// Frame-by-frame acceptance for real redrawn scruff-hold sheets (HANDOFF.md 20261229-held-real):
// all four cats across sitting, lying, and walking; zero blank frames from pointerdown through lift,
// pour, hang, fuss, release, fall and landing; zero sudden jumps; reduced-motion holds last frame of held-up.
// OUT=dir node --test test/held-real.browser.mjs writes per-cat frame-by-frame contact sheets.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ALL, OUT, SCREEN, STAND, openGang } from './gang-fixture.mjs';

const ID = { director: 'dd', xianxian: 'xx', yanyan: 'yy', naigai: 'ss' };
if (OUT) mkdirSync(OUT, { recursive: true });

async function settleFloor(g) {
  await g.emit({ kind: 'body-preferences', behaviorEnabled: false });
  await g.run(12000);
  await g.page.evaluate(() => {
    const R = window.__xxRoom(), dd = R.guests[0];
    const free = [0.2, 0.42, 0.64, 0.8].map(u => u * R.W).sort((a, b) => Math.abs(b - dd.x) - Math.abs(a - dd.x));
    R.cats.forEach((c, i) => {
      Object.assign(c, { x: free[i], y: R.T + 0.5 * (R.B - R.T), on: null, fly: null, air: 0, glide: null, moving: false, hub: 'SS', facing: 1 });
      c.show('hub-SS', 0);
      c.want({ name: 'rest', go: () => c.mind.stay() }, true);
    });
    R.basket.x = R.W - 70;
  });
  await g.run(300);
}

async function putInPose(g, who, pose) {
  const id = ID[who];
  if (pose === 'sit') {
    if (who !== 'director') {
      await g.page.evaluate(cid => {
        const c = window.__xxRoom().cats.find(q => q.id === cid);
        c.hub = 'SS';
        c.show('hub-SS', 0);
      }, id);
      await g.run(100);
    }
    return;
  }
  if (pose === 'lie') {
    if (who !== 'director') {
      await g.page.evaluate(cid => {
        const c = window.__xxRoom().cats.find(q => q.id === cid);
        c.hub = 'LOAF';
        c.show('hub-LOAF', 0);
      }, id);
      await g.run(100);
    }
    return;
  }
  if (pose === 'walk') {
    if (who === 'director') {
      const target = await g.page.evaluate(() => {
        const dd = window.__xxRoom().guests[0];
        return dd.x > innerWidth / 2 ? dd.x - 240 : dd.x + 240;
      });
      await g.page.evaluate(x => window.__xxRoom().guests[0].call(x), target);
      for (let i = 0; i < 40; i++) {
        await g.run(64);
        if (await g.page.evaluate(() => window.__xxRoom().guests[0].moving)) break;
      }
      return;
    }
    await g.page.evaluate(cid => {
      const R = window.__xxRoom(), c = R.cats.find(q => q.id === cid);
      const tx = c.x > R.W / 2 ? c.x - 320 : c.x + 320;
      c.want({ name: 'walk-test', go: () => c.mind.go(tx, c.y, { sit: false }) }, true);
    }, id);
    for (let i = 0; i < 40; i++) {
      await g.run(64);
      if (await g.page.evaluate(cid => {
        const c = window.__xxRoom().cats.find(q => q.id === cid);
        return c.moving && c.clip === 'walk';
      }, id)) break;
    }
  }
}

async function sampleCatFrame(page, id) {
  return page.evaluate(cid => {
    const R = window.__xxRoom();
    const c = R.all.find(q => q.id === cid) ?? (R.held.cat?.id === cid ? R.held.cat : null) ?? R.guests[0];
    const falling = c.guest ? c.falling : null;
    const rect = c.held ? R.held.rect : falling ? R.held.fallRect(falling) : c.rect();
    const d = devicePixelRatio;
    const canvas = document.getElementById('world');
    const ctx = canvas.getContext('2d');
    const x0 = Math.max(0, Math.floor((rect.x - 12) * d));
    const y0 = Math.max(0, Math.floor((rect.y - 12) * d));
    const x1 = Math.min(canvas.width, Math.ceil((rect.x + rect.w + 12) * d));
    const y1 = Math.min(canvas.height, Math.ceil((rect.y + rect.h + 12) * d));
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);
    const data = ctx.getImageData(x0, y0, w, h).data;
    let opaque = 0;
    let sx = 0;
    let sy = 0;
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const a = data[(py * w + px) * 4 + 3];
        if (a > 128) {
          opaque++;
          sx += x0 + px;
          sy += y0 + py;
        }
      }
    }
    const key = R.held.cat?.id === cid ? R.held.key() : '';
    const clip = key ? key.split(',')[1] : falling ? 'fall-held-up' : c.clip ?? 'director';
    return {
      opaque,
      cx: opaque ? sx / opaque / d : null,
      cy: opaque ? sy / opaque / d : null,
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) },
      held: Boolean(c.held),
      falling: Boolean(falling),
      clip,
      key,
    };
  }, id);
}

async function captureStripTile(page, id, label) {
  return page.evaluate(([cid, tag]) => {
    const R = window.__xxRoom();
    const c = R.all.find(q => q.id === cid) ?? (R.held.cat?.id === cid ? R.held.cat : null) ?? R.guests[0];
    const falling = c.guest ? c.falling : null;
    const rect = c.held ? R.held.rect : falling ? R.held.fallRect(falling) : c.rect();
    const d = devicePixelRatio;
    const world = document.getElementById('world');
    const size = 220;
    const tile = document.createElement('canvas');
    tile.width = size;
    tile.height = size + 24;
    const g = tile.getContext('2d');
    g.fillStyle = '#e7edf3';
    g.fillRect(0, 0, tile.width, tile.height);
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const sx = Math.max(0, Math.min(world.width - size * d, (cx - size / 2) * d));
    const sy = Math.max(0, Math.min(world.height - size * d, (cy - size / 2) * d));
    g.drawImage(world, sx, sy, size * d, size * d, 0, 0, size, size);
    g.fillStyle = '#2d3540';
    g.fillRect(0, size, size, 24);
    g.fillStyle = '#ffffff';
    g.font = '12px ui-monospace, Menlo, monospace';
    g.fillText(tag, 8, size + 16);
    return tile.toDataURL('image/png');
  }, [id, label]);
}

async function writeContactSheet(page, tiles, filename) {
  if (!OUT || !tiles.length) return;
  const b64 = await page.evaluate(async urls => {
    const imgs = await Promise.all(urls.map(u => new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = u;
    })));
    const cols = Math.min(7, imgs.length);
    const rows = Math.ceil(imgs.length / cols);
    const tw = imgs[0].width;
    const th = imgs[0].height;
    const out = document.createElement('canvas');
    out.width = cols * tw;
    out.height = rows * th;
    const g = out.getContext('2d');
    g.fillStyle = '#cfd8e3';
    g.fillRect(0, 0, out.width, out.height);
    imgs.forEach((im, idx) => g.drawImage(im, (idx % cols) * tw, Math.floor(idx / cols) * th));
    return out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  }, tiles);
  writeFileSync(path.join(OUT, filename), Buffer.from(b64, 'base64'));
}

const CASES = [
  ['xianxian', 'sit', true],
  ['yanyan', 'lie', true],
  ['naigai', 'walk', true],
  ['director', 'sit', false],
  ['director', 'walk', false],
  ['xianxian', 'lie', true],
];

for (const [who, pose, expectsStill] of CASES) {
  test(`real held sheets: ${who} (${pose}) has zero blank frames from press through lift, fuss, release and landing`, async () => {
    const g = await openGang(ALL);
    try {
      await settleFloor(g);
      await putInPose(g, who, pose);
      const id = ID[who];

      // Force-evict all non-core sheets before press so held-up must load on demand via pointerdown.
      await g.page.evaluate(cid => {
        const R = window.__xxRoom();
        const c = R.all.find(q => q.id === cid) ?? R.guests[0];
        c.W.sheets.sweep(true);
      }, id);

      const grabPt = await g.page.evaluate(cid => {
        const R = window.__xxRoom();
        const c = R.all.find(q => q.id === cid) ?? R.guests[0];
        const r = c.rect();
        for (const v of [0.35, 0.5, 0.65, 0.25]) {
          for (const u of [0.5, 0.4, 0.6, 0.3, 0.7]) {
            const x = r.x + u * r.w, y = r.y + v * r.h;
            if (c.hit(x, y)) return [x, y];
          }
        }
        return [r.x + r.w / 2, r.y + r.h * 0.4];
      }, id);

      // Hover long enough so passing-hand transparency clears (same as a real user resting hand on him).
      await g.page.mouse.move(...grabPt);
      await g.run(450);

      // Re-sample exact hit point right before pointerdown (important for walking cats!).
      const downPt = await g.page.evaluate(([cid, fallback]) => {
        const R = window.__xxRoom();
        const c = R.all.find(q => q.id === cid) ?? R.guests[0];
        const r = c.rect();
        for (const v of [0.35, 0.5, 0.65, 0.25]) {
          for (const u of [0.5, 0.4, 0.6, 0.3, 0.7]) {
            const x = r.x + u * r.w, y = r.y + v * r.h;
            if (c.hit(x, y)) return [x, y];
          }
        }
        return fallback;
      }, [id, grabPt]);

      const tiles = [];
      const samples = [];
      const record = async tag => {
        const s = await sampleCatFrame(g.page, id);
        samples.push({ tag, ...s });
        if (OUT && tag) tiles.push(await captureStripTile(g.page, id, `${tag} ${s.clip} px=${s.opaque}`));
        return s;
      };

      await g.page.mouse.move(...downPt);
      await g.page.mouse.down();
      await record('01-down');

      // Drag immediately (> 5px) to lift right away — exercises fallback pose if held-up is still decoding!
      let hx = downPt[0];
      let hy = downPt[1];
      const liftSteps = [
        [hx, hy - 18, '02-lift0'],
        [hx, hy - 54, '03-lift1'],
        [hx, hy - 110, '04-lift2'],
        [hx, hy - 180, '05-lift3'],
      ];
      for (const [nx, ny, tag] of liftSteps) {
        hx = nx;
        hy = Math.max(240, ny);
        await g.page.mouse.move(hx, hy);
        await g.run(16);
        await record(tag);
      }

      // Step frame-by-frame through held-up -> held-still -> shake -> held-fuss.
      const seenClips = new Set();
      let prevHeld = null;
      let maxCarryJump = 0;
      let stillShot = false;
      let fussShot = false;
      const anchorX = Math.max(260, Math.min(SCREEN.width - 260, hx));
      const anchorY = Math.max(260, Math.min(440, hy));
      await g.page.mouse.move(anchorX, anchorY);

      for (let step = 0; step < 340; step++) {
        // Gentle horizontal shake between step 95..145 to trigger held-fuss predictably.
        const sx = step >= 95 && step < 145 ? anchorX + Math.sin((step - 95) * 0.7) * 85 : anchorX;
        await g.page.mouse.move(sx, anchorY);
        await g.run(32);
        const s = await sampleCatFrame(g.page, id);
        samples.push({ tag: `step-${step}`, ...s });
        assert.equal(s.held, true, `${who}(${pose}) stayed held on step ${step}`);
        seenClips.add(s.clip);
        if (prevHeld && prevHeld.clip === s.clip && prevHeld.cx != null && s.cx != null) {
          // Account for hand movement dx while checking centroid continuity.
          const jump = Math.hypot(s.cx - prevHeld.cx, s.cy - prevHeld.cy);
          maxCarryJump = Math.max(maxCarryJump, jump);
        }
        prevHeld = s;
        if (OUT) {
          if (step === 6) tiles.push(await captureStripTile(g.page, id, `06-upA ${s.clip} px=${s.opaque}`));
          if (step === 18) tiles.push(await captureStripTile(g.page, id, `07-upB ${s.clip} px=${s.opaque}`));
          if (step === 38) tiles.push(await captureStripTile(g.page, id, `08-upEnd ${s.clip} px=${s.opaque}`));
          if (!stillShot && s.clip === 'held-still') {
            stillShot = true;
            tiles.push(await captureStripTile(g.page, id, `09-still ${s.clip} px=${s.opaque}`));
          }
          if (!fussShot && s.clip === 'held-fuss') {
            fussShot = true;
            tiles.push(await captureStripTile(g.page, id, `10-fuss ${s.clip} px=${s.opaque}`));
          }
        }
        if (seenClips.has('held-fuss') && step > 170) break;
      }

      assert.ok(seenClips.has('held-up'), `${who}(${pose}) played held-up (${[...seenClips]})`);
      if (expectsStill) {
        assert.ok(seenClips.has('held-still'), `${who}(${pose}) played held-still (${[...seenClips]})`);
      }
      assert.ok(seenClips.has('held-fuss'), `${who}(${pose}) played held-fuss (${[...seenClips]})`);
      assert.ok(maxCarryJump < 130, `${who}(${pose}) carried without sudden teleport (maxCarryJump=${maxCarryJump.toFixed(1)})`);

      // Release and verify every frame of fall + landing has zero blank frames.
      await g.page.mouse.up();
      await g.run(16);
      await record('11-drop0');
      for (let f = 1; f <= 20; f++) {
        await g.run(32);
        const s = await sampleCatFrame(g.page, id);
        samples.push({ tag: `fall-${f}`, ...s });
        if (OUT && (f === 3 || f === 8 || f === 16)) {
          tiles.push(await captureStripTile(g.page, id, `12-fall${f} ${s.clip} px=${s.opaque}`));
        }
      }
      await g.run(1800);
      const landed = await record('13-land');
      assert.equal(landed.held, false, `${who}(${pose}) cleanly unheld after landing`);
      assert.ok(landed.rect.y + landed.rect.h > SCREEN.height - 0.9 * STAND, `${who}(${pose}) landed on floor: ${JSON.stringify(landed.rect)}`);

      const blank = samples.filter(s => s.opaque === 0);
      assert.equal(blank.length, 0, `${who}(${pose}) had ${blank.length} blank frames: ${JSON.stringify(blank.slice(0, 5))}`);
      await writeContactSheet(g.page, tiles, `held-${who}-${pose}.png`);
      assert.deepEqual(g.errors, []);
    } finally {
      await g.page.close();
    }
  });
}

test('real held sheets: prefers-reduced-motion locks onto last frame of held-up with zero swing and zero blank frames', async () => {
  const g = await openGang(ALL);
  try {
    await g.page.emulateMedia({ reducedMotion: 'reduce' });
    await settleFloor(g);
    for (const who of ['xianxian', 'director']) {
      const id = ID[who];
      const pt = await g.page.evaluate(cid => {
        const R = window.__xxRoom(), c = R.all.find(q => q.id === cid) ?? R.guests[0], r = c.rect();
        return [r.x + r.w / 2, r.y + r.h * 0.4];
      }, id);
      await g.page.mouse.move(...pt);
      await g.run(450);
      await g.page.mouse.down();
      await g.run(350);
      await g.page.mouse.move(pt[0] + 120, Math.max(280, pt[1] - 120), { steps: 6 });
      await g.run(64);
      const state = await g.page.evaluate(cid => {
        const R = window.__xxRoom(), c = R.all.find(q => q.id === cid) ?? R.guests[0];
        const parts = R.held.key().split(',');
        return {
          heldId: R.held.cat?.id ?? null,
          clip: parts[1],
          frame: Number(parts[2]),
          angle: Number(parts[6]),
          lastUpFrame: c.W.clips['held-up'].frames.at(-1),
        };
      }, id);
      const pix = await sampleCatFrame(g.page, id);
      assert.equal(state.heldId, id);
      assert.equal(state.clip, 'held-up');
      assert.equal(state.frame, state.lastUpFrame, `${who} reduced-motion uses last frame of held-up`);
      assert.equal(state.angle, 0, `${who} reduced-motion has zero swing angle`);
      assert.ok(pix.opaque > 0, `${who} reduced-motion has non-empty pixels`);
      await g.page.mouse.up();
      await g.run(600);
    }
    assert.deepEqual(g.errors, []);
  } finally {
    await g.page.close();
  }
});
