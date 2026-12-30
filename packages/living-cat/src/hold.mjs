// A cat in your hand: which drawing of him it is, and how he swings. By the scruff he pours down long (held-up), hangs quite still
// (held-still) and now and then throws a fit (held-fuss), sooner if you shake him; on your hand he sits and looks about (held-hug).
// The drawings hang from the fixed point of the pack (refx, ground), which is your hand. No stretching, no bending: whole drawings, turned as one.
import { drawCatFrame, rr } from './cat.mjs';

export const HELD_CLIPS = Object.freeze(['held-up', 'held-still', 'held-fuss', 'held-hug']);

const POUR = 14, // held-up: so many drawings go fast, then he comes to rest
  SWING = { scruff: 0.24, hug: 0.2 },
  SHAKEN = 4; // rad/s: to and fro faster than that, you are shaking him

/** W: his pack. how: 'scruff' or 'hug'. tall: his standing height on the screen, px. still: reduced motion */
export function createHold(W, { how = 'scruff', tall = 120, still = false, ready } = {}) {
  const C = W.clips;
  const isReady = ready ?? (W.sheets ? name => W.sheets.hasClip(name) : () => true);
  // Until a pack includes held-hug, every grab lifts by the scruff.
  how = how === 'hug' && C['held-hug'] ? 'hug' : 'scruff';
  const baseClip = how === 'hug' ? 'held-hug' : 'held-up';
  let clip = baseClip,
    f = still && how !== 'hug' ? C[clip].frames.length - 1 : 0,
    a = 0,
    v = 0,
    last = null,
    side = 0,
    calm = 0,
    patience = rr(3, 7);
  const to = (name, at = 0) => {
    clip = name;
    f = at;
  };
  const clipReady = name => Boolean(C[name]?.frames?.length) && isReady(name);
  return {
    how,
    get frame() {
      const frames = C[clip].frames;
      return frames[Math.min(frames.length - 1, Math.floor(f))];
    },
    get clip() {
      return clip;
    },
    get ready() {
      return clipReady(clip);
    },
    get angle() {
      return a;
    },
    /** ms since the last step; x: your hand */
    step(ms, x) {
      const s = Math.min(ms, 50) / 1000,
        len = Math.max(60, 0.9 * tall),
        d = last == null ? 0 : (x - last) / len;
      last = x;
      if (still) return;
      a += how === 'scruff' ? d : -0.4 * d;
      v += ((-2600 / len) * Math.sin(a) - (how === 'scruff' ? 2.2 : 7) * v) * s;
      a += v * s;
      if (Math.abs(a) > SWING[how]) {
        a = Math.sign(a) * SWING[how];
        v *= -0.2;
      }
      const speed = d / Math.max(s, 0.001);
      if (Math.abs(speed) > SHAKEN) {
        if (speed * side < 0) patience -= 1.5;
        side = Math.sign(speed);
      }
      // Keep the opening frame at 0 until the clip's sheet has decoded so lift-up never skips ahead while waiting.
      if (!clipReady(clip)) return;
      const c = C[clip],
        was = f,
        canFuss = clipReady('held-fuss'),
        enough = clip === 'held-still' && (calm += s) > patience && canFuss;
      f += s * c.fps * (enough ? 2.5 : clip === 'held-up' && f >= POUR ? 0.73 : 1); // had enough, he hurries to a drawing the fit goes on from
      if (enough && Array.isArray(c.exits) && c.exits.some(i => i >= was && i < f)) {
        to('held-fuss');
        return;
      }
      if (f < c.frames.length) return;
      if (clip === 'held-hug') {
        f %= c.frames.length;
        return;
      }
      if (clip === 'held-fuss') [calm, patience] = [0, rr(5, 11)];
      if (clipReady('held-still')) {
        to('held-still');
      } else {
        // Pack lacks held-still (e.g., director) or sheet is still loading: rest on held-up's last frame and fuss periodically.
        to('held-up', C['held-up'].frames.length - 1);
        if ((calm += s) > patience && canFuss) to('held-fuss');
      }
    },
    /** g in css px, your hand at x, y */
    draw(g, x, y, facing = 1) {
      g.save();
      g.translate(x, y);
      g.rotate(a);
      const drew = drawCatFrame(g, W, this.frame, { x: 0, y: 0, k: tall / W.standH, facing });
      g.restore();
      return drew;
    },
    /** from your hand down to his toes, and up to his ears */
    get reach() {
      const k = tall / W.standH;
      return {
        down: how === 'hug' ? 0 : (W.held?.hang ?? W.standH) * k,
        up: (how === 'hug' ? W.standH : (W.held?.over ?? W.standH * 0.4)) * k,
      };
    },
  };
}
export const holdKey = (h, x, y) => [h.clip, h.frame, h.ready ? 1 : 0, Math.round(x * 2), Math.round(y * 2), Math.round(h.angle * 200)].join();
