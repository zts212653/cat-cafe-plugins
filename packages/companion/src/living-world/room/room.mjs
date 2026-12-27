// 猫猫球's other cats (F336; the owner 12-27 「应该是你们在我的电脑屏幕玩」「一框玩具……猫猫球就应该变成这样」「屏幕的边缘完全可以装饰成猫爬架」): 宪宪, 砚砚 and 奶盖 beside
// 小导演, a basket of toys, and the edges of the screen as their cat tree. The mount (mount.mjs) gives size, time, pointer and a
// canvas, and asks where a press is ours. Window px; the floor is the window's bottom edge, before the Dock where there is one.
// Every thing has x, y (the strip of floor it stands on), z (how high over it) and falls when let go.
import { Cat, clamp, rr, rnd } from './cat.mjs';
import { Mind, setTimeoutSim } from './mind.mjs';
import { ART, createPainter } from './draw.mjs';

export const KINDS = [
  ['wand', '逗猫棒'],
  ['mat', '小毯子'],
  ['fish', '小鱼干'],
  ['tree', '猫爬架'],
  ['home', '先回家'],
];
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

/** guests: who else is on the floor and has a mind of his own (小导演, guest.mjs). The others see him; the room does not move him. */
export function createRoom({ art, guests = [], onSave = () => {} }) {
  let cast = null;
  const R = {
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
    ptr: { x: -1e4, y: -1e4 },
    dock: 0,
    quiet: false,
    rest: { x: -1e4, y: -1e4, t: 0 },
    /** everybody on the floor, the guests too */
    get all() {
      return [...this.cats, ...guests.filter(q => q.here)];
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

  function layout(W, H, stand = R.S) {
    if (!(W > 60 && H > 60) || (W === R.W && H === R.H && stand === R.asked)) return;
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
  /** in from the edges, on their own feet; still: they sit there already */
  function come(still = false) {
    if (!cast || !R.W || R.out || R.cats.length) return;
    cast.forEach(([id, name, pack], i) => {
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
    for (const c of R.cats) {
      Object.assign(c, { glide: null, fly: null, air: 0, moving: false, on: null, hub: 'SS', x: clamp(c.x, R.L, R.R), y: clamp(c.y, R.T, R.B) });
      if (c.carry) c.mind.drop(c.carry);
      c.life = c.mind.life();
      c.show('hub-SS', 0);
    }
  }
  /** all three go home, or come back (the last place in the basket's card) */
  function home(out = !R.out) {
    R.out = out;
    if (!out) for (const c of R.cats) c.leaving = false;
    else
      for (const c of R.cats) {
        c.leaving = true;
        c.next = { name: 'home', go: () => c.mind.home(), jolt: true };
      }
    come();
    onSave();
  }
  const things = () => [R.wand, R.mat, ...R.shelves, ...R.fish].filter(Boolean);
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
    if (kind === 'fish') {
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
      }
    }
    within(o);
    return o;
  }
  const within = o => {
    if (o.kind === 'tree') return;
    const m = { mat: matW() / 2, wand: 0.4 * R.S, fish: 0.3 * R.S, basket: 0.6 * R.S }[o.kind];
    o.x = clamp(o.x, m, R.W - m);
    if (o.kind === 'wand') stand_(o);
  };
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
    if (o.kind === 'fish') {
      if (o.held) o.held.carry = null;
      R.fish = R.fish.filter(f => f !== o);
    } else if (R[o.kind] === o) R[o.kind] = null;
    for (const c of [...(R.uses.get(o)?.keys() || [])]) c.want({ name: 'rest', go: () => c.mind.stay() });
    R.uses.delete(o);
    onSave();
  }

  // ---------------------------------------------------------------- the basket: a click opens it, you pull a thing out of it, and drag it back in
  const cell = () => Math.max(64, 0.7 * R.S);
  function card() {
    const c = cell(),
      w = c * KINDS.length + 16,
      h = c + 26,
      x = clamp(R.basket.x - w / 2, 8, R.W - w - 8),
      y = R.basket.y - 1.05 * R.S - h;
    return { x, y, w, h, c };
  }
  const basketRect = () => ({ x: R.basket.x - 0.55 * R.S, y: R.basket.y - 0.8 * R.S, w: 1.1 * R.S, h: 0.8 * R.S });
  const inside = (r, x, y, m = 0) => x > r.x - m && x < r.x + r.w + m && y > r.y - m && y < r.y + r.h + m;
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
  const matRect = m => ({ x: m.x - m.w / 2, y: m.y - m.z - m.w * 0.085, w: m.w, h: m.w * 0.17 });
  function under(x, y) {
    if (R.basket.open) {
      const k = card();
      if (inside(k, x, y)) {
        const i = Math.floor((x - k.x - 8) / k.c);
        return { pick: KINDS[clamp(i, 0, KINDS.length - 1)][0] };
      }
    }
    if (R.wand && (inside(feather(), x, y, 4) || inside(foot(), x, y))) return R.wand;
    const c = [...R.cats].sort((a, b) => order(b) - order(a)).find(q => q.yours && q.hit(x, y)),
      f = R.fish.find(q => !q.held && inside(fishRect(q), x, y, 5));
    if (f && (!c || f.y >= c.y)) return f;
    if (c) return c;
    if (inside(basketRect(), x, y)) return R.basket;
    const h = R.shelves.find(q => q.yours && !q.leaving && inside(shelfRect(q), x, y, 4));
    if (h) return h;
    return R.mat && inside(matRect(R.mat), x, y) ? R.mat : null;
  }
  let grab = null;
  function pointerDown(x, y) {
    const o = under(x, y);
    grab = { o, x, y, x0: x, y0: y, moved: false };
    if (!o) {
      R.basket.open = 0;
      return false;
    }
    if (o.kind) {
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
  const hold = o => {
    o.hand = true;
    o.v = 0;
  };
  function pointerMove(x, y) {
    R.ptr = { x, y };
    if (!grab) {
      const o = under(x, y);
      R.over = o && !o.kind && !o.pick ? o : null;
      if (R.basket.open && !inside(card(), x, y, 90) && !inside(basketRect(), x, y, 60)) R.basket.open = Math.min(R.basket.open, R.t + 1200);
      else if (R.basket.open) R.basket.open = R.t + 6000;
      return o ? (o.kind || o.pick ? 'grab' : 'pointer') : '';
    }
    if (Math.hypot(x - grab.x0, y - grab.y0) > 5) grab.moved = true;
    if (!grab.moved) return;
    let o = grab.o;
    if (o?.pick === 'home') return 'pointer';
    if (o?.pick) {
      // out of the basket, into the room, in your hand
      const k = o.pick;
      if (k !== 'fish' && k !== 'tree' && R[k]) {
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
  function pointerUp() {
    const Q = grab;
    grab = null;
    if (!Q || !Q.o) return null;
    let o = Q.o;
    if (o.pick === 'home') {
      R.basket.open = 0;
      if (!Q.moved) home();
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
      if (!Q.moved) stroke(o);
      return 'cat';
    }
    if (o.kind === 'basket') {
      if (!Q.moved) R.basket.open = R.basket.open ? 0 : R.t + 6000;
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
    if (Q.moved && inside(basketRect(), R.ptr.x, R.ptr.y, 0.25 * R.S)) {
      away(o);
      return 'away';
    }
    o.fresh = Q.moved;
    onSave();
    return 'thing';
  }
  function pointerCancel() {
    const o = grab?.o;
    if (o?.kind) {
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
   * rest lets it through until it moves: you were there first. 小导演 opens the card, so a plain click has to reach him. */
  function wanted(c, dt) {
    const on = c.hit(R.ptr.x, R.ptr.y);
    if (Math.hypot(R.ptr.x - R.rest.x, R.ptr.y - R.rest.y) > 7) R.rest = { ...R.ptr, t: R.t };
    if (!on) c.since = null;
    else c.since ??= R.t;
    const came = on && R.rest.t >= c.since - 300;
    if ((came && R.t - R.rest.t > (c.guest ? CLICK : STAY)) || grab?.o === c) {
      c.yours = true;
      c.gone = 0;
    } else if (c.yours && !on && (c.gone = (c.gone || 0) + dt) > 450) c.yours = false;
    return { on, thin: on && !c.yours };
  }
  function see(o, to, dt) {
    o.see = (o.see ?? 1) + (to - (o.see ?? 1)) * (1 - Math.exp(-dt / (to < (o.see ?? 1) ? 70 : 260)));
    if (Math.abs(o.see - to) < 0.01) o.see = to;
  }
  function wayOut(dt) {
    for (const c of R.all) {
      const w = wanted(c, dt);
      see(c, w.thin ? THIN : R.quiet && !c.yours && !c.on && !R.dock ? 0.35 : 1, dt);
    }
    for (const o of [R.wand, R.mat]) if (o) see(o, R.quiet && !o.hand && (o.kind !== 'mat' || !R.dock) ? 0.3 : 1, dt);
    for (const e of R.edge) {
      const near = !grab && !R.basket.open && (e.side < 0 ? R.ptr.x < NEAR * R.S : R.ptr.x > R.W - NEAR * R.S) && R.ptr.x >= 0 && R.ptr.x <= R.W;
      see(e, near ? 0.22 : R.quiet ? 0.4 : 1, dt);
    } // you want something at that edge (a scroll bar, a list): it steps back
    for (const o of R.shelves) {
      const on = inside(shelfRect(o), R.ptr.x, R.ptr.y, 4);
      if ((on && R.t - R.rest.t > STAY) || grab?.o === o) {
        o.yours = true;
        o.gone = 0;
      } else if (o.yours && !on && (o.gone = (o.gone || 0) + dt) > 450) o.yours = false;
      see(o, o.yours || o.hand ? 1 : (R.edge.find(e => e.side === o.side).see ?? 1), dt);
    }
  }

  // ---------------------------------------------------------------- time
  function step(dt) {
    R.t += dt;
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
        const tight = !c.moving && !c.on && !c.leaving && c.busy === 'rest' && c.mind.crowded();
        c.tight = tight ? (c.tight || 0) + dt : 0;
        if (c.tight > 700 && !c.next) c.want({ name: 'space', go: () => c.mind.space() });
      }
    if (R.cats.some(c => c.home)) R.cats = R.cats.filter(c => !c.home);
    if (!R.out && !R.cats.length) come(R.still);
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
      R.over?.id,
      R.out,
      R.basket.open ? 1 : 0,
      f(R.basket.x),
      R.basket.open ? f(R.ptr.x) >> 4 : 0,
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
    const w = R.wand,
      L = [...R.cats.filter(c => c.yours).map(c => c.rect()), R.basket.open ? card() : null, basketRect()];
    if (w) {
      if (w.ptr) L.unshift({ x: w.ptr.x - 40, y: w.ptr.y - 40, w: 80, h: 80 });
      else L.push(feather());
    } else if (grab?.o?.kind) L.unshift({ x: R.ptr.x - 40, y: R.ptr.y - 40, w: 80, h: 80 });
    for (const f of R.fish) if (!f.held) L.push(fishRect(f));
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
        } else if (KINDS.some(k => k[0] === o.k)) put(o.k, (Number.isFinite(o.x) ? o.x : 0.5) * R.W, { high: (o.h || 0.9) * R.S });
    }
    if (!s.edges) dress();
    if (!!s.out !== R.out) home(!!s.out);
  };
  /** what lies about is gone, for another scene */
  function clear() {
    for (const c of R.cats) {
      if (c.on || c.carry) c.want({ name: 'rest', go: () => (c.on ? c.mind.down() : c.mind.stay()) }, true);
      c.carry = null;
    }
    Object.assign(R, { wand: null, mat: null, fish: [], shelves: [] });
    R.uses.clear();
    grab = null;
  }
  /** the edges as they are the first time */
  const dress = () => {
    for (const [side, up] of FIRST) if (up * R.S < R.H - 2.5 * R.S) put('tree', 0, { side, up: up * R.S });
  };
  const paint = createPainter(R, art, { KINDS, card, basketRect, shelfRect, inside, order, holding: () => !!grab });
  return Object.assign(R, {
    dress,
    arrive,
    stand,
    home,
    layout,
    step,
    back: paint.back,
    front: paint.front,
    key,
    hitRects,
    holding: () => !!grab,
    under,
    pointerDown,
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
