// What the cats say over their heads (猫猫团伙; the owner 12-27: 「他们在群里回的也会有气泡给我」). What is said in words stands there
// until it is pressed away (the owner 12-28: 「一直停留在那个地方，直到我把它点掉」), or he says something newer: no time runs, and having
// the conversation open does not take it. A press on the cat takes it away too. Who answered without words has a small mark with his name; a press on it opens the
// conversation, and it goes once that has been read. While the owner is typing everything is folded to a mark, and unfolds after.
// No two of them lie on each other, and none on the face of another cat: it goes higher.
// Page elements over the canvas: the words are set by the page, and a press is theirs.
export const MARK_MS = 600000; // a mark without words that nobody pressed goes
const GAP = 10,
  EDGE = 8,
  CLEAR = 10, // between two of them, and from a face: a tail (9) has its place there
  FACE = 0.6, // so far down from his top another cat is not to be covered
  TAIL = 14; // how near a corner its tail may stand

/** where(who): his rect in window px, the x of his head and of the place he stands on, or null when he is not to be seen; bodies: all there can be.
 * open(): opens the conversation; true when it did. */
export function createLines({ doc, root, bodies, where, open }) {
  const lines = new Map();
  let typing = false,
    W = 0,
    H = 0;

  const unfolded = l => l.text !== null && (!typing || l.asked);
  function render(l) {
    const full = unfolded(l);
    if (l.full === full) return;
    l.full = full;
    const name = doc.createElement('b');
    name.textContent = l.name;
    l.el.className = full ? 'line' : 'line mark';
    l.el.title = full ? 'Dismiss' : '';
    l.el.replaceChildren(name, full ? l.text : ' replied');
    l.size = null; // measured where it is placed
  }
  function drop(l) {
    l.el.remove();
    lines.delete(l.who);
  }
  /** the conversation is before him: the marks that only point there go */
  const read = () => [...lines.values()].filter(l => l.text === null).forEach(drop);
  async function press(l) {
    if (l.text === null) return (await open()) ? read() : undefined;
    if (l.full) return drop(l);
    l.asked = true; // he is typing, and wants to see this one all the same
    render(l);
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
    l.size ??= { w: l.el.offsetWidth, h: l.el.offsetHeight };
    // it walks with him, and turns softly as his head does
    const { w, h } = l.size,
      k = 1 - Math.exp(-dt / 160);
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
    taken.push({ x, y: top, w, h });
    const tail = Math.round(within(head - x, TAIL, w - TAIL)),
      seen = `${x},${top},${above},${tail}`;
    if (seen !== l.seen) {
      l.seen = seen;
      l.el.style.transform = `translate(${x}px, ${top}px)`;
      l.el.style.setProperty('--tail', `${tail}px`);
      l.el.dataset.under = String(!above);
    }
    l.rect = { x, y: top, width: Math.ceil(w), height: Math.ceil(h) };
  }

  return {
    say({ who, name, text }) {
      const old = lines.get(who);
      // an answer without words does not take away words he has not pressed yet
      if (old && old.text !== null && text === null) return;
      if (old) drop(old);
      const el = doc.createElement('button');
      el.type = 'button';
      const l = { who, name, text, el, age: 0, asked: false };
      el.addEventListener('click', () => void press(l));
      lines.set(who, l);
      root.append(el);
      render(l);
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
      ({ typing, W, H } = now);
      const taken = [];
      // the ones with words lie nearest to their cats, the marks give way
      for (const l of [...lines.values()].sort((a, b) => b.full - a.full)) {
        l.age += dt;
        if (!typing) l.asked = false;
        if (l.text === null && l.age > MARK_MS) drop(l);
        else {
          render(l);
          place(l, dt, taken);
        }
      }
    },
    /** over whom something stands now */
    who: () => [...lines.values()].filter(l => l.rect).map(l => l.who),
    /** where a press is theirs */
    rects: () => [...lines.values()].map(l => l.rect).filter(Boolean),
  };
}
