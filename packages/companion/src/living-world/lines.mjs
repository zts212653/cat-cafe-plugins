// What the cats say over their heads (猫猫团伙; the owner 12-27: 「他们在群里回的也会有气泡给我」). What is said in words stands there
// until it is pressed away (the owner 12-28: 「一直停留在那个地方，直到我把它点掉」), or he says something newer: no time runs, and having
// the conversation open does not take it. A press on the cat takes it away too. Who answered without words has a small mark with his name; a press on it opens the
// conversation, and it goes once that has been read. While the owner is typing, words never fold into a mark: they slide to the nearer side
// of the screen (out of the way of what he types) and stay there until dismissed or replaced.
// With each answer he sticks a small picture of his beside his head (12-28: 「我们之前说要给你们做那些什么猫猫贴纸，我发现好像在这个地方还蛮合适让你们发贴纸的」): one
// press takes it and his words. While typing or parked aside, the sticker hides.
// No two of them lie on each other, and none on the face of another cat: it goes higher.
// Page elements over the canvas: the words are set by the page, and a press is theirs.
import { CAT_FRAME_SPECS, buildFrameTailSvg, frameTailInsetPx } from '@clowder-ai/living-cat';

export const MARK_MS = 600000; // a mark without words that nobody pressed goes
const GAP = 10,
  EDGE = 8,
  CLEAR = 10, // between two of them, and from a face: a tail (9) has its place there
  FACE = 0.6, // so far down from his top another cat is not to be covered
  TAIL = 14, // how near a corner its tail may stand
  TAIL_FRAMED = 36, // in a drawn frame the corner is that much wider
  ASIDE = { left: 56, right: 20, above: 2, ms: 240 }, // out of the way of what he types: from the side of the screen, over the cats' heads (of a standing cat)
  STICKER = { size: 1, aside: 0.78, down: 0.3 }; // of a standing cat: how big, how far from the middle of his head, how far under its top

/** the tail: paper over the line of the frame where it opens, then its two sides down to the tip. */
function tailOf(doc, spec) {
  const el = doc.createElement('i');
  el.className = 'tail';
  el.style.setProperty('--in', `${frameTailInsetPx(spec)}px`);
  el.innerHTML = buildFrameTailSvg(spec);
  return el;
}

/** where(who): his rect in window px, the x of his head and of the place he stands on, or null when he is not to be seen; bodies: all there can be.
 * open(): opens the conversation; true when it did. */
