// You pick one of them up and carry him somewhere else (the owner 12-28: 「你这只大胖猫挡在了我的……那信箱的那个地方，我还挪不走」「我长按你们，就等于像提着你们的后脖颈把你们提起来，
// 或者是拖着你的大屁股把你抱起来，这样子让我把你给拖走」). Drawing and swing live in @clowder-ai/living-cat's createHold (shared with
// the browser living room). Let go, he falls onto the board under him or the floor. Where he was in your way nobody sits for a while.
// Take him by the upper body and he hangs by the scruff; get under him and your hand scoops him up (held-scoop, held-cradle).
// The room keeps time and your hand; 小导演 is carried the same way, and falls by himself (brain.mjs) as FALL says.
import { clamp, createHold, drawCatFrame, frameBottomRel, holdKey } from '@clowder-ai/living-cat';

export const LONG = 280; // a press that lasts so long lifts him; one that moves, at once
const AWAY = 600000; // so long nobody goes back to where he was in your way
const SAME_PLACE = 0.25; // of his height: your hand has hardly moved, so you did not take him anywhere
const LIFT = 0.7; // px a ms he is brought up to his board, when he hangs too far below it
const CLIPS = { scruff: ['held-up', 'held-still', 'held-fuss'], hug: ['held-scoop', 'held-cradle'] };
// 小导演 on his way down: as he hung, or sitting as he does at the start of the scoop (out of the cradle he would fall on his back)
const FALL = { scruff: { clip: 'held-up', at: -1 }, hug: { clip: 'held-scoop', at: 0 } };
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

function resolveFallbackFrame(c, W, preFrame) {
  const candidate = preFrame ?? c.frame;
  if (candidate != null && W.frames?.[candidate] && (!W.sheets || W.sheets.hasFrame(candidate))) {
    return candidate;
  }
  return W.clips?.['hub-SS']?.frames?.[0] ?? W.clips?.['hub-ST']?.frames?.[0] ?? 0;
}

/** he has come up to the pointer, and follows it from here on (living-cat brings him there from where he sat) */
const isUp = hold => hold.hand(1e6, 0).x === 1e6;

function releasePins(list) {
  if (!list) return;
  for (const unpin of list) unpin?.();
}

