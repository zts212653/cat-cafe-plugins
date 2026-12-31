// 猫猫团伙 on the desktop, for the browser checks: all four are out, and the page's clock is turned by hand.
// OUT=dir leaves pictures.
import { mkdirSync } from 'node:fs';
import { openBody } from './body-browser-fixture.mjs';
import { hands } from './hands-fixture.mjs';

export const SCREEN = { width: 1496, height: 938 }, STAND = 90, OUT = process.env.OUT, ALL = ['director', 'xianxian', 'yanyan', 'naigai'];
if (OUT) mkdirSync(OUT, { recursive: true });
export const shot = async (page, name, clip) => { if (OUT) { await page.evaluate(() => { document.documentElement.style.background = '#dde3ea'; }); await page.screenshot({ path: `${OUT}/${name}.png`, ...(clip ? { clip } : {}) }); } };

export async function openGang(here, area = SCREEN) {
  const body = await openBody({ kind: 'scene', status: 'not_found' }, area, { fast: true, deviceScaleFactor: OUT ? 2 : 1 });
  const { page } = body, emit = event => page.evaluate(e => window.__emit(e), event), run = ms => page.evaluate(t => window.__runAsync(t), ms);
  await emit({ kind: 'body-area', ...area, standHeight: STAND });
  await emit({ kind: 'body-surroundings', dock: 0, typing: false });
  await emit({ kind: 'body-gang', here });
  await body.until(n => window.__xxRoom().cats.length === n, here.filter(id => id !== 'director').length);
  await run(9000);
  const state = () => page.evaluate(() => {
    const R = window.__xxRoom(), hits = window.__sent.findLast(c => c.kind === 'body.hit').rects, anchor = window.__sent.findLast(c => c.kind === 'body.anchor').rect;
    return { cats: R.cats.map(c => c.id).sort(), director: !R.guests[0].away, bare: R.bare, hits, anchor, basket: R.basketAt(), see: R.shelves.map(o => Math.round((o.see ?? 1) * 100)) };
  });
  const press = async (x, y) => { await page.mouse.move(x, y); await run(400); await page.mouse.down(); await page.mouse.up(); await run(50); };
  const sent = kind => page.evaluate(k => window.__sent.filter(c => c.kind === k), kind);
  const line = () => page.evaluate(() => [...document.querySelectorAll('#lines > button')].filter(b => !b.hidden).map(b => { const r = b.getBoundingClientRect(); return { text: b.textContent, mark: b.classList.contains('mark'), x: r.x, y: r.y, w: r.width, h: r.height }; }));
  /** a cat who sits still on the floor, by what the page itself draws of him */
  const head = id => page.evaluate(who => { const R = window.__xxRoom(), c = who === 'dd' ? R.guests[0] : R.cats.find(q => q.id === who), r = c.rect(); return { x: r.x + r.w / 2, y: r.y, w: r.w, h: r.h, moving: !!c.moving || !!c.on }; }, id);
  const still = async id => { for (let i = 0; i < 400; i++) { const h = await head(id); if (!h.moving) return h; await run(200); } throw new Error(`${id} never sits`); };
  /** what fades by the style sheet fades in real time, not in the page's: be done with it */
  const faded = () => page.evaluate(() => { for (const fade of document.getAnimations()) fade.finish(); });
  return { ...body, ...hands(page, run), faded, emit, run, state, press, sent, line, head, still };
}
