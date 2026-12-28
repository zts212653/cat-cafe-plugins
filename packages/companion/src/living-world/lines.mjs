// What the cats say over their heads (猫猫团伙; the owner 12-27: 「他们在群里回的也会有气泡给我」). Only the newest is open, for as long
// as it takes to read; folded it is a small mark with his name, until it is pressed or the conversation has been read. While the owner is
// typing everything stays folded, and its time does not run. A press on an open one, or on a mark without words, opens the
// conversation, where all of it stands. No two of them lie on each other, and none on the face of another cat: it goes higher.
// Page elements over the canvas: the words are set by the page, and a press is theirs.
export const MARK_MS = 600000; // a mark nobody pressed goes
export const readingMs = text => Math.min(20000, 6000 + 110 * text.length);
const GAP = 10,
  EDGE = 8,
  CLEAR = 4,
  FACE = 0.6, // so far down from his top another cat is not to be covered
  TAIL = 14; // how near a corner its tail may stand

/** where(who): his rect in window px and his head's x, or null when he is not to be seen; bodies: all there can be.
 * open(): opens the conversation; true when it did. */
export function createLines({ doc, root, bodies, where, open }) {
  const lines = new Map();
  let typing = false,
    W = 0,
    H = 0;

  const unfolded = l => l.open && (!typing || l.asked);
  function render(l) {
    const full = unfolded(l);
    if (l.full === full) return;
    l.full = full;
    const name = doc.createElement('b');
    name.textContent = l.name;
    l.el.className = full ? 'line' : 'line mark';
    l.el.replaceChildren(name, full ? l.text : ' replied');
    l.size = null; // measured where it is placed
  }
  function drop(l) {
    l.el.remove();
    lines.delete(l.who);
  }
  const clear = () => [...lines.values()].forEach(drop);
  async function press(l) {
    if (l.text !== null && !l.full) {
      for (const other of lines.values()) other.open = other === l;
      Object.assign(l, { asked: true, left: readingMs(l.text) });
      return [...lines.values()].forEach(render);
    }
    if (await open()) clear();
  }
  const within = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  /** the lowest place over him where it lies on nothing of `taken` */
  function free(x, w, h, y, taken) {
    for (let n = 0; n < taken.length; n++) {
      const o = taken.find(q => x < q.x + q.w + CLEAR && x + w > q.x - CLEAR && y < q.y + q.h && y + h > q.y - CLEAR);
      if (!o) break;
      y = o.y - CLEAR - h;
    }
    return y;
  }
  function place(l, dt, taken) {
    const at = where(l.who);
    l.el.hidden = !at;
    l.rect = null;
    if (!at) return;
    l.size ??= { w: l.el.offsetWidth, h: l.el.offsetHeight };
    const { w, h } = l.size,
      others = bodies.filter(id => id !== l.who).map(where).filter(Boolean).map(r => ({ ...r, h: r.h * FACE })),
      up = free(within(at.head - w / 2, EDGE, W - EDGE - w), w, h, at.y - GAP - h, [...taken, ...others]),
      above = up >= EDGE;
    // his drawings are not all as high: it follows him softly and does not hop with each of them
    const y = above ? up : at.y + at.h + GAP,
      k = l.y === undefined || l.above !== above ? 1 : 1 - Math.exp(-dt / 160);
    l.x = l.x === undefined ? at.head : l.x + (at.head - l.x) * k;
    l.y = l.y === undefined ? y : l.y + (y - l.y) * k;
    l.above = above;
    const x = Math.round(within(l.x - w / 2, EDGE, W - EDGE - w)),
      top = Math.round(within(l.y, EDGE, H - EDGE - h));
    taken.push({ x, y: top, w, h });
    const seen = `${x},${top},${above}`;
    if (seen !== l.seen) {
      l.seen = seen;
      l.el.style.transform = `translate(${x}px, ${top}px)`;
      l.el.style.setProperty('--tail', `${Math.round(within(l.x - x, TAIL, w - TAIL))}px`);
      l.el.dataset.under = String(!above);
    }
    l.rect = { x, y: top, width: Math.ceil(w), height: Math.ceil(h) };
  }

  return {
    say({ who, name, text }) {
      const old = lines.get(who);
      if (old) drop(old);
      const el = doc.createElement('button');
      el.type = 'button';
      const l = { who, name, text, el, open: text !== null, left: text === null ? 0 : readingMs(text), age: 0, asked: false };
      if (l.open) for (const other of lines.values()) other.open = false;
      el.addEventListener('click', () => void press(l));
      el.addEventListener('pointerenter', () => (l.held = true));
      el.addEventListener('pointerleave', () => (l.held = false));
      lines.set(who, l);
      root.append(el);
      [...lines.values()].forEach(render);
    },
    clear,
    /** who went home says nothing any more */
    keep: here => [...lines.values()].filter(l => !here.includes(l.who)).forEach(drop),
    step(dt, now) {
      ({ typing, W, H } = now);
      const taken = [];
      // the open one lies nearest to him, the marks give way
      for (const l of [...lines.values()].sort((a, b) => b.full - a.full)) {
        l.age += dt;
        if (l.full && !l.held && (l.left -= dt) <= 0) Object.assign(l, { open: false, asked: false });
        if (!l.open && l.age > MARK_MS) drop(l);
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
