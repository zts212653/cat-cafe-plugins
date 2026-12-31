// What you play with them (the owner 12-27: 「哪里能逗你们呢😈」, with 奶盖's ideas): the red dot under your pointer, a cup of
// milk tea that never stays on a shelf, and the tin that brings everybody. Each has his own way with it.
import { BLOCK, clamp, rr, rnd } from './cat.mjs';
import { PAW } from './mind.mjs';

/** pace: how much faster than a stroll he goes for it; tries: how often he goes for the dot before he has seen through it;
 * leap: how far he leaps at it, hop and rise: how high, at least and at most [his own height]; shove: how much a cup on a shelf calls him */
export const GAME = {
  xx: { pace: 1.8, tries: 22, shove: 0.9, leap: 2.6, hop: 0.42, rise: 1.1 }, // 宪宪: runs after everything, and falls over
  yy: { pace: 1.4, tries: 7, shove: 0.8, leap: 2.1, hop: 0.26, rise: 0.7 }, // 砚砚: one paw, exactly on it; then he knows that it is nothing
  ss: { pace: 2.2, tries: 40, shove: 1.8, leap: 3.4, hop: 0.6, rise: 2 }, // 奶盖: never has enough
};

function* quickly(c, rate, go) {
  c.pace = rate;
  try {
    return yield* go;
  } finally {
    c.pace = 1;
  }
}

/** a walk of any length to x, on his own strip of the floor; true: he is there. In a hurry he goes through his friends' places */
function* rush(m, x, still, y = lane(m)) {
  const c = m.cat,
    X = clamp(x, m.L, m.R);
  if (Math.abs(X - c.x) < c.least) {
    yield 60; // too near for a walk
    return Math.abs(X - c.x) < 0.12 * c.tall;
  }
  c.goal = { x: X, y }; // the others keep off the place he runs to
  try {
    yield* c.walk(X, [[X, y]], { plain: true, watch: still });
    return true;
  } catch (e) {
    if (e !== BLOCK) throw e;
    return false;
  } finally {
    c.goal = null;
  }
}
const lane = ({ cat, room: r }) => r.T + (r.B - r.T) * { xx: 0.55, yy: 0.15, ss: 0.9 }[cat.id];

