// What each of the three does, by himself and with the others. His ways: docs/discussions/2026-11-08-living-cat/2026-12-23-living-cats-v1-spec.md 「每只猫自己的样子」
import { CUT, BLOCK, rr, rnd, pick, clamp } from './cat.mjs';
import { GAME, chase, dine, shove } from './games.mjs';

// notice: how long before he goes for something new [ms]; keen: how much he wants a thing; loll: how he likes to lie about; paw: how often he pats another cat
export const WAYS = {
  xx: { notice: [350, 1100], wand: 1.5, fish: 1.2, mat: 0.9, tree: 1, visit: 0.5, wander: 0.45, loll: 0.6, paw: 0.25 }, // 宪宪: curious, trips, acts as if nothing had happened
  yy: { notice: [1800, 3400], wand: 0.9, fish: 0.8, mat: 1.2, tree: 1.1, visit: 0.4, wander: 0.25, loll: 0.8, paw: 0.2 }, // 砚砚: looks first, moves later
  ss: { notice: [60, 260], wand: 1.6, fish: 1.3, mat: 0.6, tree: 1.3, visit: 0.8, wander: 0.8, loll: 0.35, paw: 0.55 }, // 奶盖: first to be there, cannot sit still
};

/** where each one's paw gets to when he bats, sitting [drawing px from where he sits, up from the floor], and at which drawings (measured 12-27) */
export const PAW = { xx: { x: 205, h: 205, at: [9] }, yy: { x: 215, h: 235, up: 385, at: [9, 27] }, ss: { x: 182, h: 235, at: [7] } };

export class Mind {
  constructor(cat, room) {
    Object.assign(this, { cat, room, way: WAYS[cat.id], bored: {}, met: new Map(), tired: rr(0.1, 0.5), since: 0 });
    cat.life = this.life();
    cat.mind = this;
  }
  *life(wait = rr(0, 600)) {
    const c = this.cat;
    yield wait;
    for (;;) {
      const b = c.next || this.choose();
      c.next = null;
      c.busy = b.name;
      try {
        yield* b.go();
      } catch (e) {
        if (e !== CUT && e !== BLOCK) throw e;
      } finally {
        b.done && b.done();
      }
      c.busy = '';
      if (!c.next) yield 16;
    }
  }
  tireless(n, ms) {
    this.bored[n] = this.room.t + ms * this.room.calm;
  }
  free(n) {
    return (this.bored[n] || 0) < this.room.t;
  }
  choose() {
    const { cat: c, room: r, way: w } = this,
      o = [],
      add = (p, name, go, done) => {
        if (c.on && name !== 'rest' && name !== 'down') p *= 0.3;
        if (p > 0) o.push({ p, name, go, done });
      }; // up there he stays a while
    if (c.leaving) return { name: 'home', go: () => this.home() };
    this.tired = clamp(this.tired + 0.04, 0, 1);
    if (!c.asleep && !c.on && this.inTheWay()) return { name: 'space', go: () => this.space() };
    const letter = r.mail.of(c.id);
    if (letter?.read) return { name: 'mail', go: () => this.mail() };
    if (!r.behavior) return { name: 'rest', go: () => this.stay() };
    if (this.stays()) return { name: 'rest', go: () => c.rest() };
    if (r.dot && this.free('dot')) add(30, 'dot', () => chase(this));
    if (r.can?.at.has(c)) add(30, 'can', () => dine(this, r.can));
    if (letter && !o.length) return { name: 'mail', go: () => this.mail() }; // what you wrote to him lies before him: he stays by it
    const cup = r.cups.find(q => r.stands(q) && !r.at(q).length);
    if (cup && this.free('cup'))
      add(
        3.2 * GAME[c.id].shove * (c.on === cup.on && c.on ? 6 : 1),
        'cup',
        () => (r.take(cup, c), shove(this, cup)),
        () => {
          c.eye = null;
          r.leave(cup, c);
        },
      );
    const wand = r.wand,
      mat = r.mat,
      fish = r.fish.find(
        f => !f.by && !f.held && this.free('fish' + f.n) && !(f.gift && r.t - f.gift.t < 9000 && f.gift.to !== c.id) && this.side(f),
      );
    if (wand && this.free('wand') && r.at(wand).length < 2 && r.low())
      add(
        3 * w.wand * (1 - 0.5 * this.tired),
        'wand',
        () => this.play(wand),
        () => r.leave(wand, c),
      );
    if (fish && !wand?.held)
      add(
        2.4 * w.fish,
        'fish',
        () => this.bring(fish),
        () => {
          if (fish.held === c) this.drop(fish);
          if (fish.by === c) fish.by = null;
        },
      );
    if (mat && r.at(mat).length < 3)
      add(
        2.2 * w.mat * (0.35 + this.tired),
        'mat',
        () => this.nest(mat),
        () => r.leave(mat, c),
      );
    const pals = r.all.filter(q => q !== c && !q.moving && !q.on);
    if (pals.length && this.free('visit') && !c.on) add(0.8 * w.visit, 'visit', () => this.visit(pick(pals)));
    const bed = pals.find(q => q.low && Math.abs(q.mid - c.x) > 0.9 * r.S && !c.on && this.landing(q, Math.sign(q.mid - c.x)));
    if (bed && this.free('over')) add(0.7 * w.wander, 'over', () => this.across(bed)); // somebody lies there: over him
    if (r.shelves.length && this.free('tree'))
      add(
        (c.on ? 0.8 : 2.2) * w.tree,
        'tree',
        () => this.up(),
        () => {
          c.aim = null;
        },
      );
    if (c.on && !c.on.hand) add(0.15 + 0.4 * (1 - this.tired), 'down', () => this.down());
    add((0.7 * w.wander) / r.calm, 'wander', () => this.wander());
    add(1.6 * r.calm, 'rest', () => this.stay());
    let q = rnd() * o.reduce((s, x) => s + x.p, 0);
    return o.find(x => (q -= x.p) <= 0) || o[o.length - 1];
  }

