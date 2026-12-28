// What becomes of your words to one of them, as you see it on the desktop (the owner 12-28: 「我给你们发完消息之后，你们这些猫是没有反应的。没有反应的我
// 就不知道我这消息到底发给你们没有，还是……在半路走丢了，也不知道你们是收到消息开始干了没有」; the sample he liked: 「是变成一个小纸团、一个小邮戳、一个小信封」):
//   sealed    a letter lies at his feet: it got to him, and waits. Asleep he sleeps on
//   at work   a paw print is stamped on it, he pulls it to him and reads it, and stays by it till it is done
//             What you write meanwhile comes flying too and lies behind it, till he has read that as well
//   ball      it did not get there, or he broke off: crumpled it rolls back. A press on it sends the same once more
//   gone      he has answered (lines.mjs has his words), or you stopped him
// The Host says what is (turn); here it only becomes so. A letter belongs to the floor: it stays where he leaves it, and hops over to him
// once he has settled somewhere else. Drawn with the room, so his paw lies on the paper, not under it.
import { clamp } from './cat.mjs';

/** canvas px of a cat, from where he stands: where a letter lies before him, how far he pulls it, and how near his nose comes to it */
const LIES = 222,
  PULLED = 161,
  SNIFFED = 176;
const WIDE = 165 / 328, // a letter, of a standing cat's height
  BALL = 0.33,
  FLY = 820,
  HOP = 380,
  LAND = 240,
  STAMP = 190,
  ROLL = 950,
  GO = 220,
  LATE = 4000; // he is busy with something else: it is stamped all the same
const out = t => 1 - (1 - t) ** 3,
  io = t => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
const LOST = new Set(['failed', 'undelivered']);

