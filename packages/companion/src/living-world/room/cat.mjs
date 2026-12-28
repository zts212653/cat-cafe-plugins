// One cat's body in the room: plays the drawings of his pack, walks, gets from pose to pose, hops over, carries. What he does is a generator
// (mind.mjs); every `yield ms` = the drawing now shown stays that long. A cut (this.next set) is taken only where a drawing joins the next one.
export const clamp = (v, a, b) => Math.min(Math.max(v, a), b),
  rnd = Math.random,
  rr = (a, b) => a + (b - a) * rnd(),
  pick = a => a[Math.floor(rnd() * a.length)];
const sum = a => a.reduce((p, v) => p + v, 0),
  smooth = u => u * u * (3 - 2 * u);
export const CUT = Symbol('cut'),
  BLOCK = Symbol('block');
const EDGE = {
  NAP: { SS: 'nap-to-ss' },
  SS: { FS: 'ss-to-fs', LOAF: 'ss-to-loaf', ST: 'ss-to-ws' },
  FS: { SS: 'fs-to-ss', ST: 'fs-to-ws' },
  LOAF: { NAP: 'loaf-to-nap', SS: 'loaf-to-ss' },
  ST: { SS: 'ws-to-ss' },
};
const EDGE_MS = [12, 36],
  REFX = 240,
  GROUND = 404;

export class Cat {
  constructor(id, name, W, room) {
    Object.assign(this, {
      id,
      name,
      W,
      room,
      C: W.clips,
      hub: 'SS',
      clip: 'hub-SS',
      i: 0,
      facing: 1,
      x: 0,
      y: 0,
      air: 0,
      acc: 0,
      ms: 0,
      next: null,
      carry: null,
      on: null,
      pace: 1, // in a hurry: the same drawings, sooner
      busy: '',
      held: null, // in your hand (held.mjs)
      last: {},
    });
    const C = this.C,
      w = C.walk;
    this.N = w.dx.length;
    this.idles = {};
    for (const [n, c] of Object.entries(C)) if (c.kind === 'idle' && !room.kept(id, n)) (this.idles[c.hub] ||= []).push(n);
    this.alts = Object.keys(C).filter(n => C[n].alt != null);
    this.looks = Object.keys(C).filter(n => C[n].look != null);
  }
  get k() {
    return (this.room.S * (this.W.heightRatio || 1)) / this.W.standH;
  }
  get tall() {
    return this.room.S * (this.W.heightRatio || 1);
  }
  box(hub = this.hub) {
    const [, , w, h, ox, oy] = this.W.frames[this.C['hub-' + hub].frames[0]],
      s = this.W.scale;
    return { l: (ox - REFX) * this.k, r: (ox + w / s - REFX) * this.k, h: (GROUND - oy) * this.k };
  }
  /** how far before him this drawing of a clip gets */
  ahead(clip, i) {
    const [, , w, , ox] = this.W.frames[this.C[clip].frames[i]];
    return (ox + w / this.W.scale - REFX) * this.k;
  }
  get half() {
    const b = this.box(this.moving ? 'ST' : this.hub);
    return (b.r - b.l) / 2;
  }
  /** his middle: the drawings are not centred on the point he stands on */
  get mid() {
    const b = this.box(this.moving ? 'ST' : this.hub);
    return this.x + (this.facing * (b.l + b.r)) / 2;
  }
  get low() {
    return !this.moving && (this.hub === 'NAP' || this.hub === 'LOAF');
  }
  get asleep() {
    return !this.moving && this.hub === 'NAP';
  }

  // ---- time
  update(dt) {
    if (this.held) return;
    this.acc += dt;
    let n = 0;
    while (this.acc >= this.ms && n++ < 60) {
      this.acc -= this.ms;
      if (this.glide) {
        this.x = this.glide.at;
        this.glide = null;
      }
      const r = this.life.next();
      this.ms = Math.max(4, r.value || 0);
    }
    if (n > 60) this.acc = 0;
    const G = this.glide;
    if (G) this.x = G.at + G.a + (G.b - G.a) * clamp(this.acc / this.ms, 0, 1);
    const F = this.fly;
    if (F) {
      F.t += dt;
      const u = clamp(F.t / F.dur, 0, 1);
      this.x = F.x0 + (F.x1 - F.x0) * u;
      this.y = F.y0 + (F.y1 - F.y0) * u;
      this.air = 4 * F.H * u * (1 - u);
    }
  }
  show(clip, i) {
    this.clip = clip;
    this.i = i;
  }
  own(name) {
    const c = this.C[name];
    return 1000 / (c.fps || 16) / (c.speed || 1);
  }
  check() {
    if (this.next) throw CUT;
  }
  /** ask for something else: he comes out of what he is doing at the next place where the drawings allow it. jolt: at once, a fright */
  want(b, jolt = false) {
    if (this.leaving || this.held) return false;
    if (this.next && this.next.jolt && !jolt) return false;
    this.next = { ...b, jolt };
    return true;
  }