  // ---- getting there, with the others about
  /** how far left and right he may stand without the edge cutting him off */
  get L() {
    return Math.max(this.room.L, 0.64 * this.cat.tall);
  }
  get R() {
    return this.room.W - this.L;
  }
  /** where he can sit without being in somebody: as near as possible to x, y. Counts where the others are and where they are going */
  place(x, y, skip) {
    const c = this.cat,
      r = this.room,
      S = r.S;
    let best = null;
    const bad = (X, Y) =>
      r.all.some(q => {
        if (q === c || q.on) return false;
        const G = q.goal,
          X2 = G ? G.x : q.mid,
          Y2 = G ? G.y : q.y,
          dx = Math.abs(X - X2),
          dy = Math.abs(Y - Y2),
          n = 0.4 * c.tall + (q.low || q.hub === 'ST' ? q.half : 0.4 * q.tall);
        return (dx < n * (q === skip ? 0.95 : 1.1) && dy < r.lane * 1.05) || dx < 0.95 * n;
      }) ||
      r.held.shuns(X, 0.5 * c.tall) ||
      r.mail.lying.some(q => q.id !== c.id && Math.abs(X - q.x) < q.half + 0.3 * c.tall);
    for (let i = -12; i <= 12; i++)
      for (let j = -4; j <= 4; j++) {
        const X = x + i * 0.2 * S,
          Y = y + j * 0.5 * r.lane,
          cost = Math.abs(X - x) + 0.8 * Math.abs(Y - y);
        if (X < this.L || X > this.R || Y < r.T || Y > r.B || (best && cost >= best.cost) || bad(X, Y)) continue;
        best = { x: X, y: Y, cost };
      }
    return best;
  }
  /** he sits or lies half in front of or behind somebody: one of the two makes room */
  crowded() {
    const c = this.cat,
      S = this.room.S;
    return this.room.all.some(q => {
      if (q === c || q.moving || q.goal || q.on || (q.id > c.id && q.busy === 'space')) return false;
      const n = Math.min(c.half + q.half, 0.42 * (c.tall + q.tall));
      return Math.abs(c.mid - q.mid) < 0.8 * n;
    });
  }
  /** your hand is on him: he does not walk off, till it has lain there a while */
  stays() {
    const { cat: c, room: r } = this;
    return c.yours && r.t - r.rest.t < 15000 && !r.can && !r.wand?.held;
  }
  /** he cannot stay here: he sits in somebody, or where you want the place for yourself */
  inTheWay() {
    const c = this.cat;
    return !this.stays() && (this.crowded() || this.room.held.shuns(c.x, 0.5 * c.tall));
  }
  *space() {
    const c = this.cat,
      p = this.place(c.x, c.y);
    if (!p) return yield* this.wander(); // nothing free near by: past whoever sits beside him, to anywhere
    if (Math.abs(p.x - c.x) < c.least) yield* this.shift(p.x, p.y);
    else yield* this.go(p.x, p.y);
    yield* c.to('SS');
    yield* c.rest();
  }
  /** a place too near for a walk: one small jump */
  *shift(x, y) {
    const c = this.cat;
    if (Math.abs(x - c.x) < 0.1 * c.tall) return;
    yield* c.to('ST', 1.3);
    yield* c.face(Math.sign(x - c.x));
    c.goal = { x, y };
    try {
      yield* c.hop(x, y, 0.22 * c.tall);
    } finally {
      c.goal = null;
    }
  }
  /** who is in his way on the line to x1, y1: his body would go through theirs */
  ahead(x1, y1, skip) {
    const c = this.cat,
      d = Math.sign(x1 - c.x),
      S = this.room.S,
      x0 = c.x;
    return (
      this.room.all
        .filter(
          q =>
            q !== c &&
            q !== skip &&
            !q.moving &&
            (q.mid - x0) * d > 0.1 * S &&
            (x1 - q.mid) * d > -0.35 * S &&
            Math.abs(c.y + (y1 - c.y) * clamp((q.mid - x0) / (x1 - x0 || 1), 0, 1) - q.y) < this.room.lane,
        )
        .sort((a, b) => (a.mid - b.mid) * d)[0] || null
    );
  }
  /** the way there: straight, or with its middle part in the strip of floor where nobody is */
  route(x1, y1, skip) {
    const c = this.cat,
      r = this.room,
      S = r.S,
      d = Math.sign(x1 - c.x),
      D = Math.abs(x1 - c.x),
      e = Math.min(0.42 * D, 0.75 * S);
    if (!this.ahead(x1, y1, skip) || D < 1.2 * S) return [[x1, y1]];
    const O = r.all.filter(q => q !== c && !q.moving && (q.mid - c.x) * d > 0 && (x1 - q.mid) * d > 0);
    let best = null;
    for (let y = r.T; y <= r.B; y += r.lane / 3) {
      const cost = O.reduce((s, q) => s + 6 * Math.max(0, r.lane * 1.1 - Math.abs(y - q.y)), 0) + Math.abs(y - (c.y + y1) / 2) * 0.6 + rnd() * 6;
      if (!best || cost < best.cost) best = { y, cost };
    }
    return [
      [c.x + d * e, best.y],
      [x1 - d * e, best.y],
      [x1, y1],
    ];
  }
  *go(x1, y1, { skip = null, near = 0, sit = true, flat = false } = {}) {
    const c = this.cat;
    c.goal = null;
    if (c.on) yield* this.down(x1);
    if (sit) {
      const p = this.place(x1, y1, skip);
      if (!p || (near && Math.abs(p.x - x1) > near) || (flat && Math.abs(p.y - y1) > 0.6 * this.room.lane)) return false;
      x1 = p.x;
      y1 = p.y;
    }
    c.goal = { x: clamp(x1, this.L, this.R), y: clamp(y1, this.room.T, this.room.B) };
    try {
      return yield* this.travel(c.goal.x, c.goal.y, skip);
    } finally {
      c.goal = null;
    }
  }
  *travel(x1, y1, skip) {
    const c = this.cat,
      r = this.room,
      S = r.S;
    for (let t = 0; t < 10; t++) {
      const D = Math.abs(x1 - c.x),
        dy = Math.abs(y1 - c.y);
      if (D < 12 && dy < 0.4 * r.lane) return true;
      const d = Math.sign(x1 - c.x) || c.facing,
        o = this.ahead(x1, y1, skip);
      try {
        if (D < c.least || dy > 0.9 * D) {
          // too near for a step, or straight up the picture: a few steps away first, then back to it
          const n = Math.max(1.15 * c.least, 0.75 * dy, D < c.least ? c.least * 1.1 - D : 0),
            s = x1 + d * n < this.R && x1 + d * n > this.L ? d : -d,
            x = clamp(c.x + s * (s === d ? Math.max(n, D + c.least * 1.05) : n), this.L, this.R);
          if (Math.abs(x - c.x) < c.least * 0.8) return D < 0.5 * S;
          yield* c.walk(x, [[x, (c.y + y1) / 2]], { plain: true, watch: () => this.somebody(x, s) });
          continue;
        }
        if (o && o.low && !c.carry && this.landing(o, d) && (x1 - o.mid) * d > o.half + 0.5 * S) {
          const from = o.mid - d * (o.half + 0.52 * c.tall);
          if ((from - c.x) * d > c.least && Math.abs(o.y - c.y) < (from - c.x) * d) {
            yield* c.walk(from, [[from, o.y]], { watch: () => !o.low || this.somebody(from, d, o) });
            yield* c.to('ST');
            yield* c.face(d);
            if (o.low && this.landing(o, d)) yield* this.over(o, d);
            continue;
          }
        }
        if (o && !o.low && !this.met.has(o.id)) {
          // he is up: a look at each other first, then round him
          const stop = o.mid - d * (o.half + 1.15 * c.tall);
          if ((stop - c.x) * d > c.least) yield* c.walk(stop, [[stop, c.y]], { watch: () => this.somebody(stop, d, o) });
          this.met.set(o.id, r.t);
          setTimeoutSim(r, () => this.met.delete(o.id), 45000);
          yield* c.to('ST');
          yield* c.face(d);
          r.greet(c, o);
          yield* c.hold(rr(420, 850));
          continue;
        }
        yield* c.walk(x1, this.route(x1, y1, skip), { watch: () => this.somebody(x1, d, skip) });
        return true;
      } catch (e) {
        if (e !== BLOCK) throw e;
        const w = r.all.find(q => q !== c && q.moving && Math.abs(q.mid - c.mid) < 2.2 * S); // the two of them met: one lets the other go by
        for (let n = 0; n < (w && w.id < c.id ? 12 : 1) && (!n || (w.moving && (w.mid - c.mid) * d > -0.5 * S)); n++) yield* c.hold(rr(220, 420));
        const p = this.place(x1, y1, skip);
        if (p) {
          x1 = p.x;
          y1 = p.y;
          c.goal = { x: x1, y: y1 };
        }
      }
    }
    return Math.abs(x1 - c.x) < 0.6 * S && Math.abs(y1 - c.y) < r.lane;
  }
  somebody(x1, d, but) {
    const c = this.cat,
      S = this.room.S;
    return this.room.all.some(
      q =>
        q !== c &&
        q !== but &&
        (q.mid - c.mid) * d > 0.3 * S &&
        (q.mid - c.mid) * d < c.tall * (q.moving ? (q.facing === d ? 0.75 : 1.5) : 1) + q.half &&
        (x1 - q.mid) * d > -0.5 * S &&
        Math.abs(q.y - c.y) < this.room.lane * 0.9,
    );
  }
  landing(o, d) {
    const c = this.cat,
      r = this.room,
      x = o.mid + d * (o.half + 0.55 * c.tall);
    return (
      x > this.L &&
      x < this.R &&
      !r.all.some(q => q !== c && q !== o && Math.abs(q.mid - (x + o.mid) / 2) < q.half + 0.9 * c.tall && Math.abs(q.y - o.y) < 1.7 * r.lane)
    );
  }
  *across(o) {
    const d = Math.sign(o.mid - this.cat.x);
    this.tireless('over', rr(20000, 45000));
    yield* this.go(o.mid + d * (o.half + 1.25 * this.room.S), o.y, { sit: false });
    if (this.inTheWay()) yield* this.space();
    else {
      yield* this.cat.to('SS');
      yield* this.cat.rest();
    }
  }
  *over(o, d) {
    const c = this.cat,
      r = this.room,
      x = clamp(o.mid + d * (o.half + 0.55 * c.tall), this.L, this.R);
    r.say('over', c, o);
    yield* c.hop(x, o.y, o.box().h * 0.95 + 0.1 * c.tall, () => {
      if (rnd() < 0.45) setTimeoutSim(r, () => r.fright(o, 0.0), 120);
    });
  }

