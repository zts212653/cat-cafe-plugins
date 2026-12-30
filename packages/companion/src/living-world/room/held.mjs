// You pick one of them up and carry him somewhere else (the owner 12-28: 「你这只大胖猫挡在了我的……那信箱的那个地方，我还挪不走」「我长按你们，就等于像提着你们的后脖颈把你们提起来，
// 或者是拖着你的大屁股把你抱起来，这样子让我把你给拖走」). Drawing and swing live in @clowder-ai/living-cat's createHold (shared with
// the browser living room). Let go, he falls onto the board under him or the floor. Where he was in your way nobody sits for a while.
// Take him by the upper body and he hangs by the scruff; get under him and your hand scoops him up (held-scoop, held-cradle).
// The room keeps time and your hand; 小导演 is carried the same way, and falls by himself (brain.mjs) as FALL says.
// Your hand is free as soon as you let go. He himself goes on up to where you let go of him, and comes down from there.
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

/** one of them off the floor (his `held`). x, y: your hand; pre: him as he was drawn just before lift (before director's offFeet resets
 * his pose); from: where you pressed */
function carry(R, c, x, y, pre, from) {
  const r = pre?.rect ?? c.rect();
  const W = c.W;
  const k = c.tall / W.standH;
  const cx = pre?.x ?? c.x;
  const cy = pre?.y ?? c.y;
  const { facing } = c;
  const fallbackFrame = resolveFallbackFrame(c, W, pre?.frame);
  const hold = createHold(W, {
    how: from.y < r.y + 0.52 * r.h ? 'scruff' : 'hug',
    tall: c.tall,
    still: R.still,
    feet: cy,
    floor: R.B,
    sat: { x: cx, y: cy, facing },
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
  let fallbackUnpin = fallbackClip && W.sheets?.pinClip ? W.sheets.pinClip(fallbackClip) : null;
  const start = hold.hand(x, y);
  const fallbackDx = cx - start.x;
  const fallbackDy = cy - start.y;
  const q = {
    c,
    W,
    k,
    how: hold.how,
    facing,
    fallbackFrame,
    /** where he sat when you took him: the stretch of the floor, or the board */
    was: { x0: r.x, x1: r.x + r.w, on: c.on || null },
    /** the board he sat on, once you let go in the place you took him from */
    back: null,
    move(px, py) {
      x = clamp(px, 0, R.W);
      y = clamp(py, 0, R.H);
    },
    letGo() {
      if (Math.hypot(x - from.x, y - from.y) < SAME_PLACE * c.tall) q.back = q.was.on;
    },
    step(dt) {
      if (fallbackUnpin && hold.ready) {
        fallbackUnpin();
        fallbackUnpin = null;
      }
      hold.step(dt, x);
    },
    /** let go of, he is where he falls from. lowest: as far down as his feet may hang there */
    settled(dt, lowest = Infinity) {
      if (hold.hand(1e6, 0).x !== 1e6) return false; // not yet where your hand was: living-cat still brings him up from where he sat
      const below = q.feet.y - lowest;
      if (below <= 0) return true;
      y -= Math.min(LIFT * dt, below);
      return false;
    },
    /** where his feet are */
    get feet() {
      // Not the lowest thing drawn: on your hand that is the tip of his tail, and he would drop by its length.
      const feetY = hold.ready ? hold.feetY(y) : q.rect.y + q.rect.h;
      return { x: clamp(hold.hand(x, y).x, 0, R.W), y: Math.min(feetY, R.B) };
    },
    /** where he is drawn, upright */
    get rect() {
      const at = hold.hand(x, y);
      if (hold.ready) return frameRect(W, hold.frame, at.x, at.y, k, facing);
      return frameRect(W, fallbackFrame, at.x + fallbackDx, at.y + fallbackDy, k, facing);
    },
    /** the x of his head */
    get head() {
      if (hold.ready && W.held) {
        // On your hand his head is right above it.
        const reach = hold.how === 'hug' ? 0 : facing * W.held.head * k;
        return hold.hand(x, y).x + reach;
      }
      return q.rect.x + q.rect.w / 2;
    },
    draw(g) {
      if (hold.draw(g, x, y, facing)) return;
      // Sheet still decoding: keep showing his pre-lift pose rotated under your hand so he never blinks out, on the same way up to it.
      const at = hold.hand(x, y);
      g.save();
      g.translate(at.x, at.y);
      g.rotate(hold.angle);
      drawCatFrame(g, W, fallbackFrame, { x: fallbackDx, y: fallbackDy, k, facing });
      g.restore();
    },
    release() {
      fallbackUnpin?.();
      for (const unpin of unpins) unpin?.();
    },
    key: () => `${c.id},${holdKey(hold, x, y)}`,
  };
  return q;
}

export function createHeld(R) {
  let hand = null, // the one you carry
    last = null; // 小导演 as he left your hand: so he falls, till his own drawing lands
  const loose = [], // let go of, on their way to where they fall from
    away = [];

  function releaseLastFallPin() {
    last?.fallUnpin?.();
    if (last) last.fallUnpin = null;
  }

  function fallFrameOf(entry) {
    const { clip, at } = FALL[entry.how];
    const candidate = entry.W.clips?.[clip]?.frames?.at(at) ?? null;
    if (candidate != null && (!entry.W.sheets || entry.W.sheets.hasFrame(candidate))) return candidate;
    return entry.fallbackFrame;
  }

  const held = {
    /** in your hand */
    get cat() {
      return hand?.c ?? null;
    },
    get loose() {
      return [...loose];
    },
    /** everyone who hangs in the air, yours last: he is drawn over the others */
    get all() {
      return hand ? [...loose, hand] : [...loose];
    },
    /** start loading as soon as your hand touches him (long press gives 280 ms head start); by which end he goes up is not known yet */
    prepare(c) {
      const W = c?.W;
      if (!W?.sheets) return;
      for (const [name] of Object.values(CLIPS)) if (W.clips?.[name]) void W.sheets.needClip(name);
    },
    lift(c, x, y, pre = null, from = { x, y }) {
      if (c.guest) releaseLastFallPin();
      hand = c.held = carry(R, c, x, y, pre, from);
    },
    move(x, y) {
      hand?.move(x, y);
    },
    letGo() {
      hand.letGo();
      loose.push(hand);
      hand = null;
    },
    step(dt) {
      if (last?.fallUnpin && !R.guests[0]?.falling) releaseLastFallPin();
      for (const q of held.all) q.step(dt);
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
    /** he hangs no longer: from here on he falls */
    drop(q) {
      const { c, W, k, how, facing, fallbackFrame } = q;
      if (q === hand) hand = null;
      else loose.splice(loose.indexOf(q), 1);
      c.held = null;
      if (c.guest) {
        // Keep the sheet 小导演 falls by pinned, so LRU cannot evict it mid-air.
        const { clip } = FALL[how];
        last = { W, k, how, facing, fallbackFrame, fallUnpin: W.sheets && W.clips?.[clip] ? W.sheets.pinClip(clip) : null };
      }
      q.release();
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
    key: () => held.all.map(q => q.key()).join(),
  };
  return held;
}