  // ---- primitives
  *play(name, { from = 0, to = this.C[name].frames.length - 1, rate = 1, each } = {}) {
    const d = to < from ? -1 : 1,
      ms = this.own(name) / rate;
    for (let i = from; d > 0 ? i <= to : i >= to; i += d) {
      this.show(name, i);
      each && each(i);
      yield ms;
    }
  }
  *hold(ms) {
    this.show('hub-' + this.hub, 0);
    while (ms > 0 && !this.next) {
      yield Math.min(60, ms);
      ms -= 60;
    }
    this.check();
  }
  *idle(name) {
    const c = this.C[name],
      n = c.frames.length,
      ms = this.own(name);
    for (let i = 0; i < n; i++) {
      this.show(name, i);
      yield ms;
      if (!this.next) continue;
      const e = c.exits
          .concat(n - 1)
          .map(x => [Math.abs(x - i), x])
          .sort((a, b) => a[0] - b[0])[0],
        d = Math.sign(e[1] - i),
        left = e[0],
        t = Math.min(ms, (this.next.jolt ? 130 : 420) / Math.max(1, left));
      for (let q = 1; q <= left; q++) {
        this.show(name, i + d * q);
        yield t;
      }
      break;
    }
    this.show('hub-' + c.hub, 0);
    this.check();
  }
  /** one of his own small things in the pose he is in, not the one he did last */
  *rest(times = 1) {
    for (let t = 0; t < times; t++) {
      const L = this.idles[this.hub] || [];
      if (!L.length) {
        yield* this.hold(rr(500, 900));
        continue;
      }
      const M = L.length > 1 ? L.filter(n => n !== this.last[this.hub]) : L,
        w = M.map(n => this.C[n].weight || 1);
      let r = rnd() * sum(w),
        n = M.find((_, i) => (r -= w[i]) <= 0) || M[0];
      this.last[this.hub] = n;
      yield* this.idle(n);
      yield* this.hold(rr(0, 120));
    }
  }
  *to(hub, rate = 1) {
    if (this.hub === hub) return;
    const q = [[this.hub]],
      seen = new Set([this.hub]);
    let path;
    while (q.length) {
      const p = q.shift(),
        e = p[p.length - 1];
      if (e === hub) {
        path = p;
        break;
      }
      for (const m in EDGE[e])
        if (!seen.has(m)) {
          seen.add(m);
          q.push([...p, m]);
        }
    }
    for (let j = 1; j < path.length; j++) {
      yield* this.play(EDGE[path[j - 1]][path[j]], { from: 1, rate });
      this.hub = path[j];
      this.show('hub-' + this.hub, 0);
      this.check();
    }
  }
  *face(dir) {
    if (!dir || this.facing === dir) return;
    yield* this.to('ST');
    yield* this.play('ws-turn', { from: 1, rate: this.pace });
    this.facing = -this.facing;
    this.show('hub-ST', 0);
    this.check();
  }