export function createHeld(R) {
  let now = null,
    last = null; // as 小导演 left your hand: so he falls, till his own drawing lands
  const away = [];

  function releaseLastFallPin() {
    if (last?.fallUnpin) {
      last.fallUnpin();
      last.fallUnpin = null;
    }
  }

  function fallFrameOf(entry) {
    const { clip, at } = FALL[entry.how];
    const candidate = entry.W.clips?.[clip]?.frames?.at(at) ?? null;
    if (candidate != null && (!entry.W.sheets || entry.W.sheets.hasFrame(candidate))) return candidate;
    return entry.fallbackFrame;
  }

  const held = {
    get cat() {
      return now?.c ?? null;
    },
    /** start loading as soon as your hand touches him (long press gives 280 ms head start); by which end he goes up is not known yet */
    prepare(c) {
      const W = c?.W;
      if (!W?.sheets) return;
      for (const [name] of Object.values(CLIPS)) if (W.clips?.[name]) void W.sheets.needClip(name);
    },
    /** x, y: your hand; pre: him as he was drawn just before lift (before director's offFeet resets his pose); from: where you pressed */
    lift(c, x, y, pre = null, from = { x, y }) {
      releaseLastFallPin();
      const r = pre?.rect ?? c.rect();
      const W = c.W;
      const k = c.tall / W.standH;
      const cx = pre?.x ?? c.x;
      const cy = pre?.y ?? c.y;
      const fallbackFrame = resolveFallbackFrame(c, W, pre?.frame);
      const hold = createHold(W, {
        how: from.y < r.y + 0.52 * r.h ? 'scruff' : 'hug',
        tall: c.tall,
        still: R.still,
        feet: cy,
        floor: R.B,
        sat: { x: cx, y: cy, facing: c.facing },
      });
      const unpins = [];
      if (W.sheets) {
        for (const name of CLIPS[hold.how]) {
          if (!W.clips?.[name]) continue;
          void W.sheets.needClip(name);
          unpins.push(W.sheets.pinClip(name));
        }
      }
      const fallbackClip = !c.guest && c.clip ? c.clip : null;
      const fallbackUnpin = fallbackClip && W.sheets?.pinClip ? W.sheets.pinClip(fallbackClip) : null;
      const at = hold.hand(x, y);
      now = {
        c,
        W,
        k,
        hold,
        x,
        y,
        from,
        loose: false,
        back: null,
        facing: c.facing,
        fallbackFrame,
        fallbackDx: cx - at.x,
        fallbackDy: cy - at.y,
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
      if (now.loose && !isUp(now.hold)) now.hold.step(dt, now.x); // the rest of the way up goes twice as fast
    },
    /** you have let go of him; he still goes where your hand had him going, and falls from there (settled) */
    get loose() {
      return !!now?.loose;
    },
    letGo() {
      now.loose = true;
      if (Math.hypot(now.x - now.from.x, now.y - now.from.y) < SAME_PLACE * now.c.tall) now.back = now.was.on;
    },
    /** the board he sat on, when you let go in the place you took him from */
    get back() {
      return now.back;
    },
    /** let go of, he is where he falls from. lowest: as far down as his feet may hang there */
    settled(dt, lowest = Infinity) {
      if (!isUp(now.hold)) return false;
      const below = held.feet.y - lowest;
      if (below <= 0) return true;
      now.y -= Math.min(LIFT * dt, below);
      return false;
    },
    /** where his feet are */
    get feet() {
      // Not the lowest thing drawn: on your hand that is the tip of his tail, and he would drop by its length.
      const r = held.rect,
        y = now.hold.ready ? now.hold.feetY(now.y) : r.y + r.h;
      return { x: clamp(now.hold.hand(now.x, now.y).x, 0, R.W), y: Math.min(y, R.B) };
    },
    /** where he sat when you took him: the stretch of the floor, or the board */
    get was() {
      return now.was;
    },
    /** where he is drawn, upright */
    get rect() {
      const at = now.hold.hand(now.x, now.y);
      if (now.hold.ready) return frameRect(now.W, now.hold.frame, at.x, at.y, now.k, now.facing);
      return frameRect(now.W, now.fallbackFrame, at.x + now.fallbackDx, at.y + now.fallbackDy, now.k, now.facing);
    },
    /** the x of his head */
    get head() {
      if (now.hold.ready && now.W.held) {
        // On your hand his head is right above it.
        const reach = now.hold.how === 'hug' ? 0 : now.facing * now.W.held.head * now.k;
        return now.hold.hand(now.x, now.y).x + reach;
      }
      const r = held.rect;
      return r.x + r.w / 2;
    },
    draw(g) {
      if (!now) return;
      if (now.hold.draw(g, now.x, now.y, now.facing)) return;
      // Sheet still decoding: keep showing his pre-lift pose rotated under your hand so he never blinks out, on the same way up to it.
      const at = now.hold.hand(now.x, now.y);
      g.save();
      g.translate(at.x, at.y);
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
    /** out of your hand */
    drop() {
      const { c, W, k, facing, fallbackFrame, unpins, fallbackUnpin, hold } = now;
      const { how } = hold;
      c.held = null;
      fallbackUnpin?.();
      // Keep the sheet 小导演 falls by pinned, so LRU cannot evict it mid-air.
      const { clip } = FALL[how];
      const fallUnpin = c.guest && W.sheets && W.clips?.[clip] ? W.sheets.pinClip(clip) : null;
      releasePins(unpins);
      last = { W, k, how, facing, fallbackFrame, fallUnpin };
      now = null;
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
