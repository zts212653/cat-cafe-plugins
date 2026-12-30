import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Cat,
  CUT,
  HELD_CLIPS,
  createAtlasPool,
  createHold,
  createSheetCache,
  frameBottomRel,
  holdKey,
  pickJumpClip,
} from '../src/index.mjs';

function makePack({ withHopOver = true, skipFrames } = {}) {
  // 0: core-base (hubs + props), 1: walk, 2: hop/jump, 3: idle-rare, 4: walk-alt
  const frames = [
    [0, 0, 100, 100, 190, 304, 0], // 0: hub-SS
    [100, 0, 100, 100, 190, 304, 0], // 1: hub-ST
    [200, 0, 100, 100, 190, 304, 0], // 2: hub-LOAF
    [300, 0, 100, 100, 190, 304, 0], // 3: hub-NAP
    [0, 0, 100, 100, 190, 304, 1], // 4: walk-start 0
    [100, 0, 100, 100, 190, 304, 1], // 5: walk-start 1
    [200, 0, 100, 100, 190, 304, 1], // 6: walk 0
    [300, 0, 100, 100, 190, 304, 1], // 7: walk 1
    [400, 0, 100, 100, 190, 304, 1], // 8: walk-stop 0
    [500, 0, 100, 100, 190, 304, 1], // 9: ss-to-ws 0
    [600, 0, 100, 100, 190, 304, 1], // 10: ss-to-ws 1
    [700, 0, 100, 100, 190, 304, 1], // 11: ws-turn 0
    [800, 0, 100, 100, 190, 304, 1], // 12: ws-turn 1
    // Jump clip frames (indices 13..19 on atlas 2)
    [0, 0, 100, 100, 190, 304, 2], // 13 (clip idx 0)
    [100, 0, 100, 100, 190, 304, 2], // 14 (clip idx 1: crouch)
    [200, 0, 100, 100, 190, 304, 2], // 15 (clip idx 2: takeoff)
    [300, 0, 100, 100, 190, 304, 2], // 16 (clip idx 3: air)
    [400, 0, 100, 100, 190, 304, 2], // 17 (clip idx 4: landing 0)
    [500, 0, 100, 100, 190, 304, 2], // 18 (clip idx 5: landing 1 - skippable)
    [600, 0, 100, 100, 190, 304, 2], // 19 (clip idx 6: recover)
    // Rare idle (indices 20..22 on atlas 3)
    [0, 0, 100, 100, 190, 304, 3], // 20
    [100, 0, 100, 100, 190, 304, 3], // 21
    [200, 0, 100, 100, 190, 304, 3], // 22
    // Non-core walk alt (index 23..24 on atlas 4)
    [0, 0, 100, 100, 190, 304, 4], // 23
    [100, 0, 100, 100, 190, 304, 4], // 24
  ];
  const jumpClip = {
    frames: [13, 14, 15, 16, 17, 18, 19],
    fps: 16,
    speed: 1,
    takeoff: 2,
    landing: 4,
    ...(skipFrames ? { skipFrames } : {}),
  };
  const clips = {
    'hub-SS': { frames: [0] },
    'hub-ST': { frames: [1] },
    'hub-LOAF': { frames: [2] },
    'hub-NAP': { frames: [3] },
    'walk-start': { frames: [4, 5], dx: [0, 30], mouth: [[220, 340, 0]] },
    walk: { frames: [6, 7], dx: [40, 40], stops: { 1: 'walk-stop' }, enterFromStart: 0, walkSpeed: 0.3 },
    'walk-stop': { frames: [8], dx: [20] },
    'ss-to-ws': { frames: [9, 10], fps: 16 },
    'ws-to-ss': { frames: [10, 9], fps: 16 },
    'ws-turn': { frames: [11, 12], fps: 16 },
    SS_IDLE_V1: { frames: [20, 21, 22], kind: 'idle', hub: 'SS', exits: [0], fps: 16, weight: 1 },
    'walk-alt': { frames: [23, 24], alt: 0, dx: [0, 40], fps: 16 },
    ...(withHopOver ? { 'hop-over': jumpClip } : { 'jump-up': jumpClip, 'jump-down': { ...jumpClip } }),
  };
  return {
    scale: 0.5,
    standH: 328,
    refx: 240,
    ground: 404,
    atlases: ['core-base.webp', 'walk.webp', 'jump.webp', 'idle.webp', 'alt.webp'],
    frames,
    clips,
    props: { ball: { tile: [0, 0, 20, 20, 0] } },
  };
}

