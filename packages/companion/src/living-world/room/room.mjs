// 猫猫球's other cats (F336; the owner 12-27 「应该是你们在我的电脑屏幕玩」「一框玩具……猫猫球就应该变成这样」「屏幕的边缘完全可以装饰成猫爬架」): 宪宪, 砚砚 and 奶盖 beside
// 小导演, a basket of toys, and the edges of the screen as their cat tree. The mount (mount.mjs) gives size, time, pointer and a
// canvas, and asks where a press is ours. Window px; the floor is the window's bottom edge, before the Dock where there is one.
// Every thing has x, y (the strip of floor it stands on), z (how high over it) and falls when let go.
import { Cat, clamp, pickJumpClip, rr, rnd } from './cat.mjs';
import { GAME, chase, dine, seats, shove } from './games.mjs';
import { LONG, createHeld } from './held.mjs';
import { createMail } from './mail.mjs';
import { Mind, setTimeoutSim } from './mind.mjs';
import { ART, createPainter } from './draw.mjs';

/** what the basket holds, two rows of it; the four of 小导演's own play (brain.mjs) come out of it too: one basket for all */
export const KINDS = [
  ['dot', '红点'],
  ['cup', '奶茶'],
  ['can', '开罐头'],
  ['wand', '逗猫棒'],
  ['fish', '小鱼干'],
  ['mat', '小毯子'],
  ['ball', '纸团'],
  ['plane', '纸飞机'],
  ['box', '纸箱'],
  ['draft', '速写本'],
  ['tree', '猫爬架'],
  ['tidy', '玩具都收好'],
  ['home', '先回家'],
];
const HIS = new Set(['ball', 'plane', 'box', 'draft']),
  LIES = new Set(['wand', 'mat', 'fish']),
  CUPS = 3,
  CELL = 46,
  DOT_REST = 25000, // the dot goes out when your hand has lain still so long
  CAN_FOR = 26000; // and so long they sit round the tin
/** he only sits or lies there, at the end of whatever brought him, and nothing keeps him in that place: no toy, no letter, no hand */
const IDLY = new Set(['rest', 'wander', 'over', 'visit', 'down', 'enter', 'space']);
const idles = c => !c.moving && !c.on && !c.leaving && IDLY.has(c.busy) && ['hub', 'idle'].includes(c.C[c.clip]?.kind);
const PAD = 6,
  G = 26; // G: falling, of his heights a s²
export const SHELVES = 6,
  FIRST = [
    [1, 2.5],
    [1, 5.2],
    [1, 8],
    [-1, 2.8],
    [-1, 5.7],
  ]; // the edges as they are at first: side, how high [of a standing cat]

/** guests: who else is on the floor and has a mind of his own (小导演, guest.mjs). The others see him; the room does not move him.
 * give(kind, hand): one of his own toys, taken out of the basket; hand: where yours is, if you drag it. True: he has it from there.
 * R.calls: a click on a cat is a call (onCall), and who is here is said from outside (gather; onRest: the basket asks for it). */
