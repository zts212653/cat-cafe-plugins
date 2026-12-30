// You pick one of them up and carry him somewhere else (the owner 12-28: 「你这只大胖猫挡在了我的……那信箱的那个地方，我还挪不走」「我长按你们，就等于像提着你们的后脖颈把你们提起来，
// 或者是拖着你的大屁股把你抱起来，这样子让我把你给拖走」). Drawing and swing live in @clowder-ai/living-cat's createHold (shared with
// the browser living room). Let go, he falls onto the board under him or the floor. Where he was in your way nobody sits for a while.
// The room keeps time and your hand; 小导演 is carried the same way, and falls by himself (brain.mjs) using the last frame of held-up.
import { HELD_CLIPS, clamp, createHold, drawCatFrame, holdKey } from '@clowder-ai/living-cat';

export const LONG = 280; // a press that lasts so long lifts him; one that moves, at once
const AWAY = 600000; // so long nobody goes back to where he was in your way
const DEFAULT_REFX = 240;
const DEFAULT_GROUND = 404;

function frameRect(W, frameIndex, x, y, k, facing) {
  const f = W?.frames?.[frameIndex];
  if (!f) return { x: x - 30, y: y - 30, w: 60, h: 60 };
  const [, , w, h, ox, oy] = f;
  const s = W.scale;
  const refx = W.refx ?? DEFAULT_REFX;
  const ground = W.ground ?? DEFAULT_GROUND;
  const rw = (w / s) * k;
  const rh = (h / s) * k;
  const rx = facing > 0 ? x + (ox - refx) * k : x - (ox + w / s - refx) * k;
  const ry = y + (oy - ground) * k;
  return { x: rx, y: ry, w: rw, h: rh };
}

function frameBottomRel(W, frameIndex, k) {
  const f = W?.frames?.[frameIndex];
  if (!f) return 0;
  const [, , , h, , oy] = f;
  return (oy - (W.ground ?? DEFAULT_GROUND) + h / W.scale) * k;
}

function resolveFallbackFrame(c, W, preFrame) {
  const candidate = preFrame ?? c.frame;
  if (candidate != null && W.frames?.[candidate] && (!W.sheets || W.sheets.hasFrame(candidate))) {
    return candidate;
  }
  return W.clips?.['hub-SS']?.frames?.[0] ?? W.clips?.['hub-ST']?.frames?.[0] ?? 0;
}

function releasePins(list) {
  if (!list) return;
  for (const unpin of list) unpin?.();
}