function fakeBitmap(w, h) {
  return { width: w, height: h, closed: false, close() { this.closed = true; } };
}

test('core sheets load for ready(); non-core clips stay unloaded until requested and evict cleanly via close()', async () => {
  let clock = 0;
  const loadedUrls = [];
  const bitmaps = new Map();
  const data = makePack();
  const pool = createAtlasPool({ maxBytes: 256 * 256 * 4 * 2, idleMs: 1000, now: () => clock });
  const sheets = createSheetCache({
    data,
    atlasUrls: data.atlases.map(n => `./${n}`),
    pool,
    loadImage: async (url) => {
      loadedUrls.push(url);
      const bm = fakeBitmap(256, 256); // 256 KB each
      bitmaps.set(url, bm);
      return bm;
    },
  });

  assert.equal(sheets.ready(), false);
  await sheets.preloadCore();
  assert.equal(sheets.ready(), true);
  assert.deepEqual(loadedUrls.sort(), ['./core-base.webp', './walk.webp']);
  assert.equal(sheets.hasClip('SS_IDLE_V1'), false);
  assert.equal(sheets.hasClip('hop-over'), false);

  // Load two non-core clips so pool exceeds maxBytes (4 * 256KB > 2 * 256KB)
  clock = 100;
  await sheets.needClip('SS_IDLE_V1');
  assert.equal(sheets.hasClip('SS_IDLE_V1'), true);
  clock = 200;
  await sheets.needClip('hop-over');
  assert.equal(sheets.hasClip('hop-over'), true);

  // Still fresh (< idleMs), nothing evicted yet
  assert.equal(pool.sweep(), 0);
  // Advance past idleMs: oldest idle non-core (idle.webp & jump.webp) evict and call close(); core stays
  clock = 2000;
  const evicted = pool.sweep();
  assert.equal(evicted, 2);
  assert.equal(bitmaps.get('./idle.webp').closed, true);
  assert.equal(bitmaps.get('./jump.webp').closed, true);
  assert.equal(bitmaps.get('./core-base.webp').closed, false);
  assert.equal(bitmaps.get('./walk.webp').closed, false);
  assert.equal(sheets.ready(), true);

  // dispose() closes remaining core sheets too (for leaving the web living room)
  sheets.dispose();
  assert.equal(bitmaps.get('./core-base.webp').closed, true);
  assert.equal(bitmaps.get('./walk.webp').closed, true);
});

test('Cat waits in current frame until jump clip finishes loading, never drawing blank, and respects data-driven skipFrames', async () => {
  const data = makePack({ skipFrames: [5] });
  const resolvers = new Map();
  const sheets = createSheetCache({
    data,
    atlasUrls: data.atlases.map(n => `./${n}`),
    loadImage: (url) => new Promise((resolve) => {
      resolvers.set(url, () => resolve(fakeBitmap(128, 128)));
    }),
  });
  const preloadP = sheets.preloadCore();
  resolvers.get('./core-base.webp')();
  resolvers.get('./walk.webp')();
  await preloadP;

  const W = { ...data, sheets, img: sheets.atlases };
  const room = { S: 100, kept: () => false };
  const cat = new Cat('xx', '宪宪', W, room);
  cat.x = 100;
  cat.y = 400;
  cat.hub = 'ST';
  cat.show('hub-ST', 0);

  // Draw initial frame so _lastDrawnFrame latches
  const draws = [];
  const fakeCtx = {
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {},
    drawImage(img, ax, ay, w, h, dx, dy, dw, dh) { draws.push({ img, ax, dx, dy }); },
  };
  cat.draw(fakeCtx);
  assert.equal(draws.length, 1);

  const seenFrames = [];
  cat.life = (function* () {
    yield* cat.hop(240, 400, 60, () => {});
    while (true) yield 100;
  })();

  // Advance several ticks while jump.webp has NOT resolved yet: cat must stay on hub-ST and NOT fly yet
  for (let t = 0; t < 5; t++) {
    cat.update(32);
    cat.draw(fakeCtx);
  }
  assert.equal(cat.clip, 'hub-ST');
  assert.equal(cat.fly, undefined);
  assert.equal(draws.length, 6, 'never drew blank while waiting for jump clip');

  // Now resolve jump.webp and step through the entire hop
  resolvers.get('./jump.webp')();
  await Promise.resolve();
  await Promise.resolve();
  for (let t = 0; t < 80; t++) {
    cat.update(30);
    if (cat.clip === 'hop-over') seenFrames.push(cat.i);
  }
  assert.equal(cat.x, 240);
  assert.ok(seenFrames.includes(4), 'landing frame 4 played');
  assert.ok(!seenFrames.includes(5), 'skipFrames [5] was skipped from data');
  assert.ok(seenFrames.includes(6), 'recovery frame 6 played');
});

