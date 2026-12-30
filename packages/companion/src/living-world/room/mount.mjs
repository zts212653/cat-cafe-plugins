// The room on the body window's canvas, beside 小导演's engine (world.mjs calls it): their drawings are loaded after his, so he is
// there first. `art` and the packs are module data + sheet urls, as his (the static surface allows no fetch).
import { createSheetCache } from '@clowder-ai/living-cat';
import { createRoom } from './room.mjs';
import { createGuest } from './guest.mjs';
import { headIn } from './heads.mjs';

/** The Host takes at most 8 places to press and 15% of the work area (engine.mjs HIT_SHARE_BUDGET keeps 小导演 within 14%). */
const HIT_MOST = 8;
const HIT_SHARE = 0.145;
/** the Host's names for the bodies, and the room's */
const BODY = { director: 'dd', xianxian: 'xx', yanyan: 'yy', naigai: 'ss' };
const bodyOf = id => Object.keys(BODY).find(body => BODY[body] === id);

/** his own toys as they lie on his sheets: [image, x, y, w, h], once the sheet is there */
const hisToys = engine =>
  Object.fromEntries(
    [
      ['ball', 'paper-ball'],
      ['plane', 'plane-glide'],
      ['draft', 'draft-paper'],
      ['letter', 'letter'],
    ].map(([id, prop]) => [
      id,
      () => {
        const [x, y, w, h, sheet = 0] = engine.WD.props[prop].tile;
        return [engine.atlases[sheet], x, y, w, h];
      },
    ]),
  );

export function mountRoom({ engine, room: { cast, art }, pool, loadImage, reduced = () => false, onCall = () => {}, onRest = () => {}, onAgain = () => false, onSave, onReady = () => {}, onError = () => {} }) {
  const pictures = hisToys(engine),
    guest = createGuest(engine),
    room = createRoom({
      art: pictures,
      guests: [guest],
      give: (kind, hand) => engine.give(kind, hand),
      tidy: () => engine.tidy(),
      onCall: cat => onCall(bodyOf(cat.id)),
      onRest: out => onRest(out),
      onAgain: id => onAgain(bodyOf(id)),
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
  const castPacks = new Map();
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
    engine.brain.setHands(true, x => room.held.shuns(x, 0.5 * engine.brain.S.size));
    lay();
    onReady();
    const list = await Promise.all(
      cast.map(async ({ id, name, data, atlasUrls }) => {
        const sheets = createSheetCache({
          data,
          atlasUrls,
          loadImage,
          pool,
          onLoad: () => onReady(),
          onError,
        });
        await sheets.preloadCore();
        const world = { ...data, sheets, img: sheets.atlases };
        castPacks.set(id, { id, name, world });
        return [id, name, world];
      }),
    );
    room.arrive(list, reduced());
    onReady();
  }
  /** 小导演's own: he counts once your hand has stayed on him, before the basket at once */
  const takes = (x, y) => engine.takes(x, y, guest.yours || room.atBasket(x, y));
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
    /** 猫猫团伙: who is to be on the desktop; the others go home, 小导演 too. From now on a click on any of them is a call */
    gather(here, names = {}) {
      room.calls = true;
      room.names = Object.fromEntries(Object.entries(names).map(([body, name]) => [BODY[body], name]));
      engine.goHome(!here.includes('director'));
      room.mail.keep(here.map(body => BODY[body]));
      room.gather(here.map(body => BODY[body]).filter(id => id && id !== guest.id), !here.length);
    },
    /** what has become of your words to him (mail.mjs) */
    turn: ({ who, ...turn }) => room.mail.turn(BODY[who], turn),
    get calls() {
      return room.calls;
    },
    /** words stand over these: they begin with his name, so it is not written a second time under them */
    speaking(who) {
      room.spoken = who.map(body => BODY[body]);
    },
    home: out => room.home(out),
    bodies: Object.keys(BODY),
    /** where he is seen now, and the x of his head and of the place he stands on; or null */
    where(body) {
      const id = BODY[body];
      if (id && id !== guest.id && room.hiddenByHandoff.has(id)) return null;
      const c = id !== guest.id ? room.cats.find(q => q.id === id) : engine.brain.ready() && !guest.away ? guest : null;
      if (!c) return null;
      const r = c.falling ? room.held.fallRect(c.falling) : c.rect(),
        up = 0.08 * room.S; // his hair stands up in your hand
      if (c.held) return { ...r, y: r.y - up, h: r.h + up, head: c.held.head, foot: r.x + r.w / 2, quick: true };
      const u = headIn(id, c.frame);
      return { ...r, head: r.x + r.w * (c.facing > 0 ? u : 1 - u), foot: c.x, quick: !!(c.falling || c.fly?.fall) };
    },
    getCastPack: id => castPacks.get(id) ?? null,
    setHandoffHidden: ids => room.setHandoffHidden(ids),
    setPropsHidden: hidden => room.setPropsHidden(hidden),
    get propsAlpha() {
      return room.propsFade.see ?? 1;
    },
    placeFromHandoff: (id, x, y, facing, hub) => room.placeFromHandoff(id, x, y, facing, hub),
    /** whose drawing is under this place */
    who(x, y) {
      if (guest.hit(x, y)) return bodyOf(guest.id);
      const o = ready && room.under(x, y);
      return o && !o.kind && !o.pick ? bodyOf(o.id) : undefined;
    },
    /** 小导演 off the floor, where he is drawn */
    held: () => room.heldAt(guest),
    basket: () => (ready && room.W ? room.basketAt() : null),
    back: g => ready && room.back(g),
    front: g => ready && room.front(g),
    key: () => (ready ? room.key() : ''),
    /** what is said over their heads and 小导演's places first; his own only while your hand is not just passing over him */
    hitRects(his, said = []) {
      // with more said than there are places, the ones nearest to your hand
      const { x, y } = room.ptr,
        far = r => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.width), Math.max(r.y - y, 0, y - r.y - r.height)),
        own = [...his, ...[...said].sort((a, b) => far(a) - far(b))].filter(Boolean).slice(0, HIT_MOST - 1),
        spare = HIT_SHARE * room.W * (room.H - room.dock) - own.reduce((s, r) => s + r.width * r.height, 0);
      return ready ? [...own, ...room.hitRects(HIT_MOST - own.length, spare)] : own;
    },
    /** your hand passes over him: he is seen through and lets the press go by */
    get passing() {
      return ready && !guest.yours && guest.hit(room.ptr.x, room.ptr.y);
    },
    pointerMove: (x, y) => (ready ? room.pointerMove(x, y, takes(x, y)) : ''),
    /** a press that is 小导演's own */
    press: (x, y) => ready && room.press(guest, x, y),
    pointerDown: (x, y) => ready && room.pointerDown(x, y, takes(x, y)),
    pointerUp: () => room.pointerUp(),
    pointerCancel: () => room.pointerCancel(),
    holding: () => room.holding(),
    under: (x, y) => ready && !!room.under(x, y),
  };
}
