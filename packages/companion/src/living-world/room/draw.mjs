// How the room looks (room.mjs keeps it): back() is all that stands behind 小导演, front() what comes before him.
/** cut out of tree.webp (measured 12-27): a board, how far under its top his paws are, a piece of the sisal post; px: one standing cat */
export const ART = { px: 230, board: [686, 265, 328, 44], step: 14, post: [825, 330, 50, 330] };

export function createPainter(R, art, { KINDS, card, basketRect, shelfRect, inside, order, holding }) {
  let g;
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
      g.strokeStyle = '#a8543f';
      g.lineWidth = 1.8 * u;
      g.beginPath();
      g.moveTo(w.ax, w.top);
      g.quadraticCurveTo((w.ax + x) / 2 - 3 * w.v, (w.top + y) / 2, x, y);
      g.stroke();
    }
    if (part === 'rod') return;
    const z = R.F / 330;
    g.save();
    g.translate(x, y);
    g.rotate(-0.65 - w.th * 1.2);
    g.scale(z, z);
    g.drawImage(art.wand, -254, -5);
    g.restore();
  }
  /** all that stands behind 小导演, who walks along the front of the floor: the edges, the mat, the three, what lies there */
  function back(ctx) {
    g = ctx;
    g.save();
    const m = R.mat;
    for (const side of [-1, 1]) {
      // the sisal post, from the highest shelf on this edge down to the floor
      const L = R.shelves.filter(o => o.side === side && !o.hand);
      if (!L.length) continue;
      const k = R.S / ART.px,
        [px, py, pw, ph] = ART.post,
        w = pw * k,
        h = ph * k,
        x = side < 0 ? -1 : R.W - w + 1;
      let y = Math.min(...L.map(o => o.y));
      g.save();
      g.globalAlpha = R.edge.find(e => e.side === side).see ?? 1;
      g.beginPath();
      g.rect(x - 1, y, w + 2, R.H - y);
      g.clip();
      for (; y < R.H; y += h - 0.5) g.drawImage(art.tree, px, py, pw, ph, x, y, w, h);
      g.restore();
    }
    for (const o of R.shelves) {
      const q = shelfRect(o);
      g.globalAlpha = o.see ?? 1;
      g.drawImage(art.tree, ...ART.board, q.x, q.y, q.w, q.h);
      g.globalAlpha = 1;
    }
    if (m) {
      shadow(m.x, m.y + m.w * 0.02, m.w * 0.5, 0.12);
      g.drawImage(art.mat, m.x - m.w / 2, m.y - m.z - m.w * 0.1, m.w, m.w * 0.2);
    }
    for (const c of R.cats) {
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
      shadow(c.mid, y - 1, w * (1 - Math.min(0.55, (0.5 * off) / c.tall)), 0.15 * (1 - Math.min(0.5, (0.3 * off) / c.tall)));
      g.restore();
    }
    const L = [
      {
        y: R.basket.y - 0.5,
        f: () => {
          const b = basketRect();
          shadow(R.basket.x, R.basket.y, 0.52 * R.S);
          const i = art.basket,
            h = (1.1 * R.S * i.height) / i.width;
          g.drawImage(i, b.x, R.basket.y - h, 1.1 * R.S, h);
        },
      },
      ...R.cats.map(c => ({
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
        .map(f => ({ y: f.y - 1, f: () => drawFish(f) })),
    ];
    // the rod stands behind them all
    if (R.wand && !R.wand.ptr)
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
          y: R.wand.y - 1,
          f: () => {
            g.globalAlpha = R.wand.see ?? 1;
            drawWand('feather');
            g.globalAlpha = 1;
          },
        },
      );
    L.sort((p, q) => p.y - q.y).forEach(o => o.f());
    g.restore();
  }
  /** what is in your hand, the hearts, the basket's card and a name */
  function front(ctx) {
    g = ctx;
    g.save();
    for (const f of R.fish) if (f.hand) drawFish(f);
    if (R.wand?.ptr) drawWand();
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
      KINDS.forEach(([id, name], i) => {
        const x = k.x + 8 + k.c * (i + 0.5),
          a = art[id],
          out = id === 'fish' ? R.fish.length >= 2 : id === 'tree' || id === 'home' ? false : !!R[id],
          hot = inside({ x: k.x + 8 + k.c * i, y: k.y, w: k.c, h: k.h }, R.ptr.x, R.ptr.y);
        if (hot || out) {
          g.fillStyle = out ? '#f1dfc3' : '#f8ecd8';
          g.beginPath();
          g.roundRect(k.x + 9 + k.c * i, k.y + 5, k.c - 2, k.h - 10, 10);
          g.fill();
        }
        if (id === 'home') {
          house(x, k.y + 10 + (k.c - 18) / 2, k.c - 26);
          label(R.out ? '叫来玩' : name, x, k.y + k.h - 16);
          return;
        }
        const [sx, sy, sw, sh] = id === 'tree' ? [365, 265, 651, 438] : [0, 0, a.width, a.height],
          q = Math.min((k.c - 16) / sw, (k.c - 18) / sh);
        g.globalAlpha = out ? 0.6 : 1;
        g.drawImage(a, sx, sy, sw, sh, x - (sw * q) / 2, k.y + 10 + (k.c - 18 - sh * q) / 2, sw * q, sh * q);
        g.globalAlpha = 1;
        label(out && id !== 'fish' ? '收' + name : name, x, k.y + k.h - 16);
      });
    } else if (R.over && !holding()) {
      const c = R.over;
      label(c.name, c.mid, c.y - c.air - c.box(c.moving ? 'ST' : c.hub).h - 18, true);
    }
    g.restore();
  }
  return { back, front };
}