  // ---- walking: a walk is laid out as a list of drawings before he sets off, so it ends exactly where he means to go
  lay(stops, extra) {
    const C = this.C,
      w = C.walk,
      L = C['walk-start'].dx.map((dx, i) => ({ c: 'walk-start', i, dx }));
    let i = w.enterFromStart - 1,
      guard = 0,
      side = extra ? [...extra] : [];
    while (guard++ < 2000) {
      i = (i + 1) % this.N;
      L.push({ c: 'walk', i, dx: w.dx[i] });
      const s = w.stops[i];
      if (s && stops-- <= 0) {
        C[s].dx.forEach((dx, j) => L.push({ c: s, i: j, dx }));
        break;
      }
      const a = side.find(n => (C[n].alt ?? C[n].look) === i);
      if (a) {
        side = side.filter(n => n !== a);
        const x = C[a];
        for (let j = 1; j < x.frames.length; j++) L.push({ c: a, i: j, dx: x.dx ? x.dx[j] : 0, back: i });
      }
    }
    return L;
  }
  fit(D, extra) {
    let b = null;
    for (let c = 0; c < 60; c++) {
      const L = this.lay(c, extra),
        d = sum(L.map(s => s.dx)),
        f = D / d;
      if (!b || Math.abs(Math.log(f)) < Math.abs(Math.log(b.f))) b = { L, f };
      if (d > D * 1.3) break;
    }
    return b;
  }
  get least() {
    return 0.62 * sum(this.lay(0).map(s => s.dx)) * this.k;
  }
  /** straight to x1, y following `way` [[x, y], ...]; watch(): somebody has stepped into his way -> he stops at the next place to stop and throws BLOCK */
  *walk(x1, way, { watch, plain = false } = {}) {
    const dir = Math.sign(x1 - this.x) || this.facing;
    yield* this.to('ST', this.next ? 1 : 1.15);
    yield* this.face(dir);
    const D = Math.abs(x1 - this.x) / this.k;
    let extra = [];
    if (!plain && !this.carry && D > 900) {
      const own = this.alts.filter(() => rnd() < 0.45);
      if (own.length) extra.push(pick(own));
      if (rnd() < 0.3 && this.looks.length) {
        const l = pick(this.looks);
        if (!extra.some(n => this.C[n].alt === this.C[l].look)) extra.push(l);
      }
    }
    let P = this.fit(D, extra);
    if (P.f < 0.86 || P.f > 1.16) P = this.fit(D);
    P.f = clamp(P.f, 0.55, 1.6);
    const x0 = this.x,
      pts = [[x0, this.y], ...way],
      ph = rnd() * 6.283,
      C = this.C,
      W = C.walk;
    let L = P.L,
      stopping = null,
      at = x0;
    const yAt = x => {
      let j = 1;
      while (j < pts.length - 1 && (x - pts[j][0]) * dir > 0) j++;
      const [a, ya] = pts[j - 1],
        [b, yb] = pts[j];
      return ya + (yb - ya) * smooth(clamp((x - a) / (b - a || 1), 0, 1));
    };
    this.moving = true;
    try {
      for (let n = 1; n < L.length; n++) {
        const s = L[n],
          c = C[s.c],
          nx = L[n + 1],
          step = s.dx * P.f * this.k * dir;
        this.show(s.c, s.i);
        at += step;
        const on = nx ? nx.dx * P.f * this.k * dir : 0;
        this.glide = { at, a: -step / 2, b: on / 2 };
        this.x = at - step / 2;
        this.y = yAt(at);
        const look = c.look != null,
          sway = 1 + (W.walkSway || 0) * Math.sin(ph + n * 0.13),
          u = s.i / (c.frames.length - 1),
          still = s.c === 'walk-start' ? 1 - u : u;
        yield (look
          ? this.own(s.c)
          : s.c === 'walk' || c.alt != null
            ? Math.max(8, (s.dx + (nx ? nx.dx : 0)) / 2 / (c.walkSpeed || W.walkSpeed) / sway)
            : Math.max((s.dx + (nx ? nx.dx : 0)) / 2 / W.walkSpeed, EDGE_MS[0] + (EDGE_MS[1] - EDGE_MS[0]) * still)) / this.pace;
        if (!stopping && s.c === 'walk') {
          stopping = this.next ? CUT : watch && watch() ? BLOCK : null;
          if (stopping) {
            const R = [];
            let i = s.i;
            for (let g = 0; g < 200; g++) {
              const e = W.stops[i];
              if (e && g) {
                C[e].dx.forEach((dx, j) => R.push({ c: e, i: j, dx }));
                break;
              }
              i = (i + 1) % this.N;
              R.push({ c: 'walk', i, dx: W.dx[i] });
            }
            L = L.slice(0, n + 1).concat(R);
            P.f = Math.min(1, P.f);
          }
        }
      }
    } finally {
      this.x = at;
      this.glide = null;
      this.moving = false;
      this.hub = 'ST';
    }
    this.show('hub-ST', 0);
    if (stopping) throw stopping;
    this.check();
  }
  /** over somebody lying in the way, a real jump: up and down by gravity, the drawing never pushed up standing */
  *hop(x1, y1, H, landed) {
    const c = this.C['hop-over'],
      n = c.landing - c.takeoff,
      dur = Math.sqrt((8 * H) / (30 * this.tall)) * 1000;
    this.moving = true;
    try {
      yield* this.play('hop-over', { from: 1, to: c.takeoff - 1, rate: this.pace });
      this.fly = { x0: this.x, x1, y0: this.y, y1, H, dur, t: -this.acc };
      for (let i = c.takeoff; i < c.landing; i++) {
        this.show('hop-over', i);
        yield dur / n;
      }
      this.fly = null;
      this.air = 0;
      this.x = x1;
      this.y = y1;
      landed && landed();
      yield* this.play('hop-over', { from: c.landing, rate: this.pace });
    } finally {
      if (this.fly) {
        this.x = x1;
        this.y = y1;
      }
      this.fly = null;
      this.air = 0;
      this.moving = false;
      this.hub = 'ST';
    }
    this.show('hub-ST', 0);
    this.check();
  }
  /** let go in the air: he falls from there, and lands on his feet */
  *fall(x1, y1, landed) {
    const c = this.C['hop-over'],
      H = Math.max(0, y1 - this.y) / 4, // so he starts from rest
      from = Math.max(c.takeoff, c.landing - 4),
      dur = Math.sqrt((8 * H) / (30 * this.tall)) * 1000;
    this.moving = true;
    try {
      if (H > 1) {
        this.fly = { x0: this.x, x1, y0: this.y, y1, H, dur, t: -this.acc, fall: true };
        for (let i = from; i < c.landing; i++) {
          this.show('hop-over', i);
          yield dur / (c.landing - from);
        }
      }
      this.fly = null;
      this.air = 0;
      this.x = x1;
      this.y = y1;
      landed && landed();
      yield* this.play('hop-over', { from: c.landing });
    } finally {
      if (this.fly) {
        this.x = x1;
        this.y = y1;
      }
      this.fly = null;
      this.air = 0;
      this.moving = false;
      this.hub = 'ST';
    }
    this.show('hub-ST', 0);
    this.check();
  }
  // ---- where things are on him, room px
  point(p) {
    return {
      x: this.x + this.facing * (p[0] - REFX) * this.k,
      y: this.y - this.air + (p[1] - GROUND) * this.k,
      a: ((p[2] || 0) * this.facing * Math.PI) / 180,
    };
  }
  mouth() {
    const c = this.C[this.clip],
      m = c.mouth && c.mouth[Math.min(this.i, c.mouth.length - 1)];
    return this.point(m || this.C['walk-start'].mouth[0]);
  }
  rect() {
    if (this.held) return this.held.rect;
    const [, , w, h, ox, oy] = this.W.frames[this.C[this.clip].frames[this.i]],
      s = this.W.scale,
      k = this.k;
    return {
      x: this.facing > 0 ? this.x + (ox - REFX) * k : this.x - (ox + w / s - REFX) * k,
      y: this.y - this.air + (oy - GROUND) * k,
      w: (w / s) * k,
      h: (h / s) * k,
    };
  }
  /** how far he reaches from his middle, sitting, lying or standing with his small things: so much room he needs beside an edge */
  get reach() {
    return (this._reach ||=
      Math.max(
        ...['ST', 'SS', 'LOAF', 'NAP']
          .flatMap(h => ['hub-' + h, ...(this.idles[h] || [])])
          .flatMap(n => this.C[n].frames)
          .map(i => {
            const [, , w, , ox] = this.W.frames[i];
            return Math.max(Math.abs(ox - REFX), Math.abs(ox + w / this.W.scale - REFX));
          }),
      ) * this.k);
  }
  /** in the air his whole drawing leans the way he flies: up at a shelf nose first, down with his head low; upright again for the landing */
  get lean() {
    const F = this.fly;
    if (!F || F.fall) return 0;
    const u = clamp(F.t / F.dur, 0, 1),
      up = F.y0 - F.y1 + 4 * F.H * (1 - 2 * u),
      a = clamp(Math.atan2(up, Math.max(0.35 * this.tall, Math.abs(F.x1 - F.x0))), -0.9, 1.1) * 0.8;
    return -a * this.facing * smooth(clamp(F.y1 > F.y0 + this.tall ? (u - 0.3) / 0.22 : u / 0.16, 0, 1)) * smooth(clamp((1 - u) / 0.24, 0, 1));
  }
  draw(g) {
    const a = this.lean;
    if (a) {
      const r = this.rect(),
        x = r.x + r.w / 2,
        y = r.y + r.h * 0.55;
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.translate(-x, -y);
      this.paint(g);
      g.restore();
    } else this.paint(g);
  }
  /** the drawing he is in now */
  get frame() {
    return this.C[this.clip].frames[this.i];
  }
  paint(g) {
    const f = this.W.frames[this.frame];
    if (!f) return;
    const [ax, ay, w, h, , , n] = f,
      r = this.rect();
    g.save();
    if (this.facing > 0) g.drawImage(this.W.img[n || 0], ax, ay, w, h, r.x, r.y, r.w, r.h);
    else {
      g.translate(r.x + r.w, r.y);
      g.scale(-1, 1);
      g.drawImage(this.W.img[n || 0], ax, ay, w, h, 0, 0, r.w, r.h);
    }
    g.restore();
  }
  hit(x, y) {
    const r = this.rect();
    return x > r.x + r.w * 0.1 && x < r.x + r.w * 0.9 && y > r.y + r.h * 0.05 && y < r.y + r.h;
  }
}