test('pickJumpClip adapts to director jump-up/jump-down without hardcoding cat IDs', async () => {
  const drPack = makePack({ withHopOver: false });
  assert.equal(pickJumpClip(drPack.clips, true), 'jump-up');
  assert.equal(pickJumpClip(drPack.clips, false), 'jump-down');

  const xxPack = makePack({ withHopOver: true });
  assert.equal(pickJumpClip(xxPack.clips, true), 'hop-over');
  assert.equal(pickJumpClip(xxPack.clips, false), 'hop-over');

  // Run a Cat hop() using the director pack (no hop-over)
  const sheets = createSheetCache({
    data: drPack,
    atlasUrls: drPack.atlases.map(n => `./${n}`),
    loadImage: async () => fakeBitmap(128, 128),
  });
  await sheets.preloadCore();
  await sheets.needClip('jump-up');

  const cat = new Cat('any-id', '小导演', { ...drPack, sheets, img: sheets.atlases }, { S: 100, kept: () => false });
  cat.x = 100;
  cat.y = 400;
  cat.hub = 'ST';
  cat.show('hub-ST', 0);
  const usedClips = new Set();
  cat.life = (function* () {
    yield* cat.hop(200, 300, 80); // jumping UP -> jump-up
    while (true) yield 100;
  })();
  for (let t = 0; t < 80; t++) {
    cat.update(30);
    usedClips.add(cat.clip);
  }
  assert.ok(usedClips.has('jump-up'));
  assert.equal(cat.x, 200);
  assert.equal(cat.y, 300);
});

test('waiting for a non-core clip can still be interrupted cleanly via CUT', async () => {
  const data = makePack();
  const sheets = createSheetCache({
    data,
    atlasUrls: data.atlases.map(n => `./${n}`),
    loadImage: (url) => (url.includes('idle') ? new Promise(() => {}) : Promise.resolve(fakeBitmap(64, 64))),
  });
  await sheets.preloadCore();
  const cat = new Cat('xx', '宪宪', { ...data, sheets, img: sheets.atlases }, { S: 100, kept: () => false });
  let caught = null;
  cat.life = (function* () {
    try {
      yield* cat.idle('SS_IDLE_V1');
    } catch (e) {
      caught = e;
    }
    while (true) yield 100;
  })();
  cat.update(32);
  assert.equal(caught, null);
  cat.want({ kind: 'urgent' }, true);
  cat.update(32);
  assert.equal(caught, CUT);
});

test('hop takeoff callback does not fire if interrupted via CUT while waiting for jump sheet', async () => {
  const data = makePack();
  const resolvers = new Map();
  const sheets = createSheetCache({
    data,
    atlasUrls: data.atlases.map(n => `./${n}`),
    loadImage: url => {
      if (url.includes('jump')) {
        return new Promise(resolve => {
          resolvers.set(url, () => resolve(fakeBitmap(128, 128)));
        });
      }
      return Promise.resolve(fakeBitmap(128, 128));
    },
  });
  await sheets.preloadCore();

  const cat = new Cat('xx', '宪宪', { ...data, sheets, img: sheets.atlases }, { S: 100, kept: () => false });
  cat.x = 100;
  cat.y = 300;
  cat.hub = 'ST';
  cat.show('hub-ST', 0);

  let tookOff = 0;
  let landed = 0;
  let caught = null;
  cat.life = (function* () {
    try {
      yield* cat.hop(200, 500, 80, () => { landed++; }, () => { tookOff++; });
    } catch (e) {
      caught = e;
    }
    while (true) yield 100;
  })();

  cat.update(32);
  assert.equal(tookOff, 0, 'has not taken off while jump sheet is loading');
  cat.want({ kind: 'stay' });
  cat.update(32);
  assert.equal(caught, CUT, 'interrupted cleanly while waiting');
  assert.equal(tookOff, 0, 'takeoff callback never ran on interrupted wait');
  assert.equal(landed, 0, 'landed callback never ran on interrupted wait');
  assert.equal(cat.y, 300, 'stayed at perch height');

  // Now resolve jump.webp and verify takeoff fires right when airborne starts
  resolvers.get('./jump.webp')();
  await Promise.resolve();
  await Promise.resolve();
  cat.next = null;
  let takeoffSawFly = null;
  cat.life = (function* () {
    yield* cat.hop(200, 500, 80, () => { landed++; }, () => { tookOff++; takeoffSawFly = Boolean(cat.fly); });
    while (true) yield 100;
  })();
  for (let i = 0; i < 80; i++) cat.update(30);
  assert.equal(tookOff, 1, 'takeoff fired once upon leaving perch');
  assert.equal(takeoffSawFly, false, 'takeoff fired immediately before entering airborne fly');
  assert.equal(landed, 1, 'landed fired once');
  assert.equal(cat.y, 500, 'landed on floor');
});

