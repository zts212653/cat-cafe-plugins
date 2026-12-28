// The room on the body window's canvas, beside 小导演's engine (world.mjs calls it): their drawings are loaded after his, so he is
// there first. `art` and the packs are module data + sheet urls, as his (the static surface allows no fetch).
import { createRoom } from './room.mjs';
import { createGuest } from './guest.mjs';

/** The Host takes at most 8 places to press and 15% of the work area (engine.mjs HIT_SHARE_BUDGET keeps 小导演 within 14%). */
const HIT_MOST = 8;
const HIT_SHARE = 0.145;

/** his own toys as they lie on his sheets: [image, x, y, w, h], once the sheet is there */
const hisToys = engine =>
  Object.fromEntries(
    [
      ['ball', 'paper-ball'],
      ['plane', 'plane-glide'],
      ['draft', 'draft-paper'],
    ].map(([id, prop]) => [
      id,
      () => {
        const [x, y, w, h, sheet = 0] = engine.WD.props[prop].tile;
        return [engine.atlases[sheet], x, y, w, h];
      },
    ]),
  );

export function mountRoom({ engine, room: { cast, art }, loadImage, reduced = () => false, onSave, onReady = () => {}, onError = () => {} }) {
  const pictures = hisToys(engine),
    guest = createGuest(engine),
    room = createRoom({
      art: pictures,
      guests: [guest],
      give: (kind, hand) => engine.give(kind, hand),
      tidy: () => engine.tidy(),
      onSave() {
        if (!laying) touched = true;
        if (!laying) onSave();
      },
    });
  let ready = false,
    touched = false, // you have put something somewhere: from then on what lies there counts, not the scene that was read
    laying = false,
    scene,
    last;
  function lay() {
    if (!ready || !room.W || scene === undefined) return;
    laying = true;
    room.restore(scene);
    laying = false;
  }
  async function load() {
    await Promise.all(
      Object.entries(art).map(async ([name, url]) => {
        pictures[name] = await loadImage(url);
      }),
    );
    ready = true;
    lay();
    onReady();
    const list = await Promise.all(
      cast.map(async ({ id, name, data, atlasUrls }) => [id, name, { ...data, img: await Promise.all(atlasUrls.map(loadImage)) }]),
    );
    room.arrive(list, reduced());
    onReady();
  }
  return {
    room,
    guest,
    loaded: load().catch(onError),
    tick(now) {
      const dt = last === undefined ? 0 : Math.min(60, Math.max(0, now - last));
      last = now;
      if (!dt || !room.W) return;
      const still = reduced();
      if (still !== room.still) room.stand(still);
      guest.step(dt);
      room.step(dt);
    },
    /** the Host names his size after the page is there: until you touch something the scene is laid out again for it */
    layout(width, height, stand) {
      const was = [room.W, room.H, room.asked].join();
      room.layout(width, height, stand);
      if (!touched && [room.W, room.H, room.asked].join() !== was) lay();
    },
    /** the saved room; undefined: none was kept, the first one */
    restore(saved) {
      scene = saved ?? null;
      touched = false;
      lay();
    },
    /** nothing was kept: the first room, and what you have taken out while that was being asked stays */
    first() {
      if (!touched) return void this.restore();
      scene = null;
      laying = true;
      if (!room.shelves.length) room.dress();
      laying = false;
    },
    snapshot: () => (ready ? room.snapshot() : (scene ?? undefined)),
    surroundings({ dock, typing }) {
      room.dock = dock;
      room.quiet = typing;
    },
    setBehavior(on) {
      room.behavior = on;
    },
    back: g => ready && room.back(g),
    front: g => ready && room.front(g),
    key: () => (ready ? room.key() : ''),
    /** 小导演's places first; his own only while your hand is not just passing over him */
    hitRects(his) {
      const own = his.filter(Boolean),
        spare = HIT_SHARE * room.W * (room.H - room.dock) - own.reduce((s, r) => s + r.width * r.height, 0);
      return ready ? [...own, ...room.hitRects(HIT_MOST - own.length, spare)] : own;
    },
    /** your hand passes over him: he is seen through and lets the press go by */
    get passing() {
      return ready && !guest.yours && guest.hit(room.ptr.x, room.ptr.y);
    },
    pointerMove: (x, y) => (ready ? room.pointerMove(x, y, engine.takes(x, y)) : ''),
    pointerDown: (x, y) => ready && room.pointerDown(x, y, engine.takes(x, y)),
    pointerUp: () => room.pointerUp(),
    pointerCancel: () => room.pointerCancel(),
    holding: () => room.holding(),
    under: (x, y) => ready && !!room.under(x, y),
  };
}