  // ---- by himself
  *wander() {
    const r = this.room,
      c = this.cat;
    let p,
      n = 0;
    do p = this.place(rr(this.L, this.R), rr(r.T, r.B));
    while (n++ < 12 && (!p || Math.abs(p.x - c.x) < 1.6 * r.S));
    if (!p) return yield* this.stay();
    yield* this.go(p.x, p.y);
    if (rnd() < 0.4 && c.idles.ST) yield* c.rest();
    yield* c.to('SS');
    yield* c.rest();
  }
  *stay() {
    const c = this.cat,
      w = this.way;
    if (c.hub === 'ST') yield* c.to('SS');
    if (c.hub === 'NAP') {
      yield* c.rest(2);
      this.tired -= 0.25;
      if (this.tired < 0.15) yield* c.to('SS');
      return;
    }
    if (c.hub === 'LOAF') {
      yield* c.rest();
      if (rnd() < this.tired) yield* c.to('NAP');
      else if (rnd() < 0.3) yield* c.to('SS');
      return;
    }
    yield* c.rest(1 + (rnd() < 0.5));
    if (rnd() < w.loll * (0.3 + this.tired)) yield* c.to('LOAF');
    else if (rnd() < 0.4) yield* c.to(c.hub === 'SS' ? 'FS' : 'SS');
  }

