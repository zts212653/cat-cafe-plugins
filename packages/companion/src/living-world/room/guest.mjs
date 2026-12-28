// 小导演 as the other three see him: where he stands or lies, how wide he is, whether he is on his way. He keeps his own
// mind and his own drawing (brain.mjs); the room only reads him.
const LOW = new Set(['LOAF', 'NAP']);

export function createGuest(engine) {
  const brain = engine.brain,
    cat = brain.cat,
    size = () => brain.S.size;
  let at = 0,
    still = 0;
  const rect = () => brain.catRect();
  const g = {
    id: 'dd',
    name: '小导演',
    guest: true,
    busy: '',
    goal: null,
    see: 1,
    yours: false,
    moving: false,
    /** on the floor with them: not up the wall, along the top or on his box */
    get here() {
      return !g.away && brain.ready() && cat.seg === 'floorL' && !cat.wall;
    },
    /** at home: not on the desktop at all */
    get away() {
      return engine.away();
    },
    get x() {
      return cat.fx;
    },
    get y() {
      return cat.fy;
    },
    get facing() {
      return cat.facing;
    },
    get hub() {
      return brain.restHub();
    },
    /** the drawing he is in now */
    get frame() {
      return brain.frame();
    },
    get tall() {
      return size();
    },
    get mid() {
      const r = rect();
      return r.x + r.w / 2;
    },
    get half() {
      return rect().w / 2;
    },
    get low() {
      return !g.moving && LOW.has(g.hub);
    },
    get asleep() {
      return !g.moving && g.hub === 'NAP';
    },
    on: null,
    air: 0,
    rect,
    box() {
      const r = rect();
      return { l: r.x - cat.fx, r: r.x + r.w - cat.fx, h: cat.fy - r.y };
    },
    hit: (x, y) => engine.menuHit(x, y),
    /** come here (the tin): he walks there and sits, and takes up his own life again after it */
    call: x => brain.callTo(x),
    /** he is on his way as long as his place on the floor changes */
    step(dt) {
      const d = Math.abs(cat.fx - at);
      at = cat.fx;
      still = d > 0.05 ? 0 : still + dt;
      g.moving = still < 180;
    },
  };
  return g;
}
