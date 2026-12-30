// F336 Phase C: the living body's world, mounted on the body window's full-work-area canvas.
// Seam: `mount(canvas, host, {data, atlasUrls})`. The engine is 小导演 (engine.mjs + brain.mjs, 12-15: the owner 12-08 「直接迁移成
// 我们的猫猫球」; it replaced the 11-16 card engine), run on an engine clock that stops while the window is hidden. Each animation frame steps him, but the canvas is repainted only when what it shows changes; the
// clickable region and the anchor go to the host client, which sends them only when they change. A semantic moment
// (createDirectorWatch) reports the scene at once; a context click on him opens the ordinary companion menu. The owner's 自主活动
// setting arrives as body-preferences and goes to the engine (off: he starts nothing by himself); the scene fields the
// Host stores arrive with body-area and tell the engine whether the box's place is saved (bridge 1.9).
// `room` (12-27): 宪宪, 砚砚 and 奶盖 with their toys on the same canvas (room/mount.mjs). 小导演 walks along the front of the floor, they
// behind him; what lies about is kept in the scene's `pose.room` (the page owns what a field means), so no new scene field is needed.
// 猫猫团伙 (12-28): once the Host has said who is out (body-gang), a click on any of the four opens his card beside him, the basket sends
// all of them home or calls them back, and `lines` shows what they say over their heads (lines.mjs).
import { createAtlasPool, createSheetCache } from '@clowder-ai/living-cat';
import { createDirectorEngine, createDirectorWatch, DEFAULT_STAND_PX } from './engine.mjs';
import { createDesktopHandoff } from './handoff.mjs';
import { createLines } from './lines.mjs';
import { mountRoom } from './room/mount.mjs';

/** Engine time: the page clock with the time the window spent hidden taken out. */
export function createEngineClock(performance) {
  let away = 0;
  let pausedAt = null;
  return {
    now: () => (pausedAt ?? performance.now()) - away,
    pause() { pausedAt ??= performance.now(); },
    resume() { if (pausedAt !== null) { away += performance.now() - pausedAt; pausedAt = null; } },
  };
}

// Kept decoded. A plain image is decoded when it is first drawn, and again whenever the browser has let go of it: once all the
// atlases came to more than the 256 MB it keeps, every change from one to another held him still for 140-300 ms (12-24).
function loadImage(view, url) {
  return new Promise((resolve, reject) => {
    const image = new view.Image();
    image.onload = () => resolve(view.createImageBitmap(image));
    image.onerror = () => reject(new Error(`living world atlas did not load: ${url}`));
    image.src = url;
  });
}