  // ---- with what you put there
  /** before the feather: he looks up, paws at it. 宪宪 now and then stretches for one that is too high and comes down on his side */
  *play(w) {
    const c = this.cat,
      r = this.room,
      C = c.C,
      P = PAW[c.id],
      taken = r.at(w).map(q => q.side),
      look = C['look-up'].loop,
      last = C['look-up'].frames.length - 1;
    let d = Math.sign(w.x - c.x) || 1;
    if (taken.includes(d)) d = -d;
    if (w.x - d * P.x * c.k < this.L || w.x - d * P.x * c.k > this.R) d = -d;
    if (taken.includes(d)) return this.tireless('wand', 6000);
    r.take(w, c, { side: d });
    for (let n = 0, N = 2 + Math.floor(rnd() * 3); (n < N || w.held) && n < 40 && r.wand === w; n++) {
      const up = w.held && r.tip() ? c.y - r.tip().y : w.high,
        fall = c.id === 'xx' && (w.held ? up > 1 * r.S && up < 1.9 * r.S && rnd() < 0.4 : up > 1.25 * r.S || rnd() < 0.16),
        x = w.x - d * (fall ? 200 : P.x) * c.k;
      if (c.on || Math.abs(x - c.x) > (w.held ? 0.45 : 0.22) * r.S || Math.abs(w.y - c.y) > 0.6 * r.lane) {
        if (!(yield* this.go(x, w.y, { near: 0.2 * r.S }))) return this.tireless('wand', 5000);
      }
      if (c.facing !== d || c.hub !== 'SS') {
        yield* c.to('ST');
        yield* c.face(d);
        yield* c.to('SS', 1.3);
      }
      if (!w.held || rnd() < 0.3) {
        // in your hand it may be gone any moment: mostly straight at it
        r.dangle(Math.max(w.high, 1.05 * c.tall), 1500);
        yield* c.play('look-up', { to: look[1], rate: w.held ? 1.6 : 1 });
        if (rnd() < 0.4 && !w.held) yield* c.play('look-up', { from: look[0], to: look[1] });
        c.check();
        r.dangle((fall ? 385 : P.h) * c.k, fall ? 2600 : 1900);
        yield* c.play('look-up', { from: look[1], to: last, rate: 1.8 });
        c.show('hub-SS', 0);
        c.check();
      }
      const hit = h => {
        const t = r.tip();
        return t && Math.abs(t.x - c.x - d * P.x * c.k) < 0.5 * r.S && Math.abs(c.y - t.y - h * c.k) < 0.42 * r.S;
      };
      if (fall) {
        this.tireless('wand', rr(14000, 26000));
        return yield* this.tumble();
      }
      yield* c.play('poke-high', {
        each: i => {
          if (P.at.includes(i)) r.bat(c, hit(P.up && i > 20 ? P.up : P.h) ? 1 : 0);
          if (P.up && i === 10) r.dangle(P.up * c.k, 900);
        },
      });
      c.show('hub-SS', 0);
      c.check();
      if (rnd() < 0.3) yield* c.rest();
    }
    this.tireless('wand', rr(9000, 22000) * (c.id === 'yy' ? 1.4 : 1));
  }
  /** 宪宪: up on his hind legs, and over he goes (云朵 12-27) */
  *tumble() {
    const c = this.cat,
      r = this.room;
    yield* c.to('SS', 1.4);
    yield* c.play('SS_IDLE_V2', {
      to: 96,
      each: i => {
        if (i === 18 || i === 24) r.bat(c, 0.35);
        if (i === 28) r.say('slip', c);
        if (i === 36) r.thud(c.mid, c.y, c);
      },
    });
    c.show('hub-SS', 0);
    c.check();
    yield* c.play('SS_IDLE_V2', { from: 97 });
    c.show('hub-SS', 0);
    c.check();
  }
  *nest(m) {
    const c = this.cat,
      r = this.room,
      seats = [-0.62, 0.62, 0].map(q => m.x + (q * m.w) / 2),
      used = r.at(m).map(q => q.seat),
      s = [0, 1, 2].filter(i => !used.includes(i)).sort((a, b) => Math.abs(seats[a] - c.x) - Math.abs(seats[b] - c.x))[0];
    if (s == null) return;
    r.take(m, c, { seat: s });
    if (!(yield* this.go(seats[s], m.y + 0.06 * r.S, { near: 0.3 * r.S, flat: true }))) return this.tireless('mat', 8000);
    yield* c.to('SS');
    if (rnd() < 0.5) yield* c.rest();
    yield* c.to('LOAF');
    yield* c.rest();
    if (this.tired > 0.3 || r.at(m).length > 1) {
      yield* c.to('NAP');
      for (let n = 0, N = 3 + Math.floor(rnd() * 5); n < N && r.mat === m; n++) {
        yield* c.rest();
        this.tired = Math.max(0, this.tired - 0.15);
      }
    }
    yield* c.to('SS');
    this.tireless('mat', 20000);
  }
  /** picks the fish up and lays it before another one */
  side(f) {
    const c = this.cat,
      r = this.room,
      m = c.C['carry-put'].mouth[c.C['carry-put'].touch],
      by = (m[0] - 240) * c.k + 0.035 * r.S,
      first = Math.sign(f.x - c.x) || 1;
    return [first, -first].find(d => {
      const x = f.x - d * by;
      return (
        x > this.L &&
        x < this.R &&
        !r.all.some(
          q =>
            q !== c &&
            Math.abs((q.goal ? q.goal.y : q.y) - f.y) < r.lane &&
            Math.abs((q.goal ? q.goal.x : q.mid) - x + d * 0.2 * c.tall) < 0.5 * c.tall + q.half,
        )
      );
    });
  }
  *bring(f) {
    const c = this.cat,
      r = this.room,
      C = c.C['carry-put'],
      T = C.touch,
      m = C.mouth[T],
      by = (m[0] - 240) * c.k + 0.035 * r.S,
      d = this.side(f);
    if (!d) return this.tireless('fish' + f.n, 4000);
    f.by = c;
    if (!(yield* this.go(f.x - d * by, f.y, { sit: false }))) return this.tireless('fish' + f.n, 6000);
    yield* c.to('ST');
    yield* c.face(d);
    if (f.held || !r.fish.includes(f)) return;
    if (Math.abs(f.x - (c.x + d * by)) > 0.3 * r.S || Math.abs(f.y - c.y) > 0.5 * r.lane) return this.tireless('fish' + f.n, 3000);
    yield* c.play('carry-put', { from: C.frames.length - 1, to: T });
    f.held = c;
    c.carry = f;
    yield* c.play('carry-put', { from: T, to: 0, rate: 1.1 });
    c.show('hub-ST', 0);
    c.check();
    const pals = r.all.filter(q => q !== c && !q.moving),
      to = pals.length ? pick(pals) : null;
    if (to) {
      const s = Math.sign(c.x - to.mid) || 1,
        side = to.mid + s * (to.half + 0.95 * r.S) < this.R && to.mid + s * (to.half + 0.95 * r.S) > this.L ? s : -s,
        x = to.mid + side * (to.half + 0.28 * r.S + by);
      yield* this.go(clamp(x, this.L, this.R), to.y, { skip: to });
      yield* c.to('ST');
      yield* c.face(-side);
    } else yield* this.go(rr(this.L, this.R), rr(r.T, r.B));
    yield* c.play('carry-put', { to: T });
    this.drop(f);
    f.gift = { t: r.t, to: to && to.id };
    yield* c.play('carry-put', { from: T + 1 });
    c.show('hub-ST', 0);
    this.tireless('fish' + f.n, 30000);
    if (to) r.gave(c, to, f);
    c.check();
    yield* c.to('SS');
    yield* c.rest();
  }
  drop(f) {
    const c = this.cat;
    if (f.held !== c) return;
    const p = this.room.fishAt(c);
    f.x = clamp(p.x, 20, this.room.W - 20);
    f.y = c.y;
    f.held = null;
    f.by = null;
    c.carry = null;
  }

