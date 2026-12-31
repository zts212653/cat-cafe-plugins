import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before } from 'node:test';
import { chromium } from 'playwright';
import { installHands } from './hands-fixture.mjs';

// The Host's static-surface policy (cat-cafe static-surface-server.ts), so the built page proves it
// needs no inline script, no network and no workers, and that its atlases load as package images.
const HOST_POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "font-src 'self' data:", "connect-src 'none'", "worker-src 'none'", "child-src 'none'", "object-src 'none'",
  "base-uri 'none'", "form-action 'none'", "media-src 'self' blob:", "frame-ancestors 'none'",
].join('; ');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp',
};
// A fixed extracted package can use the same browser checks as the locally built renderer.
const root = resolve(process.env.COMPANION_BROWSER_RENDERER ?? fileURLToPath(new URL('../renderer/', import.meta.url)));
export const AREA = { width: 1440, height: 860 };

let browser;
let server;
let origin;

before(async () => {
  server = createServer(async (req, res) => {
    const file = resolve(root, `.${decodeURIComponent(new URL(req.url, 'http://localhost').pathname)}`);
    if (!file.startsWith(root + sep) || !MIME[extname(file)]) { res.writeHead(404).end(); return; }
    try {
      const content = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[extname(file)], 'Content-Security-Policy': HOST_POLICY, 'Cache-Control': 'no-store' });
      res.end(content);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await new Promise(done => server.close(done));
});

/** The Host stand-in lives in the page like the preload: it records commands and pushes events. */
function installFakeHost({ read, deferRead }) {
  window.__sent = [];
  window.__draws = 0;
  window.__frames = 0;
  window.__violations = [];
  window.__clips = [];
  const listeners = new Set();
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (...args) { window.__draws++; return clear.apply(this, args); };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => raf(time => { window.__frames++; callback(time); });
  document.addEventListener('securitypolicyviolation', event => window.__violations.push(event.violatedDirective));
  window.clowderCompanion = {
    async request(command) {
      window.__sent.push(JSON.parse(JSON.stringify(command)));
      if (command.kind !== 'scene.get') return { kind: 'ok' };
      return deferRead ? new Promise(resolve => { window.__finishRead = resolve; }) : read;
    },
    subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback); },
  };
  // 小导演's own places in the last region sent: him, his box, his ball. The basket and what else is the room's
  // (living-room.browser.mjs) is left out
  window.__own = () => {
    const same = (a, b) => ['x', 'y', 'width', 'height'].every(key => a[key] === b[key]), others = window.__xxRoom?.()?.hitRects() ?? [];
    return (window.__sent.findLast(command => command.kind === 'body.hit')?.rects ?? []).filter(rect => !others.some(other => same(rect, other)));
  };
  window.__emit = event => { for (const callback of listeners) callback(event); };
  // the clip sequence, read from window.__xxCat (the director's debug view)
  setInterval(() => {
    const clip = window.__xxCat?.().clip;
    if (clip && window.__clips.at(-1) !== clip) window.__clips.push(clip);
  }, 15);
}

/** 逗宪宪: the toy the companion menu gives him, as a Host that relays the menu sends it. */
export const give = (page, gift) => page.evaluate(kind => window.__emit({ kind: 'body-gift', gift: kind }), gift);

/** The dice of a fast page. The same number throws the same things in every run; SEED=n plays another afternoon. */
const SEED = Number(process.env.SEED) || 1;

/** A page the test turns by hand and can play again: __runAsync(ms, stop) steps its own frames of 16 ms as fast as it can, and nothing
 * else moves them. Its dice are thrown from `seed`, set before any module takes hold of Math.random, and no frame is turned while a
 * picture is on its way: how fast the machine is has no part in what the cats do. __run does the same in one breath, so that a
 * picture asked for meanwhile cannot come in: only for a test that wants just that; __still() waits for the pictures. */
function installFastClock({ seed }) {
  let time = 1000, id = 0, waiting = new Map(), coming = 0, a = seed;
  const DAY = Date.UTC(2026, 11, 30, 12);
  Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  performance.now = () => time;
  Date.now = () => DAY + time;
  window.requestAnimationFrame = callback => { waiting.set(++id, callback); return id; };
  window.cancelAnimationFrame = frame => waiting.delete(frame);
  // a picture is there once the page has done with it what it wanted to: one task later
  const Picture = window.Image, decode = window.createImageBitmap.bind(window), later = window.setTimeout.bind(window), there = () => later(() => { coming--; }, 0);
  window.Image = class extends Picture { constructor(...size) { super(...size); coming++; for (const end of ['load', 'error']) this.addEventListener(end, there, { once: true }); } };
  window.createImageBitmap = (...what) => { coming++; const bitmap = decode(...what); bitmap.then(there, there); return bitmap; };
  window.__still = async () => { while (coming) await new Promise(done => later(done, 1)); };
  const frame = () => { time += 16; const now = waiting; waiting = new Map(); for (const callback of now.values()) callback(time); };
  window.__run = (ms, stop, each) => {
    for (let t = 0; t < ms; t += 16) { frame(); each?.(); if (stop?.()) return true; }
    return false;
  };
  window.__runAsync = async (ms, stop, each) => {
    for (let t = 0; t < ms; t += 16) { if (coming) await window.__still(); frame(); each?.(); if (stop?.()) return true; }
    await window.__still();
    return false;
  };
}

export async function openBody(read, viewport = AREA, { deferRead = false, hasTouch = false, fast = false, deviceScaleFactor = 1 } = {}) {
  const page = await browser.newPage({ viewport, hasTouch, deviceScaleFactor });
  if (fast) await page.addInitScript(installFastClock, { seed: SEED });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(installFakeHost, { read, deferRead });
  await page.addInitScript(installHands);
  await page.goto(`${origin}/body.html`);
  /** what `test` (in the page) finds, on the frame it finds something; a fast page is turned on till it does, a minute at most */
  const until = async (test, arg = null) => {
    if (!fast) return (await page.waitForFunction(test, arg)).jsonValue();
    return page.evaluate(async ([source, arg]) => {
      const test = (0, eval)(`(${source})`);
      let found;
      await window.__runAsync(60000, () => { found = test(arg); return found; });
      if (!found) throw new Error(`for a minute: ${source}`);
      return found;
    }, [test.toString(), arg]);
  };
  // drawn and clickable once every atlas is in and he has started: his own region (this fake Host names no sceneFields, so
  // a box would stay put and out of the region; the box tests announce it)
  await until(() => window.__xxCat?.().ready && window.__sent.some(command => command.kind === 'body.hit' && command.rects.length >= 1));
  const sent = kind => page.evaluate(name => window.__sent.filter(command => command.kind === name), kind);
  const cat = () => page.evaluate(() => window.__xxCat());
  const region = async () => {
    // his hand-passing rule (room.mjs) may take him out of the region for a moment: wait till he is in it
    const { anchor, own: [body, box] } = await until(() => {
      const at = window.__sent.findLast(command => command.kind === 'body.anchor')?.rect, list = window.__own();
      return at && ['x', 'y', 'width', 'height'].every(key => list[0]?.[key] === at[key]) && { anchor: at, own: list };
    });
    return { body, box, anchor, center: rect => [rect.x + rect.width / 2, rect.y + rect.height / 2] };
  };
  return { page, errors, sent, cat, region, until };
}
