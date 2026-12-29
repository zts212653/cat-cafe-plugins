// Shared living-cat body engine: plays the drawings of a pack, walks by per-frame dx, transitions across pose hubs,
// hops over obstacles or climbs up/down (adapting to hop-over or jump-up/jump-down from pack data), and draws cleanly
// with on-demand clip sheet loading (never drawing a blank frame while a clip loads).

export const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
export const rnd = Math.random;
export const rr = (a, b) => a + (b - a) * rnd();
export const pick = a => a[Math.floor(rnd() * a.length)];

const sum = a => a.reduce((p, v) => p + v, 0);
const smooth = u => u * u * (3 - 2 * u);

export const CUT = Symbol('cut');
export const BLOCK = Symbol('block');

export const EDGE = Object.freeze({
  NAP: Object.freeze({ SS: 'nap-to-ss' }),
  SS: Object.freeze({ FS: 'ss-to-fs', LOAF: 'ss-to-loaf', ST: 'ss-to-ws' }),
  FS: Object.freeze({ SS: 'fs-to-ss', ST: 'fs-to-ws' }),
  LOAF: Object.freeze({ NAP: 'loaf-to-nap', SS: 'loaf-to-ss' }),
  ST: Object.freeze({ SS: 'ws-to-ss' }),
});

const EDGE_MS = [12, 36];
const DEFAULT_REFX = 240;
const DEFAULT_GROUND = 404;
const CLIP_WAIT_STEP_MS = 32;
const CLIP_WAIT_MAX_MS = 8000;

/** Select jump clip purely from pack data: hop-over when present, else jump-up/jump-down. */
export function pickJumpClip(clips, goingUp = false) {
  if (!clips) return null;
  if (clips['hop-over'] && Number.isFinite(clips['hop-over'].takeoff) && Number.isFinite(clips['hop-over'].landing)) {
    return 'hop-over';
  }
  const preferred = goingUp ? ['jump-up', 'jump-down'] : ['jump-down', 'jump-up'];
  for (const name of preferred) {
    const c = clips[name];
    if (c && Number.isFinite(c.takeoff) && Number.isFinite(c.landing)) return name;
  }
  return null;
}

function skipSetOf(clip) {
  const list = clip?.skipFrames;
  return Array.isArray(list) && list.length > 0 ? new Set(list) : null;
}