// ---------------------------------------------------------------- the red dot
export function* chase(m) {
  yield* quickly(m.cat, GAME[m.cat.id].pace, hunt(m));
}
function* hunt(m) {
  const c = m.cat,
    r = m.room,
    S = r.S,
    way = GAME[c.id];
  for (let n = 0; r.dot && n < way.tries; ) {
    const p = r.dot,
      high = r.T - p.y,
      edge = p.x < 1.8 * S ? -1 : p.x > r.W - 1.8 * S ? 1 : 0,
      near = q => Math.abs(q.y - p.y - 0.4 * S),
      shelf =
        edge && high > 1.3 * S
          ? r.shelves.filter(s => s.side === edge && !s.hand && !s.leaving && (s === c.on || !r.taken(c).includes(s))).sort((a, b) => near(a) - near(b))[0]
          : null;
    if (shelf && shelf !== c.on) {
      if (!(yield* m.up(shelf))) yield* gaze(c);
      n++;
      continue;
    }
    if (!shelf && c.on) {
      yield* m.down(p.x);
      continue;
    }
    if (c.on) {
      n++;
      const d = Math.sign(p.x - c.x) || c.facing;
      if (c.facing !== d && Math.abs(p.x - c.x) > 0.25 * S) yield* c.face(d);
      yield* swat(m, 1.35);
      c.check();
      continue;
    }
    if (m.crowded()) {
      // one of the two makes room before the next leap
      n += 0.2;
      const q = m.place(c.x, c.y);
      if (q && Math.abs(q.x - c.x) < c.least) yield* m.shift(q.x, q.y);
      else if (q) yield* m.go(q.x, q.y);
      if (!r.dot) break;
    }
    const x = clamp(soon(p, 450), 0.2 * S, r.W - 0.2 * S),
      d = Math.sign(x - c.x) || c.facing,
      far = Math.abs(x - c.x),
      up = c.y - p.y;
    if (far < way.leap * c.tall && up < (1 + way.rise) * c.tall) {
      // in reach: he turns to it and leaps, or it is right before his nose and he strikes
      n++;
      if (c.facing !== d && far > 0.25 * S) yield* c.face(d);
      if (!r.dot) break;
      const paw = PAW[c.id].x * c.k,
        off = (r.dot.x + r.dot.v * 230 - c.x) * c.facing,
        under = r.all.find(q => q !== c && !q.moving && q.hit(r.dot.x, r.dot.y)); // on somebody who sleeps: that will wake him
      if (Math.abs(off - 0.8 * paw) < 0.6 * paw && !low(r.dot, r) && rnd() < 0.6) yield* swat(m, 1.7);
      else if (!(yield* pounce(m))) {
        // his friends are there already: he looks on, and tries again
        n -= 0.7;
        yield* c.to('SS', 1.6);
        yield* c.hold(rr(250, 700));
        continue;
      }
      if (under && !under.guest) r.fright(under, 0, c);
      if (c.id === 'xx' && r.dot && r.t - r.dot.hit > 400 && rnd() < 0.22) yield* m.tumble(); // past it, and over his own feet
      yield* c.hold(rr(30, 260));
      continue;
    }
    // too far for a leap: he runs to where he can; too high: under it, and looks up
    const reach = q => Math.abs(soon(q, 700) - c.x) < 0.8 * way.leap * c.tall && (soon(q, 700) - c.x) * c.facing > 0,
      to = x - d * (up < (1 + way.rise) * c.tall ? 1.3 : 0.5) * c.tall,
      free = m.place(clamp(to, m.L, m.R), lane(m)),
      there = free ? free.x : clamp(to, m.L, m.R);
    if (Math.abs(there - c.x) > Math.max(c.least, 0.5 * c.tall)) {
      n += 0.15;
      yield* rush(m, there, () => !r.dot || Math.abs(soon(r.dot, 450) - x) > 1.6 * S || (reach(r.dot) && c.y - r.dot.y < (1 + way.rise) * c.tall));
      continue;
    }
    n += 0.5;
    yield* gaze(c);
  }
  yield* over(m);
}
/** where the dot is about to be: along the whole way of your hand, not every small shake of it */
const soon = (q, ms) => q.mx + q.u * (700 + ms);
/** it runs along the floor, too low for the swat, which is drawn a head above it */
const low = (p, r) => r.B - p.y < 0.5 * r.S;
/** a leap at it, both paws first, as high as it is; false: somebody is there */
function* pounce(m) {
  const c = m.cat,
    r = m.room,
    way = GAME[c.id],
    x = soon(r.dot, 400) - c.facing * 0.5 * c.tall,
    far = clamp((x - c.x) * c.facing, 0.1 * c.tall, way.leap * c.tall),
    at = clamp(c.x + c.facing * far, m.L, m.R),
    free = m.place(at, c.y);
  if (!free || Math.abs(free.x - at) > 0.9 * r.S || (free.x - c.x) * c.facing < 0) return false;
  yield* c.to('ST', 2);
  if (!r.dot) return true;
  c.goal = { x: free.x, y: c.y };
  try {
    yield* c.hop(free.x, c.y, clamp(c.y - r.dot.y - 0.7 * c.tall, way.hop * c.tall, way.rise * c.tall), () => {
      if (r.dot && Math.abs(r.dot.x - free.x - c.facing * 0.45 * c.tall) < 0.8 * r.S) r.dot.hit = r.t;
    });
  } finally {
    c.goal = null;
  }
  return true;
}
/** a paw on it, and again if it is still there; you see that he has got it: it flares under his paw */
function* swat(m, rate) {
  const c = m.cat,
    r = m.room,
    at = PAW[c.id].at;
  yield* c.to('SS', 1.9);
  yield* c.play('poke-high', {
    rate,
    to: c.id === 'yy' ? at[0] + 8 : undefined,
    each: i => {
      if (i === at[0] && r.dot && Math.abs(r.dot.x - c.x - c.facing * PAW[c.id].x * c.k) < 0.7 * r.S) r.dot.hit = r.t;
    },
  });
  if (c.id === 'yy') yield* c.play('poke-high', { from: at[0] + 8, to: 0, rate: 2.2 });
  c.show('hub-SS', 0);
}
function* gaze(c) {
  yield* c.to('SS', 1.6);
  yield* c.play('look-up', { rate: 1.4 });
  c.show('hub-SS', 0);
  c.check();
}
/** it has gone, or he has seen through it */
function* over(m) {
  const c = m.cat;
  m.tireless('dot', c.id === 'yy' ? 25000 : 4000);
  if (c.id === 'ss') {
    yield* gaze(c);
    if (!c.on) yield* c.face(-c.facing);
    yield* gaze(c);
    return;
  }
  if (c.id === 'xx' && !c.on && rnd() < 0.5) yield* m.tumble();
  if (!c.on && m.inTheWay()) return; // he lies down in nobody: first he makes room, as at any other time
  // the game is over for him: a rest like any other, so that he gets up again when somebody comes to sit in him
  c.next ??= {
    name: 'rest',
    *go() {
      yield* c.to(c.id === 'xx' ? 'FS' : 'LOAF'); // 宪宪: nothing has happened
      yield* c.rest();
    },
  };
}