test('per-cat frame specs and tail SVGs match all four cats', async () => {
  const {
    CAT_FRAME_SPECS,
    buildFrameTailSvg,
    frameTailInsetPx,
  } = await import('../src/index.mjs');
  for (const id of ['director', 'xianxian', 'yanyan', 'naigai']) {
    const spec = CAT_FRAME_SPECS[id];
    assert.ok(spec, `missing frame spec for ${id}`);
    const svg = buildFrameTailSvg(id);
    assert.match(svg, /^<svg\b/);
    assert.ok(svg.includes(spec.ink), `tail svg for ${id} includes its stroke color`);
    const inset = frameTailInsetPx(id);
    assert.ok(inset < -10 && inset > -20, `tail inset for ${id} within expected range: ${inset}`);
  }
  assert.equal(CAT_FRAME_SPECS.naigai.over, 17);
});

test('handoff carpet landings keep all four cats at least 185 room px apart and avoid stacking', async () => {
  const {
    HANDOFF_MIN_SPACING,
    normalizeEnterSchedule,
    orderEnterBodies,
    pickCarpetLandings,
    projectBrowserToBody,
    sampleHandoffArc,
  } = await import('../src/index.mjs');

  // Ordering: last speaker first, yanyan always last.
  assert.deepEqual(
    orderEnterBodies(['director', 'xianxian', 'yanyan', 'naigai'], 'naigai'),
    ['naigai', 'director', 'xianxian', 'yanyan'],
  );
  assert.deepEqual(
    orderEnterBodies(['director', 'xianxian', 'yanyan', 'naigai'], 'yanyan'),
    ['yanyan', 'director', 'xianxian', 'naigai'],
  );

  // Even when all 4 cats prefer the exact same x coordinate, landings stay >= 185 room px apart.
  const landings = pickCarpetLandings({
    orderedCats: [
      { bodyId: 'xianxian', preferredX: 760, originX: 760 },
      { bodyId: 'naigai', preferredX: 760, originX: 760 },
      { bodyId: 'director', preferredX: 760, originX: 760 },
      { bodyId: 'yanyan', preferredX: 760, originX: 760 },
    ],
    visibleMinX: 160,
    visibleMaxX: 1360,
    items: [{ x: 760, w: 180 }],
  });
  const xs = [...landings.values()].sort((a, b) => a - b);
  assert.equal(xs.length, 4);
  for (let i = 1; i < xs.length; i++) {
    assert.ok(
      xs[i] - xs[i - 1] >= HANDOFF_MIN_SPACING,
      `expected landing separation >= ${HANDOFF_MIN_SPACING}, got ${JSON.stringify(xs)}`,
    );
  }

  // Schedule normalization guarantees the 0th cat lands strictly first even if it took longer to rise.
  const norm = normalizeEnterSchedule([
    { who: 'xianxian', startAt: 220, landAt: 760 },
    { who: 'naigai', startAt: 230, landAt: 620 },
    { who: 'director', startAt: 520, landAt: 940 },
    { who: 'yanyan', startAt: 760, landAt: 1180 },
  ]);
  for (let i = 1; i < norm.length; i++) {
    assert.ok(norm[i].landAt >= norm[i - 1].landAt + 80, `cat ${i} must land after cat ${i - 1}`);
  }

  // Coordinate projection matches exact zoom formula z = browserDpr / displayScaleFactor.
  const direct = projectBrowserToBody({
    click: { screenX: 430, screenY: 320, clientX: 200, clientY: 160 },
    browserDpr: 2.5,
    displayScaleFactor: 2,
    displayBounds: { x: 0, y: 0, width: 1512, height: 982 },
    bodyBounds: { x: 0, y: 38, width: 1512, height: 944 },
    viewportRect: { left: 0, top: 0, width: 1000, height: 640 },
    points: [{ id: 'xianxian', clientX: 400, clientY: 480, clientH: 100 }],
  });
  assert.equal(direct.mode, 'direct');
  assert.equal(direct.z, 1.25);
  // contentLeftDIP = 430 - 200*1.25 = 180; bodyX = 180 + 400*1.25 - 0 = 680
  assert.equal(direct.points[0].bodyX, 680);
  // contentTopDIP = 320 - 160*1.25 = 120; bodyY = 120 + 480*1.25 - 38 = 682
  assert.equal(direct.points[0].bodyY, 682);
  assert.equal(direct.points[0].bodyH, 125);

  // Uncalibrated navigation (no click) falls back cleanly to Scheme B (ledge) with chrome height accounted for.
  const ledge = projectBrowserToBody({
    click: null,
    browserDpr: 2,
    displayScaleFactor: 2,
    displayBounds: { x: 0, y: 0, width: 1512, height: 982 },
    bodyBounds: { x: 0, y: 38, width: 1512, height: 944 },
    viewportRect: {
      left: 0,
      top: 0,
      width: 1000,
      height: 640,
      screenLeft: 180,
      screenTop: 32,
      outerHeight: 728,
      innerHeight: 640,
    },
    points: [{ id: 'xianxian', clientX: 400, clientY: 480, clientH: 100 }],
  });
  assert.equal(ledge.mode, 'ledge');
  assert.equal(ledge.ledgeY, 722); // 32 + 88 chrome + 640 - 38

  // Extreme zoom skips animation cleanly (instant).
  const extreme = projectBrowserToBody({
    click: { screenX: 400, screenY: 300, clientX: 100, clientY: 100 },
    browserDpr: 6,
    displayScaleFactor: 2,
    displayBounds: { x: 0, y: 0, width: 1512, height: 982 },
    bodyBounds: { x: 0, y: 38, width: 1512, height: 944 },
    viewportRect: { left: 0, top: 0, width: 1000, height: 640 },
    points: [{ id: 'xianxian', clientX: 400, clientY: 480, clientH: 100 }],
  });
  assert.equal(extreme.mode, 'instant');
  assert.equal(extreme.reason, 'extreme_zoom');

  // Browser window on a secondary display skips cross-display leaping (instant).
  const otherDisplay = projectBrowserToBody({
    click: { screenX: 2000, screenY: 320, clientX: 200, clientY: 160 },
    browserDpr: 2,
    displayScaleFactor: 2,
    displayBounds: { x: 0, y: 0, width: 1512, height: 982 },
    bodyBounds: { x: 0, y: 38, width: 1512, height: 944 },
    viewportRect: { left: 0, top: 0, width: 1000, height: 640 },
    points: [{ id: 'xianxian', clientX: 400, clientY: 480, clientH: 100 }],
  });
  assert.equal(otherDisplay.mode, 'instant');

  // Arc sampling interpolates smoothly from start to target height and peaks at u=0.5.
  const mid = sampleHandoffArc({ x: 200, y: 900, h: 90 }, { x: 600, y: 650, h: 130 }, 0.5, 100);
  assert.equal(mid.x, 400);
  assert.equal(mid.y, 775);
  assert.equal(mid.air, 100);
  assert.equal(mid.standHeight, 110);
});