export function createRoom({ art, guests = [], give = () => false, tidy = () => {}, onCall = () => {}, onRest = () => {}, onAgain, onSave = () => {} }) {
  let cast = null;
  const R = {
    calls: false,
    here: null,
    /** what the basket holds now: 小导演's own toys only while he is here to play with them */
    get kinds() {
      return KINDS.filter(([id]) => !HIS.has(id) || guests.some(q => !q.away));
    },
    get columns() {
      return Math.ceil(this.kinds.length / 2);
    },
    /** everybody has gone home: nothing stays on the desktop but the basket */
    get bare() {
      return this.calls && this.out && !this.cats.length && guests.every(q => q.away);
    },
    dot: null,
    can: null,
    cups: [],
    t: 0,
    S: 98,
    W: 0,
    H: 0,
    L: 0,
    R: 0,
    T: 0,
    B: 0,
    lane: 15,
    calm: 2.4,
    cats: [],
    guests,
    out: false,
    behavior: true,
    wand: null,
    mat: null,
    shelves: [],
    edge: [{ side: -1 }, { side: 1 }],
    fish: [],
    basket: { kind: 'basket', x: null, y: 0, z: 0, v: 0, open: 0 },
    later: [],
    marks: [],
    says: [],
    uses: new Map(),
    n: 0,
    over: null,
    names: {}, // what the Host calls them, by id: after who lives in them
    spoken: [],
    ptr: { x: -1e4, y: -1e4 },
    dock: 0,
    quiet: false,
    hiddenByHandoff: new Set(),
    propsHidden: false,
    propsFade: { see: 1 },
    rest: { x: -1e4, y: -1e4, t: 0 },
    /** everybody on the floor, the guests too */
    get all() {
      return [...this.cats.filter(c => !this.hiddenByHandoff.has(c.id)), ...guests.filter(q => q.here)];
    },
    kept: (id, n) => id === 'xx' && n === 'SS_IDLE_V2', // his fall belongs to the feather
    at(o) {
      return [...(this.uses.get(o) || new Map()).entries()].map(([cat, u]) => ({ cat, ...u }));
    },
    take(o, c, u) {
      if (!this.uses.has(o)) this.uses.set(o, new Map());
      this.uses.get(o).set(c, u);
    },
    leave(o, c) {
      this.uses.get(o)?.delete(c);
    },
    taken(but) {
      return this.cats
        .filter(q => q !== but)
        .flatMap(q => [q.on, q.land, q.aim])
        .filter(Boolean);
    },
    low() {
      const w = this.wand;
      return !!w && w.now < 2.6 * this.S;
    },
    tip() {
      const w = this.wand,
        l = w && w.len + 0.48 * this.F;
      return w ? { x: w.ax + Math.sin(w.th) * l, y: w.top + Math.cos(w.th) * l } : null;
    },
    dangle(h, ms) {
      const w = this.wand;
      if (w) w.ask = { h, t: this.t + ms };
    },
    /** a cup somebody could still push over */
    stands: o => !o.hand && !o.down && !o.z && !o.tip,
    /** over the edge, or over */
    push(o, d, by) {
      this.say('push', by);
      Object.assign(o, { down: true, by, tip: { t: 0, d, x: o.x } }); // first it leans, over its far edge
      onSave();
    },
    fishAt(c) {
      const p = c.mouth();
      return { x: p.x + c.facing * 0.035 * this.S, y: Math.min(c.y - 0.05 * this.S, p.y + 0.03 * this.S), a: clamp(p.a, -0.3, 0.3) };
    },
    say(kind, a, b) {
      this.says.push({ t: Math.round(this.t), kind, a: a?.id, b: b?.id });
      if (this.says.length > 400) this.says.shift();
    },
    bat(c, hard) {
      const w = this.wand;
      if (!w) return;
      const q = this.tip();
      if (Math.abs(q.x - c.x) > 1.3 * c.tall) return;
      this.say(hard ? 'bat' : 'miss', c);
      if (hard) w.v += c.facing * hard * rr(2.6, 4);
    },
    thud(x, y, by) {
      this.say('thud', by);
      for (const c of this.cats)
        if (c !== by && Math.abs(c.mid - x) < 2.6 * this.S) setTimeoutSim(this, () => this.fright(c, 0, by), 40 + Math.abs(c.mid - x) * 0.5);
    },
    fright(c, _, from) {
      if (c.guest) return this.hearts(c, 1); // 小导演 is not to be frightened by a pat
      if (c.moving || c.busy === 'jump') return;
      this.say('fright', c, from);
      c.want({ name: 'jump', go: () => c.mind.jump(from) }, true);
    },
    greet(a, b) {
      this.say('greet', a, b);
    },
    gave(a, b) {
      this.say('gave', a, b);
      this.hearts(b, 3);
    },
    hearts(c, n) {
      for (let i = 0; i < n; i++)
        setTimeoutSim(
          this,
          () => {
            const b = c.box();
            this.marks.push({ x: c.mid + rr(-0.12, 0.12) * this.S, y: c.y - b.h - 6, t: 0 });
          },
          i * 220,
        );
    },
  };
  const matW = () => 2.7 * R.S;
  R.mail = createMail(R, { who: id => R.cats.find(c => c.id === id) ?? guests.find(q => q.id === id && !q.away), onAgain });
  R.held = createHeld(R);

  function layout(W, H, stand = R.S) {
    if (!(W > 60 && H > 60) || (W === R.W && H === R.H && stand === R.asked)) return;
    setAllDown();
    const o = { ...R };
    R.asked = stand;
    R.W = W;
    R.H = H;
    R.S = clamp(stand, 40, Math.min(W / 6, H / 5));
    R.F = Math.max(0.55 * R.S, 32);
    R.lane = 0.15 * R.S;
    R.B = H - PAD;
    R.T = R.B - 0.42 * R.S;
    R.L = 0.4 * R.S;
    R.R = W - R.L;
    const fx = o.W ? W / o.W : 1,
      fy = y => (o.W ? R.T + ((clamp(y, o.T, o.B) - o.T) / (o.B - o.T || 1)) * (R.B - R.T) : y);
    if (o.W) {
      for (const c of R.cats) {
        c.x *= fx;
        if (!c.on) c.y = fy(c.y);
        else {
          c.on = null;
          c.y = R.B;
        }
        c.glide = null;
        if (c.x > 0 && c.x < W) c.want({ name: 'rest', go: () => c.mind.stay() });
      }
      for (const q of things()) {
        if (q.kind === 'tree') {
          q.up *= R.S / o.S;
          q.x = q.y = null;
          pin(q);
          continue;
        }
        q.x *= fx;
        q.y = fy(q.y);
        if (q === R.wand) {
          q.high = q.now = 0.9 * R.S;
          stand_(q);
        }
        if (q === R.mat) q.w = matW();
      }
    }
    R.basket.x = clamp(R.basket.x == null ? W - 1.3 * R.S : R.basket.x * fx, 0.7 * R.S, W - 0.7 * R.S);
    R.basket.y = R.B - 0.02 * R.S;
  }
  const called = id => !R.out && (!R.here || R.here.has(id));
  /** in from the edges, on their own feet; still: they sit there already */
  function come(still = false) {
    if (!cast || !R.W) return;
    cast.forEach(([id, name, pack], i) => {
      if (!called(id) || R.cats.some(c => c.id === id)) return;
      const c = new Cat(id, name, pack, R),
        left = i % 2 === 0;
      c.x = still ? R.W * [0.3, 0.7, 0.5][i] : left ? -(0.9 + i * 0.8) * R.S : R.W + (1 + i * 0.5) * R.S;
      c.y = R.T + (R.B - R.T) * [0.55, 0.2, 0.9][i];
      c.facing = left ? 1 : -1;
      c.hub = still ? 'SS' : 'ST';
      c.show('hub-' + c.hub, 0);
      R.cats.push(c);
      new Mind(c, R);
      if (!still) c.next = { name: 'enter', go: () => c.mind.wander() };
    });
  }
  /** their drawings are in */
  const arrive = (list, still) => {
    cast = list;
    come(still);
  };
  /** the owner asked his computer for less motion: they sit where they are; and back */
  function stand(still) {
    R.still = still;
    if (!still) return;
    setAllDown();
    for (const c of R.cats) {
      Object.assign(c, { glide: null, fly: null, air: 0, moving: false, on: null, hub: 'SS', x: clamp(c.x, R.L, R.R), y: clamp(c.y, R.T, R.B) });
      if (c.carry) c.mind.drop(c.carry);
      c.life = c.mind.life();
      c.show('hub-SS', 0);
    }
  }
  /** who is not to be here goes home, on his own feet, and who is comes in */
  function summon() {
    if (R.still) R.cats = R.cats.filter(c => called(c.id));
    for (const c of R.cats) {
      const out = !called(c.id);
      if (out && !c.leaving) c.next = { name: 'home', go: () => c.mind.home(), jolt: true };
      c.leaving = out;
    }
    come(R.still);
  }
  /** all three go home, or come back (the last place in the basket's card) */
  function home(out = !R.out) {
    R.out = out;
    summon();
    onSave();
  }
  /** just these are to be here (their ids); out: nobody at all, 小导演 neither */
  function gather(ids, out) {
    R.here = new Set(ids);
    if (out === R.out) summon();
    else home(out);
  }
  const things = () => [R.wand, R.mat, ...R.shelves, ...R.fish, ...R.cups].filter(Boolean);
  /** the height nearest to `up` where a cat has room for his head, above and below */
  function room4(o, up) {
    const L = R.shelves.filter(q => q !== o && q.side === o.side && !q.leaving),
      G = 1.7 * R.S,
      lo = 1.2 * R.S,
      hi = R.H - 2.2 * R.S;
    up = clamp(up, lo, hi);
    return (
      [up, ...L.flatMap(q => [q.up - G, q.up + G])]
        .filter(u => u >= lo && u <= hi && L.every(q => Math.abs(q.up - u) > G - 0.5))
        .sort((a, b) => Math.abs(a - up) - Math.abs(b - up))[0] ?? up
    );
  }
  /** on the edge, unless it is in your hand */
  function pin(o) {
    o.w = (ART.board[2] * R.S) / ART.px;
    if (o.hand) return;
    o.up = clamp(o.up, 1.2 * R.S, R.H - 2.2 * R.S);
    o.ex = o.side < 0 ? o.w / 2 - 2 : R.W - o.w / 2 + 2;
    o.ey = R.T - o.up;
    o.x ??= o.ex;
    o.y ??= o.ey;
  }
  /** the wand stands by itself on the floor when nobody holds it: a sucker, a springy rod, the feather on its string */
  function stand_(w) {
    w.ax = w.x;
    w.high = clamp(w.high, 0.45 * R.S, R.H * 0.8);
    w.now ??= w.high;
    w.len = 0.62 * R.S;
    w.top = w.y - w.now - 0.48 * R.F - w.len;
  }
  function put(kind, x, p = {}) {
    let o = R[kind];
    const y = { wand: R.T + 0.5 * (R.B - R.T), mat: R.B - 0.27 * R.S, fish: rr(R.T + 0.4 * (R.B - R.T), R.B - 2) }[kind];
    if (kind === 'tree') {
      if (R.shelves.length >= SHELVES)
        R.shelves
          .filter(q => !R.cats.some(c => c.on === q))
          .slice(0, 1)
          .forEach(q => away(q));
      o = {
        kind,
        side: p.side ?? (x > R.W / 2 ? 1 : -1),
        up: p.up ?? 3 * R.S,
        z: 0,
        v: 0,
        x: p.hand ? x : null,
        y: p.hand ? p.y : null,
        hand: !!p.hand,
      };
      pin(o);
      R.shelves.push(o);
      return o;
    }
    if (kind === 'cup') {
      if (R.cups.length >= CUPS) R.cups.shift();
      o = { kind, x, y: R.T + 0.5 * R.lane, z: p.z || 0, v: 0, vx: 0, a: 0, va: 0, on: null, down: false };
      R.cups.push(o);
      for (const c of R.cats) {
        c.W.sheets?.needClip?.('hop-over');
        c.W.sheets?.needClip?.('poke-high');
      }
    } else if (kind === 'fish') {
      if (R.fish.length >= 2) R.fish.shift();
      o = { kind, n: ++R.n, x, y, z: p.z || 0, v: 0, by: null, held: null };
      R.fish.push(o);
    } else {
      o ||= R[kind] = { kind, z: 0, v: 0, th: 0 };
      Object.assign(o, { x, y, z: p.z || 0, v: kind === 'wand' ? 0 : 0, leaving: false });
      if (kind === 'mat') o.w = matW();
      if (kind === 'wand') {
        o.high = p.high ?? 0.9 * R.S;
        o.now = p.now ?? o.high;
        stand_(o);
        for (const c of R.cats) {
          c.W.sheets?.needClip?.('poke-high');
          c.W.sheets?.needClip?.('look-up');
        }
      }
    }
    within(o);
    return o;
  }
  const within = o => {
    if (o.kind === 'tree') return;
    const m = { mat: matW() / 2, wand: 0.4 * R.S, fish: 0.3 * R.S, basket: 0.6 * R.S, cup: 0.16 * R.S }[o.kind];
    o.x = clamp(o.x, m, R.W - m);
    if (o.kind === 'wand') stand_(o);
  };
  // ---------------------------------------------------------------- the games (games.mjs)
  /** the red dot: from now on your pointer is it, until you put it back or your hand lies still for long */
  function light(on = !R.dot) {
    R.dot = on ? { x: R.ptr.x, y: R.ptr.y, v: 0, mx: R.ptr.x, u: 0, t: R.t, hit: -9e9 } : null;
    if (on)
      for (const c of R.cats) {
        c.W.sheets?.needClip?.('hop-over');
        c.W.sheets?.needClip?.('poke-high');
        c.mind.bored.dot = 0;
        if (!c.asleep || rnd() < 0.5) spot(c);
      }
  }
  const spot = c => {
    if (c.told > R.t) return;
    c.told = R.t + 3000;
    setTimeoutSim(
      R,
      () => {
        if (R.dot && c.mind.free('dot') && c.busy !== 'dot' && c.busy !== 'jump' && !c.fly && !c.carry) c.want({ name: 'dot', go: () => chase(c.mind) });
      },
      rr(...c.mind.way.notice),
    );
  };
  /** 「啪」: whatever they were at, everybody comes and sits in a row; 小导演 too */
  function open(x, exact = true) {
    const half = 0.42 * R.S + R.all.reduce((s, c) => s + c.tall, 0) * 0.55,
      at = X => ({ x: clamp(X, Math.min(half, R.W / 2), Math.max(R.W - half, R.W / 2)), S: R.S }),
      // not on somebody; and 小导演 either sits right already or has room for a walk: he takes no single steps
      good = o => !R.all.some(q => !q.on && Math.abs(q.mid - o.x) < q.half + 0.45 * R.S) && [...seats(o, R.all)].every(([c, X]) => !c.guest || Math.abs(c.x - X) < 0.12 * R.S || Math.abs(c.x - X) > 1.1 * R.S),
      steps = [0];
    for (let n = 1; n <= (exact ? 6 : 40); n++) steps.push(0.15 * n, -0.15 * n);
    const o = steps.map(n => at(x + n * R.S)).find(good) ?? at(x);
    R.can = { ...o, y: R.B - 0.3 * R.lane, t: R.t, till: R.t + CAN_FOR, eaten: 0 };
    R.can.at = seats(R.can, R.all);
    R.say('can');
    for (const c of R.cats) {
      if (c.carry) c.mind.drop(c.carry);
      setTimeoutSim(R, () => R.can?.at.has(c) && c.want({ name: 'can', go: () => dine(c.mind, R.can) }, true), 120 + c.mind.way.notice[0] * 0.6);
    }
    for (const g of guests) if (R.can.at.has(g)) g.call(R.can.at.get(g));
  }
  /** the end of a shelf where a cup stands: the open one, in reach of a paw */
  const end = s => s.x - s.side * (s.w / 2 - 0.12 * R.S);
  /** where a cup set down by itself goes: a shelf without one, nobody on it if there is such a one */
  const free = () => {
    const L = R.shelves.filter(s => !s.hand && !s.leaving && s.up < 8.5 * R.S && !R.cups.some(o => o.on === s)),
      quiet = L.filter(s => !R.taken().includes(s));
    return (quiet.length ? quiet : L)[Math.floor(rnd() * (quiet.length || L.length))];
  };
  function fall(o, s) {
    if (o.hand || R.cats.some(c => c.carry === o)) return;
    if (o.tip) {
      const q = o.tip,
        u = clamp((q.t += s) / 0.26, 0, 1) ** 1.5;
      o.a = q.d * 0.95 * u;
      o.x = q.x + q.d * 0.2 * R.S * u;
      if (u < 1) return;
      const from = o.on ? o.on.y : o.y;
      Object.assign(o, { tip: null, y: R.T + 0.5 * R.lane, vx: q.d * rr(1, 1.7) * R.S, va: q.d * rr(4.5, 7), v: 0.6 * R.S });
      o.z = o.on ? Math.max(0.01, o.y - from) : 0.12 * R.S;
      o.on = null;
      return;
    }
    if (o.on) {
      // 砚砚 is too big for a shelf with a cup on it: it goes as he comes
      const big = R.stands(o) && R.cats.find(c => c.id === 'yy' && c.land === o.on && c.fly && c.fly.t > 0.72 * c.fly.dur);
      if (big) return R.push(o, -o.on.side, big);
      if (o.on.leaving || !R.shelves.includes(o.on)) return Object.assign(o, { z: Math.max(0.01, o.y - o.on.y), on: null });
      o.x = end(o.on);
      return;
    }
    if (!o.z) {
      // and rolls onto its side, the nearer one
      const to = Math.PI * (Math.round(o.a / Math.PI - 0.5) + 0.5);
      if (o.down && o.a !== to) o.a = Math.abs(to - o.a) < 0.02 ? to : o.a + (to - o.a) * Math.min(1, 14 * s);
      return;
    }
    const was = o.y - o.z;
    o.v += G * R.S * s;
    o.z = Math.max(0, o.z - o.v * s);
    o.x += (o.vx || 0) * s;
    o.a += (o.va || 0) * s;
    within(o);
    const at = o.y - o.z;
    if (!o.down) {
      const b = R.shelves.filter(q => !q.hand && Math.abs(q.x - o.x) < q.w / 2 + 0.1 * R.S && q.y >= was - 1 && q.y <= at).sort((a, c) => a.y - c.y)[0];
      if (b) {
        Object.assign(o, { on: b, z: 0, v: 0, fresh: true });
        return onSave();
      }
    }
    if (o.z) return;
    if (!o.hits) R.thud(o.x, o.y, o.by);
    o.hits = (o.hits || 0) + 1;
    if (o.down && o.v > 2.2 * R.S && o.hits < 4) {
      o.z = 0.01;
      o.v *= -0.34;
      o.vx *= 0.55;
      o.va *= 0.6;
      return;
    }
    Object.assign(o, { v: 0, vx: 0, va: 0, hits: 0, fresh: !o.down });
    if (!o.down) o.a = 0;
    onSave();
  }
  /** something new or moved, once it lies still: each finds out in his own time */
  function news(o) {
    for (const c of R.cats) {
      const m = c.mind,
        [a, b] = m.way.notice;
      m.bored[o.kind === 'fish' ? 'fish' + o.n : o.kind] = 0;
      if (c.asleep && rnd() < 0.5) continue;
      setTimeoutSim(
        R,
        () => {
          if (c.busy === 'jump' || c.carry || c.fly || o.hand || !things().includes(o)) return;
          if (o.kind === 'wand' && R.at(o).length < 2 && !R.uses.get(o)?.has(c) && R.low())
            c.want({ name: 'wand', go: () => m.play(o), done: () => R.leave(o, c) });
          else if (o.kind === 'fish' && !o.by && !o.held)
            c.want({
              name: 'fish',
              go: () => m.bring(o),
              done: () => {
                m.drop(o);
                if (o.by === c) o.by = null;
              },
            });
          else if (o.kind === 'cup' && !R.at(o).length && R.stands(o) && rnd() < GAME[c.id].shove)
            c.want({ name: 'cup', go: () => (R.take(o, c), shove(m, o)), done: () => ((c.eye = null), R.leave(o, c)) });
          else if (o.kind === 'mat' && !c.on && R.at(o).length < 2 && rnd() < m.way.mat)
            c.want({ name: 'mat', go: () => m.nest(o), done: () => R.leave(o, c) });
          else if (o.kind === 'tree' && !c.on && rnd() < 0.7)
            c.want({
              name: 'tree',
              go: () => m.up(),
              done: () => {
                c.aim = null;
              },
            });
        },
        rr(a, b),
      );
    }
  }
  /** the feather is moving in your hand: whoever is near and awake enough comes, two at most */
  function tease() {
    const w = R.wand,
      x = R.tip().x;
    if (!R.low() || R.t < (w.told || 0)) return;
    w.told = R.t + 350;
    for (const c of R.cats) {
      const m = c.mind;
      if (
        R.at(w).length >= 2 ||
        R.uses.get(w)?.has(c) ||
        c.moving ||
        c.fly ||
        c.carry ||
        c.busy === 'jump' ||
        R.t < (m.told || 0) ||
        Math.abs(c.mid - x) > 4 * R.S ||
        (c.asleep && rnd() < 0.8)
      )
        continue;
      m.told = R.t + 2500;
      setTimeoutSim(
        R,
        () => {
          if (R.wand === w && R.at(w).length < 2 && c.busy !== 'jump' && !c.carry && !c.fly)
            c.want({ name: 'wand', go: () => m.play(w), done: () => R.leave(w, c) });
        },
        m.way.notice[0] * 0.7,
      );
    }
  }
  function away(o) {
    if (o.kind === 'tree') {
      if (R.cats.some(c => c.on === o)) {
        o.leaving = true;
        for (const c of R.cats) if (c.on === o) c.want({ name: 'down', go: () => c.mind.down() }, true);
        return;
      }
      R.shelves = R.shelves.filter(q => q !== o);
      return onSave();
    } // they get off first
    if (o.kind === 'cup') R.cups = R.cups.filter(f => f !== o);
    else if (o.kind === 'fish') {
      if (o.held) o.held.carry = null;
      R.fish = R.fish.filter(f => f !== o);
    } else if (R[o.kind] === o) R[o.kind] = null;
    for (const c of [...(R.uses.get(o)?.keys() || [])]) c.want({ name: 'rest', go: () => c.mind.stay() });
    R.uses.delete(o);
    onSave();
  }

  /** all the toys back into the basket at once; the shelves and the cats stay */
  function clearUp() {
    for (const o of things()) if (o.kind !== 'tree') away(o);
    if (R.dot) light(false);
    R.can = null;
    tidy();
  }

  // ---------------------------------------------------------------- the basket: a click opens it, you pull a thing out of it, and drag it back in
  // as small as a Dock: pictures only, the name comes above the one your hand is on (the owner 12-27: 「玩具多的话还得优化一下」).
  // One size at every size of the cats; a third row has room for six or seven more
  function card() {
    const c = CELL,
      w = c * R.columns + 12,
      row = c,
      h = row * 2 + 12,
      post = (ART.post[2] * R.S) / ART.px + 8, // beside the sisal posts, not on them
      x = clamp(R.basket.x - w / 2, post, R.W - w - post),
      y = R.basket.y - 1.05 * R.S - h;
    return { x, y, w, h, c, row };
  }
  const basketRect = () => ({ x: R.basket.x - 0.55 * R.S, y: R.basket.y - 0.8 * R.S, w: 1.1 * R.S, h: 0.8 * R.S });
  const inside = (r, x, y, m = 0) => x > r.x - m && x < r.x + r.w + m && y > r.y - m && y < r.y + r.h + m;
  /** here a press is ours in any case: it is his who sits before it, however short your hand has been on him */
  const atBasket = (x, y) => inside(basketRect(), x, y);
  const feather = () => {
    const t = R.tip(),
      h = R.F;
    return { x: t.x - h * 0.55, y: t.y - h * 0.6, w: h * 1.1, h: h * 1.15 };
  };
  const foot = () => {
    const w = R.wand,
      x = w.x - w.side * 0.75 * R.S;
    return { x: x - 0.26 * R.S, y: w.y - 0.3 * R.S, w: 0.52 * R.S, h: 0.32 * R.S };
  };
  const shelfRect = o => ({ x: o.x - o.w / 2, y: o.y - (ART.step * R.S) / ART.px, w: o.w, h: (ART.board[3] * R.S) / ART.px });
  const fishRect = f => ({ x: f.x - 0.23 * R.S, y: f.y - f.z - 0.2 * R.S, w: 0.46 * R.S, h: 0.24 * R.S });
  const cupY = o => (o.on ? o.on.y : o.y - o.z);
  const cupRect = o => (o.down ? { x: o.x - 0.3 * R.S, y: cupY(o) - 0.34 * R.S, w: 0.6 * R.S, h: 0.36 * R.S } : { x: o.x - 0.2 * R.S, y: cupY(o) - 0.62 * R.S, w: 0.4 * R.S, h: 0.64 * R.S });
  const matRect = m => ({ x: m.x - m.w / 2, y: m.y - m.z - m.w * 0.085, w: m.w, h: m.w * 0.17 });
  function under(x, y) {
    if (R.propsHidden) return null;
    if (R.basket.open) {
      const k = card();
      if (inside(k, x, y)) {
        const i = clamp(Math.floor((x - k.x - 6) / k.c), 0, R.columns - 1) + R.columns * clamp(Math.floor((y - k.y - 6) / k.row), 0, 1);
        return { pick: R.kinds[i]?.[0] ?? 'none' };
      }
    }
    if (R.bare) return atBasket(x, y) ? R.basket : null;
    const lost = R.mail.under(x, y);
    if (lost) return lost;
    if (R.wand && (inside(feather(), x, y, 4) || inside(foot(), x, y))) return R.wand;
    const c = [...R.cats]
        .filter(q => !R.hiddenByHandoff.has(q.id))
        .sort((a, b) => order(b) - order(a))
        .find(q => (q.yours || atBasket(x, y)) && q.hit(x, y)),
      f = R.fish.find(q => !q.held && inside(fishRect(q), x, y, 5));
    if (f && (!c || f.y >= c.y)) return f;
    const cup = R.cups.find(q => inside(cupRect(q), x, y, 3));
    if (cup && !R.dot) return cup;
    // who sits before it is no part of the basket: a press on him is his (12-28: four presses on 小导演 opened and shut it, his words stood on)
    if (atBasket(x, y) && !(c && order(c) > R.basket.y - 0.5)) return R.basket;
    if (c) return c;
    const h = R.shelves.find(q => q.yours && !q.leaving && inside(shelfRect(q), x, y, 4));
    if (h) return h;
    return R.mat && inside(matRect(R.mat), x, y) ? R.mat : null;
  }
  let grab = null;
  /** `his`: 小导演, his ball or his box is there. They are drawn before the room, so they come first; only the basket's
   * card and the wand in your hand lie over them */
  const mine = (o, his) => (his && o && !o.pick && o.kind !== 'lost' && !(o.kind === 'wand' && o.ptr) ? null : o);
  function pointerDown(x, y, his = false) {
    const o = mine(under(x, y), his);
    grab = { o, x, y, x0: x, y0: y, t: R.t, moved: false };
    if (!o) {
      R.basket.open = 0;
      return false;
    }
    if (!o.kind && !o.pick) {
      R.held.prepare(o);
    }
    if (o.kind && o.kind !== 'lost') {
      grab.dx = o.x - x;
      grab.z = o.z;
      if (o.kind !== 'basket' && o.kind !== 'wand') hold(o);
      if (o.kind === 'wand') {
        grab.dx = 0;
        o.held = o.hand = true;
        o.ptr = { x, y };
      }
    }
    return true;
  }
  /** 小导演 is under your hand: the press is his own (brain.mjs), but he is picked up like the others */
  function press(g, x, y) {
    if (g.hit(x, y) && inside(g.rect(), x, y)) {
      R.held.prepare(g);
      grab = { o: g, x, y, x0: x, y0: y, t: R.t, moved: false };
    }
  }
  /** up he goes, whatever he was at */
  function lift(c, x, y) {
    if (c.held) setDown(c.held); // caught again, on his way
    const pre = { frame: c.frame, x: c.x, y: c.y, rect: c.rect() };
    if (c.guest ? !c.lift() : c.fly || c.home) return;
    R.held.lift(c, x, y, pre, { x: grab.x0, y: grab.y0 });
    R.over = null;
    if (c.guest) return;
    const fallClip = pickJumpClip(c.C, false);
    if (fallClip) c.W?.sheets?.needClip?.(fallClip);
    if (c.carry) c.mind.drop(c.carry);
    c.life.return();
    Object.assign(c, { on: null, land: null, aim: null, eye: null, goal: null, next: null, moving: false, glide: null, acc: 0, ms: 0, busy: 'held', hub: 'SS' });
    c.show('hub-SS', 0);
    c.life = c.mind.life(0);
  }
  const TUCK = 0.45; // of R.S: he draws his hanging feet up so far onto a board
  /** the board that catches him: his own, if you never took him off it, else the highest one under his feet */
  function catching({ c, feet: { x, y }, back }) {
    if (c.guest) return null;
    const taken = [...R.taken(c), ...R.cats.filter(q => q !== c).map(q => q.next?.onto)],
      L = R.shelves.filter(q => !q.hand && !q.leaving && !taken.includes(q));
    if (L.includes(back)) return back;
    return L.filter(q => Math.abs(q.x - x) < q.w / 2 + 0.2 * R.S && q.y >= y - TUCK * R.S).sort((a, b) => a.y - b.y)[0] ?? null;
  }
  /** and down again, from where he hangs (his `held`) */
  function setDown(held) {
    const { c, feet: at, was } = held,
      s = catching(held);
    R.held.drop(held);
    if (c.guest) {
      const x = clamp(at.x, R.L, R.R);
      c.setDown(x, at.y);
      R.held.free(was, x, null);
      return onSave();
    }
    const m = c.mind,
      want = { x: clamp(at.x, m.L, m.R), y: R.T + 0.5 * (R.B - R.T) },
      near = m.place(want.x, want.y),
      to = s ? { x: m.perch(s), y: s.y } : near && Math.abs(near.x - want.x) < 1.2 * R.S ? near : want;
    Object.assign(c, { x: at.x, y: Math.min(at.y, s ? s.y - 0.09 * R.S : to.y), air: 0 });
    R.held.free(was, to.x, s);
    if (R.still) return Object.assign(c, { x: clamp(at.x, R.L, R.R), y: want.y });
    c.next = { name: 'drop', go: () => m.dropped(to.x, to.y, s), jolt: true, onto: s };
  }
  /** all of them, at once: the room is not as it was */
  function setAllDown() {
    R.held.all.forEach(setDown);
  }
  /** your hand opens: he goes on to where it was, and comes down there */
  function letGo() {
    if (R.still) setAllDown();
    else if (R.held.cat) R.held.letGo();
  }
  const hold = o => {
    o.hand = true;
    o.v = 0;
    if (o.kind === 'cup') {
      if (o.on) {
        grab.z = o.z = o.y - o.on.y;
        o.on = null;
      }
      Object.assign(o, { a: 0, va: 0, vx: 0, hits: 0, down: false, tip: null, by: null });
    }
  };
  function pointerMove(x, y, his = false) {
    R.ptr = { x, y };
    if (!grab) {
      const o = mine(under(x, y), his);
      R.over = o && !o.kind && !o.pick ? o : null;
      if (R.over) rub(R.over, x);
      if (R.basket.open && !inside(card(), x, y, 90) && !inside(basketRect(), x, y, 60)) R.basket.open = Math.min(R.basket.open, R.t + 1200);
      else if (R.basket.open) R.basket.open = R.t + 6000;
      return o ? (o.kind || o.pick ? 'grab' : 'pointer') : '';
    }
    if (R.held.cat) {
      R.held.move(x, y);
      return 'grabbing';
    }
    if (Math.hypot(x - grab.x0, y - grab.y0) > 5) grab.moved = true;
    if (!grab.moved) return;
    let o = grab.o;
    if (o?.kind === 'lost') return 'pointer';
    if (o && !o.kind && !o.pick) {
      lift(o, x, y);
      return R.held.cat ? 'grabbing' : '';
    }
    if (o?.pick === 'home' || o?.pick === 'tidy' || o?.pick === 'none') return 'pointer';
    if (o?.pick === 'dot' || o?.pick === 'can') return 'pointer';
    if (HIS.has(o?.pick)) {
      R.basket.open = 0;
      grab = null; // from here on it is his: the ball in your hand, to throw; the others come to him by themselves
      give(o.pick, { x, y });
      return 'grabbing';
    }
    if (o?.pick) {
      // out of the basket, into the room, in your hand
      const k = o.pick;
      if (k !== 'fish' && k !== 'tree' && k !== 'cup' && R[k]) {
        grab.o = R[k];
      } else if (k === 'tree') {
        grab.o = put(k, x, { hand: true, y });
      } else grab.o = put(k, x, { z: Math.max(0, R.B - y), now: Math.max(0.4 * R.S, R.B - y), high: 0.9 * R.S });
      o = grab.o;
      grab.dx = 0;
      grab.dy = 0;
      grab.out = true;
      hold(o);
      if (k === 'wand') {
        o.held = true;
        o.ptr = { x, y };
      }
      R.basket.open = 0;
    }
    if (!o?.kind) return '';
    if (o.kind === 'wand') {
      o.ptr = { x, y };
      tease();
      return 'grabbing';
    }
    if (o.kind === 'tree') {
      o.x = x;
      o.y = y;
      return 'grabbing';
    }
    o.x = x + (grab.dx || 0);
    if (o.kind !== 'basket') o.z = Math.max(0, grab.out ? o.y - y - 0.1 * R.S : grab.z + grab.y0 - y);
    within(o);
    return 'grabbing';
  }
  const rest = out => (R.calls ? onRest(out) : home(out));
  function pointerUp() {
    const Q = grab;
    grab = null;
    if (R.held.cat) {
      letGo();
      return 'carried';
    }
    if (!Q || !Q.o || Q.o.guest) return null;
    let o = Q.o;
    if (o.kind === 'lost') {
      if (!Q.moved) void R.mail.press(o);
      return 'lost';
    }
    if (o.pick === 'none') return 'pick';
    if (o.pick === 'home') {
      R.basket.open = 0;
      if (!Q.moved) rest(!R.out);
      return 'pick';
    }
    if (HIS.has(o.pick)) {
      R.basket.open = 0;
      give(o.pick);
      return 'pick';
    }
    if (o.pick === 'tidy') {
      R.basket.open = 0;
      if (!Q.moved) clearUp();
      return 'pick';
    }
    if (o.pick === 'dot') {
      R.basket.open = 0;
      light();
      return 'pick';
    }
    if (o.pick === 'can') {
      R.basket.open = 0;
      open(Q.moved ? R.ptr.x : R.W / 2, Q.moved);
      return 'pick';
    }
    if (o.pick) {
      if (o.pick === 'tree') {
        const u = [2.6, 5.4, 8.2, 11]
          .flatMap(h => [
            [1, h],
            [-1, h],
          ])
          .find(([s, h]) => !R.shelves.some(q => q.side === s && Math.abs(q.up - h * R.S) < 1.6 * R.S)) || [1, 3];
        put('tree', 0, { side: u[0], up: u[1] * R.S }).fresh = true;
      } else if (o.pick === 'cup') {
        const s = free();
        const n = put('cup', s ? end(s) : clamp(R.basket.x + (R.basket.x > R.W / 2 ? -3 : 3) * R.S, R.L, R.R));
        n.z = s ? n.y - s.y + 0.8 * R.S : 1.2 * R.S;
      } else if (o.pick !== 'fish' && R[o.pick]) away(R[o.pick]);
      else {
        const n = put(o.pick, clamp(R.basket.x + (R.basket.x > R.W / 2 ? -1 : 1) * rr(2.6, 4.5) * R.S, R.L, R.R), {
          z: o.pick === 'wand' ? 0 : 1.2 * R.S,
        });
        n.fresh = true;
      }
      onSave();
      return 'pick';
    } // a click on it: out by itself, or away
    if (!o.kind) {
      if (!Q.moved) (R.calls ? onCall : stroke)(o);
      return 'cat';
    }
    if (o.kind === 'basket') {
      if (!Q.moved && R.bare) rest(false);
      else if (!Q.moved && !R.propsHidden) R.basket.open = R.basket.open ? 0 : R.t + 6000;
      onSave();
      return 'basket';
    }
    if (o.kind === 'wand') {
      const x = R.tip().x;
      o.held = o.hand = false;
      o.ptr = null;
      o.x = x;
      o.now = clamp(o.y - R.tip().y, 0.4 * R.S, R.H * 0.8);
      o.high = clamp(o.now, 0.7 * R.S, 1.5 * R.S);
      if (!Q.moved) o.high = 0.9 * R.S;
      o.side = x > R.W / 2 ? -1 : 1;
      within(o);
      o.ax0 = null;
    } else {
      o.hand = false;
      o.held = o.kind === 'fish' ? o.held : false;
    }
    if (o.kind === 'tree' && Q.moved) {
      o.side = o.x > R.W / 2 ? 1 : -1;
      o.up = room4(o, R.T - o.y);
      pin(o);
    }
    if (Q.moved && (!R.propsHidden || (R.basket.see ?? 1) > 0.05) && inside(basketRect(), R.ptr.x, R.ptr.y, 0.25 * R.S)) {
      away(o);
      return 'away';
    }
    o.fresh = Q.moved && o.kind !== 'cup';
    if (o.kind === 'cup') {
      // let go at a board, a little under it too: it stands there (your pointer is where its foot is, about)
      const at = o.y - o.z,
        b = R.shelves.filter(q => !q.hand && Math.abs(q.x - o.x) < q.w / 2 + 0.1 * R.S && at > q.y - 1 && at < q.y + 0.4 * R.S).sort((a, c) => c.y - a.y)[0];
      if (b) o.z = o.y - b.y + 1;
      o.z ||= 0.01;
    }
    onSave();
    return 'thing';
  }
  function pointerCancel() {
    const o = grab?.o;
    letGo();
    if (o?.kind && o.kind !== 'lost') {
      o.hand = false;
      if (o.kind !== 'fish') o.held = false;
      if (o.kind === 'wand') {
        o.ptr = null;
        within(o);
      }
      if (o.kind === 'tree') pin(o);
    }
    grab = null;
  }
  /** your hand goes to and fro on him: he is stroked, as 小导演 is */
  let rubbed = null;
  function rub(c, x) {
    if (rubbed?.c !== c || R.t - rubbed.t > 700) rubbed = { c, x, t: R.t, d: 0, n: 0 };
    const dx = x - rubbed.x;
    if (Math.abs(dx) < 0.08 * R.S) return;
    if (Math.sign(dx) !== rubbed.d) rubbed.n++;
    Object.assign(rubbed, { x, t: R.t, d: Math.sign(dx) });
    if (rubbed.n < 4) return;
    rubbed = null;
    stroke(c);
  }
  function stroke(c) {
    R.hearts(c, 3);
    const of = h => ({ FS: 'fs-pet', SS: 'ss-pet', NAP: 'nap-pet' })[h],
      n = of(c.hub);
    if (c.moving || c.fly || !n || !c.C[n] || c.busy === 'pet') return;
    c.want({
      name: 'pet',
      go: function* () {
        if (of(c.hub) !== n) return;
        yield* c.play(n);
        c.hub = c.C[n].to || c.hub;
        c.show('hub-' + c.hub, 0);
        yield* c.rest();
      },
    });
  }

  // ---------------------------------------------------------------- out of your way
  const NEAR = 2,
    CLICK = 160,
    STAY = 380,
    THIN = 0.28;
  /** Your hand comes to him and stays: then he is there to be stroked, till it has left. A cat who walks in under a hand at
   * rest lets it through until it moves: you were there first. Where a click opens something (小导演's card), it has to reach him
   * at once. */
  function wanted(c, dt) {
    if (R.dot) {
      c.yours = false; // your pointer is the dot now, not a hand
      return { on: false, thin: false };
    }
    const on = c.hit(R.ptr.x, R.ptr.y);
    if (Math.hypot(R.ptr.x - R.rest.x, R.ptr.y - R.rest.y) > 7) R.rest = { ...R.ptr, t: R.t };
    if (!on) c.since = null;
    else c.since ??= R.t;
    const came = on && R.rest.t >= c.since - 300;
    if ((came && R.t - R.rest.t > (c.guest || R.calls ? CLICK : STAY)) || grab?.o === c) {
      c.yours = true;
      c.gone = 0;
    } else if (c.yours && !on && (c.gone = (c.gone || 0) + dt) > 450) c.yours = false;
    return { on, thin: on && !c.yours };
  }
  function see(o, to, dt) {
    if (R.still) {
      o.see = to;
      return;
    }
    o.see = (o.see ?? 1) + (to - (o.see ?? 1)) * (1 - Math.exp(-dt / (to < (o.see ?? 1) ? 70 : 260)));
    if (Math.abs(o.see - to) < 0.01) o.see = to;
  }
  function wayOut(dt) {
    const bare = R.bare,
      hide = R.propsHidden,
      hideThings = bare || hide,
      floor = R.quiet && !R.dock ? 0.35 : 1; // you are typing, and it stands where you look
    see(R.propsFade, hide ? 0 : 1, dt);
    see(R.basket, grab?.o === R.basket ? 1 : hide ? 0 : R.basket.open || inside(basketRect(), R.ptr.x, R.ptr.y) ? 1 : floor, dt);
    if (R.can) see(R.can, hide ? 0 : floor, dt);
    for (const o of [...R.fish, ...R.cups])
      see(o, o.hand || grab?.o === o ? 1 : hideThings ? 0 : o.on ? (R.edge.find(e => e.side === o.on.side).see ?? 1) : floor, dt);
    for (const c of [...R.cats, ...guests]) {
      // 小导演 on his box or up the wall too: he is not on the floor with them, but your hand can be on him
      const w = wanted(c, dt);
      see(c, w.thin ? THIN : R.quiet && !c.yours && !c.on && !R.dock ? 0.35 : 1, dt);
    }
    for (const o of [R.wand, R.mat])
      if (o) see(o, o.hand || o.ptr || grab?.o === o ? 1 : hideThings ? 0 : R.quiet && (o.kind !== 'mat' || !R.dock) ? 0.3 : 1, dt);
    for (const e of R.edge) {
      const near = !grab && !R.basket.open && (e.side < 0 ? R.ptr.x < NEAR * R.S : R.ptr.x > R.W - NEAR * R.S) && R.ptr.x >= 0 && R.ptr.x <= R.W;
      see(e, hideThings ? 0 : near ? 0.22 : R.quiet ? 0.4 : 1, dt);
    } // you want something at that edge (a scroll bar, a list): it steps back
    for (const o of R.shelves) {
      const on = inside(shelfRect(o), R.ptr.x, R.ptr.y, 4);
      if ((on && R.t - R.rest.t > STAY) || grab?.o === o) {
        o.yours = true;
        o.gone = 0;
      } else if (o.yours && !on && (o.gone = (o.gone || 0) + dt) > 450) o.yours = false;
      see(o, o.hand || grab?.o === o ? 1 : hideThings ? 0 : o.yours ? 1 : (R.edge.find(e => e.side === o.side).see ?? 1), dt);
    }
  }

  // ---------------------------------------------------------------- time
  function step(dt) {
    R.t += dt;
    if (grab?.o && !R.held.cat && !grab.moved && !grab.o.kind && !grab.o.pick && R.t - grab.t > LONG) lift(grab.o, R.ptr.x, R.ptr.y);
    R.held.step(dt);
    for (const { c, rect: r } of R.held.all) {
      if (c.guest) continue;
      Object.assign(c, { x: r.x + r.w / 2, y: R.T + 0.5 * R.lane });
      c.air = Math.max(0, c.y - r.y - r.h); // for the shadow under him
    }
    for (const q of R.held.loose) {
      const s = catching(q);
      if (q.settled(dt, s ? s.y + TUCK * R.S : undefined)) setDown(q);
    }
    R.mail.step(dt);
    if (R.dot) {
      if (Math.hypot(R.ptr.x - R.dot.x, R.ptr.y - R.dot.y) > 3) R.dot.t = R.t;
      if (dt > 0) R.dot.v += ((R.ptr.x - R.dot.x) / dt - R.dot.v) * Math.min(1, dt / 220);
      // and slower: about where your hand plays, and where the whole of it is going
      const k = Math.min(1, dt / 700),
        mx = R.dot.mx + (R.ptr.x - R.dot.mx) * k;
      if (dt > 0) R.dot.u += ((mx - R.dot.mx) / dt - R.dot.u) * k;
      Object.assign(R.dot, { x: R.ptr.x, y: R.ptr.y, mx });
      if (R.t - R.dot.t > DOT_REST) light(false);
      else
        for (const c of R.cats)
          if (c.busy !== 'dot' && c.mind.free('dot') && (!c.asleep || Math.hypot(c.mid - R.dot.x, c.y - R.dot.y) < 1.2 * R.S)) spot(c);
    }
    if (R.can && (R.t > R.can.till || R.can.eaten >= 1)) R.can = null;
    // he was on his way somewhere when it was opened, and stopped short of his place: once more
    if (R.can && R.t > (R.can.again || R.can.t + 1500))
      for (const g of guests)
        if (R.can.at.has(g) && !g.moving && Math.abs(g.x - R.can.at.get(g)) > 0.3 * R.S) {
          R.can.again = R.t + 3000;
          g.call(R.can.at.get(g));
        }
    for (const o of R.cups) {
      fall(o, dt / 1000);
      if (o.fresh && !o.hand && !o.z) {
        o.fresh = false;
        news(o);
      }
    }
    for (const l of R.later.filter(q => q.t <= R.t)) {
      R.later.splice(R.later.indexOf(l), 1);
      l.f();
    }
    if (R.basket.open && R.t > R.basket.open) R.basket.open = 0;
    const s = dt / 1000,
      w = R.wand;
    if (w) {
      w.side ??= w.x > R.W / 2 ? -1 : 1;
      const px = w.ax;
      if (w.ptr) {
        const tx = w.ptr.x - w.side * -0.9 * R.S,
          ty = w.ptr.y - 0.55 * R.S,
          k = 1 - Math.exp(-dt / 45);
        w.ax += (tx - w.ax) * k;
        w.top += (ty - w.top) * k;
        w.x = w.ax;
        w.len = 1.05 * R.S;
        w.now = w.y - w.top - w.len - 0.48 * R.F;
        if (w.now < 0.3 * R.S) {
          w.len = Math.max(0.2 * R.S, w.len - (0.3 * R.S - w.now));
          w.now = w.y - w.top - w.len - 0.48 * R.F;
        }
      } else {
        const ask = w.ask && w.ask.t > R.t ? w.ask.h : w.high;
        w.now += (ask - w.now) * (1 - Math.exp(-dt / 320));
        stand_(w);
      }
      const pull = (w.ax - (w.ax0 ?? w.ax)) / Math.max(w.len, 40);
      w.ax0 = w.ax;
      w.th -= pull;
      w.v = (w.v || 0) + ((-1900 / Math.max(90, w.len)) * Math.sin(w.th) - 1.3 * (w.v || 0)) * s;
      w.th = clamp(w.th + w.v * s, -1.1, 1.1);
      if (!w.ptr) {
        if (Math.abs(w.th) > 0.7) {
          w.th = Math.sign(w.th) * 0.7;
          w.v *= -0.3;
        }
        if (w.ask && w.ask.t > R.t && Math.abs(w.th) < 0.02 && Math.abs(w.v) < 0.05) w.v += rr(-0.12, 0.12);
        if (!(w.ask && w.ask.t > R.t) && Math.abs(w.th) < 0.004 && Math.abs(w.v) < 0.02) w.th = w.v = 0;
      }
    }
    for (const o of [R.mat, ...R.fish])
      if (o && !o.hand && !(o.kind === 'fish' && o.held)) {
        if (o.z > 0) {
          o.v += G * R.S * s;
          o.z = Math.max(0, o.z - o.v * s);
          if (!o.z) o.v = 0;
        }
        if (!o.z && o.fresh) {
          o.fresh = false;
          news(o);
        }
      }
    if (w && !w.held && w.fresh) {
      w.fresh = false;
      news(w);
    }
    for (const o of R.shelves) {
      pin(o);
      const x = o.x,
        k = 1 - Math.exp(-dt / 70);
      if (!o.hand) {
        o.x += (o.ex - o.x) * k;
        o.y += (o.ey - o.y) * k;
        if (Math.abs(o.x - o.ex) + Math.abs(o.y - o.ey) < 0.4) {
          o.x = o.ex;
          o.y = o.ey;
          if (o.fresh) {
            o.fresh = false;
            news(o);
          }
        }
      }
      for (const c of R.cats)
        if (c.on === o && !c.fly) {
          c.x += o.x - x;
          c.y = o.y;
        }
    }
    for (const o of R.shelves.filter(q => q.leaving && !R.cats.some(c => c.on === q))) {
      R.shelves = R.shelves.filter(q => q !== o);
      onSave();
    }
    if (!R.still) for (const c of R.cats) c.update(dt);
    if (!R.still && R.behavior)
      for (const c of R.cats) {
        // somebody has sat down in him: he makes room soon, not when he has finished his nap
        const tight = idles(c) && !c.mind.stays() && c.mind.crowded();
        c.tight = tight ? (c.tight || 0) + dt : 0;
        if (c.tight > 700 && !c.next) c.want({ name: 'space', go: () => c.mind.space() });
      }
    if (R.cats.some(c => c.home)) R.cats = R.cats.filter(c => !c.home);
    if (!R.out) come(R.still);
    wayOut(dt);
    for (const m of R.marks) m.t += dt;
    R.marks = R.marks.filter(m => m.t < 1300);
  }

  const order = c => (c.fly ? 1e6 : c.on ? R.T + 0.01 : c.y);
  /** what a frame shows, so that nothing is painted when nothing changed */
  function key() {
    const f = v => Math.round(v * 4),
      w = R.wand;
    return [
      R.W,
      R.H,
      R.S,
      [...R.hiddenByHandoff].sort().join(':'),
      R.propsHidden ? 1 : 0,
      Math.round((R.propsFade.see ?? 1) * 50),
      R.over && [R.over.id, R.names[R.over.id], R.spoken.includes(R.over.id)].join(),
      R.out,
      R.kinds.length,
      R.mail.key(),
      R.held.key(),
      R.mail.under(R.ptr.x, R.ptr.y)?.id,
      R.bare && inside(basketRect(), R.ptr.x, R.ptr.y),
      R.basket.open ? 1 : 0,
      ...[R.basket, R.can, ...R.cups].map(o => o && Math.round((o.see ?? 1) * 50)),
      f(R.basket.x),
      R.basket.open ? [f(R.ptr.x) >> 4, f(R.ptr.y) >> 4] : 0,
      ...R.cats.flatMap(c => [
        c.clip,
        c.i,
        f(c.x),
        f(c.y),
        f(c.air),
        Math.round(c.lean * 60),
        c.facing,
        c.carry ? 1 : 0,
        Math.round((c.see ?? 1) * 50),
      ]),
      w && [f(w.ax), f(w.top), Math.round(w.th * 400), f(w.len), w.ptr && f(w.ptr.x), Math.round((w.see ?? 1) * 50)],
      ...[R.mat, ...R.shelves, ...R.fish].map(o => o && [f(o.x), o.kind === 'tree' ? f(o.y) : f(o.z), o.held ? 1 : 0, Math.round((o.see ?? 1) * 50)]),
      ...guests.map(q => Math.round((q.see ?? 1) * 50)),
      R.dot && [f(R.dot.x), f(R.dot.y)],
      R.can && [f(R.can.x), Math.round(Math.min(1, (R.t - R.can.t) / 700) * 40), Math.round(R.can.eaten * 20)],
      ...R.cups.map(o => [f(o.x), f(cupY(o)), Math.round(o.a * 40)]),
      ...R.edge.map(e => Math.round((e.see ?? 1) * 50)),
      ...R.marks.map(m => Math.round(m.t / 16)),
    ].join();
  }
  const win = r => {
    const x = Math.max(0, Math.floor(r.x)),
      y = Math.max(0, Math.floor(r.y)),
      x1 = Math.min(R.W, Math.ceil(r.x + r.w)),
      y1 = Math.min(R.H, Math.ceil(r.y + r.h));
    return x1 > x && y1 > y ? { x, y, width: x1 - x, height: y1 - y } : null;
  };
  /** where a press is ours; the desktop's limits: 8 places, 15% of it */
  function hitRects(most = 8, area = Infinity) {
    if (R.propsHidden) {
      const w = R.wand,
        L = [];
      const px = R.ptr.x >= 0 ? R.ptr.x : (grab?.x ?? -1e4),
        py = R.ptr.y >= 0 ? R.ptr.y : (grab?.y ?? -1e4);
      if (w?.ptr) L.push({ x: w.ptr.x - 40, y: w.ptr.y - 40, w: 80, h: 80 });
      else if (grab?.o?.kind) L.push({ x: px - 40, y: py - 40, w: 80, h: 80 });
      if (R.held.cat) L.push({ x: px - 40, y: py - 40, w: 80, h: 80 });
      return L.filter(Boolean)
        .map(win)
        .filter(Boolean)
        .slice(0, Math.max(0, most))
        .filter(r => (area -= r.width * r.height) >= 0);
    }
    if (R.bare) return [win(basketRect())];
    const w = R.wand,
      L = [...R.cats.filter(c => c.yours && !R.hiddenByHandoff.has(c.id)).map(c => c.rect()), R.basket.open ? card() : null, basketRect()];
    if (w) {
      if (w.ptr) L.unshift({ x: w.ptr.x - 40, y: w.ptr.y - 40, w: 80, h: 80 });
      else L.push(feather());
    } else if (grab?.o?.kind) L.unshift({ x: R.ptr.x - 40, y: R.ptr.y - 40, w: 80, h: 80 });
    if (R.held.cat) L.unshift({ x: R.ptr.x - 40, y: R.ptr.y - 40, w: 80, h: 80 });
    L.push(...R.mail.rects());
    for (const f of R.fish) if (!f.held) L.push(fishRect(f));
    for (const o of R.cups) if (!o.hand) L.push(cupRect(o));
    for (const o of R.shelves) if (o.yours) L.push(shelfRect(o));
    if (R.mat) L.push(matRect(R.mat));
    if (w && !w.ptr) L.push(foot());
    const p = R.ptr,
      far = r => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.width), Math.max(r.y - p.y, 0, p.y - r.y - r.height));
    return L.filter(Boolean)
      .map(win)
      .filter(Boolean)
      .sort((a, b) => far(a) - far(b))
      .slice(0, Math.max(0, most))
      .filter(r => (area -= r.width * r.height) >= 0);
  }
  const snapshot = () => ({
    v: 1,
    edges: true,
    ...(R.out ? { out: true } : {}),
    basket: R.basket.x / R.W,
    things: things()
      .filter(o => !o.leaving)
      .map(o =>
        o.kind === 'tree'
          ? { k: 'tree', side: o.side, up: o.up / R.S }
          : o.on
            ? { k: 'cup', side: o.on.side, up: o.on.up / R.S }
          : { k: o.kind, x: o.x / R.W, h: o.kind === 'wand' ? o.high / R.S : undefined },
      ),
  });
  const restore = s => {
    clear();
    if (s?.v !== 1 || !Array.isArray(s.things)) return dress();
    if (Number.isFinite(s.basket)) R.basket.x = s.basket * R.W;
    within(R.basket);
    {
      for (const o of s.things)
        if (o.k === 'tree') {
          if (Number.isFinite(o.up)) put('tree', 0, { side: o.side < 0 ? -1 : 1, up: o.up * R.S });
        } else if (LIES.has(o.k)) put(o.k, (Number.isFinite(o.x) ? o.x : 0.5) * R.W, { high: (o.h || 0.9) * R.S });
    }
    if (!s.edges) dress();
    for (const o of s.things)
      if (o.k === 'cup') {
        const t = Number.isFinite(o.up) && R.shelves.find(q => q.side === (o.side < 0 ? -1 : 1) && Math.abs(q.up - o.up * R.S) < 0.6 * R.S);
        put('cup', t ? end(t) : (Number.isFinite(o.x) ? o.x : 0.5) * R.W).on = t || null;
      }
    if (!!s.out !== R.out) home(!!s.out);
  };
  /** what lies about is gone, for another scene */
  function clear() {
    setAllDown();
    for (const c of R.cats) {
      if (c.on || c.carry) c.want({ name: 'rest', go: () => (c.on ? c.mind.down() : c.mind.stay()) }, true);
      c.carry = null;
    }
    Object.assign(R, { wand: null, mat: null, fish: [], shelves: [], cups: [], dot: null, can: null });
    R.uses.clear();
    grab = null;
  }
  /** the edges as they are the first time */
  const dress = () => {
    for (const [side, up] of FIRST) if (up * R.S < R.H - 2.5 * R.S) put('tree', 0, { side, up: up * R.S });
  };
  /** hide cats currently in flight or inside the browser living room so each cat exists in one place at a time */
  function setHandoffHidden(ids) {
    R.hiddenByHandoff = new Set(Array.isArray(ids) ? ids : []);
    if (R.over && R.hiddenByHandoff.has(R.over.id)) R.over = null;
  }
  /** fade desktop props (cat tree, basket, toys) out once all cats are in the browser room, keeping any prop currently held in hand */
  function setPropsHidden(hidden) {
    const next = !!hidden;
    R.propsHidden = next;
    if (next) {
      if (grab?.o !== R.basket) R.basket.open = 0;
      if (R.dot) light(false);
      if (R.over) R.over = null;
    }
  }
  /** land a cat returning from the browser living room calmly on the desktop floor */
  function placeFromHandoff(id, x, y, facing, hub = 'SS') {
    R.hiddenByHandoff.delete(id);
    if (!R.W) return;
    let c = R.cats.find(q => q.id === id);
    if (!c) {
      const entry = cast?.find(([cid]) => cid === id);
      if (!entry) return;
      c = new Cat(entry[0], entry[1], entry[2], R);
      R.cats.push(c);
      new Mind(c, R);
    }
    if (c.carry) c.mind.drop(c.carry);
    c.life?.return?.();
    const targetHub = c.C['hub-' + hub] ? hub : 'SS';
    Object.assign(c, {
      on: null,
      land: null,
      aim: null,
      eye: null,
      goal: null,
      next: null,
      moving: false,
      glide: null,
      fly: null,
      air: 0,
      leaving: false,
      home: false,
      acc: 0,
      ms: 0,
      busy: 'rest',
      hub: targetHub,
      x: clamp(Number.isFinite(x) ? x : R.W * 0.5, R.L, R.R),
      y: clamp(Number.isFinite(y) ? y : R.T + 0.5 * (R.B - R.T), R.T, R.B),
      facing: facing < 0 ? -1 : 1,
    });
    c.show('hub-' + targetHub, 0);
    c.life = c.mind.life(0);
  }
  const paint = createPainter(R, art, { cupY, card, basketRect, shelfRect, inside, order, holding: () => !!grab });
  return Object.assign(R, {
    dress,
    setHandoffHidden,
    setPropsHidden,
    placeFromHandoff,
    card,
    /** the basket as it stands in the window */
    basketAt: () => win(basketRect()),
    heldAt: c => (c.held ? win(c.held.rect) : null),
    gather,
    arrive,
    stand,
    home,
    clearUp,
    stroke,
    light,
    open,
    layout,
    step,
    back: paint.back,
    front: paint.front,
    key,
    hitRects,
    holding: () => !!grab,
    under,
    press,
    pointerDown,
    atBasket,
    pointerMove,
    pointerUp,
    pointerCancel,
    put,
    away,
    snapshot,
    restore,
    things,
  });
}
