// Your hand and their places, for the browser checks. They are alive: whoever sits still stretches, washes and turns over, and what was
// him a moment ago is the floor beside him now. So a check seats them where it wants them, out of whatever they were at, and finds the
// place it presses on the very frame it presses.

/** in the page (openBody puts it there) */
export function installHands() {
  const room = () => window.__xxRoom(), all = R => [...R.guests, ...R.cats], one = (R, id) => all(R).find(c => c.id === id);
  /** what a press there would be: 小导演 comes before the room, as the window asks them, and a cat counts once your hand has lain on him */
  window.__top = (x, y) => {
    const R = room(), g = R.guests.find(q => q.hit(x, y) && (q.yours || R.atBasket(x, y))), o = g ?? R.under(x, y);
    return o ? (o.kind ?? (o.pick ? `pick ${o.pick}` : o.id)) : null;
  };
  /** a place on him, `parts` of his height down, where he alone is; `round` px about it are his too */
  window.__on = (id, parts = [0.6, 0.7, 0.5, 0.8, 0.4], round = 0) => {
    const R = room(), c = one(R, id), r = c.rect(), sides = [[0, 0], [round, 0], [-round, 0], [0, round], [0, -round]];
    for (const v of parts) for (const u of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75]) {
      const p = [r.x + u * r.w, r.y + v * r.h];
      if (sides.every(([i, j]) => c.hit(p[0] + i, p[1] + j)) && all(R).every(q => q === c || !q.hit(...p))) return p;
    }
    return null;
  };
  /** Everybody sits, at once: `at` says where, {xx: x} on the floor or {xx: {board: 0}}; the others where there is most room, away from
   * `clear` (x) too. facing: 1, -1, or by default each to the middle; deep: how far to the front of the floor, 0 to 1. */
  window.__seat = (at = {}, { clear = [], facing = 0, deep = 0.5 } = {}) => {
    const R = room(), x = p => (typeof p === 'number' ? p : R.shelves[p.board].x), taken = [...Object.values(at).map(x), ...clear];
    const spots = Array.from({ length: 17 }, (_, i) => (0.1 + 0.05 * i) * R.W), far = s => Math.min(R.W, ...taken.map(t => Math.abs(t - s)));
    const free = () => { const s = spots.reduce((a, b) => (far(b) > far(a) ? b : a)); taken.push(s); return s; };
    for (const c of all(R)) {
      if (c.guest && c.away) continue;
      const p = at[c.id] ?? free(), s = typeof p === 'number' ? null : R.shelves[p.board];
      if (c.guest) { c.setDown(p, R.H); continue; }
      if (c.carry) c.mind.drop(c.carry);
      c.life.return();   // what he was at ends here, a leap too: it would put him on his board after all
      Object.assign(c, { on: s, land: null, aim: null, eye: null, goal: null, next: null, fly: null, air: 0, glide: null, moving: false, acc: 0, ms: 0, busy: '', hub: 'SS', yours: false, gone: 0,
        x: s ? c.mind.perch(s) : p, y: s ? s.y : R.T + deep * (R.B - R.T), facing: facing || (x(p) > R.W / 2 ? -1 : 1) });
      c.show('hub-SS', 0);
      c.life = c.mind.life(0);
      c.want({ name: 'rest', go: () => c.mind.stay() }, true);
    }
  };
}

/** from the test: `run` turns the page's clock */
export function hands(page, run) {
  /** what `look` (in the page) finds, as soon as it finds something */
  const find = async (what, look, arg, n = 100) => {
    for (let i = 0; i < n; i++) { const found = await page.evaluate(look, arg); if (found) return found; await run(100); }
    throw new Error(`for ${n / 10} seconds: ${what}`);
  };
  const seat = (at, how) => page.evaluate(([at, how]) => window.__seat(at, how), [at, how]);
  /** your hand comes to him and lies on him till he is yours; it is on him when this returns, and no time has passed since */
  const reach = async (id, parts, round) => {
    for (let i = 0; i < 100; i++) {
      const [at, yours, on] = await page.evaluate(([id, parts, round]) => { const R = window.__xxRoom(), c = [...R.guests, ...R.cats].find(q => q.id === id); return [window.__on(id, parts, round), c.yours, c.hit(R.ptr.x, R.ptr.y)]; }, [id, parts, round]);
      // on him it lies still, only so does he become yours; if he has turned away under it and back, it has to come anew
      if (at && (yours || !on)) await page.mouse.move(...at);
      else if (at && i % 6 === 5) await page.mouse.move(at[0], at[1] - 300);
      if (at && yours && await page.evaluate(at => window.__top(...at), at) === id) return at;
      await run(80);
    }
    throw new Error(`${id} is never yours to press`);
  };
  /** the same, but your hand was on him a moment ago: no time passes at all */
  const again = async id => {
    const p = await page.evaluate(id => { const R = window.__xxRoom(); R.cats.find(c => c.id === id).yours = true; return window.__on(id, [0.4, 0.5, 0.3, 0.6, 0.7]); }, id);
    await page.mouse.move(...p);
    return p;
  };
  const click = async at => { await page.mouse.move(...at); await page.mouse.down(); await page.mouse.up(); await run(50); return at; };
  /** a press on him */
  const pressOn = async (id, parts, round) => click(await reach(id, parts, round));
  return { find, seat, reach, again, click, pressOn };
}