  // ---- the edges of the screen are the cat tree (the owner, 12-27): shelves on a sisal post; up by the hop he does over a sleeping one, shelf by shelf
  /** a jump to x, y: over the higher end by `over`, the rest is gravity */
  *leap(x, y, after, takeoff) {
    const c = this.cat,
      d = Math.sign(x - c.x) || c.facing,
      h = Math.abs(c.y - y),
      a = (y < c.y ? 0.22 : 0.34) * c.tall,
      m = 8 * h + 16 * a;
    yield* c.to('ST');
    yield* c.face(d);
    yield* c.hop(x, y, (m + Math.sqrt(Math.max(0, m * m - 64 * h * h))) / 32, after, takeoff);
  }
  /** the shelves he can get to from where he is, each with the way there */
  ways() {
    const c = this.cat,
      r = this.room,
      taken = r.taken(c),
      all = r.shelves.filter(s => !s.hand && !s.leaving && s !== c.on && !taken.includes(s) && !r.held.shuns(0, 0, s)),
      out = [],
      from = c.on || null,
      q = [[from, []]],
      seen = new Set([from]);
    while (q.length) {
      const [a, way] = q.shift();
      for (const s of all) {
        if (seen.has(s) || (a && a.side !== s.side)) continue;
        const rise = (a ? a.y : r.T) - s.y;
        if (rise > 3.7 * r.S || rise < -4 * r.S) continue;
        seen.add(s);
        const w = [...way, s];
        out.push(w);
        q.push([s, w]);
      }
    }
    return out;
  }
  /** up the tree, to `to` if it is named; true: he is up there */
  *up(to) {
    const c = this.cat,
      r = this.room,
      S = r.S,
      W = this.ways();
    if (to && c.on === to) return true;
    const approachX = s => s.x - s.side * (s.w / 2 + 0.62 * c.tall);
    const reachable = W.filter(w => {
      if (c.on) return true;
      const x0 = approachX(w[0]);
      const p = this.place(x0, r.T + 0.5 * r.lane);
      return Boolean(p && Math.abs(p.x - x0) <= 0.6 * S);
    });
    const way = to ? W.find(w => w[w.length - 1] === to) : pick(reachable.length ? reachable : W);
    if (!way) return this.tireless('tree', 6000);
    const end = way[way.length - 1],
      first = way[0];
    c.aim = end;
    try {
      if (!c.on) {
        const x0 = approachX(first);
        if (!(yield* this.go(x0, r.T + 0.5 * r.lane, { near: 0.6 * S }))) return this.tireless('tree', 6000);
        yield* c.to('ST');
        yield* c.face(first.side);
        yield* this.look();
      }
      for (const s of way) {
        if (!r.shelves.includes(s) || s.hand || s.leaving || r.taken(c).includes(s)) break;
        yield* this.board(s);
        if (s !== end) yield* c.hold(rr(120, 700));
      }
    } finally {
      c.aim = null;
    }
    if (to || !c.on) return !!to && c.on === to;
    yield* c.to('SS');
    yield* c.rest();
    this.tireless('tree', rr(30000, 70000));
    if (rnd() < 0.7) {
      yield* c.to('LOAF');
      yield* c.rest();
      if (this.tired > 0.3 || rnd() < 0.5) yield* c.to('NAP');
    }
    for (let n = 0, N = 1 + Math.floor(rnd() * 4 * r.calm); n < N && c.on; n++) yield* c.rest();
  }
  /** up at where he is going, before he jumps */
  *look() {
    const c = this.cat,
      C = c.C['look-up'];
    yield* c.to('SS');
    yield* c.play('look-up', { to: C.loop[0], rate: 1.5 });
    yield* c.play('look-up', { from: C.loop[1], rate: 1.8 });
    c.show('hub-SS', 0);
    c.check();
  }
  /** where he lands on it: the whole of him on the screen, his tail or his nose over the open end */
  perch(s) {
    const c = this.cat,
      r = this.room;
    if (c.eye?.on === s && c.id !== 'yy') {
      // beside the cup, a paw away from it; he stays only as long as he is at it, and in poses that need less room
      const d = Math.abs(c.eye.x - (s.side < 0 ? 0 : r.W)) - 0.16 * r.S - 0.55 * PAW[c.id].x * c.k,
        x = Math.max(d, 4 - c.box('ST').l);
      return s.side < 0 ? x : r.W - x;
    }
    return s.side < 0 ? Math.max(s.x, c.reach + 7) : Math.min(s.x, r.W - c.reach - 7);
  }
  *board(s) {
    const c = this.cat,
      r = this.room,
      x = this.perch(s);
    c.land = s;
    try {
      yield* this.leap(x, s.y, () => this.alight(s));
    } finally {
      c.land = null;
    }
  }
  alight(s) {
    const c = this.cat,
      r = this.room;
    c.on = s;
    r.say('up', c);
    // it stands where he comes down: it has to go
    for (const o of r.cups) if (o.on === s && r.stands(o) && Math.abs(o.x - c.x) < c.box('ST').r * (c.eye === o && c.id !== 'yy' ? 0 : 1)) r.push(o, -s.side, c);
  }
  /** out of your hand (held.mjs): onto the board under him or the floor, and there he stays a while */
  *dropped(x, y, s) {
    const c = this.cat;
    c.land = s;
    try {
      yield* c.fall(x, y, () => (s ? this.alight(s) : this.room.say('down', c)));
    } finally {
      c.land = null;
    }
    yield* c.to('SS');
    yield* c.rest(2);
  }