test('createHold plays held-up -> held-still -> held-fuss, guards missing/unloaded clips, and stays still under reduced motion', async () => {
  assert.deepEqual(HELD_CLIPS, ['held-up', 'held-still', 'held-fuss', 'held-scoop', 'held-cradle']);

  function makeHeldPack({ withStill = true, loaded = new Set(['held-up', 'held-still', 'held-fuss']) } = {}) {
    const frames = [];
    const addFrames = (n, atlas) => {
      const start = frames.length;
      for (let i = 0; i < n; i++) frames.push([i * 10, 0, 100, 180, 190, 260, atlas]);
      return Array.from({ length: n }, (_, i) => start + i);
    };
    const up = addFrames(20, 1);
    const still = withStill ? addFrames(30, 2) : null;
    const fuss = addFrames(16, 3);
    const img = [fakeBitmap(64, 64), fakeBitmap(256, 256), fakeBitmap(256, 256), fakeBitmap(256, 256)];
    const clips = {
      'held-up': { frames: up, fps: 22, kind: 'held', pin: 'nape' },
      ...(still ? { 'held-still': { frames: still, fps: 16, kind: 'held', pin: 'nape', exits: [0, 1, 29] } } : {}),
      'held-fuss': { frames: fuss, fps: 16, kind: 'held', pin: 'nape' },
    };
    return {
      scale: 0.5,
      standH: 320,
      refx: 240,
      ground: 404,
      held: { hang: 340, over: 120, head: 70 },
      frames,
      clips,
      img,
      sheets: {
        hasClip: name => loaded.has(name),
        touch: aid => (loaded.has(['', 'held-up', 'held-still', 'held-fuss'][aid]) ? img[aid] : null),
      },
    };
  }

  // 1) Missing held-scoop and held-cradle normalizes to scruff; unloaded held-up stays at frame 0 while still swinging
  const loaded = new Set();
  const pack = makeHeldPack({ loaded });
  const h = createHold(pack, { how: 'hug', tall: 120 });
  assert.equal(h.how, 'scruff');
  assert.equal(h.clip, 'held-up');
  assert.equal(h.ready, false);
  const keyUnloaded = holdKey(h, 200, 300);
  h.step(32, 200);
  h.step(32, 260);
  assert.equal(h.frame, pack.clips['held-up'].frames[0], 'does not skip opening frames before held-up decodes');
  assert.ok(Math.abs(h.angle) > 0.05, 'pendulum still swings smoothly while sheet finishes decoding');

  // Once held-up & held-still & held-fuss load, holdKey changes immediately and clip advances through all 3 stages
  loaded.add('held-up');
  loaded.add('held-still');
  loaded.add('held-fuss');
  assert.equal(h.ready, true);
  assert.notEqual(holdKey(h, 260, 300), keyUnloaded);
  const seenClips = new Set([h.clip]);
  for (let i = 0; i < 600; i++) {
    const x = i > 60 && i < 120 ? 260 + (i % 2 === 0 ? 50 : -50) : 260;
    h.step(32, x);
    seenClips.add(h.clip);
  }
  assert.ok(seenClips.has('held-up') && seenClips.has('held-still') && seenClips.has('held-fuss'), `expected all 3 held stages, saw ${[...seenClips]}`);
  assert.ok(Math.abs(h.angle) <= 0.24 + 1e-6);

  // 2) Director pack without held-still stays calm on held-up's last frame and still fusses without throwing
  const drPack = makeHeldPack({ withStill: false });
  const dr = createHold(drPack, { tall: 120 });
  const drClips = new Set();
  for (let i = 0; i < 450; i++) {
    const x = i > 40 && i < 80 ? 200 + (i % 2 === 0 ? 60 : -60) : 200;
    dr.step(32, x);
    drClips.add(dr.clip);
  }
  assert.ok(drClips.has('held-up') && drClips.has('held-fuss') && !drClips.has('held-still'), `director fallback clips: ${[...drClips]}`);

  // 3) Reduced motion pins to last frame of held-up with zero swing
  const still = createHold(pack, { tall: 120, still: true });
  assert.equal(still.frame, pack.clips['held-up'].frames.at(-1));
  still.step(32, 100);
  still.step(32, 300);
  assert.equal(still.angle, 0);
  assert.equal(still.frame, pack.clips['held-up'].frames.at(-1));

  // 4) Low-grab feet guard: paws never dip below initial feet line on frame 0, then relax down to floor over 400 ms;
  //    holdKey reflects the clamped hand so canvas redraws stay in sync as it relaxes.
  const k = 120 / pack.standH;
  const botRel = frameBottomRel(pack, pack.clips['held-up'].frames[0], k);
  assert.ok(botRel > 0, `expected positive bottom offset, got ${botRel}`);
  const floorHold = createHold(pack, { tall: 120, feet: 500, floor: 500 });
  const lowHandY = 485; // grabbed near his rear/paws -> raw hand + botRel would sink below 500
  assert.equal(floorHold.hand(200, lowHandY).y + botRel, 500, 'frame 0 keeps feet on initial floor line');
  assert.equal(floorHold.hand(200, 250).y, 250, 'once hand rises above floor clearance, cat follows hand directly');
  const keyClampedA = holdKey(floorHold, 200, 485);
  const keyClampedB = holdKey(floorHold, 200, 495);
  assert.equal(keyClampedA, keyClampedB, 'holdKey uses the clamped hand');

  // Elevated shelf (feet=360, floor=500) starts at 360 and relaxes linearly down to 500 over 400 ms
  const shelfHold = createHold(pack, { tall: 120, feet: 360, floor: 500, relaxMs: 400 });
  assert.equal(shelfHold.hand(200, 490).y + botRel, 360);
  const shelfKey0 = holdKey(shelfHold, 200, 490);
  shelfHold.step(200, 200);
  const botMid = frameBottomRel(pack, shelfHold.frame, k);
  assert.ok(Math.abs(shelfHold.hand(200, 490).y + botMid - 430) < 1, 'halfway through relaxMs limit is halfway to floor');
  assert.notEqual(holdKey(shelfHold, 200, 490), shelfKey0, 'holdKey updates as clamped hand relaxes');
  shelfHold.step(250, 200);
  const botEnd = frameBottomRel(pack, shelfHold.frame, k);
  assert.ok(Math.abs(shelfHold.hand(200, 490).y + botEnd - 500) < 1, 'after relaxMs limit reaches floor and never dips past it');
});

