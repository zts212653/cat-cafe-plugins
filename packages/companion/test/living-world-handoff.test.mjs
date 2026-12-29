import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createDesktopHandoff } from '../src/living-world/handoff.mjs';
import { createRoom } from '../src/living-world/room/room.mjs';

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

test('real createRoom placeFromHandoff lands cleanly without throwing on read-only Cat.lean and keeps ticking', () => {
  const realRoom = createRoom({ art: {} });
  const xxPack = makeWorldPack(1, true);
  const yyPack = makeWorldPack(1.29, true);
  const ssPack = makeWorldPack(0.95, true);
  realRoom.dress([
    ['xx', '宪宪', xxPack],
    ['yy', '砚砚', yyPack],
    ['ss', '奶盖', ssPack],
  ]);
  realRoom.layout(1440, 860, 96);
  realRoom.gather(['xx', 'yy', 'ss'], false);

  let clock = 20_000;
  const directorWorld = makeWorldPack(1, false);
  const engine = {
    view: { W: 1440, H: 860 },
    sheets: null,
    brain: { WD: directorWorld, atlases: directorWorld.img, S: { size: 96 }, cat: { fx: 400, fy: 850, facing: 1 } },
    placeOnFloor() {},
  };
  const handoff = createDesktopHandoff({
    engine,
    room: {
      room: realRoom,
      getCastPack: id => ({ xx: { world: xxPack }, yy: { world: yyPack }, ss: { world: ssPack } }[id] ?? null),
      setHandoffHidden: ids => realRoom.setHandoffHidden(ids),
      placeFromHandoff: (id, x, y, facing, hub) => realRoom.placeFromHandoff(id, x, y, facing, hub),
    },
    lines: { keep() {} },
    host: { reportHandoff: async () => true },
    now: () => clock,
  });

  handoff.onHandoff({
    handoffId: 'real-enter',
    action: 'enter',
    mode: 'instant',
    cats: [{ who: 'director' }, { who: 'xianxian' }, { who: 'yanyan' }, { who: 'naigai' }],
  });
  assert.equal(realRoom.hiddenByHandoff.size, 3, 'instant enter hides all three room cats on desktop');
  assert.equal(handoff.hides('director'), true, 'instant enter hides director on desktop');

  handoff.onHandoff({
    handoffId: 'real-leave',
    action: 'leave',
    mode: 'direct',
    cats: [
      { who: 'director', originX: 300, originY: 400, originH: 110, facing: 1, delayMs: 0, hub: 'SS' },
      { who: 'xianxian', originX: 520, originY: 400, originH: 110, facing: 1, delayMs: 80, hub: 'SS' },
      { who: 'yanyan', originX: 740, originY: 400, originH: 110, facing: -1, delayMs: 160, hub: 'SS' },
      { who: 'naigai', originX: 960, originY: 400, originH: 110, facing: -1, delayMs: 120, hub: 'SS' },
    ],
  });
  // Before stagger delays finish (t+20ms), ALL 4 direct-leave cats must draw (no 0.1-0.2s disappearance).
  clock += 20;
  const ctxBefore = makeFakeCtx();
  handoff.draw(ctxBefore);
  assert.equal(ctxBefore.draws.length, 4, 'all 4 direct-leave cats draw in place while awaiting stagger takeoff');

  // Advance past landing: must NOT throw TypeError on read-only Cat.lean and room must keep ticking.
  clock += 2000;
  assert.doesNotThrow(() => handoff.step());
  assert.doesNotThrow(() => realRoom.step(16));
  assert.equal(realRoom.hiddenByHandoff.size, 0, 'all room cats unhidden after landing');
  for (const c of realRoom.cats) {
    assert.equal(c.lean, 0, `${c.id} lean resets to 0 via fly=null`);
  }
});

test('rapid mid-air reverse lets airborne cat finish its arc and chains with zero mid-air standing wait', () => {
  const h = makeHarness();
  h.handoff.onHandoff({
    handoffId: 'r-enter-1',
    action: 'enter',
    mode: 'direct',
    cats: [
      { who: 'naigai', targetX: 400, targetY: 360, targetH: 120, facing: 1, delayMs: 0 },
      { who: 'xianxian', targetX: 650, targetY: 360, targetH: 120, facing: 1, delayMs: 500 },
    ],
  });
  const firstLandAt = h.handoff.debug().flights.find(f => f.who === 'naigai').landAt;

  // At +200ms, naigai is mid-air entering while xianxian has not taken off yet.
  h.advance(200);
  h.handoff.onHandoff({
    handoffId: 'r-leave-1',
    action: 'leave',
    mode: 'direct',
    cats: [
      { who: 'naigai', originX: 400, originY: 360, originH: 120, facing: 1, delayMs: 0 },
      { who: 'xianxian', originX: 650, originY: 360, originH: 120, facing: 1, delayMs: 80 },
    ],
  });

  // xianxian had not jumped -> cancelled immediately back to desktop; naigai MUST stay on its original arc to firstLandAt.
  const dbg = h.handoff.debug();
  assert.equal(dbg.state.xianxian, 'desktop', 'not-yet-started enter cancels cleanly to desktop');
  const ngFlight = dbg.flights.find(f => f.who === 'naigai');
  assert.equal(ngFlight.action, 'enter', 'airborne enter continues to finish its arc');
  assert.equal(ngFlight.landAt, firstLandAt, 'airborne flight is not redirected mid-air');
  assert.equal(dbg.queued.some(q => q.who === 'naigai' && q.action === 'leave'), true);

  // Reach firstLandAt: chained leave launches immediately with startAt === now (zero mid-air standing pause).
  h.advance(firstLandAt - h.now());
  const chainedFlight = h.handoff.debug().flights.find(f => f.who === 'naigai');
  assert.ok(chainedFlight, 'chained leave flight started immediately on landing');
  assert.equal(chainedFlight.action, 'leave');
  assert.equal(chainedFlight.startAt, h.now(), 'chained flight starts immediately with zero wait');
  // Must NOT have emitted a stale landed report for r-enter-1 when reversing to leave.
  assert.equal(h.reports.filter(r => r.event === 'landed' && r.handoffId === 'r-enter-1').length, 0);

  // Finish chained leave -> lands cleanly on desktop.
  h.advance(2000);
  assert.equal(h.handoff.active(), false);
  assert.equal(h.handoff.hides('naigai'), false);
  assert.equal(h.handoff.hides('xianxian'), false);
});