  // ---- what you write to him (mail.mjs)
  /** he sits by it, and what he has begun with he reads */
  *mail() {
    const c = this.cat,
      mail = this.room.mail;
    if (mail.of(c.id)?.read) return yield* this.read();
    if (!c.asleep) yield* this.toward();
    if (c.hub === 'ST') yield* c.to('SS');
    yield* c.rest();
  }
  /** round to it, when it lies behind him */
  *toward() {
    const c = this.cat,
      s = this.room.mail.side(c);
    if (!s || s === c.facing) return;
    yield* c.to('ST', 1.3);
    yield* c.face(s);
  }
  /** 宪宪 hooks it, pulls it to him and studies it; the others bend down to it */
  *read() {
    const c = this.cat,
      mail = this.room.mail;
    mail.begun(c.id);
    yield* this.toward();
    if (c.C['fs-draft']) {
      yield* c.to('FS', 1.6);
      yield* c.play('fs-draft', { to: 15 });
      mail.stamp(c.id);
      yield* c.play('fs-draft', { from: 15, to: 17, rate: 0.4 });
      yield 420;
      yield* c.play('fs-draft', { from: 18, to: 27 });
      mail.opened(c.id, mail.PULLED);
      yield* c.play('fs-draft', { from: 28 });
      c.show('hub-FS', 0);
    } else {
      const C = c.C['carry-put'];
      yield* c.to('ST', 1.4);
      yield* c.play('carry-put', { from: C.frames.length - 1, to: C.touch, rate: 1.3 });
      mail.stamp(c.id);
      yield 650;
      mail.opened(c.id, mail.SNIFFED);
      yield* c.play('carry-put', { from: C.touch, to: 0 });
      c.show('hub-ST', 0);
      yield* c.to('SS');
    }
    c.check();
    yield* c.rest();
  }