export function createHeld(R) {
  let now = null,
    last = null; // as 小导演 left your hand: so he falls using held-up's last frame, till his own drawing lands
  const away = [];

  function releaseLastFallPin() {
    if (last?.fallUnpin) {
      last.fallUnpin();
      last.fallUnpin = null;
    }
  }

  function fallFrameOf(entry) {
    const up = entry.W.clips?.['held-up']?.frames;
    const candidate = up?.length ? up[up.length - 1] : null;
    if (candidate != null && (!entry.W.sheets || entry.W.sheets.hasFrame(candidate))) return candidate;
    return entry.fallbackFrame;
  }

  const held = {
    get cat() {
      return now?.c ?? null;
    },
    /** start loading held-up as soon as your hand touches him (long press gives 280 ms head start) */
    prepare(c) {
      const W = c?.W;
      if (!W?.sheets) return;
      if (W.clips?.['held-up']) void W.sheets.needClip('held-up');
      if (W.clips?.['held-hug']) void W.sheets.needClip('held-hug');
    },
    /** x, y: your hand; pre: him as he was drawn just before lift (before director's offFeet resets his pose) */
    lift(c, x, y, pre = null) {
      releaseLastFallPin();
      const r = pre?.rect ?? c.rect();
      const W = c.W;
      const k = c.tall / W.standH;
      const cx = pre?.x ?? c.x;
      const cy = pre?.y ?? c.y;
      const fallbackFrame = resolveFallbackFrame(c, W, pre?.frame);
      const how = y < r.y + 0.52 * r.h ? 'scruff' : 'hug';
      const unpins = [];
      if (W.sheets) {
        for (const name of HELD_CLIPS) {
          if (!W.clips?.[name]) continue;
          void W.sheets.needClip(name);
          unpins.push(W.sheets.pinClip(name));
        }
      }
      const fallbackClip = !c.guest && c.clip ? c.clip : null;
      const fallbackUnpin = fallbackClip && W.sheets?.pinClip ? W.sheets.pinClip(fallbackClip) : null;
      const hold = createHold(W, { how, tall: c.tall, still: R.still });
      now = {
        c,
        W,
        k,
        hold,
        x,
        y,
        facing: c.facing,
        fallbackFrame,
        fallbackDx: cx - x,
        fallbackDy: cy - y,
        unpins,
        fallbackUnpin,
        was: { x0: r.x, x1: r.x + r.w, on: c.on || null },
      };
      c.held = held;
    },
    move(x, y) {
      if (now) Object.assign(now, { x: clamp(x, 0, R.W), y: clamp(y, 0, R.H) });
    },
    step(dt) {
      if (!now) {
        if (last?.fallUnpin && !R.guests[0]?.falling) releaseLastFallPin();
        return;
      }
      if (now.fallbackUnpin && now.hold.ready) {
        now.fallbackUnpin();
        now.fallbackUnpin = null;
      }
      now.hold.step(dt, now.x);
    },
    /** where he is drawn, upright */
    get rect() {
      if (now.hold.ready) {
        return frameRect(now.W, now.hold.frame, now.x, now.y, now.k, now.facing);
      }
      return frameRect(now.W, now.fallbackFrame, now.x + now.fallbackDx, now.y + now.fallbackDy, now.k, now.facing);
    },
    /** the x of his head */
    get head() {
      if (now.hold.ready && now.W.held) {
        return now.x + now.facing * now.W.held.head * now.k;
      }
      const r = held.rect;
      return r.x + r.w / 2;
    },
    draw(g) {
      if (!now) return;
      if (now.hold.draw(g, now.x, now.y, now.facing)) return;
      // Sheet still decoding: keep showing his pre-lift pose rotated under your hand so he never blinks out.
      g.save();
      g.translate(now.x, now.y);
      g.rotate(now.hold.angle);
      drawCatFrame(g, now.W, now.fallbackFrame, {
        x: now.fallbackDx,
        y: now.fallbackDy,
        k: now.k,
        facing: now.facing,
      });
      g.restore();
    },
    /** 小导演 on his way down, his feet there */
    fallRect({ x, y }) {
      if (!last) return { x: x - 30, y: y - 60, w: 60, h: 60 };
      const frame = fallFrameOf(last);
      const botRel = frameBottomRel(last.W, frame, last.k);
      return frameRect(last.W, frame, x, y - botRel, last.k, last.facing);
    },
    fall(g, { x, y }) {
      if (!last) return;
      const frame = fallFrameOf(last);
      const botRel = frameBottomRel(last.W, frame, last.k);
      drawCatFrame(g, last.W, frame, { x, y: y - botRel, k: last.k, facing: last.facing });
    },
    /** out of your hand: where his feet are, and whom you had */
    drop() {
      if (!now) return null;
      const { c, was, W, k, facing, fallbackFrame, unpins, fallbackUnpin } = now;
      const r = held.rect;
      const at = { c, x: clamp(now.x, 0, R.W), y: Math.min(r.y + r.h, R.B), was };
      c.held = null;
      fallbackUnpin?.();
      // Keep 小导演's held-up sheet pinned through his fall so LRU cannot evict his falling frame mid-air.
      const fallUnpin = c.guest && W.sheets && W.clips?.['held-up'] ? W.sheets.pinClip('held-up') : null;
      releasePins(unpins);
      last = { W, k, facing, fallbackFrame, fallUnpin };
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
    key: () => (now ? `${now.c.id},${holdKey(now.hold, now.x, now.y)}` : ''),
  };
  return held;
}