/** who(id): the cat, or undefined while he is not on the desktop; floor(): where a ball comes to lie; read(cat): he is to come and read */
export function createMail(R, { who, onAgain = () => {} }) {
  const all = new Map(); // id -> {letters, working, ended, item, sent, coming, late}: late, one more on its way to those that lie there
  const wide = () => WIDE * R.S;
  const radius = () => Math.max(17, (BALL * R.S) / 2);

  const wanted = q => (q.sent ? null : q.working ? 'work' : q.letters || q.ended === 'resumes' ? 'sealed' : LOST.has(q.ended) ? 'ball' : null);
  const more = q => (q.working ? q.letters : Math.max(0, q.letters - 1));

  /** before him, on what he stands on, all of it on the screen */
  function place(c, off = LIES, lain = null) {
    const half = wide() / 2,
      k = c.guest ? R.S / 328 : c.k,
      ahead = off * k * c.facing;
    let lo = half + 4,
      hi = R.W - half - 4;
    if (c.on) {
      lo = Math.max(lo, c.on.x - c.on.w / 2 + half * 0.7);
      hi = Math.min(hi, c.on.x + c.on.w / 2 - half * 0.7);
    }
    const sheet = c.sheet, // 小导演's own sheet lies on that side: on the other
      taken = x => sheet && x + half > sheet[0] && x - half < sheet[1];
    const can = x => x >= lo - half && x <= hi + half && !taken(x),
      // it stays on the side it lies on, whichever way he looks; 小导演 gets it behind him, before him he lays his own sheet
      sides = lain == null ? (c.guest ? [-1, 1] : [1, -1]) : [Math.sign((lain - c.x) * c.facing) || 1, -Math.sign((lain - c.x) * c.facing) || -1],
      x = c.x + ahead * (sides.find(s => can(c.x + s * ahead)) ?? sides[0]);
    return { x: clamp(x, lo, Math.max(lo, hi)), y: c.y, on: c.on || null };
  }
  /** it comes out of your hand, or from over him while your hand is not on the screen */
  function hand(c) {
    const p = R.ptr;
    return p.x > 0 && p.x < R.W && p.y > 0 && p.y < R.H ? { x: p.x, y: p.y } : { x: c.x - c.facing * 1.6 * R.S, y: c.y - 2.4 * R.S };
  }
  const settled = c => !c.moving && !c.fly && !c.held && !c.leaving && (!c.guest || c.here);

  function arrive(q, c, lost) {
    const from = q.from ?? hand(c);
    q.from = null;
    q.item = { kind: 'sealed', phase: R.still ? 'lies' : 'fly', t: 0, from, to: place(c), off: LIES, r: 0, s: 1, squash: 0, alpha: 1, stop: lost ? 0.55 : 1 };
    Object.assign(q.item, R.still ? q.item.to : from);
    if (!lost && !c.guest) call(c);
    if (!lost && c.guest) c.stay();
  }
  /** he comes out of what he is at, sits down by it, and reads what he has begun with */
  const call = c => {
    if (!c.asleep && !c.held) c.want({ name: 'mail', go: () => c.mind.mail() });
  };
  /** where a ball stops: beside him, on the side it came from, not under somebody */
  function corner(q, c) {
    const r = radius(),
      s = Math.sign(q.item.x - c.x) || 1,
      free = x => x > r + 4 && x < R.W - r - 4 && !R.all.some(o => !o.on && Math.abs(o.mid - x) < o.half + r);
    const x = [1.05, 1.35, -1.05, -1.35, 1.8, -1.8, 2.4, -2.4].map(n => c.x + s * n * R.S).find(free) ?? clamp(c.x + s * 1.05 * R.S, r + 4, R.W - r - 4);
    return { x, y: c.on || c.held ? R.T + 0.5 * R.lane : Math.max(c.y, R.T) };
  }

  const along = (a, b, t, high) => ({ x: a.x + (b.x - a.x) * t, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * high + t * t * b.y });
  const flap = t => (Math.sin(t * 6.3) * 9 * Math.PI) / 180;
  /** the side of a letter away from him: there the print, the number and the ones that wait are not on his face */
  const away = (m, c) => (c && m.x < c.x ? -1 : 1);
  /** the middle of the first that waits behind this one */
  const behind = (m, c) => ({ x: m.x + away(m, c) * wide() * 0.2, y: m.y - wide() * 0.44 });
  /** what you wrote while one lies there already */
  function join(q, c, dt) {
    if (R.still) q.coming = 0;
    if (!q.coming) return void (q.late = null);
    q.late ??= { t: 0, from: hand(c) };
    q.late.t += dt;
    const { t, from } = q.late,
      to = behind(q.item, c),
      p = Math.min(1, t / FLY);
    Object.assign(q.late, along(from, to, io(p), Math.min(from.y, to.y) - 0.5 * R.S), { r: flap(io(p)) + 0.1 * away(q.item, c) * p, s: 0.55 + 0.45 * Math.min(1, p * 2) });
    if (p === 1) Object.assign(q, { coming: q.coming - 1, late: null });
  }
  const go = (m, phase, more = {}) => Object.assign(m, { phase, t: 0 }, more);
  function step(dt) {
    for (const [id, q] of all) {
      const c = who(id),
        want = wanted(q),
        m = q.item;
      if (!c) {
        Object.assign(q, { item: null, coming: 0, late: null });
        continue;
      }
      if (!m) {
        Object.assign(q, { coming: 0, late: null });
        if (want) arrive(q, c, want === 'ball');
        continue;
      }
      m.t += dt;
      join(q, c, dt);
      if (R.still && m.phase !== 'lies') m.t = 1e9;
      const S = R.S;
      if (m.phase === 'fly' || m.phase === 'hop') {
        const hop = m.phase === 'hop',
          p = Math.min(1, m.t / (hop ? HOP : FLY * m.stop)),
          a = m.from,
          b = m.to,
          t = hop ? p : io(p) * m.stop,
          high = Math.min(a.y, b.y) - (hop ? 0.35 : 0.5) * S;
        Object.assign(m, along(a, b, t, high));
        m.r = hop ? 0 : flap(t);
        m.s = hop ? 1 : 0.55 + 0.45 * Math.min(1, t * 2);
        if (p < 1) continue;
        if (m.stop < 1) go(m, 'crumple');
        else go(m, 'land', { x: b.x, y: b.y, on: b.on, r: 0, s: 1 });
      } else if (m.phase === 'land') {
        m.squash = m.t < LAND ? Math.sin((m.t / LAND) * Math.PI) * 0.12 : 0;
        if (m.t >= LAND) go(m, 'lies');
      } else if (m.phase === 'lies' && m.kind === 'ball') {
        if (want !== 'ball') go(m, 'go');
        m.shake = Math.max(0, (m.shake || 0) - dt);
      } else if (m.phase === 'lies') {
        if (want === null) go(m, 'go');
        else if (want === 'ball') go(m, 'crumple');
        else {
          if (want === 'work' && m.kind === 'sealed') {
            m.kind = 'work'; // he reads it as soon as he can
            m.read = false;
            m.t = 0;
            if (c.guest) {
              stamp(id);
              c.draft();
            } else if (R.still) stamp(id);
            else if (!c.held) c.want({ name: 'mail', go: () => c.mind.mail() });
          } else if (want === 'sealed' && m.kind === 'work') Object.assign(m, { kind: 'sealed', stamped: null, open: false, off: LIES }); // he was put off: it waits again
          if (m.kind === 'work' && m.stamped == null && m.t > LATE) stamp(id);
          if (m.stamped != null) m.stamped += dt;
          if (m.on && !m.on.hand) m.y = m.on.y;
          const drag = !c.guest && c.clip === 'fs-draft' && m.kind === 'work' && c.busy === 'mail' ? pull(c, m) : null;
          if (drag != null) m.x = c.x + c.facing * drag * c.k;
          else if (settled(c) && c.busy !== 'mail-read') {
            const b = place(c, m.off, m.x);
            if (Math.abs(b.x - m.x) > 0.3 * S || Math.abs(b.y - m.y) > 0.3 * S || b.on !== m.on) go(m, R.still ? 'lies' : 'hop', R.still ? b : { from: { x: m.x, y: m.y }, to: b });
          }
        }
      } else if (m.phase === 'crumple') {
        if (m.t >= 260) go(m, 'roll', { kind: 'ball', from: { x: m.x, y: m.y - radius() }, to: corner(q, c), on: null, stamped: null });
        if (m.phase === 'roll') m.floor = m.to.y;
      } else if (m.phase === 'roll') {
        // down first, if it is up in the air, and then away over the floor
        const drop = Math.max(0, m.to.y - radius() - m.from.y),
          fall = drop > 12 ? Math.sqrt((2 * drop) / (26 * S)) * 1000 : 0,
          u = fall ? Math.min(1, m.t / fall) : 1,
          p = clamp((m.t - fall) / ROLL, 0, 1),
          x1 = m.from.x + (m.to.x - m.from.x) * (fall ? 0.35 : 0);
        m.x = u < 1 ? m.from.x + (x1 - m.from.x) * u : x1 + (m.to.x - x1) * out(p);
        m.y = u < 1 ? m.from.y + radius() + drop * u * u : m.to.y - Math.abs(Math.sin(p * 9)) * 0.16 * S * (1 - p);
        m.r = (m.x - m.from.x) / radius();
        if (u === 1 && p === 1) go(m, 'lies');
        else if (want !== 'ball' && u === 1) go(m, 'go');
      } else if (m.phase === 'go') {
        m.alpha = Math.max(0, 1 - m.t / GO);
        if (m.t >= GO) {
          if (m.kind === 'ball') q.from = { x: m.x, y: m.y - radius() }; // sent again: out of the ball
          q.item = null;
        }
      }
    }
  }
  /** his paw has it: how far before him it is in this drawing (fs-draft: pawX, as he pulls his own sheet) */
  function pull(c, m) {
    const X = c.C['fs-draft'].pawX,
      i = c.i;
    if (i < 18 || m.open) return m.off;
    m.off = LIES - (434 - X[Math.min(25, i)]) - 8 * Math.min(1, (i - 18) / 7);
    return m.off;
  }
  const own = id => all.get(id)?.item;
  function stamp(id) {
    const m = own(id);
    if (m && m.kind === 'work' && m.stamped == null) m.stamped = 0;
  }
  const mail = {
    /** what is with his words, as the Host has it */
    turn(id, { letters, working, ended }) {
      const q = all.get(id);
      if (!q && !letters && !working && !ended) return;
      const now = { ...q, letters, working, ended, sent: false },
        lies = q?.item && q.item.kind !== 'ball' && q.item.phase !== 'go' && ['sealed', 'work'].includes(wanted(now));
      now.coming = lies ? (q.coming || 0) + Math.max(0, more(now) - more(q)) : 0;
      all.set(id, now);
    },
    /** these are on the desktop; the others have nothing lying there */
    keep(ids) {
      for (const id of [...all.keys()]) if (!ids.includes(id)) all.delete(id);
    },
    /** something of his lies here or is on its way to him: he stays by it. read: he has begun with it, and it is still shut */
    of(id) {
      const m = own(id);
      return m && m.kind !== 'ball' && m.phase !== 'go' && m.phase !== 'crumple' ? { read: m.kind === 'work' && !m.read } : null;
    },
    stamp,
    /** he has it open before him */
    opened(id, off) {
      const m = own(id);
      if (m?.kind === 'work') Object.assign(m, { open: true, off: off ?? m.off });
    },
    /** which way he looks to have it before him: 1, -1, or 0 while nothing lies there */
    side(c) {
      const m = own(c.id);
      return m && m.phase === 'lies' ? Math.sign(m.x - c.x) : 0;
    },
    begun(id) {
      const m = own(id);
      if (m) m.read = true;
    },
    SNIFFED,
    PULLED,
    step,
    /** the ball under this place */
    under(x, y) {
      for (const [id, q] of all) {
        const m = q.item;
        if (m?.kind === 'ball' && m.phase === 'lies' && Math.hypot(x - m.x, y - m.y + radius()) < radius() + 7) return { kind: 'lost', id, x: m.x, y: m.y };
      }
      return null;
    },
    async press({ id }) {
      const q = all.get(id),
        m = q?.item;
      if (m?.kind !== 'ball' || q.asked) return;
      q.asked = true;
      const done = await onAgain(id);
      const now = all.get(id);
      if (!now) return;
      now.asked = false;
      if (done) now.sent = now.letters || now.working ? false : true; // the ball goes; the letter comes when the Host has it
      else if (now.item === m) m.shake = 420;
    },
    /** where a press is his, window px */
    rects() {
      const r = radius() + 7;
      return [...all.values()].flatMap(({ item: m }) => (m?.kind === 'ball' && m.phase === 'lies' ? [{ x: m.x - r, y: m.y - radius() - r, w: 2 * r, h: 2 * r }] : []));
    },
    /** where nobody else is to sit: [x, half] */
    get lying() {
      return [...all.entries()].flatMap(([id, { item: m }]) => (m?.phase === 'lies' && !m.on ? [{ id, x: m.x, half: m.kind === 'ball' ? radius() : wide() / 2 }] : []));
    },
    get items() {
      return [...all.entries()].flatMap(([id, q]) => (q.item ? [{ id, m: q.item, more: q.item.kind === 'ball' ? 0 : Math.max(0, more(q) - (q.coming || 0)), late: q.late, cat: who(id), asked: q.asked }] : []));
    },
    wide,
    radius,
    away,
    behind,
    STAMP,
    key: () =>
      mail.items
        .map(({ m, more: n, asked, late }) =>
          [m.kind, m.phase, Math.round(m.x * 2), Math.round(m.y * 2), Math.round(m.r * 50), Math.round(m.s * 50), Math.round(m.squash * 99), Math.round(m.alpha * 30), m.open ? 1 : 0, m.phase === 'crumple' ? Math.round(m.t / 12) : 0]
            .concat(m.stamped == null ? -1 : Math.min(20, Math.round(m.stamped / 12)), n, m.shake || asked || late ? Math.round(R.t / 16) : 0)
            .join(':'),
        )
        .join('|'),
  };
  return mail;
}
