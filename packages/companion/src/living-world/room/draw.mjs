// How the room looks (room.mjs keeps it): back() is all that stands behind 小导演, front() what comes before him.
import { clamp } from './cat.mjs';
/** cut out of tree.webp (measured 12-27): a board, how far under its top his paws are, a piece of the sisal post; px: one standing cat */
export const ART = { px: 230, board: [686, 265, 328, 44], step: 14, post: [825, 330, 50, 330] };

export function createPainter(R, art, { cupY, card, basketRect, shelfRect, inside, order, holding }) {
  let g;
  /** the picture of a thing in the basket: [image, x, y, w, h]; 小导演's are on his own sheets */
  const icon = id => {
    const a = art[id];
    if (Array.isArray(a)) return a;
    if (typeof a === 'function') return a();
    return id === 'tree' ? [a, 365, 265, 651, 438] : [a, 0, 0, a.width, a.height];
  };
  /** the box he hides on, as his own is drawn (brain.mjs drawBox) */
  const carton = (x, y, w) => {
    const h = w * 0.62,
      l = x - w / 2,
      t = y - h / 2 + 3,
      d = w * 0.12;
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(112,72,40,.5)';
    g.lineWidth = 1.2;
    g.fillStyle = '#dcae78';
    g.beginPath();
    g.moveTo(l, t);
    g.lineTo(l + d, t - d);
    g.lineTo(l + w - d, t - d);
    g.lineTo(l + w, t);
    g.closePath();
    g.fill();
    g.stroke();
    g.beginPath();
    g.moveTo(x, t - d);
    g.lineTo(x, t);
    g.stroke();
    g.fillStyle = '#c38b54';
    g.fillRect(l, t, w, h);
    g.strokeRect(l, t, w, h);
    const u = w * 0.032,
      px = x + w * 0.2,
      py = t + h * 0.55;
    g.fillStyle = 'rgba(122,74,40,.5)';
    for (const [a, b, r] of [
      [0, 0.9, 1.5],
      [-1.6, -0.6, 0.6],
      [-0.55, -1.5, 0.6],
      [0.55, -1.5, 0.6],
      [1.6, -0.6, 0.6],
    ]) {
      g.beginPath();
      g.arc(px + a * u, py + b * u, r * u, 0, 7);
      g.fill();
    }
  };
  const house = (x, y, w) => {
    const h = w * 0.42;
    g.lineJoin = 'round';
    g.lineWidth = 2.2;
    g.strokeStyle = '#6d4a30';
    g.fillStyle = '#f3dfbf';
    g.beginPath();
    g.roundRect(x - h, y - 0.1 * w, 2 * h, 0.52 * w, 3);
    g.fill();
    g.stroke();
    g.fillStyle = '#8fa6bd';
    g.beginPath();
    g.moveTo(x - 0.54 * w, y - 0.06 * w);
    g.lineTo(x, y - 0.46 * w);
    g.lineTo(x + 0.54 * w, y - 0.06 * w);
    g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = '#6d4a30';
    g.beginPath();
    g.arc(x, y + 0.24 * w, 0.13 * w, Math.PI, 0);
    g.rect(x - 0.13 * w, y + 0.24 * w, 0.26 * w, 0.18 * w);
    g.fill();
  };
  /** the basket with an arrow into it: everything back */
  const putBack = (x, y, w) => {
    const i = art.basket,
      h = (w * i.height) / i.width;
    g.globalAlpha = 0.9;
    g.drawImage(i, x - w / 2, y + 0.5 * w - h, w, h);
    g.globalAlpha = 1;
    for (const [colour, width] of [
      ['#fffaf0', 6],
      ['#b5552f', 2.6],
    ]) {
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.lineCap = g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(x, y - 0.48 * w);
      g.lineTo(x, y - 0.08 * w);
      g.moveTo(x - 0.15 * w, y - 0.22 * w);
      g.lineTo(x, y - 0.06 * w);
      g.lineTo(x + 0.15 * w, y - 0.22 * w);
      g.stroke();
    }
  };
  const shadow = (x, y, w, a = 0.16) => {
    g.fillStyle = `rgba(30,22,16,${a})`;
    g.beginPath();
    g.ellipse(x, y, w, w * 0.1, 0, 0, 7);
    g.fill();
  };
  const pic = (i, x, y, w, a = 0, flip = 1) => {
    const h = (w * i.height) / i.width;
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.scale(flip, 1);
    g.drawImage(i, -w / 2, -h / 2, w, h);
    g.restore();
  };
  /** what is under him: a board of the tree, or the floor */
  function under_(c) {
    if (!c.fly) return c.y;
    const feet = c.y - c.air,
      B = R.shelves.filter(b => Math.abs(c.mid - b.x) < b.w / 2 && b.y > feet - 3).map(b => b.y);
    if (B.length) return Math.min(...B);
    const y = Math.max(c.fly.y0, c.fly.y1);
    return y >= R.T - 1 ? y : R.T + 0.5 * R.lane;
  }
  function drawFish(f) {
    shadow(f.x, f.y, 0.16 * R.S, 0.12);
    pic(art.fish, f.x, f.y - f.z - 0.06 * R.S, 0.4 * R.S);
  }
  function drawWand(part) {
    const w = R.wand,
      u = Math.max(0.62, R.S / 150),
      x = w.ax + Math.sin(w.th) * w.len,
      y = w.top + Math.cos(w.th) * w.len,
      s = w.side;
    g.lineCap = 'round';
    if (part !== 'feather') {
      const rod = f => {
        for (const [c, z] of [
          ['#6d4a30', 6.5],
          ['#d9a86c', 3.8],
        ]) {
          g.strokeStyle = c;
          g.lineWidth = z * u;
          g.beginPath();
          f();
          g.stroke();
        }
      };
      if (w.ptr)
        rod(() => {
          g.moveTo(w.ptr.x, w.ptr.y);
          g.quadraticCurveTo((w.ptr.x + w.ax) / 2, w.top - 0.02 * R.S, w.ax, w.top);
        });
      else {
        const bx = w.x - s * 0.75 * R.S,
          by = w.y - 3;
        shadow(bx, w.y, 0.24 * R.S);
        rod(() => {
          g.moveTo(bx, by - 0.06 * R.S);
          g.bezierCurveTo(bx - s * 0.12 * R.S, by - (by - w.top) * 0.75, bx + s * 0.1 * R.S, w.top - 0.22 * R.S, w.ax + w.th * 4, w.top);
        });
        g.fillStyle = '#8fa6bd';
        g.strokeStyle = '#6d4a30';
        g.lineWidth = 1.8 * u;
        g.beginPath();
        g.moveTo(bx - 0.22 * R.S, by);
        g.quadraticCurveTo(bx - 0.17 * R.S, by - 0.1 * R.S, bx, by - 0.11 * R.S);
        g.quadraticCurveTo(bx + 0.17 * R.S, by - 0.1 * R.S, bx + 0.22 * R.S, by);
        g.closePath();
        g.fill();
        g.stroke();
      }
    }
    if (part === 'rod') return;
    g.strokeStyle = '#a8543f';
    g.lineWidth = 1.8 * u;
    g.beginPath();
    g.moveTo(w.ax, w.top);
    g.quadraticCurveTo((w.ax + x) / 2 - 3 * w.v, (w.top + y) / 2, x, y);
    g.stroke();
    const z = R.F / 330;
    g.save();
    g.translate(x, y);
    g.rotate(-0.65 - w.th * 1.2);
    g.scale(z, z);
    g.drawImage(art.wand, -254, -5);
    g.restore();
  }
  /** milk tea with a cap of milk foam; it turns about its middle as it falls, and lies on its side */
  function drawCup(o) {
    const i = art.cup,
      h = 0.6 * R.S,
      w = (h * i.width) / i.height,
      y = cupY(o),
      lying = Math.abs(Math.sin(o.a));
    if (!o.on && !o.hand) shadow(o.x, o.y, (o.down ? 0.32 : 0.2) * R.S, 0.17 / (1 + o.z / R.S));
    g.save();
    g.translate(o.x, y - (h / 2) * (1 - lying) - (w * 0.42) * lying);
    g.rotate(o.a);
    g.drawImage(i, -w / 2, -h / 2, w, h);
    g.restore();
  }
  /** the tin, with a 「啪」 as it opens */
  function drawCan() {
    const o = R.can,
      i = art.can,
      w = 0.52 * R.S,
      h = (w * i.height) / i.width,
      t = Math.min(1, (R.t - o.t) / 700),
      drop = Math.max(0, 1 - t * 4) * 0.5 * R.S;
    shadow(o.x, o.y, 0.36 * R.S, 0.14);
    g.drawImage(i, o.x - w / 2, o.y - h - drop, w, h);
    if (t < 1) {
      g.save();
      g.globalAlpha = 1 - t * t;
      g.strokeStyle = '#d9705a';
      g.lineWidth = 2.4;
      g.lineCap = 'round';
      for (const a of [-2.5, -2.05, -1.57, -1.1, -0.64]) {
        const r0 = (0.5 + 0.35 * t) * R.S,
          r1 = r0 + 0.2 * R.S;
        g.beginPath();
        g.moveTo(o.x + Math.cos(a) * r0, o.y - h * 0.6 + Math.sin(a) * r0);
        g.lineTo(o.x + Math.cos(a) * r1, o.y - h * 0.6 + Math.sin(a) * r1);
        g.stroke();
      }
      g.font = `700 ${Math.round(0.36 * R.S)}px "PingFang SC", system-ui, sans-serif`;
      g.textAlign = 'center';
      g.fillStyle = '#d9705a';
      g.fillText('啪！', o.x, o.y - h - (0.75 + 0.2 * t) * R.S);
      g.restore();
    }
  }
  /** the light of the red dot */
  function spot(x, y, u) {
    const glow = g.createRadialGradient(x, y, 0, x, y, 13 * u);
    glow.addColorStop(0, 'rgba(255,60,50,.85)');
    glow.addColorStop(0.35, 'rgba(255,40,40,.38)');
    glow.addColorStop(1, 'rgba(255,40,40,0)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(x, y, 13 * u, 0, 7);
    g.fill();
    g.fillStyle = '#ff2d2d';
    g.beginPath();
    g.arc(x, y, 4.2 * u, 0, 7);
    g.fill();
    g.fillStyle = 'rgba(255,235,230,.95)';
    g.beginPath();
    g.arc(x, y, 1.8 * u, 0, 7);
    g.fill();
  }
  /** what you wrote to them (mail.mjs): a letter with a paw print on it, his open sheet, a paper ball */
  const print = (x, y, w, u) => {
    // stamped: down on it from above
    const p = Math.min(1, u),
      k = (w / 60) * (2.1 - 1.1 * (1 - (1 - p) ** 3));
    g.save();
    g.globalAlpha *= Math.min(1, p * 3);
    g.translate(x, y);
    g.rotate((-14 * Math.PI) / 180);
    g.scale(k, k);
    g.fillStyle = 'rgba(255,251,246,.86)';
    g.strokeStyle = '#a8452f';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, 0, 26, 0, 7);
    g.fill();
    g.stroke();
    g.fillStyle = '#a8452f';
    for (const [a, b, r, q, t] of [
      [0, 7, 10, 8, 0],
      [-12.4, -2, 4.2, 5.4, -0.42],
      [-4.6, -9.6, 4.2, 5.7, 0],
      [4.6, -9.6, 4.2, 5.7, 0],
      [12.4, -2, 4.2, 5.4, 0.42],
    ]) {
      g.beginPath();
      g.ellipse(a, b, r, q, t, 0, 7);
      g.fill();
    }
    g.restore();
  };
  const sheet = (id, x, y, w, r = 0, sx = 1, sy = 1) => {
    const [a, ax, ay, aw, ah] = art[id](),
      h = (w * ah) / aw;
    g.save();
    g.translate(x, y);
    g.rotate(r);
    g.scale(sx, sy);
    if (a) g.drawImage(a, ax, ay, aw, ah, -w / 2, -h / 2, w, h);
    g.restore();
  };
  function drawMail({ id, m, more, asked, cat }) {
    const propsAlpha = R.propsFade?.see ?? 1;
    if (propsAlpha <= 0) return;
    const w = R.mail.wide(),
      up = w * 0.28, // its middle, over the place it lies on
      r = R.mail.radius(),
      see = (m.kind === 'ball' ? 1 : (cat?.see ?? 1)) * propsAlpha,
      ball = (x, y, k = 1, a = 0) => {
        shadow(x, (m.floor ?? y + r) - 1, r * 0.9, 0.16); // on the floor, however high it bounces
        sheet('ball', x, y, 2 * r, a, k, k);
      };
    g.save();
    g.globalAlpha = see * m.alpha;
    if (m.kind === 'ball') {
      const j = m.shake ? Math.sin(m.shake / 22) * 3 * Math.min(1, m.shake / 200) : asked ? Math.sin(R.t / 45) * 1.5 : 0,
        q = m.phase === 'go' ? 1 - m.alpha : 0;
      ball(m.x + j, m.y - r - q * 0.3 * R.S, 1 - 0.6 * q, m.r);
    } else {
      const flat = m.phase === 'fly' || m.phase === 'hop' ? 0 : up,
        p = m.phase === 'crumple' ? Math.min(1, m.t / 260) : 0,
        out = R.mail.away(m, cat);
      if (p < 1) {
        g.globalAlpha = see * m.alpha * (1 - p);
        if (flat) shadow(m.x, m.y - 1, w * 0.46, 0.1);
        // the ones that wait behind it
        if (more && !p) {
          const b = R.mail.behind(m, cat);
          sheet('letter', b.x, b.y + up - flat, w * 0.86, out * 0.1);
        }
        const kind = m.open ? 'draft' : 'letter',
          x = m.x,
          y = m.y - flat;
        sheet(kind, x, y, w, m.r + p * 0.5, m.s * (1 + m.squash) * (1 - 0.65 * p), m.s * (1 - m.squash) * (1 - 0.5 * p));
        if (m.stamped != null && !p) print(x + out * w * (m.open ? 0.46 : 0.34), y - w * (m.open ? 0.3 : 0.22), w * (m.open ? 0.4 : 0.52), m.stamped / R.mail.STAMP);
        const n = more + (m.kind === 'sealed' ? 1 : 0);
        if (more && n > 1 && !p) {
          g.font = '600 12px system-ui, sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillStyle = '#b05f45';
          g.beginPath();
          g.arc(x + out * w * 0.5, y + w * 0.2, 9, 0, 7);
          g.fill();
          g.fillStyle = '#fff';
          g.fillText(String(Math.min(9, n)), x + out * w * 0.5, y + w * 0.2 + 0.5);
        }
      }
      if (p) {
        g.globalAlpha = see * p;
        ball(m.x, m.y - (flat ? r : 0), 0.4 + 0.6 * p, p * 0.9);
      }
    }
    g.restore();
  }
  /** one more on its way to those that lie there */
  function drawLate({ late, cat }) {
    const alpha = (cat?.see ?? 1) * (R.propsFade?.see ?? 1);
    if (alpha <= 0) return;
    g.save();
    g.globalAlpha = alpha;
    sheet('letter', late.x, late.y, 0.86 * R.mail.wide(), late.r, late.s, late.s);
    g.restore();
  }
  /** where it is drawn: before everything while it is on its way, else just behind his paws */
  const flying = m => m.phase === 'fly' || m.phase === 'hop' || m.kind === 'ball' || m.phase === 'crumple';
  /** drawn as far as it is to be seen now (room.mjs wayOut) */
  const at = (o, f) => {
    if (o.see === 0) return;
    g.globalAlpha = o.see ?? 1;
    f();
    g.globalAlpha = 1;
  };
  /** all that stands behind 小导演, who walks along the front of the floor: the edges, the mat, the three, what lies there */
  function back(ctx) {
    g = ctx;
    g.save();
    const m = R.mat;
    for (const side of [-1, 1]) {
      // the sisal post, from the highest shelf on this edge down to the floor
      const L = R.shelves.filter(o => o.side === side && !o.hand);
      const edgeSee = R.edge.find(e => e.side === side).see ?? 1;
      if (!L.length || edgeSee <= 0) continue;
      const k = R.S / ART.px,
        [px, py, pw, ph] = ART.post,
        w = pw * k,
        h = ph * k,
        x = side < 0 ? -1 : R.W - w + 1;
      let y = Math.min(...L.map(o => o.y));
      g.save();
      g.globalAlpha = edgeSee;
      g.beginPath();
      g.rect(x - 1, y, w + 2, R.H - y);
      g.clip();
      for (; y < R.H; y += h - 0.5) g.drawImage(art.tree, px, py, pw, ph, x, y, w, h);
      g.restore();
    }
    for (const o of R.shelves) {
      if ((o.see ?? 1) <= 0) continue;
      const q = shelfRect(o);
      g.globalAlpha = o.see ?? 1;
      g.drawImage(art.tree, ...ART.board, q.x, q.y, q.w, q.h);
      g.globalAlpha = 1;
    }
    if (m)
      at(m, () => {
        shadow(m.x, m.y + m.w * 0.02, m.w * 0.5, 0.12);
        g.drawImage(art.mat, m.x - m.w / 2, m.y - m.z - m.w * 0.1, m.w, m.w * 0.2);
      });
    for (const c of R.cats) {
      if (R.hiddenByHandoff.has(c.id)) continue;
      const q = c.box(c.moving ? 'ST' : c.hub),
        w = (q.r - q.l) * 0.46,
        y = under_(c),
        off = Math.max(0, y - c.y + c.air),
        s = R.shelves.find(o => o.y === y);
      g.save();
      if (s) {
        const b = shelfRect(s);
        g.beginPath();
        g.rect(b.x + 3, b.y, b.w - 6, b.h);
        g.clip();
      }
      shadow(c.mid, y - 1, w * (1 - Math.min(0.55, (0.5 * off) / c.tall)), 0.15 * (c.see ?? 1) * (1 - Math.min(0.5, (0.3 * off) / c.tall)));
      g.restore();
    }
    const L = [
      {
        y: R.basket.y - 0.5,
        o: R.basket,
        f: () => {
          const b = basketRect();
          shadow(R.basket.x, R.basket.y, 0.52 * R.S);
          const i = art.basket,
            h = (1.1 * R.S * i.height) / i.width;
          g.drawImage(i, b.x, R.basket.y - h, 1.1 * R.S, h);
        },
      },
      ...R.mail.items
        .filter(({ m }) => !flying(m))
        .map(q => ({ y: q.cat?.guest ? 1e4 : (q.m.on ? R.T + 0.01 : q.m.y) - 0.005, f: () => drawMail(q) })),
      ...R.cats.filter(c => !c.held && !R.hiddenByHandoff.has(c.id)).map(c => ({
        y: order(c),
        f: () => {
          g.globalAlpha = c.see ?? 1;
          if (R.dock) {
            g.shadowColor = 'rgba(255,250,240,.95)';
            g.shadowBlur = 5;
            c.draw(g);
          }
          g.shadowColor = 'transparent';
          g.shadowBlur = 0;
          c.draw(g);
          if (c.carry) {
            const p = R.fishAt(c);
            pic(art.fish, p.x, p.y, 0.4 * R.S, p.a, c.facing);
          }
          g.globalAlpha = 1;
        },
      })),
      ...R.fish
        .filter(f => !f.held && !f.hand)
        .map(f => ({ y: f.y - 1, o: f, f: () => drawFish(f) })),
      ...R.cups.filter(o => !o.hand).map(o => ({ y: o.on ? R.T + 0.02 : o.y + 0.5, o, f: () => drawCup(o) })),
      ...(R.can ? [{ y: R.can.y, o: R.can, f: drawCan }] : []),
    ];
    // the rod stands behind them all, the feather hangs before them: behind a head it looks like ears
    if (R.wand && !R.wand.ptr && (R.wand.see ?? 1) > 0)
      L.push(
        {
          y: R.T - 1,
          f: () => {
            g.globalAlpha = R.wand.see ?? 1;
            drawWand('rod');
            g.globalAlpha = 1;
          },
        },
        {
          y: 1e5,
          f: () => {
            g.globalAlpha = R.wand.see ?? 1;
            drawWand('feather');
            g.globalAlpha = 1;
          },
        },
      );
    L.sort((p, q) => p.y - q.y).forEach(({ o, f }) => (o ? at(o, f) : f()));
    g.restore();
  }
  /** what is in your hand, the hearts, the basket's card and a name */
  function front(ctx) {
    g = ctx;
    g.save();
    for (const f of R.fish) if (f.hand) drawFish(f);
    if (R.wand?.ptr) drawWand();
    for (const o of R.cups) if (o.hand) drawCup(o);
    R.mail.items.filter(({ m }) => flying(m)).forEach(drawMail);
    R.mail.items.filter(q => q.late).forEach(drawLate);
    const falling = R.guests[0]?.falling;
    if (falling) {
      shadow(falling.x, R.B, 0.26 * R.S, 0.1);
      R.held.fall(g, falling);
    }
    if (R.held.cat) {
      const r = R.held.rect;
      g.globalAlpha = 1;
      if (R.held.cat.guest) shadow(r.x + r.w / 2, R.B, 0.26 * R.S, 0.1);
      R.held.draw(g);
    }
    if (R.dot) spot(R.dot.x, R.dot.y, 1 + 0.9 * Math.max(0, 1 - (R.t - R.dot.hit) / 260));
    for (const h of R.marks) {
      const u = h.t / 1300;
      g.save();
      g.globalAlpha = u < 0.15 ? u / 0.15 : 1 - Math.max(0, (u - 0.5) / 0.5);
      g.translate(h.x, h.y - 34 * u);
      g.fillStyle = '#d9705a';
      g.strokeStyle = '#fffaf0';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(0, 6);
      g.bezierCurveTo(-9, 0, -7, -8, 0, -4);
      g.bezierCurveTo(7, -8, 9, 0, 0, 6);
      g.stroke();
      g.fill();
      g.restore();
    }
    const label = (s, x, y, solid) => {
      g.font = '13px "PingFang SC", system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      if (solid) {
        const w = g.measureText(s).width + 16;
        g.fillStyle = '#fffaf0';
        g.strokeStyle = '#d9c3a4';
        g.lineWidth = 1.5;
        g.beginPath();
        g.roundRect(x - w / 2, y - 11, w, 22, 9);
        g.fill();
        g.stroke();
      }
      g.fillStyle = '#5a4332';
      g.fillText(s, x, y + 0.5);
    };
    if (R.basket.open) {
      const k = card();
      g.fillStyle = '#fffaf0';
      g.strokeStyle = '#d9c3a4';
      g.lineWidth = 1.5;
      g.beginPath();
      g.roundRect(k.x, k.y, k.w, k.h, 14);
      g.fill();
      g.stroke();
      let named = null;
      R.kinds.forEach(([id, name], i) => {
        const left = k.x + 6 + k.c * (i % R.columns),
          top = k.y + 6 + k.row * Math.floor(i / R.columns),
          x = left + k.c / 2,
          mid = top + k.c / 2,
          out = id === 'fish' ? R.fish.length >= 2 : id === 'cup' ? R.cups.length >= 3 : (id === 'wand' || id === 'mat' || id === 'dot') && !!R[id],
          hot = inside({ x: left, y: top, w: k.c, h: k.row }, R.ptr.x, R.ptr.y);
        if (out) {
          // it is out already: a dot under it, as the Dock marks what runs
          g.fillStyle = '#b5552f';
          g.beginPath();
          g.arc(x, top + k.row - 4, 2.5, 0, 7);
          g.fill();
        }
        if (hot) {
          g.fillStyle = '#f3e4ca';
          g.beginPath();
          g.roundRect(left + 1, top + 1, k.c - 2, k.row - 2, 9);
          g.fill();
        }
        const words = id === 'home' && R.out ? '叫来玩' : out && id !== 'fish' && id !== 'cup' ? '收' + name : name;
        if (id === 'home') house(x, mid, k.c - 16);
        else if (id === 'tidy') putBack(x, mid, k.c - 10);
        else if (id === 'dot') spot(x, mid, k.c / 46);
        else if (id === 'box') carton(x, mid, k.c - 16);
        else {
          const [a, sx, sy, sw, sh] = icon(id),
            q = Math.min((k.c - 8) / sw, (k.c - 10) / sh, id === 'ball' ? 0.15 : 9);
          g.globalAlpha = out ? 0.6 : 1;
          if (a) g.drawImage(a, sx, sy, sw, sh, x - (sw * q) / 2, mid - (sh * q) / 2, sw * q, sh * q);
          g.globalAlpha = 1;
        }
        if (hot) named = [words, x, top - 9];
      });
      if (named) label(...named, true);
    } else if (R.bare) {
      if (inside(basketRect(), R.ptr.x, R.ptr.y) && !holding()) label('叫来玩', R.basket.x, R.basket.y - 0.8 * R.S - 14, true);
    } else if (!R.propsHidden && !holding() && R.mail.under(R.ptr.x, R.ptr.y)) {
      const b = R.mail.under(R.ptr.x, R.ptr.y);
      label('Send again', clamp(b.x, 46, R.W - 46), b.y - 2 * R.mail.radius() - 18, true);
    } else if (R.over && !R.hiddenByHandoff.has(R.over.id) && !holding() && !R.spoken.includes(R.over.id)) {
      const c = R.over;
      label(R.names[c.id] ?? c.name, c.mid, c.y - c.air - c.box(c.moving ? 'ST' : c.hub).h - 18, true);
    }
    g.restore();
  }
  return { back, front };
}