test('createHold takes him where he is, scoops him up from under his rump and settles into the cradle', () => {
  const frame = (h, oy) => [0, 0, 200, h, 140, oy, 1];
  // One sitting frame, ten scoop frames whose front paws leave the floor last, four cradle frames whose tail hangs below the hand.
  const pack = {
    scale: 1, refx: 240, ground: 404, standH: 300,
    held: { hang: 340, over: 120, head: 70, nape: [60, -210] },
    frames: [frame(260, 144), ...Array.from({ length: 10 }, (_, i) => frame(270 + i * 6, 144)), ...Array.from({ length: 4 }, () => frame(330, 144))],
    clips: {
      'held-up': { frames: [0], fps: 22 },
      'held-scoop': { frames: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], fps: 20, push: 3, paws: [0, 0, 0, 20, 30, 20, 0, 0, 0, 0] },
      'held-cradle': { frames: [11, 12, 13, 14], fps: 16 },
    },
  };
  const k = 120 / pack.standH;
  const sat = { x: 500, y: 700, facing: -1 };

  // Scruff: the hand starts at his nape where he sits, not under the pointer, and has caught up a third of a second later.
  const scruff = createHold(pack, { how: 'scruff', tall: 120, sat });
  assert.deepEqual(scruff.hand(560, 500), { x: 500 - 60 * k, y: 700 - 210 * k });
  for (let i = 0; i < 20; i++) scruff.step(17, 560);
  assert.deepEqual(scruff.hand(560, 500), { x: 560, y: 500 });

  // Rump: the hand waits under him for the push, then rises; the pointer never yanks him up sitting.
  const hug = createHold(pack, { how: 'hug', tall: 120, feet: 700, floor: 700, sat });
  assert.equal(hug.how, 'hug');
  assert.equal(hug.clip, 'held-scoop');
  assert.deepEqual(hug.hand(560, 500), { x: 500, y: 700 });
  let last = 700;
  const clips = new Set();
  for (let i = 0; i < 90; i++) {
    hug.step(16, 560);
    const { y } = hug.hand(560, 500);
    assert.ok(y <= last + 1e-6 && last - y < 25, `step ${i}: hand jumped from ${last} to ${y}`);
    last = y;
    clips.add(hug.clip);
  }
  assert.deepEqual(hug.hand(560, 500), { x: 560, y: 500 });
  assert.deepEqual([...clips], ['held-scoop', 'held-cradle']);

  // Held low, his rump stops at the floor though his tail hangs past it; let go, he falls from his feet, not from his tail.
  assert.equal(hug.hand(560, 760).y, 700);
  assert.equal(hug.feetY(760), 700);
  assert.ok(frameBottomRel(pack, hug.frame, k) > 0);
});
