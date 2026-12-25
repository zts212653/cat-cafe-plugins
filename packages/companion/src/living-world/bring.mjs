// What he brings you (opus55 12-24, after the real desktop: his own draft sheet beside him was read as something brought to
// you, 80 of 100, and what does come was the same sheet). A letter for what came in, a small card with a 「?」 that stands by
// itself for what waits for you; his sheet is only ever his own. Like his ball, neither comes out of nothing or goes into
// it: he fetches it from beyond the edge of the screen, and carries it back there when it is done with (brain.mjs: errand).
// He holds it across by its upper edge, before his mouth: his nose and eyes stay free, and so his own walk and his head's
// way down to the floor serve for every thing he carries, in every skin that knows where his mouth is (clip.mouth: canvas
// px for each drawing, and 1 where his head is turned away from you: there it is behind him). Seen blind at desktop size (hydrogen 12-24): 「嘴里叼着
// 一封……信封……你有一封新信件」 95, 「叼着一张印有问号的小牌子……有个问题想问你」 85.
//   AHEAD, ABOVE  its middle, out from his mouth; its upper edge, over it. TILT: its far end hangs while he walks, and
//                 comes level over the last LEVEL of the way down
//   thing         { kind: 'ask' | 'paper', held, x, h, v, slip }: x, h its middle and its height over the floor (window px)
export const PROP = Object.freeze({ ask: 'sign', paper: 'letter' });
const WIDTH = { ask: 107, paper: 102 }, AHEAD = 20, ABOVE = 3, SUNK = 4, TILT = 7 * Math.PI / 180, LEVEL = 60, ROUND = 100, FALL = 30;   // canvas px; ROUND: nearer his middle than this, his head is on its way round; FALL: of his heights a s²

export function createThing({ props, refx, ground }) {
  /** Its size at k window px to a canvas px. */
  function size(kind, k) { const b = props[PROP[kind]].body, w = WIDTH[kind] * k; return { w, h: w * (b[3] - b[1]) / (b[2] - b[0]) }; }
  /** How far ahead of his feet it comes down when his head is all the way down (canvas px). */
  const reach = crouch => { const [mx] = crouch.mouth[crouch.frames.length - 1]; return mx - refx + AHEAD; };
  /** Held in this drawing of him: its middle, its height over the floor, its tilt, and whether he is before it. */
  function inMouth(kind, clip, i, { x, facing, k }) {
    const m = clip.mouth?.[i]; if (!m) return null;
    const ahead = Math.max(-1, Math.min(1, (m[0] - refx) / ROUND)), over = (ground - m[1] + ABOVE) * k - size(kind, k).h;
    return { x: x + (m[0] - refx + ahead * AHEAD) * facing * k, h: Math.max(-SUNK * k, over), tilt: TILT * ahead * facing * Math.min(1, Math.max(0, over / (LEVEL * k))), behind: !!m[2] };
  }
  /** Falling out of his mouth. */
  function fall(thing, dt, stand, k) {
    if (thing.held || thing.h <= -SUNK * k) return;
    thing.v += FALL * stand * dt / 1000; thing.h = Math.max(-SUNK * k, thing.h - thing.v * dt / 1000);
  }
  function rect(thing, k, floor) { const { w, h } = size(thing.kind, k); return { x: thing.x - w / 2, y: floor - thing.h - h, w, h }; }
  /** at: where it is (inMouth, or itself on the floor). Never mirrored: there is writing on it. */
  function draw(ctx, atlases, kind, at, k, floor) {
    const pr = props[PROP[kind]], [ax, ay, aw, ah, aid] = pr.tile, atlas = atlases[aid || 0]; if (!atlas) return;
    const { w, h } = size(kind, k), s = w / (pr.body[2] - pr.body[0]);
    ctx.save(); ctx.translate(at.x, floor - at.h - h); ctx.rotate(at.tilt || 0);
    ctx.drawImage(atlas, ax, ay, aw, ah, (pr.crop[0] - pr.body[0]) * s - w / 2, (pr.crop[1] - pr.body[1]) * s, aw * s, ah * s);
    ctx.restore();
  }
  return { size, reach, inMouth, fall, rect, draw, down: k => -SUNK * k };
}
