// Frame-by-frame acceptance for real redrawn scruff-hold sheets (HANDOFF.md 20261229-held-real):
// all four cats across sitting, lying (real LOAF), walking, upper-body and lower-body grabs;
// zero blank frames even when held-*.webp decoding is delayed (stepped with synchronous __run);
// lift frame 1 keeps paws on the original ground line (never sinks below floor on low grabs);
// tight jump bounds across lift, carry, clip switches, fall, and landing; reduced-motion holds last frame of held-up.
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
    const ownRects = window.__own?.() ?? [];
    const nearOwn = x =>
      Math.abs(x - dd.x) < 160 || ownRects.some(r => x > r.x - 90 && x < r.x + r.width + 90);
    const candidates = [0.16, 0.34, 0.52, 0.7, 0.84].map(u => u * R.W);
    const free = [
      ...candidates.filter(x => !nearOwn(x)),
      ...candidates.filter(x => nearOwn(x)).sort((a, b) => Math.abs(b - dd.x) - Math.abs(a - dd.x)),
    ];
    R.fish = [];
    R.cups = [];
    R.wand = null;
    R.mat = null;
    R.shelves = [];
    R.cats.forEach(c => {
      c.want({ name: 'rest', go: () => c.mind.stay() }, true);
    });
  });
  await g.run(200);
  await g.page.evaluate(() => {
    const R = window.__xxRoom(), dd = R.guests[0];
    const ownRects = window.__own?.() ?? [];
    const nearOwn = x =>
      Math.abs(x - dd.x) < 160 || ownRects.some(r => x > r.x - 90 && x < r.x + r.width + 90);
    const candidates = [0.16, 0.34, 0.52, 0.68, 0.78].map(u => u * R.W);
    const free = [
      ...candidates.filter(x => !nearOwn(x)),
      ...candidates.filter(x => nearOwn(x)).sort((a, b) => Math.abs(b - dd.x) - Math.abs(a - dd.x)),
    ];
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
        c.want({ name: 'sit-test', go: function* () { yield* c.to('SS'); while (true) yield 1000; } }, true);
      }, id);
      for (let i = 0; i < 40; i++) {
        await g.run(100);
        const ok = await g.page.evaluate(cid => {
          const c = window.__xxRoom().cats.find(q => q.id === cid);
          return c.hub === 'SS' && c.clip === 'hub-SS' && !c.moving;
        }, id);
        if (ok) break;
      }
    }
    return;
  }
  if (pose === 'lie') {
    if (who !== 'director') {
      // Drive through the real state machine (`yield* c.to('LOAF')`) so the cat is genuinely lying down.
      await g.page.evaluate(cid => {
        const c = window.__xxRoom().cats.find(q => q.id === cid);
        c.want({ name: 'lie-test', go: function* () { yield* c.to('LOAF'); while (true) yield 1000; } }, true);
      }, id);
      for (let i = 0; i < 60; i++) {
        await g.run(100);
        const ok = await g.page.evaluate(cid => {
          const c = window.__xxRoom().cats.find(q => q.id === cid);
          return c.hub === 'LOAF' && c.clip === 'hub-LOAF' && !c.moving;
        }, id);
        if (ok) break;
      }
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

async function pickGrabPoint(page, id, zone) {
  return page.evaluate(([cid, z]) => {
    const R = window.__xxRoom();
    const c = R.all.find(q => q.id === cid) ?? R.guests[0];
    // Keep other non-guest cats and the toy basket clear of the target cat so nothing intercepts the grab click.
    for (const other of R.cats) {
      if (other.id === c.id) continue;
      if (Math.abs(other.x - c.x) < 160) {
        other.x = c.x > R.W / 2 ? 120 : R.W - 180;
      }
    }
    if (Math.abs(R.basket.x - c.x) < 140) {
      R.basket.x = c.x > R.W / 2 ? 70 : R.W - 70;
    }
    const r = c.rect();
    const vs = z === 'low' ? [0.78, 0.82, 0.72, 0.86, 0.65] : [0.35, 0.45, 0.25, 0.55];
    const us = c.moving
      ? (c.facing >= 0 ? [0.68, 0.6, 0.5, 0.75, 0.4] : [0.32, 0.4, 0.5, 0.25, 0.6])
      : [0.5, 0.4, 0.6, 0.35, 0.65];
    for (const v of vs) {
      for (const u of us) {
        const x = r.x + u * r.w, y = r.y + v * r.h;
        if (c.hit(x, y) && R.under(x, y) === c) return [x, y];
      }
    }
    for (const v of vs) {
      for (const u of us) {
        const x = r.x + u * r.w, y = r.y + v * r.h;
        if (c.hit(x, y)) return [x, y];
      }
    }
    return [r.x + r.w / 2, r.y + r.h * (z === 'low' ? 0.78 : 0.4)];
  }, [id, zone]);
}

async function hoverUntilYours(g, id, zone) {
  let pt = await pickGrabPoint(g.page, id, zone);
  await g.page.mouse.move(...pt);
  for (let i = 0; i < 16; i++) {
    await g.run(80);
    const st = await g.page.evaluate(cid => {
      const R = window.__xxRoom();
      const c = R.all.find(q => q.id === cid) ?? R.guests[0];
      return {
        yours: Boolean(c.yours),
        see: c.see ?? 1,
        on: c.hit(R.ptr.x, R.ptr.y),
      };
    }, id);
    if (st.yours && st.see > 0.85) break;
    if (!st.on) {
      pt = await pickGrabPoint(g.page, id, zone);
      await g.page.mouse.move(...pt);
    }
  }
  const downPt = await pickGrabPoint(g.page, id, zone);
  await g.page.mouse.move(...downPt);
  return downPt;
}

async function sampleCatFrame(page, id) {
  return page.evaluate(cid => {
    const R = window.__xxRoom();
    const c = R.all.find(q => q.id === cid) ?? (R.held.cat?.id === cid ? R.held.cat : null) ?? R.guests[0];
    const falling = c.guest ? c.falling : null;
    const rect = c.held ? c.held.rect : falling ? R.held.fallRect(falling) : c.rect();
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
    const ready = key ? key.split(',')[3] === '1' : true;
    return {
      opaque,
      cx: opaque ? sx / opaque / d : null,
      cy: opaque ? sy / opaque / d : null,
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) },
      feetY: Math.round(c.y),
      hub: c.hub ?? null,
      held: Boolean(c.held),
      ready,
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
    const rect = c.held ? c.held.rect : falling ? R.held.fallRect(falling) : c.rect();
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

const SCOOPED = new Set(['xianxian']);
const CASES = [
  ['xianxian', 'sit', 'low', true],
  ['xianxian', 'sit', 'high', true],
  ['xianxian', 'lie', 'low', true],
  ['yanyan', 'lie', 'low', true],
  ['naigai', 'walk', 'high', true],
  ['naigai', 'sit', 'low', true],
  ['director', 'sit', 'low', true],
  ['director', 'walk', 'high', true],
];

for (const [who, pose, zone, expectsStill] of CASES) {
  test(`real held sheets: ${who} (${pose}, grab=${zone}) keeps feet on floor on frame 1 with zero blank frames and smooth carry`, async () => {
    const g = await openGang(ALL);
    try {
      await settleFloor(g);
      await putInPose(g, who, pose);
      const id = ID[who];

      // Assert the cat truly reached the requested pose before grabbing.
      const beforePose = await sampleCatFrame(g.page, id);
      if (who !== 'director') {
        if (pose === 'lie') {
          assert.equal(beforePose.hub, 'LOAF', `${who} must genuinely be in LOAF before lift (got ${beforePose.hub}/${beforePose.clip})`);
          assert.equal(beforePose.clip, 'hub-LOAF', `${who} must display hub-LOAF before lift`);
        } else if (pose === 'sit') {
          assert.equal(beforePose.hub, 'SS', `${who} must be in SS before lift`);
        }
      }

      // Force-evict all non-core sheets before press so held-up must load on demand via pointerdown.
      await g.page.evaluate(cid => {
        const R = window.__xxRoom();
        const c = R.all.find(q => q.id === cid) ?? R.guests[0];
        c.W.sheets.sweep(true);
      }, id);

      const downPt = await hoverUntilYours(g, id, zone);
      const preLift = await sampleCatFrame(g.page, id);
      const initialGroundBottom = Math.max(preLift.feetY, preLift.rect.y + preLift.rect.h);

      const tiles = [];
      const samples = [];
      const record = async tag => {
        const s = await sampleCatFrame(g.page, id);
        samples.push({ tag, ...s });
        if (OUT && tag) tiles.push(await captureStripTile(g.page, id, `${tag} ${s.clip} px=${s.opaque}`));
        return s;
      };

      await g.page.mouse.down();
      await record('01-down');

      // Drag > 5px upward/sideways to lift immediately and assert frame 1 feet never sink below initial ground line.
      let hx = downPt[0];
      let hy = downPt[1];
      const liftSteps = [
        [hx, hy - 10, '02-lift0'],
        [hx, hy - 36, '03-lift1'],
        [hx, hy - 96, '04-lift2'],
        [hx, hy - 180, '05-lift3'],
      ];
      let lift0 = null;
      for (const [nx, ny, tag] of liftSteps) {
        hx = nx;
        hy = Math.max(240, ny);
        await g.page.mouse.move(hx, hy);
        await g.run(16);
        const s = await record(tag);
        if (tag === '02-lift0') lift0 = s;
      }

      if (!lift0.held) {
        const diag = await g.page.evaluate(([cid, gx, gy]) => {
          const R = window.__xxRoom();
          const c = R.all.find(q => q.id === cid) ?? R.guests[0];
          const u = R.under(gx, gy);
          return {
            yours: c.yours,
            hit: c.hit(gx, gy),
            fly: Boolean(c.fly),
            home: Boolean(c.home),
            clip: c.clip,
            under: u ? (u.id ?? u.kind ?? u.pick ?? 'obj') : null,
            heldCat: R.held.cat?.id ?? null,
            pt: [gx, gy],
            ptr: R.ptr,
            rect: c.rect(),
          };
        }, [id, downPt[0], downPt[1]]);
        assert.equal(lift0.held, true, `${who}(${pose},${zone}) lifted on first drag frame; diag=${JSON.stringify(diag)}`);
      }
      const lift0Bottom = lift0.rect.y + lift0.rect.h;
      assert.ok(
        lift0Bottom <= initialGroundBottom + 3,
        `${who}(${pose},${zone}) feet must not sink below floor on lift frame 1 (bottom=${lift0Bottom}, floor=${initialGroundBottom})`,
      );

      // Step frame-by-frame through held-up -> held-still -> shake -> held-fuss, measuring net centroid jump across ALL frames
      // (including clip transitions) after subtracting intentional pointer movement.
      const seenClips = new Set([lift0.clip]);
      let prevHeld = samples.at(-1);
      let prevHandX = hx;
      let prevHandY = hy;
      let maxSameClipJump = 0;
      let maxTransitionJump = 0;
      let stillShot = false;
      let fussShot = false;
      const anchorX = Math.max(260, Math.min(SCREEN.width - 260, hx));
      const anchorY = Math.max(260, Math.min(440, hy));
      await g.page.mouse.move(anchorX, anchorY);
      await g.run(16);
      prevHeld = await sampleCatFrame(g.page, id);
      samples.push({ tag: 'anchor', ...prevHeld });
      prevHandX = anchorX;
      prevHandY = anchorY;

      for (let step = 0; step < 340; step++) {
        const sx = step >= 95 && step < 145 ? anchorX + Math.sin((step - 95) * 0.7) * 85 : anchorX;
        await g.page.mouse.move(sx, anchorY);
        await g.run(32);
        const s = await sampleCatFrame(g.page, id);
        samples.push({ tag: `step-${step}`, ...s });
        assert.equal(s.held, true, `${who}(${pose},${zone}) stayed held on step ${step}`);
        seenClips.add(s.clip);
        // The first of it he comes up to your hand from where he sat, and only then goes with it.
        if (step >= 20 && prevHeld.cx != null && s.cx != null) {
          const dxHand = sx - prevHandX;
          const dyHand = anchorY - prevHandY;
          const netJump = Math.hypot(s.cx - prevHeld.cx - dxHand, s.cy - prevHeld.cy - dyHand);
          if (prevHeld.clip === s.clip) maxSameClipJump = Math.max(maxSameClipJump, netJump);
          else maxTransitionJump = Math.max(maxTransitionJump, netJump);
        }
        prevHeld = s;
        prevHandX = sx;
        prevHandY = anchorY;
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
        if ((seenClips.has('held-fuss') || seenClips.has('held-cradle')) && step > 170) break;
      }

      // Got under, he sits up on your hand and makes himself comfortable there; whose pack has no such drawings hangs by the scruff.
      const scooped = zone === 'low' && SCOOPED.has(who);
      const plays = scooped ? ['held-scoop', 'held-cradle'] : ['held-up', ...(expectsStill ? ['held-still'] : []), 'held-fuss'];
      assert.deepEqual([...seenClips].sort(), [...plays].sort(), `${who}(${pose},${zone}) plays these and no others`);
      assert.ok(
        maxSameClipJump < 45,
        `${who}(${pose},${zone}) same-clip net centroid jump too large (${maxSameClipJump.toFixed(1)}px)`,
      );
      assert.ok(
        maxTransitionJump < 55,
        `${who}(${pose},${zone}) clip-transition net centroid jump too large (${maxTransitionJump.toFixed(1)}px)`,
      );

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
      assert.equal(landed.held, false, `${who}(${pose},${zone}) cleanly unheld after landing`);
      assert.ok(landed.rect.y + landed.rect.h > SCREEN.height - 0.9 * STAND, `${who}(${pose},${zone}) landed on floor: ${JSON.stringify(landed.rect)}`);

      const blank = samples.filter(s => s.opaque === 0);
      assert.equal(blank.length, 0, `${who}(${pose},${zone}) had ${blank.length} blank frames: ${JSON.stringify(blank.slice(0, 5))}`);
      await writeContactSheet(g.page, tiles, `held-${who}-${pose}-${zone}.png`);
      assert.deepEqual(g.errors, []);
    } finally {
      await g.page.close();
    }
  });
}

test('real held sheets: delayed held-*.webp decoding stepped synchronously with __run has zero blank frames during fallback and switches smoothly when ready', async () => {
  const g = await openGang(ALL);
  try {
    await settleFloor(g);
    await putInPose(g, 'xianxian', 'sit');
    const id = ID.xianxian;

    // Intercept held-*.webp atlases with a real 260 ms network delay so held-up is genuinely NOT decoded when lift starts.
    let delayedCount = 0;
    await g.page.route(/c-held-.*\.webp/, async route => {
      delayedCount++;
      await new Promise(resolve => setTimeout(resolve, 260));
      await route.continue();
    });

    // Evict non-core atlases so held-up must fetch through the delayed route.
    await g.page.evaluate(cid => {
      const c = window.__xxRoom().cats.find(q => q.id === cid);
      c.W.sheets.sweep(true);
    }, id);

    const pt = await hoverUntilYours(g, id, 'low');
    const pre = await sampleCatFrame(g.page, id);

    await g.page.mouse.down();
    const off = pt[0] < SCREEN.width / 2 ? 45 : -45; // your hand is off with him, some way with every frame

    // Step synchronously via window.__run (does NOT await sheet decode!) while the 260 ms fetch is in flight.
    let sawUnreadyFallback = false;
    const syncSamples = [];
    for (let i = 0; i < 6; i++) {
      await g.page.mouse.move(pt[0] + off * (i + 1), pt[1] - 45 * (i + 1));
      await g.page.evaluate(() => window.__run(16));
      const s = await sampleCatFrame(g.page, id);
      syncSamples.push(s);
      if (!s.held) {
        const diag = await g.page.evaluate(([cid, gx, gy]) => {
          const R = window.__xxRoom();
          const c = R.all.find(q => q.id === cid) ?? R.guests[0];
          const u = R.under(gx, gy);
          return {
            yours: c.yours,
            hit: c.hit(gx, gy),
            fly: Boolean(c.fly),
            home: Boolean(c.home),
            clip: c.clip,
            under: u ? (u.id ?? u.kind ?? u.pick ?? 'obj') : null,
            heldCat: R.held.cat?.id ?? null,
            pt: [gx, gy],
            ptr: R.ptr,
            rect: c.rect(),
          };
        }, [id, pt[0], pt[1]]);
        assert.equal(s.held, true, `frame ${i} must be held while sheet is still decoding; diag=${JSON.stringify(diag)}`);
      }
      assert.ok(s.opaque > 0, `frame ${i} must draw fallback pre-lift pose with >0 opaque pixels while sheet decodes`);
      if (!s.ready) sawUnreadyFallback = true;
    }
    assert.equal(sawUnreadyFallback, true, 'must actually observe held.ready===false during delayed sheet fetch');
    assert.ok(delayedCount > 0, 'delayed held-*.webp route must have been hit');

    // Wait for the delayed sheet to finish decoding and verify smooth transition into held-scoop with zero blank frames.
    await g.page.waitForTimeout(380);
    await g.page.evaluate(() => window.__run(16));
    const afterReady = await sampleCatFrame(g.page, id);
    assert.equal(afterReady.held, true);
    assert.equal(afterReady.ready, true, 'held-scoop sheet should now be decoded and ready');
    assert.equal(afterReady.clip, 'held-scoop');
    assert.ok(afterReady.opaque > 0, 'first ready held-scoop frame must render >0 opaque pixels');
    // On his way up to a hand that is far off already, he neither leaps to it nor back when his drawings are in.
    const way = [...syncSamples, afterReady], leap = Math.max(...way.slice(1).map((q, i) => Math.hypot(q.cx - way[i].cx, q.cy - way[i].cy)));
    assert.ok(leap < 40, `he comes up in one go (${Math.round(leap)} px from one frame to the next)`);
    assert.ok(Math.hypot(way[0].cx - pre.cx, way[0].cy - pre.cy) < 40, 'and from where he sat');

    await g.page.mouse.up();
    await g.run(600);
    assert.deepEqual(g.errors, []);
  } finally {
    await g.page.close();
  }
});

test('real held sheets: prefers-reduced-motion locks onto the last frame of the way up with zero swing and zero blank frames', async () => {
  const g = await openGang(ALL);
  try {
    await g.page.emulateMedia({ reducedMotion: 'reduce' });
    await settleFloor(g);
    for (const who of ['xianxian', 'director']) {
      await putInPose(g, who, 'sit');
      const id = ID[who];
      const pt = await hoverUntilYours(g, id, 'low');
      const pre = await sampleCatFrame(g.page, id);
      const groundBottom = Math.max(pre.feetY, pre.rect.y + pre.rect.h);
      await g.page.mouse.down();
      await g.run(288);
      const liftStill = await sampleCatFrame(g.page, id);
      assert.equal(liftStill.held, true, `${who} reduced-motion lifted on long press`);
      // On your hand his tail may hang past the floor line; what he sits on may not.
      const lowest = SCOOPED.has(who) ? await g.page.evaluate(() => window.__xxRoom().held.cat.held.feet.y) : liftStill.rect.y + liftStill.rect.h;
      assert.ok(lowest <= groundBottom + 3, `${who} reduced-motion low grab keeps feet on floor (${lowest} vs ${groundBottom})`);
      await g.page.mouse.move(pt[0] + 120, Math.max(280, pt[1] - 120), { steps: 6 });
      await g.run(64);
      const clip = SCOOPED.has(who) ? 'held-scoop' : 'held-up';
      const state = await g.page.evaluate(([cid, name]) => {
        const R = window.__xxRoom(), c = R.all.find(q => q.id === cid) ?? R.guests[0];
        const parts = R.held.key().split(',');
        return {
          heldId: R.held.cat?.id ?? null,
          clip: parts[1],
          frame: Number(parts[2]),
          angle: Number(parts[6]),
          lastFrame: c.W.clips[name].frames.at(-1),
        };
      }, [id, clip]);
      const pix = await sampleCatFrame(g.page, id);
      assert.equal(state.heldId, id);
      assert.equal(state.clip, clip);
      assert.equal(state.frame, state.lastFrame, `${who} reduced-motion uses the last frame of ${clip}`);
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
