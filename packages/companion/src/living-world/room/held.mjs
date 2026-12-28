// You pick one of them up and carry him somewhere else (the owner 12-28: 「你这只大胖猫挡在了我的……那信箱的那个地方，我还挪不走」「我长按你们，就等于像提着你们的后脖颈把你们提起来，
// 或者是拖着你的大屁股把你抱起来，这样子让我把你给拖走」). Taken by the upper half of him he hangs by his scruff, by the lower half he sits on your hand:
// one drawing each, which swings as a whole. Let go, he falls onto the board under him or the floor. Where he was in your way nobody
// sits for a while. The room keeps time and your hand; 小导演 is carried the same way, and falls by himself (brain.mjs).
import { clamp } from './cat.mjs';
import { HELD } from './held-table.mjs';

export const LONG = 280; // a press that lasts so long lifts him; one that moves, at once
const AWAY = 600000, // so long nobody goes back to where he was in your way
  SWING = { scruff: 0.24, hug: 0.2 };

/** art(): the sheet with the eight drawings */
export function createHeld(R, art) {
  let now = null,
    last = null; // as 小导演 left your hand: so he falls, till his own drawing lands
  const away = [];
  function pose({ c, how } = now) {
    const
      t = HELD[c.id][how],
      h = t.tall * c.tall;
    return { t, s: h / t.tile[3], w: (h * t.tile[2]) / t.tile[3], h };
  }
  function paint(g, i, { t, s, w, h }, x, y, a, facing) {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.scale(facing, 1);
    g.drawImage(i, ...t.tile, -t.grip[0] * s, -t.grip[1] * s, w, h);
    g.restore();
  }
  const held = {
    get cat() {
      return now?.c ?? null;
    },
    /** x, y: your hand; r: him as he was drawn, under it */
    lift(c, x, y) {
      const r = c.rect();
      now = { c, how: y < r.y + 0.52 * r.h ? 'scruff' : 'hug', x, y, a: 0, v: 0, facing: c.facing, was: { x0: r.x, x1: r.x + r.w, on: c.on || null } };
      c.held = held;
    },
    move(x, y) {
      if (now) Object.assign(now, { x: clamp(x, 0, R.W), y: clamp(y, 0, R.H) });
    },
    step(dt) {
      if (!now) return;
      const { how } = now,
        len = 0.9 * now.c.tall,
        most = SWING[how],
        d = (now.x - (now.x0 ?? now.x)) / len;
      now.x0 = now.x;
      if (R.still) return;
      now.a += how === 'scruff' ? d : -0.4 * d;
      const s = dt / 1000;
      now.v += ((-2600 / Math.max(60, len)) * Math.sin(now.a) - (how === 'scruff' ? 2.2 : 7) * now.v) * s;
      now.a += now.v * s;
      if (Math.abs(now.a) > most) {
        now.a = Math.sign(now.a) * most;
        now.v *= -0.2;
      }
    },
    /** where he is drawn, upright */
    get rect() {
      const { t, s, w, h } = pose(),
        u = now.facing > 0 ? t.grip[0] * s : w - t.grip[0] * s;
      return { x: now.x - u, y: now.y - t.grip[1] * s, w, h };
    },
    /** the x of his head */
    get head() {
      const r = held.rect,
        u = HELD[now.c.id][now.how].head;
      return r.x + r.w * (now.facing > 0 ? u : 1 - u);
    },
    draw(g) {
      if (!now) return;
      const i = art();
      if (!i) return;
      paint(g, i, pose(), now.x, now.y, now.a, now.facing);
    },
    /** 小导演 on his way down, his feet there */
    fallRect({ x, y }) {
      const { t, s, w, h } = pose(last),
        u = last.facing > 0 ? t.grip[0] * s : w - t.grip[0] * s;
      return { x: x - u, y: y - h, w, h };
    },
    fall(g, { x, y }) {
      const i = art(),
        p = i && last && pose(last);
      if (p) paint(g, i, p, x, y - p.h + p.t.grip[1] * p.s, 0, last.facing);
    },
    /** out of your hand: where his feet are, and whom you had */
    drop() {
      if (!now) return null;
      const { c, was } = now,
        r = held.rect,
        at = { c, x: clamp(now.x, 0, R.W), y: Math.min(r.y + r.h, R.B), was };
      c.held = null;
      last = now;
      now = null;
      return at;
    },
    /** he was carried off from there: it stays free, unless he has been put down in it again */
    free({ x0, x1, on }, x, shelf) {
      if (on ? shelf === on : !shelf && x > x0 && x < x1) return;
      away.push({ x0, x1, on, till: R.t + AWAY });
    },
    /** you want this place for yourself: a stretch of the floor round x, or a board */
    shuns(x, half, shelf = null) {
      while (away.length && away[0].till < R.t) away.shift();
      return away.some(q => (q.on || shelf ? q.on === shelf : x + half > q.x0 && x - half < q.x1));
    },
    key: () => (now ? [now.c.id, now.how, Math.round(now.x * 2), Math.round(now.y * 2), Math.round(now.a * 200)].join() : ''),
  };
  return held;
}