/** Draw one frame of a pack onto a 2D context, returning true when drawn. */
export function drawCatFrame(g, W, frameIndex, { x, y, k, facing = 1, air = 0 } = {}) {
  const f = W?.frames?.[frameIndex];
  if (!f) return false;
  const [ax, ay, w, h, ox, oy, n] = f;
  const aid = n || 0;
  const atlas = W.sheets ? W.sheets.touch(aid) : W.img?.[aid];
  if (!atlas) return false;
  const s = W.scale;
  const refx = W.refx ?? DEFAULT_REFX;
  const ground = W.ground ?? DEFAULT_GROUND;
  const rw = (w / s) * k;
  const rh = (h / s) * k;
  const rx = facing > 0 ? x + (ox - refx) * k : x - (ox + w / s - refx) * k;
  const ry = y - air + (oy - ground) * k;
  g.save();
  if (facing > 0) g.drawImage(atlas, ax, ay, w, h, rx, ry, rw, rh);
  else {
    g.translate(rx + rw, ry);
    g.scale(-1, 1);
    g.drawImage(atlas, ax, ay, w, h, 0, 0, rw, rh);
  }
  g.restore();
  return true;
}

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
      height: null, // optional per-cat stand height override (e.g. room perspective); defaults to room.S
      _lastDrawnFrame: null,
    });
    const C = this.C;
    const w = C.walk;
    this.N = w.dx.length;
    this.idles = {};
    const kept = typeof room?.kept === 'function' ? (cid, n) => room.kept(cid, n) : () => false;
    for (const [n, c] of Object.entries(C)) {
      if (c.kind === 'idle' && c.weight !== 0 && !kept(id, n)) (this.idles[c.hub] ||= []).push(n);
    }
    this.alts = Object.keys(C).filter(n => C[n].alt != null);
    this.looks = Object.keys(C).filter(n => C[n].look != null);
    this._unpin = W.sheets?.addPinResolver?.(() => this._activeAtlasIndices()) ?? null;
  }

  _activeAtlasIndices() {
    const out = new Set();
    const cur = this.W.frames?.[this.frame];
    if (cur) out.add(cur[6] || 0);
    if (this._lastDrawnFrame !== null) {
      const prev = this.W.frames?.[this._lastDrawnFrame];
      if (prev) out.add(prev[6] || 0);
    }
    return out;
  }

  dispose() {
    this._unpin?.();
    this._unpin = null;
  }

  get refx() {
    return this.W.refx ?? DEFAULT_REFX;
  }
  get ground() {
    return this.W.ground ?? DEFAULT_GROUND;
  }
  get standSize() {
    return this.height ?? this.room.S;
  }
  get k() {
    return (this.standSize * (this.W.heightRatio || 1)) / this.W.standH;
  }
  get tall() {
    return this.standSize * (this.W.heightRatio || 1);
  }
  box(hub = this.hub) {
    const [, , w, , ox, oy] = this.W.frames[this.C['hub-' + hub].frames[0]];
    const s = this.W.scale;
    return { l: (ox - this.refx) * this.k, r: (ox + w / s - this.refx) * this.k, h: (this.ground - oy) * this.k };
  }
  /** how far before him this drawing of a clip gets */
  ahead(clip, i) {
    const [, , w, , ox] = this.W.frames[this.C[clip].frames[i]];
    return (ox + w / this.W.scale - this.refx) * this.k;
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

  /** Wait in the current frame until all atlases of `name` have loaded (never drawing a blank frame). */
  *_waitClip(name, { allowCut = true, maxMs = CLIP_WAIT_MAX_MS } = {}) {
    const sheets = this.W.sheets;
    if (!sheets) return true;
    if (sheets.hasClip(name)) {
      sheets.touchClip(name);
      return true;
    }
    void sheets.needClip(name);
    let waited = 0;
    while (!sheets.hasClip(name) && waited < maxMs) {
      yield CLIP_WAIT_STEP_MS;
      waited += CLIP_WAIT_STEP_MS;
      if (allowCut && this.next) throw CUT;
    }
    if (sheets.hasClip(name)) {
      sheets.touchClip(name);
      return true;
    }
    return false;
  }

  // ---- primitives
  *play(name, { from = 0, to = this.C[name].frames.length - 1, rate = 1, each } = {}) {
    const clip = this.C[name];
    if (!clip) return;
    if (!(yield* this._waitClip(name))) return;
    const unpin = this.W.sheets?.pinClip?.(name);
    const skip = skipSetOf(clip);
    const d = to < from ? -1 : 1;
    const ms = this.own(name) / rate;
    try {
      for (let i = from; d > 0 ? i <= to : i >= to; i += d) {
        if (skip && skip.has(i)) continue;
        this.show(name, i);
        each && each(i);
        yield ms;
      }
    } finally {
      unpin?.();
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
    const c = this.C[name];
    if (!c) return;
    if (!(yield* this._waitClip(name))) {
      yield* this.hold(rr(400, 700));
      return;
    }
    const unpin = this.W.sheets?.pinClip?.(name);
    const skip = skipSetOf(c);
    const n = c.frames.length;
    const ms = this.own(name);
    try {
      for (let i = 0; i < n; i++) {
        if (skip && skip.has(i)) continue;
        this.show(name, i);
        yield ms;
        if (!this.next) continue;
        const exits = Array.isArray(c.exits) ? c.exits : [0];
        const e = exits
          .concat(n - 1)
          .map(x => [Math.abs(x - i), x])
          .sort((a, b) => a[0] - b[0])[0];
        const d = Math.sign(e[1] - i);
        const left = e[0];
        const t = Math.min(ms, (this.next.jolt ? 130 : 420) / Math.max(1, left));
        for (let q = 1; q <= left; q++) {
          const idx = i + d * q;
          if (skip && skip.has(idx)) continue;
          this.show(name, idx);
          yield t;
        }
        break;
      }
    } finally {
      unpin?.();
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
      const M = L.length > 1 ? L.filter(n => n !== this.last[this.hub]) : L;
      const w = M.map(n => this.C[n].weight || 1);
      let r = rnd() * sum(w);
      const n = M.find((_, i) => (r -= w[i]) <= 0) || M[0];
      this.last[this.hub] = n;
      yield* this.idle(n);
      yield* this.hold(rr(0, 120));
    }
  }
  *to(hub, rate = 1) {
    if (this.hub === hub) return;
    const q = [[this.hub]];
    const seen = new Set([this.hub]);
    let path;
    while (q.length) {
      const p = q.shift();
      const e = p[p.length - 1];
      if (e === hub) {
        path = p;
        break;
      }
      for (const m in EDGE[e]) {
        const edgeClip = EDGE[e][m];
        if (!this.C[edgeClip]) continue;
        if (!seen.has(m)) {
          seen.add(m);
          q.push([...p, m]);
        }
      }
    }
    if (!path) {
      this.hub = hub;
      if (this.C['hub-' + hub]) this.show('hub-' + hub, 0);
      this.check();
      return;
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
    const C = this.C;
    const w = C.walk;
    const L = C['walk-start'].dx.map((dx, i) => ({ c: 'walk-start', i, dx }));
    let i = w.enterFromStart - 1;
    let guard = 0;
    let side = extra ? [...extra] : [];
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
      const L = this.lay(c, extra);
      const d = sum(L.map(s => s.dx));
      const f = D / d;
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
    // Non-core walk variants (looking around / alt strides): warm in background, only splice in if already loaded so walking never stalls.
    const sheets = this.W.sheets;
    if (sheets && extra.length) {
      const readyExtra = [];
      for (const name of extra) {
        if (sheets.hasClip(name)) {
          sheets.touchClip(name);
          readyExtra.push(name);
        } else {
          void sheets.needClip(name);
        }
      }
      extra = readyExtra;
    }
    const unpins = sheets ? extra.map(name => sheets.pinClip(name)) : [];
    let P = this.fit(D, extra);
    if (P.f < 0.86 || P.f > 1.16) P = this.fit(D);
    P.f = clamp(P.f, 0.55, 1.6);
    const x0 = this.x;
    const pts = [[x0, this.y], ...way];
    const ph = rnd() * 6.283;
    const C = this.C;
    const W = C.walk;
    let L = P.L;
    let stopping = null;
    let at = x0;
    const yAt = x => {
      let j = 1;
      while (j < pts.length - 1 && (x - pts[j][0]) * dir > 0) j++;
      const [a, ya] = pts[j - 1];
      const [b, yb] = pts[j];
      return ya + (yb - ya) * smooth(clamp((x - a) / (b - a || 1), 0, 1));
    };
    this.moving = true;
    try {
      for (let n = 1; n < L.length; n++) {
        const s = L[n];
        const c = C[s.c];
        const nx = L[n + 1];
        const step = s.dx * P.f * this.k * dir;
        this.show(s.c, s.i);
        at += step;
        const on = nx ? nx.dx * P.f * this.k * dir : 0;
        this.glide = { at, a: -step / 2, b: on / 2 };
        this.x = at - step / 2;
        this.y = yAt(at);
        const look = c.look != null;
        const sway = 1 + (W.walkSway || 0) * Math.sin(ph + n * 0.13);
        const u = s.i / (c.frames.length - 1);
        const still = s.c === 'walk-start' ? 1 - u : u;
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
      for (const release of unpins) release();
      this.x = at;
      this.glide = null;
      this.moving = false;
      this.hub = 'ST';
    }
    this.show('hub-ST', 0);
    if (stopping) throw stopping;
    this.check();
  }
  /** over somebody lying in the way or up/down to a perch: waits for the jump clip before takeoff, then jumps by gravity */
  *hop(x1, y1, H, landed, takeoff) {
    const clipName = pickJumpClip(this.C, y1 < this.y - 8);
    if (!clipName) {
      takeoff && takeoff();
      this.x = x1;
      this.y = y1;
      landed && landed();
      this.show('hub-ST', 0);
      this.check();
      return;
    }
    // Wait in current pose until the entire jump clip has loaded so airtime timing stays exact.
    const hasArt = yield* this._waitClip(clipName);
    if (!hasArt) {
      takeoff && takeoff();
      this.x = x1;
      this.y = y1;
      landed && landed();
      this.show('hub-ST', 0);
      this.check();
      return;
    }
    const unpin = this.W.sheets?.pinClip?.(clipName);
    const c = this.C[clipName];
    const skip = skipSetOf(c);
    const airFrames = [];
    for (let i = c.takeoff; i < c.landing; i++) if (!skip || !skip.has(i)) airFrames.push(i);
    const n = Math.max(1, airFrames.length);
    const dur = Math.sqrt((8 * H) / (30 * this.tall)) * 1000;
    this.moving = true;
    try {
      yield* this.play(clipName, { from: 1, to: c.takeoff - 1, rate: this.pace });
      takeoff && takeoff();
      this.fly = { x0: this.x, x1, y0: this.y, y1, H, dur, t: -this.acc };
      for (const i of airFrames) {
        this.show(clipName, i);
        yield dur / n;
      }
      this.fly = null;
      this.air = 0;
      this.x = x1;
      this.y = y1;
      landed && landed();
      yield* this.play(clipName, { from: c.landing, rate: this.pace });
    } finally {
      unpin?.();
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
    const clipName = pickJumpClip(this.C, false);
    const hasArt = clipName ? yield* this._waitClip(clipName, { allowCut: false, maxMs: 300 }) : false;
    const unpin = hasArt ? this.W.sheets?.pinClip?.(clipName) : null;
    const c = hasArt ? this.C[clipName] : null;
    const skip = c ? skipSetOf(c) : null;
    const H = Math.max(0, y1 - this.y) / 4; // so he starts from rest
    const from = c ? Math.max(c.takeoff, c.landing - 4) : 0;
    const airFrames = [];
    if (c) for (let i = from; i < c.landing; i++) if (!skip || !skip.has(i)) airFrames.push(i);
    const dur = Math.sqrt((8 * H) / (30 * this.tall)) * 1000;
    this.moving = true;
    try {
      if (H > 1) {
        this.fly = { x0: this.x, x1, y0: this.y, y1, H, dur, t: -this.acc, fall: true };
        if (airFrames.length) {
          for (const i of airFrames) {
            this.show(clipName, i);
            yield dur / airFrames.length;
          }
        } else {
          yield Math.max(16, dur);
        }
      }
      this.fly = null;
      this.air = 0;
      this.x = x1;
      this.y = y1;
      landed && landed();
      if (c) yield* this.play(clipName, { from: c.landing });
    } finally {
      unpin?.();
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
      x: this.x + this.facing * (p[0] - this.refx) * this.k,
      y: this.y - this.air + (p[1] - this.ground) * this.k,
      a: ((p[2] || 0) * this.facing * Math.PI) / 180,
    };
  }
  mouth() {
    const c = this.C[this.clip];
    const m = c.mouth && c.mouth[Math.min(this.i, c.mouth.length - 1)];
    return this.point(m || this.C['walk-start'].mouth[0]);
  }
  rect() {
    if (this.held) return this.held.rect;
    const [, , w, h, ox, oy] = this.W.frames[this.C[this.clip].frames[this.i]];
    const s = this.W.scale;
    const k = this.k;
    return {
      x: this.facing > 0 ? this.x + (ox - this.refx) * k : this.x - (ox + w / s - this.refx) * k,
      y: this.y - this.air + (oy - this.ground) * k,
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
          .filter(n => this.C[n])
          .flatMap(n => this.C[n].frames)
          .map(i => {
            const [, , w, , ox] = this.W.frames[i];
            return Math.max(Math.abs(ox - this.refx), Math.abs(ox + w / this.W.scale - this.refx));
          }),
      ) * this.k);
  }
  /** in the air his whole drawing leans the way he flies: up at a shelf nose first, down with his head low; upright again for the landing */
  get lean() {
    const F = this.fly;
    if (!F || F.fall) return 0;
    const u = clamp(F.t / F.dur, 0, 1);
    const up = F.y0 - F.y1 + 4 * F.H * (1 - 2 * u);
    const a = clamp(Math.atan2(up, Math.max(0.35 * this.tall, Math.abs(F.x1 - F.x0))), -0.9, 1.1) * 0.8;
    return -a * this.facing * smooth(clamp(F.y1 > F.y0 + this.tall ? (u - 0.3) / 0.22 : u / 0.16, 0, 1)) * smooth(clamp((1 - u) / 0.24, 0, 1));
  }
  draw(g) {
    const a = this.lean;
    if (a) {
      const r = this.rect();
      const x = r.x + r.w / 2;
      const y = r.y + r.h * 0.55;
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
    const frameIndex = this.frame;
    const drew = drawCatFrame(g, this.W, frameIndex, {
      x: this.x,
      y: this.y,
      k: this.k,
      facing: this.facing,
      air: this.air,
    });
    if (drew) {
      this._lastDrawnFrame = frameIndex;
      return;
    }
    // Never draw blank while a requested sheet is still decoding: fall back to the last loaded frame.
    if (this._lastDrawnFrame !== null) {
      drawCatFrame(g, this.W, this._lastDrawnFrame, {
        x: this.x,
        y: this.y,
        k: this.k,
        facing: this.facing,
        air: this.air,
      });
    }
  }
  hit(x, y) {
    const r = this.rect();
    return x > r.x + r.w * 0.1 && x < r.x + r.w * 0.9 && y > r.y + r.h * 0.05 && y < r.y + r.h;
  }
}
