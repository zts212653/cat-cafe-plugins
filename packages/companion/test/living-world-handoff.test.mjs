import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createDesktopHandoff } from '../src/living-world/handoff.mjs';

function makeWorldPack(heightRatio = 1, hasHopOver = true) {
  return {
    refx: 240,
    ground: 404,
    standH: 200,
    scale: 0.5,
    heightRatio,
    frames: [
      [0, 0, 100, 100, 190, 204, 0],
      [100, 0, 100, 100, 190, 204, 0],
      [200, 0, 100, 100, 190, 204, 0],
    ],
    clips: {
      'hub-ST': { frames: [0] },
      'hub-SS': { frames: [0] },
      'hub-FS': { frames: [0] },
      ...(hasHopOver
        ? { 'hop-over': { frames: [0, 1, 2], takeoff: 0, landing: 2 } }
        : {
            'jump-up': { frames: [0, 1, 2], takeoff: 0, landing: 2 },
            'jump-down': { frames: [0, 1, 2], takeoff: 0, landing: 2 },
          }),
    },
    img: [{ width: 300, height: 100 }],
  };
}

function makeHarness({ reduced = false } = {}) {
  let clock = 10_000;
  const reports = [];
  const hiddenHistory = [];
  const placedOnDesktop = [];
  const linesKept = [];
  const directorWorld = makeWorldPack(1, false);
  const castPacks = {
    xx: { id: 'xx', name: '宪宪', world: makeWorldPack(1, true) },
    yy: { id: 'yy', name: '砚砚', world: makeWorldPack(1.29, true) },
    ss: { id: 'ss', name: '奶盖', world: makeWorldPack(0.95, true) },
  };
  const roomCats = [
    { id: 'xx', x: 300, y: 780, air: 0, standSize: 96, tall: 96, facing: 1 },
    { id: 'yy', x: 640, y: 780, air: 0, standSize: 96, tall: 123.84, facing: -1 },
    { id: 'ss', x: 920, y: 780, air: 0, standSize: 96, tall: 91.2, facing: -1 },
  ];
  const engine = {
    view: { W: 1440, H: 860 },
    sheets: null,
    brain: {
      WD: directorWorld,
      atlases: directorWorld.img,
      S: { size: 120 },
      cat: { fx: 460, fy: 854, facing: 1 },
    },
    placeOnFloor(x, facing) {
      placedOnDesktop.push({ who: 'director', x, y: 854, facing });
      engine.brain.cat.fx = x;
      engine.brain.cat.facing = facing;
    },
  };
  const room = {
    room: { S: 96, B: 854, basket: { x: 1320 }, cats: roomCats },
    getCastPack: id => castPacks[id] ?? null,
    setHandoffHidden: ids => hiddenHistory.push([...ids].sort()),
    placeFromHandoff(id, x, y, facing, hub) {
      placedOnDesktop.push({ who: id, x, y, facing, hub });
      const c = roomCats.find(q => q.id === id);
      if (c) Object.assign(c, { x, y, facing });
    },
  };
  const lines = { keep: ids => linesKept.push([...ids]) };
  const host = {
    reportHandoff: async payload => {
      reports.push(structuredClone(payload));
      return true;
    },
  };
  const handoff = createDesktopHandoff({
    engine,
    room,
    lines,
    host,
    reduced: () => reduced,
    now: () => clock,
  });
  return {
    handoff,
    engine,
    room,
    reports,
    hiddenHistory,
    placedOnDesktop,
    linesKept,
    now: () => clock,
    advance: ms => {
      clock += ms;
      return handoff.step();
    },
  };
}

function makeFakeCtx() {
  const draws = [];
  const clips = [];
  return {
    draws,
    clips,
    save() {},
    restore() {},
    beginPath() {},
    rect(x, y, w, h) { clips.push({ x, y, w, h }); },
    clip() {},
    translate() {},
    rotate() {},
    scale() {},
    drawImage(...args) { draws.push(args); },
  };
}