// ---------------------------------------------------------------- the tin
/** Where each sits: in one row beside it, in the order they stand now, so that nobody walks through another. */
export function seats(can, cats) {
  const row = [...cats].sort((a, b) => a.x - b.x),
    left = Math.ceil(row.length / 2),
    at = new Map();
  for (const [side, L] of [
    [-1, row.slice(0, left).reverse()],
    [1, row.slice(left)],
  ]) {
    let x = can.x + side * 0.42 * can.S;
    for (const c of L) {
      at.set(c, x + side * 0.56 * c.tall);
      x += side * 1.14 * c.tall;
    }
  }
  return at;
}
export function* dine(m, can) {
  const c = m.cat,
    r = m.room;
  yield* quickly(c, GAME[c.id].pace * 1.1, come(m, can));
  if (r.can !== can) return;
  yield* c.to('FS', 1.4); // and looks at you
  yield* c.rest();
  const first = [...can.at.entries()].sort((a, b) => Math.abs(a[1] - can.x) - Math.abs(b[1] - can.x)).slice(0, 2);
  if (first.some(([q]) => q === c)) {
    yield* c.to('ST', 1.3);
    yield* c.face(Math.sign(can.x - c.x) || 1);
    const put = c.C['carry-put'],
      last = put.frames.length - 1,
      T = put.touch;
    yield* c.play('carry-put', { from: last, to: T });
    for (let n = 0; n < 5 && r.can === can; n++) {
      for (const i of [T, Math.min(last, T + 2), T]) {
        c.show('carry-put', i);
        yield 150;
      }
      can.eaten = Math.min(1, can.eaten + 0.1);
    }
    yield* c.play('carry-put', { from: T, to: last });
    c.show('hub-ST', 0);
    c.check();
    yield* c.to('SS');
  }
  while (r.can === can) yield* c.rest();
  yield* c.rest();
}
function* come(m, can) {
  const c = m.cat,
    x = can.at.get(c);
  if (c.on) yield* m.down(x);
  for (let n = 0; n < 4 && m.room.can === can; n++) if (yield* rush(m, x, null, m.room.B - 1)) break; // all in one line
  if (m.room.can === can && !c.on) yield* m.shift(x, m.room.B - 1);
}

// ---------------------------------------------------------------- the cup
/** up to it, a look at it, a look at you, and over the edge */
export function* shove(m, cup) {
  const c = m.cat,
    r = m.room,
    S = r.S,
    paw = PAW[c.id].x * c.k,
    s = cup.on;
  m.tireless('cup', rr(6000, 14000));
  c.eye = cup; // he lands beside it (mind.mjs perch); 砚砚 is too big for that: it goes as he comes
  const gone = () => !r.cups.includes(cup) || cup.hand || cup.on !== s || cup.down;
  if (s) {
    if (c.on !== s) {
      if (!(yield* m.up(s))) return;
    } else if (Math.abs(m.perch(s) - c.x) > 0.12 * S) yield* m.board(s); // a small hop to where he gets at it
    yield* c.to('ST', 1.4);
    yield* c.face(-s.side);
    if (gone()) return yield* innocent(m, s);
  } else {
    const d = Math.sign(cup.x - c.x) || 1,
      side = cup.x - d * paw > m.L && cup.x - d * paw < m.R ? d : -d;
    if (c.on) yield* m.down(cup.x);
    if (!(yield* m.go(cup.x - side * (0.16 * S + 0.75 * paw), cup.y, { near: 0.12 * S }))) return;
    if (gone()) return;
    yield* c.to('ST');
    yield* c.face(side);
  }
  yield* c.to('SS', 1.2);
  yield* c.hold(rr(350, 700));
  yield* c.to('FS'); // you do see this?
  yield* c.hold(rr(700, 1300));
  yield* c.to('SS', 1.3);
  if (gone()) return;
  // it goes in the moment the drawn paw gets to it; one that does not get there moves nothing
  const gap = Math.abs(cup.x - c.x) - 0.13 * S;
  yield* c.play('poke-high', {
    each: i => {
      if (i > 1 && i <= PAW[c.id].at[0] && c.ahead('poke-high', i) >= gap && !gone()) r.push(cup, c.facing, c);
    },
  });
  c.show('hub-SS', 0);
  c.check();
  yield* c.hold(500);
  yield* innocent(m, s);
}
/** it was like that when he came */
function* innocent(m, s) {
  const c = m.cat;
  yield* c.to('FS');
  yield* c.hold(rr(900, 1800));
  if (s && c.on === s) yield* m.down(); // and down after it
  else yield* c.rest();
}