  /** down to the floor in one leap: out over the open end first, then he falls; past whoever sits right there */
  *down(x) {
    const c = this.cat,
      r = this.room;
    if (c.on) {
      const s = c.on,
        y = r.T + 0.5 * r.lane,
        near = clamp(s.x - s.side * (s.w / 2 + 0.75 * c.tall + 0.12 * (r.T - s.y)), this.L * 0.8, r.W - this.L * 0.8),
        free = X => !r.held.shuns(X, 0.5 * c.tall) && !r.all.some(q => q !== c && !q.on && Math.abs((q.goal ? q.goal.x : q.mid) - X) < q.half + 0.5 * c.tall),
        X = [0, 0.8, 1.6, 2.4].map(n => near - s.side * n * c.tall).find(free) ?? near;
      yield* c.to('ST');
      yield* c.face(-s.side);
      yield* this.leap(X, y, null, () => {
        c.on = null;
      });
      r.say('down', c);
    }
    if (x == null && !this.crowded()) {
      yield* c.to('SS');
      yield* c.rest();
    }
  }

  /** home: out over the nearer edge, on his feet */
  *home() {
    const c = this.cat,
      r = this.room;
    if (c.carry) this.drop(c.carry);
    if (c.on) yield* this.down();
    const left = c.x < r.W / 2,
      x = left ? -1.3 * c.tall : r.W + 1.3 * c.tall;
    yield* c.walk(x, [[x, c.y]], { plain: true });
    if (c.leaving) c.home = true;
  }