// On-demand per-clip sheet loading across all four cats: only core hubs, basic walk, turns, transitions and props stay resident;
// rare idles, jumps and walk variants load when needed and close() once idle past the shared memory budget.
export function mount(canvas, host, { data, atlasUrls, room: others, lines: linesRoot, window: view = globalThis.window, standPx = DEFAULT_STAND_PX } = {}) {
  const doc = view.document;
  const clock = createEngineClock(view.performance);
  const hitCanvas = doc.createElement?.('canvas');
  if (hitCanvas) { hitCanvas.width = 9; hitCanvas.height = 9; }
  const motionQuery = view.matchMedia?.('(prefers-reduced-motion: reduce)');
  const pool = createAtlasPool({ maxBytes: 180 * 1024 * 1024, idleMs: 15_000, now: clock.now });
  const directorSheets = createSheetCache({
    data,
    atlasUrls,
    loadImage: url => loadImage(view, url),
    pool,
    onLoad: () => schedule(),
    onError: error => view.console?.error?.(error.message),
  });
  const engine = createDirectorEngine({
    data, now: clock.now, standPx, hitContext: hitCanvas?.getContext?.('2d', { willReadFrequently: true }) ?? null,
    reducedMotion: () => motionQuery?.matches === true,
    sheets: directorSheets,
  });
  const context = canvas.getContext('2d');
  const room = others ? mountRoom({
    engine, room: others, pool, loadImage: url => loadImage(view, url), reduced: () => motionQuery?.matches === true,
    onCall: pressed, onRest: out => { void host.rest(out); }, onAgain: who => host.again(who),
    onSave: () => { void host.sceneChanged(); }, onReady: () => schedule(), onError: error => view.console?.error?.(error.message),
  }) : null;
  let handoff = null;
  const lines = room && linesRoot ? createLines({
    doc,
    root: linesRoot,
    bodies: room.bodies,
    where: body => (handoff?.hides(body) ? null : room.where(body)),
    open: () => host.openConversation(),
  }) : null;
  handoff = createDesktopHandoff({
    engine,
    room,
    lines,
    host,
    reduced: () => motionQuery?.matches === true,
    now: () => Date.now(),
    onActivity: () => schedule(),
  });
  let said;
  /** 猫猫团伙: he was pressed: his card, beside him */
  function callCat(who) {
    const r = room.where(who), x = r && Math.max(0, r.x), y = r && Math.max(0, r.y);
    if (r) void host.callCat(who, { x, y, width: Math.min(engine.view.W, r.x + r.w) - x, height: Math.min(engine.view.H, r.y + r.h) - y });
  }
  /** a click: the words over his head go first, the next one is for his card */
  function pressed(who) { if (!lines?.heard(who)) callCat(who); }
  const watch = createDirectorWatch(engine, () => { void host.sceneChanged(); });
  engine.sceneKept = () => host.mode === 'saved';   // a moved box is kept only while this body's scene is read and saving
  const hidden = () => doc.visibilityState === 'hidden';
  let shownKey;
  let paintedAt = -Infinity;
  let frameId = 0;
  let activePointerId = null;
  let hasScene = false;
  let sweptAt = 0;

  function releaseCapture(id) {
    if (id !== null && canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
  }
  function cancelPointer() {
    const id = activePointerId;
    activePointerId = null;
    room?.pointerCancel();
    engine.pointerCancel();
    releaseCapture(id);
  }

  function paint(now) {
    if (!context) return;
    const hKey = handoff.renderKey();
    const baseKey = room ? `${engine.renderKey()}|${room.key()}` : engine.renderKey();
    const key = hKey ? `${baseKey}|${hKey}` : baseKey;
    if (key === shownKey) return;
    shownKey = key;
    const directorHidden = room?.guest.held || room?.guest.falling || handoff.hides('director');
    const propsSee = room ? room.propsAlpha : (handoff.allInRoom() ? 0 : 1);
    engine.draw(context, room ? { behind: room.back, see: directorHidden ? 0 : room.guest.see, propsSee } : (directorHidden ? { see: 0, propsSee } : { propsSee }));
    room?.front(context);
    handoff.draw(context);
  }
  function publish() {
    const held = room?.guest.held;   // 小导演 in your hand (room/held.mjs): his own place is where he hangs
    const hideDirector = held || handoff.hides('director');
    const propsHidden = handoff.allInRoom();
    host.setHitRects(
      room
        ? room.hitRects(
            [held ? room.held() : null, ...engine.hitRects({ cat: !room.passing && !hideDirector, props: !propsHidden })],
            lines?.rects(),
          )
        : engine.hitRects({ cat: !handoff.hides('director'), props: !propsHidden }),
    );
    // 小导演 at home: the basket is always there, and always a place to press, which is how the Host knows that the window is drawn
    const anchor = (held ? room.held() : (!handoff.hides('director') ? engine.anchorRect() : null)) ?? (engine.away() || handoff.hides('director') ? room?.basket() : null);
    if (anchor) host.setAnchor(anchor);
  }
  function frame() {
    frameId = 0;
    const now = clock.now();
    if (!room?.guest.held) engine.tick(now);   // carried, he does nothing of his own
    room?.tick(now);
    handoff.step();
    watch.check();
    if (now - sweptAt > 10_000) {
      sweptAt = now;
      pool.sweep(false);
    }
    // four cats: at most 60 pictures a second, on a 120 Hz screen too (12-27)
    if (!room || now - paintedAt > 14) {
      if (paintedAt > 0) lines?.step(now - paintedAt, { typing: said?.typing === true, dock: said?.dock ?? 0, W: engine.view.W, H: engine.view.H, S: room.room.S });
      if (lines) room.speaking(lines.who());
      paintedAt = now;
      paint(now);
    }
    publish();
    schedule();
  }
  function schedule() {
    if (!frameId && !hidden()) frameId = view.requestAnimationFrame(frame);
  }
  // body-area: the window's size and, from a Host that sizes him, how tall he stands; a size the Host has not named
  // keeps the last one (the default before any).
  let area;
  let standHeight = standPx;
  function resize(width, height, stand = standHeight) {
    const dpr = Math.min(2, view.devicePixelRatio || 1);
    if (area && area.width === width && area.height === height && area.stand === stand && area.dpr === dpr) return;
    area = { width, height, stand, dpr };
    standHeight = stand;
    engine.view.dpr = dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    engine.layout(width, height, stand);
    room?.layout(width, height, stand);
    shownKey = undefined;   // resizing the canvas cleared it
    paint(clock.now());
    publish();
  }
  if (hidden()) clock.pause();   // a body window created hidden starts its clock when it is first shown
  doc.addEventListener('visibilitychange', () => {
    if (hidden()) {
      cancelPointer();
      clock.pause();
      if (frameId) view.cancelAnimationFrame(frameId);
      frameId = 0;
    } else {
      clock.resume();
      schedule();
    }
  });

  const at = event => [event.clientX, event.clientY];
  canvas.addEventListener('pointermove', event => {
    if (activePointerId !== null && event.pointerId !== activePointerId) return;
    engine.pointerMove(...at(event));
    if (room) canvas.style.cursor = room.pointerMove(...at(event)) || '';
  });
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) { if (activePointerId === null) engine.pointerMove(...at(event)); return; }
    const previous = activePointerId;
    activePointerId = event.pointerId; // any late capture loss belongs to the old hand, not this one
    if (!room?.pointerDown(...at(event)) && !handoff.hides('director') && engine.pointerDown(...at(event)) === 'cat') room?.press(...at(event));
    if (previous !== activePointerId) releaseCapture(previous);
    canvas.setPointerCapture?.(activePointerId);
  });
  // a quick click on him is a call: the Host opens the ordinary menu, as a context click does
  canvas.addEventListener('pointerup', event => {
    if (event.button !== 0 || event.pointerId !== activePointerId) return;
    activePointerId = null;
    const action = room?.holding() && room.pointerUp() ? null : engine.pointerUp();
    releaseCapture(event.pointerId);
    if (action === 'click') call(...at(event), pressed);
  });
  /** his card: of the four each has his own, once the Host has said who is out */
  function call(x, y, then = callCat) {
    if (!room?.calls) return void host.openMenu();
    const who = room.who(x, y);
    if (who) then(who);
  }
  const cancel = event => { if (event.pointerId === activePointerId) cancelPointer(); };
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('lostpointercapture', cancel);
  canvas.addEventListener('contextmenu', event => {
    event.preventDefault();
    if ((!handoff.hides('director') && engine.menuHit(...at(event))) || room?.under(...at(event))) call(...at(event));
  });

  // Ask for the saved scene first; he is drawn and clickable while the answer is on its way.
  const started = host.start({
    snapshot() {
      const scene = engine.snapshot(), kept = room?.snapshot();
      return kept ? { ...scene, pose: { ...scene.pose, room: kept } } : scene;
    },
    onScene(answer) {
      if (answer.status === 'found') {
        cancelPointer();
        engine.restoreScene(answer.snapshot);
        room?.restore(answer.snapshot.pose?.room);
        hasScene = true;
      } else if (answer.status === 'not_found') {
        // A newly opened body is already its first scene: keep play accepted during the initial read (and retries).
        // Once a scene was loaded, an empty read is a new scene and must not inherit the previous one.
        if (hasScene) { cancelPointer(); engine.resetScene(); room?.restore(); }
        else room?.first();
        hasScene = true;
      } else if (hasScene) cancelPointer();
      watch.reset();   // a restored scene is what the archive already holds
    },
    // the Host stopped counting this body's read: a box in the hand goes back at once, with no wait for the next pointer
    // event, so neither the next read's new scene nor its first report can carry the half-way place (Terra #267 round 2 P1)
    onSceneLost: cancelPointer,
    onArea: resize,
    onPreferences({ behaviorEnabled }) { engine.setBehaviorEnabled(behaviorEnabled); room?.setBehavior(behaviorEnabled); },
    onSurroundings(now) { said = now; room?.surroundings(now); },
    onGang(here, names, stickers) { handoff.onGang(here); room?.gather(here, names); lines?.keep(here); lines?.stick(stickers); schedule(); },
    onHandoff(event) { handoff.onHandoff(event); schedule(); },
    onTurn(turn) { room?.turn(turn); schedule(); },
    onLine(line) { lines?.say(line); schedule(); },
    onLinesRead() { lines?.read(); },
    onHousehold(news) { engine.setHousehold(news); },
    onSceneFields(fields) { engine.setSceneFields(fields); },
    // 逗宪宪: a toy from the companion menu
    onGift(kind) { if (engine.give(kind)) schedule(); },
  });
  resize(Math.max(1, view.innerWidth), Math.max(1, view.innerHeight));
  watch.reset();
  void directorSheets.preloadCore();
  view.__xxCat = () => engine.debug();
  view.__xxRoom = () => room?.room;
  view.__xxHandoff = () => handoff.debug();
  view.__xxPool = () => pool.stats();
  view.__xxPoolIdle = () => pool.whenIdle();
  schedule();
  return { engine, room, lines, handoff, pool, sheets: directorSheets, started, get area() { return { width: engine.view.W, height: engine.view.H }; } };
}