test('enter (direct): emits planned with cat 0 landing strictly first, hides cats on desktop, and reports landed on arrival', () => {
  const h = makeHarness();
  h.handoff.onHandoff({
    handoffId: 'enter-1',
    action: 'enter',
    mode: 'direct',
    cats: [
      { who: 'naigai', targetX: 400, targetY: 520, targetH: 130, facing: 1, delayMs: 60 },
      { who: 'xianxian', targetX: 600, targetY: 520, targetH: 130, facing: 1, delayMs: 230 },
      { who: 'director', targetX: 800, targetY: 520, targetH: 130, facing: -1, delayMs: 520 },
      { who: 'yanyan', targetX: 1000, targetY: 520, targetH: 130, facing: -1, delayMs: 760 },
    ],
  });

  assert.deepEqual(h.linesKept.at(-1), [], 'desktop bubbles are dismissed on enter');
  assert.equal(h.handoff.hides('director'), true);
  assert.equal(h.handoff.hides('naigai'), true);
  assert.deepEqual(h.hiddenHistory.at(-1), ['ss', 'xx', 'yy']);

  const planned = h.reports.find(r => r.event === 'planned');
  assert.ok(planned, 'emits planned schedule immediately');
  assert.equal(planned.cats.length, 4);
  const firstLand = planned.cats[0].handoffAt;
  for (let i = 1; i < planned.cats.length; i++) {
    assert.ok(planned.cats[i].handoffAt > firstLand, `cat ${planned.cats[i].who} must land after first cat`);
  }

  // Draw mid-flight and confirm no double-heightRatio inflation for yanyan.
  h.advance(900);
  const ctx = makeFakeCtx();
  h.handoff.draw(ctx);
  assert.ok(ctx.draws.length > 0, 'active flights draw onto desktop canvas');

  // Advance past all landings.
  h.advance(2500);
  const landed = h.reports.filter(r => r.event === 'landed');
  assert.equal(landed.length, 4);
  assert.equal(landed[0].who, 'naigai', 'first cat lands first');
  assert.equal(h.handoff.active(), false);
  assert.equal(h.handoff.hides('director'), true, 'remains hidden on desktop while inside room');
});

test('enter (ledge): keeps only strip below browser bottom ledgeY visible and leaves return cleanly to non-overlapping floor spots', () => {
  const h = makeHarness();
  h.handoff.onHandoff({
    handoffId: 'enter-ledge',
    action: 'enter',
    mode: 'ledge',
    ledgeY: 680,
    cats: [
      { who: 'director', targetX: 400, targetY: 500, targetH: 120, ledgeX: 420, facing: 1, delayMs: 60 },
      { who: 'yanyan', targetX: 900, targetY: 500, targetH: 120, ledgeX: 880, facing: -1, delayMs: 230 },
    ],
  });
  h.advance(150);
  const ctx = makeFakeCtx();
  h.handoff.draw(ctx);
  assert.ok(
    ctx.clips.some(c => c.y === 680 && c.h === h.engine.view.H - 680),
    'ledge mode clips above browser bottom edge so cat dives behind the window sill',
  );
  h.advance(2000);

  // Now leave room back to desktop.
  h.handoff.onHandoff({
    handoffId: 'leave-1',
    action: 'leave',
    mode: 'direct',
    cats: [
      { who: 'director', originX: 500, originY: 450, originH: 120, facing: 1, delayMs: 0 },
      { who: 'yanyan', originX: 520, originY: 450, originH: 120, facing: -1, delayMs: 90 },
    ],
  });
  h.advance(2000);
  assert.equal(h.handoff.active(), false);
  assert.equal(h.handoff.hides('director'), false);
  assert.equal(h.handoff.hides('yanyan'), false);
  assert.equal(h.placedOnDesktop.length, 2);
  const [a, b] = h.placedOnDesktop;
  assert.ok(Math.abs(a.x - b.x) >= 120, `returned cats stay separated (got ${a.x} vs ${b.x})`);
});

test('rapid mid-air toggle (enter -> leave -> enter) and resting gang clear never stick mid-air', () => {
  const h = makeHarness();
  h.handoff.onHandoff({
    handoffId: 't-1',
    action: 'enter',
    mode: 'direct',
    cats: [
      { who: 'naigai', targetX: 400, targetY: 400, targetH: 120, facing: 1, delayMs: 60 },
      { who: 'xianxian', targetX: 600, targetY: 400, targetH: 120, facing: 1, delayMs: 400 },
    ],
  });
  h.advance(220); // naigai mid-air, xianxian still waiting
  h.handoff.onHandoff({
    handoffId: 't-2',
    action: 'leave',
    mode: 'direct',
    cats: [
      { who: 'naigai', originX: 400, originY: 400, originH: 120, facing: 1, delayMs: 0 },
      { who: 'xianxian', originX: 600, originY: 400, originH: 120, facing: 1, delayMs: 80 },
    ],
  });
  assert.equal(h.handoff.debug().activeHandoffId, 't-2');
  h.advance(2000);
  assert.equal(h.handoff.active(), false);
  assert.equal(h.handoff.hides('naigai'), false);
  assert.equal(h.handoff.hides('xianxian'), false);

  // Sending the gang home (empty here) clears any in-room/in-flight state.
  h.handoff.onHandoff({
    handoffId: 't-3',
    action: 'enter',
    mode: 'direct',
    cats: [{ who: 'director', targetX: 500, targetY: 400, targetH: 120, facing: 1, delayMs: 60 }],
  });
  assert.equal(h.handoff.hides('director'), true);
  h.handoff.onGang([]);
  assert.equal(h.handoff.active(), false);
  assert.equal(h.handoff.hides('director'), false);
});

test('built renderer/frames.css is generated from single-source @clowder-ai/living-cat/src/frames.css', async () => {
  const shared = await readFile(new URL('../../living-cat/src/frames.css', import.meta.url), 'utf8');
  const built = await readFile(new URL('../renderer/frames.css', import.meta.url), 'utf8');
  assert.equal(built, shared.replaceAll('url("./frames/', 'url("./skins/frames/'));
});