  // ---- with the others
  /** over to somebody who sits or lies there, to sit by him; now and then a pat */
  *visit(o) {
    const c = this.cat,
      r = this.room,
      s = Math.sign(c.x - o.mid) || 1;
    let side = s;
    const at = q => o.mid + q * (o.half + 0.52 * c.tall);
    if (at(side) < this.L || at(side) > this.R) side = -side;
    this.tireless('visit', rr(15000, 30000));
    if (!(yield* this.go(at(side), o.y, { skip: o, near: 0.5 * r.S }))) return;
    yield* c.to('ST');
    yield* c.face(-side);
    r.greet(c, o);
    yield* c.to('SS');
    if (rnd() < this.way.paw && !o.moving && Math.abs(o.mid - c.x) < o.half + 1.1 * c.tall) {
      yield* c.play('poke-high', {
        each: i => {
          if (i === c.C['poke-high'].reachPeak) r.fright(o, 0, c);
        },
      });
      c.show('hub-SS', 0);
      c.check();
      yield* c.to('FS');
      return yield* c.rest(); // it was not him
    }
    if (rnd() < 0.5) r.hearts(o, 1);
    yield* c.rest();
    if (o.low && rnd() < 0.6) {
      yield* c.to('LOAF');
      yield* c.rest();
      if (o.asleep) {
        yield* c.to('NAP');
        yield* c.rest(2);
      }
    }
  }
  /** a fright, from whatever pose he is in; on his feet he only stops and looks */
  *jump(from) {
    const c = this.cat,
      hub = c.hub;
    if (hub === 'ST') {
      yield* c.hold(300);
      yield* c.to('SS');
      return;
    }
    const n = 'startle-' + hub.toLowerCase(),
      K = c.C[n];
    if (!K) {
      yield* c.to('SS', 1.7);
      this.tired = Math.max(0, this.tired - 0.3);
      return;
    }
    yield* c.play(n);
    c.hub = K.to;
    c.show('hub-' + c.hub, 0);
    this.tired = Math.max(0, this.tired - 0.3);
    c.check();
    if (from && rnd() < 0.5) {
      yield* c.to('ST');
      yield* c.face(Math.sign(from.mid - c.mid) || 1);
      yield* c.to('SS');
    }
  }
}
/** after so much of the room's own time */
export function setTimeoutSim(r, f, ms) {
  r.later.push({ t: r.t + ms, f });
}