export function createLines({ doc, root, bodies, where, open }) {
  const lines = new Map(),
    pictures = new Map(); // who -> { list, n }: his stickers, and which one is next
  let typing = false,
    W = 0,
    H = 0,
    S = 0,
    dock = 0;

  const unfolded = l => l.text !== null; // words he has not pressed away are never taken back into a mark
  function render(l) {
    const full = unfolded(l);
    if (l.full === full) return;
    l.full = full;
    const name = doc.createElement('b');
    name.textContent = l.name;
    const frame = full ? CAT_FRAME_SPECS[l.who] : undefined;
    l.over = frame?.over ?? 0;
    l.tail = frame ? TAIL_FRAMED : TAIL;
    l.el.className = full ? `line${frame ? ' framed' : ''}` : 'line mark';
    l.el.dataset.who = l.who;
    l.el.title = full ? 'Dismiss' : '';
    l.el.replaceChildren(name, full ? l.text : ' replied');
    if (frame) {
      const edge = doc.createElement('i');
      edge.className = 'edge';
      l.el.prepend(edge, tailOf(doc, frame));
    }
    l.size = null; // measured where it is placed
  }
  function drop(l) {
    l.el.remove();
    l.pic?.remove();
    lines.delete(l.who);
  }
  /** the conversation is before him: the marks that only point there go */
  const read = () => [...lines.values()].filter(l => l.text === null).forEach(drop);
  async function press(l) {
    if (l.text === null) return (await open()) ? read() : undefined;
    return drop(l);
  }
  const within = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const hit = (x, y, w, h, taken) => taken.find(q => x < q.x + q.w + CLEAR && x + w > q.x - CLEAR && y < q.y + q.h + CLEAR && y + h > q.y - CLEAR);
  /** the first place from y on, up (or down) from him, where it lies on nothing of `taken` */
  function free(x, y, w, h, taken, up) {
    for (let o = hit(x, y, w, h, taken), n = 0; o && n < taken.length; o = hit(x, y, w, h, taken), n++) y = up ? o.y - CLEAR - h : o.y + o.h + CLEAR;
    return y;
  }
  function place(l, dt, taken) {
    const at = where(l.who);
    l.el.hidden = !at;
    l.rect = null;
    if (!at) return;
    // what stands out above his frame belongs to its height, for everything that has to stay off it
    l.size ??= { w: l.el.offsetWidth, h: l.el.offsetHeight + l.over };
    // it walks with him, and turns softly as his head does
    const { w, h } = l.size,
      k = at.quick ? 1 : 1 - Math.exp(-dt / 160); // in your hand and out of it, it is right with him
    l.lean = l.lean === undefined ? at.head - at.foot : l.lean + (at.head - at.foot - l.lean) * k;
    const head = at.foot + l.lean,
      x = Math.round(within(head - w / 2, EDGE, W - EDGE - w)),
      others = bodies.filter(id => id !== l.who).map(where).filter(Boolean).map(r => ({ ...r, h: r.h * FACE })),
      all = [...taken, ...others],
      up = free(x, Math.round(at.y) - GAP - h, w, h, all, true),
      above = up >= EDGE,
      y = above ? up : free(x, Math.round(at.y + at.h) + GAP, w, h, taken, false);
    // his drawings are not all as high: it follows them softly too, unless something is in the way there
    const soft = l.y === undefined || l.above !== above ? y : l.y + (y - l.y) * k;
    l.y = hit(x, Math.round(soft), w, h, above ? all : taken) ? y : soft;
    l.above = above;
    const top = Math.round(within(l.y, EDGE, H - EDGE - h));
    l.box = { x, y: top, w, h };
    taken.push(l.box);
    const tail = Math.round(within(head - x, l.tail, w - l.tail)),
      frame = top + l.over,
      seen = `${x},${frame},${above},${tail}`;
    if (seen !== l.seen) {
      l.seen = seen;
      l.at = { x, y: top };
      l.el.style.transform = `translate(${x}px, ${frame}px)`;
      l.el.style.setProperty('--tail', `${tail}px`);
      l.el.dataset.under = String(!above);
    }
    l.rect = { x, y: frame, width: Math.ceil(w), height: Math.ceil(h - l.over) };
    l.top = at.y;
    l.head = head;
  }
  /** he types: the words go to the nearer side of the screen, one over the other, and stay there until they are pressed */
  function placeAside(l, dt, taken) {
    l.el.hidden = false;
    l.size ??= { w: l.el.offsetWidth, h: l.el.offsetHeight + l.over };
    const { w, h } = l.size,
      leftInset = Math.min(ASIDE.left, Math.max(EDGE, Math.round(W * 0.04))),
      x = Math.round(within(l.aside < 0 ? leftInset : W - ASIDE.right - w, EDGE, Math.max(EDGE, W - EDGE - w))),
      y = Math.max(EDGE, free(x, Math.round(H - dock - ASIDE.above * S - h), w, h, taken, true)),
      k = 1 - Math.exp(-dt / ASIDE.ms);
    l.at = l.at ? { x: l.at.x + (x - l.at.x) * k, y: l.at.y + (y - l.at.y) * k } : { x, y };
    if (Math.hypot(l.at.x - x, l.at.y - y) < 0.6) l.at = { x, y };
    l.box = { x, y, w, h };
    taken.push(l.box);
    l.el.dataset.aside = '';
    l.el.style.transform = `translate(${l.at.x.toFixed(1)}px, ${(l.at.y + l.over).toFixed(1)}px)`;
    l.rect = { x: Math.round(l.at.x), y: Math.round(l.at.y) + l.over, width: Math.ceil(w), height: Math.ceil(h - l.over) };
  }
  /** beside his head, on the side where it covers nobody; it stays on that side as long as it can */
  function stickOn(l, taken) {
    const on = !!l.pic && !!l.rect && !typing && !l.aside;
    if (l.pic) l.pic.hidden = !on;
    l.spot = null;
    if (!on) return;
    const size = Math.round(within(STICKER.size * S, 72, 132)),
      others = bodies.filter(id => id !== l.who).map(where).filter(Boolean).map(r => ({ ...r, h: r.h * FACE })),
      own = l.rect,
      all = [...taken.filter(q => q !== l.box), ...others],
      y = Math.round(within(l.top + STICKER.down * S - size / 2, own.y + own.height - 8, H - EDGE - size)), // never on his words
      at = d => Math.round(l.head + d * Math.max(STICKER.aside * S, size * 0.8) - size / 2),
      fits = d => at(d) >= EDGE && at(d) + size <= W - EDGE;
    const d = [l.side, 1, -1].find(q => q && fits(q) && !hit(at(q), y, size, size, all)) ?? [1, -1].find(fits) ?? 1;
    l.side = d;
    l.spot = { x: at(d), y, width: size, height: size };
    taken.push({ x: at(d), y, w: size, h: size });
    const seen = `${at(d)},${y},${size}`;
    if (seen === l.stuck) return;
    l.stuck = seen;
    l.pic.style.width = l.pic.style.height = `${size}px`;
    l.pic.style.transform = `translate(${at(d)}px, ${y}px)`;
  }

  return {
    say({ who, name, text }) {
      const old = lines.get(who);
      // an answer without words does not take away words he has not pressed yet
      if (old && old.text !== null && text === null) return;
      if (old) drop(old);
      const el = doc.createElement('button');
      el.type = 'button';
      const l = { who, name, text, el, age: 0 };
      el.addEventListener('click', () => void press(l));
      lines.set(who, l);
      root.append(el);
      const his = pictures.get(who);
      if (his?.list.length) {
        const pic = doc.createElement('button'),
          img = doc.createElement('img');
        pic.type = 'button';
        pic.className = 'sticker';
        pic.title = 'Dismiss';
        pic.hidden = true;
        img.alt = `${name}: sticker`;
        img.src = `data:image/webp;base64,${his.list[his.n++ % his.list.length]}`;
        pic.append(img);
        pic.addEventListener('click', () => drop(l));
        l.pic = pic;
        root.append(pic);
      }
      render(l);
    },
    /** by body: small pictures of who lives in him, base64 webp */
    stick(all = {}) {
      for (const [who, list] of Object.entries(all)) pictures.set(who, { list, n: pictures.get(who)?.n ?? 0 });
    },
    read,
    /** he himself was pressed: what he says in words goes, as if it had been pressed; true when there was something */
    heard(who) {
      const l = lines.get(who);
      if (!l?.full) return false;
      drop(l);
      return true;
    },
    /** who went home says nothing any more */
    keep: here => [...lines.values()].filter(l => !here.includes(l.who)).forEach(drop),
    step(dt, now) {
      ({ typing, W, H, S, dock = 0 } = now);
      const taken = [];
      // the ones with words lie nearest to their cats, the marks give way
      for (const l of [...lines.values()].sort((a, b) => b.full - a.full)) {
        l.age += dt;
        if (l.text === null && l.age > MARK_MS) drop(l);
        else {
          render(l);
          if (typing && l.text !== null && !l.aside) {
            const at = where(l.who);
            l.aside = (at?.head ?? 0) < W / 2 ? -1 : 1;
          }
          if (l.aside) placeAside(l, dt, taken);
          else place(l, dt, taken);
        }
      }
      for (const l of lines.values()) stickOn(l, taken);
    },
    /** over whom something stands now */
    who: () => [...lines.values()].filter(l => l.rect).map(l => l.who),
    /** where a press is theirs */
    rects: () => [...lines.values()].flatMap(l => [l.rect, l.spot]).filter(Boolean),
  };
}
