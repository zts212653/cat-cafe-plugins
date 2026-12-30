// Verifies byte-for-byte parity between the standalone iOS WKWebView picture bridge
// (`work-picture-bridge.js`) and the cat-cafe web implementation (`html-work-picture-script.ts`
// & `picture-match.ts` at commit 95844d4717627c1f2b075c9d2aac6c64668633f9) against a fixed
// HTML fixture whose expected index, name, tag, and fingerprint were computed in both Chromium
// and WebKit using the host web script.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const FIXTURE_URL = new URL('./fixtures/picture-parity-fixture.html', import.meta.url);
const BRIDGE_URL = new URL('../ios/CatCafeKit/Sources/CatCafeKit/Resources/work-picture-bridge.js', import.meta.url);
const LISTENER_SWIFT_URL = new URL('../ios/CatCafeKit/Sources/CatCafeKit/WorkPictureBridge.swift', import.meta.url);
const VIEWER_SWIFT_URL = new URL('../ios/CatCafe/Views/WorkViewerView.swift', import.meta.url);

const BRIDGE_JS = readFileSync(BRIDGE_URL, 'utf8');
const FIXTURE_HTML = readFileSync(FIXTURE_URL, 'utf8');
const LISTENER_SWIFT = readFileSync(LISTENER_SWIFT_URL, 'utf8');
const VIEWER_SWIFT = readFileSync(VIEWER_SWIFT_URL, 'utf8');

/**
 * Expected picture list computed directly by cat-cafe `html-work-picture-script.ts`
 * (commit 95844d4717627c1f2b075c9d2aac6c64668633f9) against `fixtures/picture-parity-fixture.html`
 * in both Chromium and WebKit (identical output in both engines).
 */
const EXPECTED_WEB_PICTURES = [
  { index: 2, name: 'Architecture Flow', tag: 'svg', fingerprint: 'fp_a8a60429e70d2086' },
  { index: 3, name: 'Picture 2', tag: 'svg', fingerprint: 'fp_96b7e4c27a0e1a85' },
  { index: 4, name: 'Sample Pixel Swatch', tag: 'img', fingerprint: 'fp_15aff898ac625a6a' },
  { index: 5, name: 'Latency Histogram', tag: 'canvas', fingerprint: null },
  { index: 6, name: 'Linked Preview Card', tag: 'img', fingerprint: 'fp_15aff898ac625a6a' },
  { index: 7, name: 'Interactive Widget', tag: 'svg', fingerprint: 'fp_6632f1c3447936cd' },
  { index: 8, name: 'Demo Recording', tag: 'video', fingerprint: null },
] as const;

interface MiniEl {
  nodeType: 1;
  tagName: string;
  attrs: Map<string, string>;
  parentElement: MiniEl | null;
  children: MiniEl[];
  textContent: string;
  rawSvgXml?: string;
  style: Record<string, string>;
  complete: boolean;
  naturalWidth: number;
  naturalHeight: number;
  currentSrc: string;
  width: number;
  height: number;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  closest(selector: string): MiniEl | null;
  querySelector(selector: string): MiniEl | null;
  querySelectorAll(selector: string): MiniEl[];
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number };
  appendChild(child: MiniEl): MiniEl;
  replaceChildren(): void;
  addEventListener(type: string, fn: unknown): void;
}

function makeEl(tag: string, attrs: Record<string, string> = {}, parent: MiniEl | null = null): MiniEl {
  const attrMap = new Map(Object.entries(attrs));
  const upper = tag.toUpperCase();
  const w = Number(attrs.width ?? 0);
  const h = Number(attrs.height ?? 0);
  const el: MiniEl = {
    nodeType: 1,
    tagName: upper,
    attrs: attrMap,
    parentElement: parent,
    children: [],
    textContent: '',
    style: {},
    complete: true,
    naturalWidth: upper === 'IMG' ? w : 0,
    naturalHeight: upper === 'IMG' ? h : 0,
    currentSrc: attrs.src ?? '',
    width: w,
    height: h,
    getAttribute(name: string) {
      return attrMap.has(name) ? attrMap.get(name)! : null;
    },
    hasAttribute(name: string) {
      return attrMap.has(name);
    },
    setAttribute(name: string, value: string) {
      attrMap.set(name, String(value));
    },
    closest(selector: string) {
      const parts = selector.split(',').map((s) => s.trim());
      let cur: MiniEl | null = el;
      while (cur) {
        if (parts.some((p) => matchesSimple(cur!, p))) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(selector: string) {
      return el.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector: string) {
      const parts = selector.split(',').map((s) => s.trim());
      const out: MiniEl[] = [];
      const walk = (node: MiniEl) => {
        for (const child of node.children) {
          if (parts.some((p) => matchesSimple(child, p))) out.push(child);
          walk(child);
        }
      };
      walk(el);
      return out;
    },
    getBoundingClientRect() {
      const rw = w || (upper === 'DIV' || upper === 'FIGURE' ? 358 : 0);
      const rh = h || (upper === 'DIV' || upper === 'FIGURE' ? 140 : 0);
      return { left: 16, top: 16, right: 16 + rw, bottom: 16 + rh, width: rw, height: rh };
    },
    appendChild(child: MiniEl) {
      child.parentElement = el;
      el.children.push(child);
      return child;
    },
    replaceChildren() {
      el.children = [];
    },
    addEventListener() {},
  };
  if (parent) parent.children.push(el);
  return el;
}

function matchesSimple(el: MiniEl, selector: string): boolean {
  if (selector.startsWith('[') && selector.endsWith(']')) {
    const inner = selector.slice(1, -1);
    const eq = inner.indexOf('=');
    if (eq === -1) return el.hasAttribute(inner);
    const attr = inner.slice(0, eq).replace(/\*$/, '');
    const expected = inner.slice(eq + 1).replace(/^["']|["']$/g, '');
    const actual = el.getAttribute(attr) ?? '';
    return inner.includes('*=') ? actual.includes(expected) : actual === expected;
  }
  return el.tagName.toLowerCase() === selector.toLowerCase();
}

/** Minimal fixture HTML loader for running `work-picture-bridge.js` in Node vm without browser deps. */
function runBridgeOnFixture() {
  const listenerMatch = LISTENER_SWIFT.match(/listenerRecorderScript: String = """\n([\s\S]*?)\n    """/);
  assert.ok(listenerMatch, 'listenerRecorderScript must exist in WorkPictureBridge.swift');
  const listenerJs = listenerMatch[1]!;

  // Parse the fixture DOM elements needed by scanPictures / pictureNameOf / fingerprintOf / isWebInteractivePicture.
  const bodyMatch = FIXTURE_HTML.match(/<body>([\s\S]*?)<script>/);
  assert.ok(bodyMatch, 'fixture must contain <body> ... <script>');
  const bodyHtml = bodyMatch[1]!;

  const htmlEl = makeEl('html');
  const headEl = makeEl('head', {}, htmlEl);
  const bodyEl = makeEl('body', {}, htmlEl);

  // Extract SVGs verbatim in source order, normalizing XMLSerializer output (`xmlns` first, tight `/>`).
  const svgRegex = /<svg\b([^>]*)>([\s\S]*?)<\/svg>/g;
  const serializedSvgs = new Map<string, string>();
  for (const m of bodyHtml.matchAll(svgRegex)) {
    const openAttrs = m[1]!;
    const inner = m[2]!.replace(/ \/>/g, '/>');
    const serialized = `<svg xmlns="http://www.w3.org/2000/svg"${openAttrs}>${inner}</svg>`;
    const idMatch = openAttrs.match(/id="([^"]+)"/);
    if (idMatch) serializedSvgs.set(idMatch[1]!, serialized);
  }

  // Build exact tree matching picture-parity-fixture.html.
  const hiddenDiv = makeEl('div', { class: 'hidden-tab' }, bodyEl);
  makeEl('svg', { width: '240', height: '120', 'aria-label': 'Hidden Tab Diagram' }, hiddenDiv);

  makeEl('svg', { width: '18', height: '18', 'aria-label': 'Tiny Icon' }, bodyEl);

  const fig = makeEl('figure', { class: 'card' }, bodyEl);
  const svgNamed = makeEl('svg', { id: 'svg-named', width: '320', height: '140' }, fig);
  svgNamed.rawSvgXml = serializedSvgs.get('svg-named');
  const titleEl = makeEl('title', {}, svgNamed);
  titleEl.textContent = 'Architecture Flow';
  const capEl = makeEl('figcaption', {}, fig);
  capEl.textContent = 'Fallback caption';

  const cardUnnamed = makeEl('div', { class: 'card' }, bodyEl);
  const svgUnnamed = makeEl('svg', { id: 'svg-unnamed', width: '260', height: '110' }, cardUnnamed);
  svgUnnamed.rawSvgXml = serializedSvgs.get('svg-unnamed');

  const inlineSrcMatch = bodyHtml.match(/id="img-inline"[\s\S]*?src="([^"]+)"/);
  assert.ok(inlineSrcMatch, 'fixture must contain inline img data URL');
  const cardImg = makeEl('div', { class: 'card' }, bodyEl);
  makeEl('img', { id: 'img-inline', alt: 'Sample Pixel Swatch', width: '120', height: '80', src: inlineSrcMatch[1]! }, cardImg);

  const cardCanvas = makeEl('div', { class: 'card' }, bodyEl);
  makeEl('canvas', { id: 'canvas-chart', width: '240', height: '120', 'aria-label': 'Latency Histogram' }, cardCanvas);

  const cardLink = makeEl('div', { class: 'card' }, bodyEl);
  const linkWrap = makeEl('a', { id: 'link-wrap', href: 'https://example.com/details' }, cardLink);
  makeEl('img', { id: 'img-linked', alt: 'Linked Preview Card', width: '120', height: '80', src: inlineSrcMatch[1]! }, linkWrap);

  const cardInteractive = makeEl('div', { class: 'card' }, bodyEl);
  const svgInteractive = makeEl('svg', { id: 'svg-interactive', width: '220', height: '90', 'aria-label': 'Interactive Widget' }, cardInteractive);
  svgInteractive.rawSvgXml = serializedSvgs.get('svg-interactive');

  const cardVideo = makeEl('div', { class: 'card' }, bodyEl);
  makeEl('video', { id: 'vid-clip', width: '240', height: '120', 'aria-label': 'Demo Recording' }, cardVideo);

  class FakeEventTarget {
    addEventListener(_type: string, _listener: unknown, _options?: unknown) {}
  }
  const proto = FakeEventTarget.prototype;
  delete (svgInteractive as Partial<MiniEl>).addEventListener;
  Object.setPrototypeOf(svgInteractive, proto);

  const ctx: Record<string, unknown> = {
    EventTarget: FakeEventTarget,
    WeakSet,
    WeakMap,
    Map,
    Set,
    Array,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Object,
    Promise,
    Error,
    RegExp,
    innerWidth: 390,
    innerHeight: 844,
    origin: 'null',
    requestAnimationFrame: (fn: () => void) => {
      fn();
      return 1;
    },
    setTimeout,
    clearTimeout,
    getComputedStyle(el: MiniEl) {
      return {
        display: el.getAttribute('class') === 'hidden-tab' ? 'none' : 'block',
        visibility: 'visible',
        opacity: '1',
        pointerEvents: 'auto',
        position: 'static',
        overflowX: 'visible',
        overflowY: 'visible',
        cursor: 'auto',
      };
    },
    XMLSerializer: class {
      serializeToString(el: MiniEl) {
        return el.rawSvgXml ?? '';
      }
    },
    document: {
      documentElement: htmlEl,
      head: headEl,
      body: bodyEl,
      createElement(tag: string) {
        return makeEl(tag);
      },
      addEventListener() {},
    },
    addEventListener() {},
  };
  ctx.window = ctx;

  vm.createContext(ctx);
  vm.runInContext(listenerJs, ctx);
  // Simulate the page script attaching a click listener to #svg-interactive.
  (svgInteractive as unknown as FakeEventTarget).addEventListener('click', () => {});
  vm.runInContext(BRIDGE_JS, ctx);

  return ctx as {
    __catcafeInspectPictures: () => Array<{ index: number; name: string; tag: string; fingerprint: string | null; interactive: boolean }>;
    __catcafeMatchPictureNote: (note: Record<string, unknown>) => { index: number; name: string; tag: string; fingerprint: string | null; status: string } | null;
  };
}

test('work-picture-bridge.js header documents exact cat-cafe source commit', () => {
  assert.match(BRIDGE_JS, /95844d4717627c1f2b075c9d2aac6c64668633f9/);
  assert.match(BRIDGE_JS, /html-work-picture-script\.ts/);
  assert.match(BRIDGE_JS, /picture-match\.ts/);
});

test('WorkViewerView text indexer skips SVG subtrees and bridge nodes so text pins never mutate SVG fingerprints', () => {
  assert.match(VIEWER_SWIFT, /tag === 'SVG'/);
  assert.match(VIEWER_SWIFT, /data-cat-cafe-work-annotation-bridge/);
});

test('work-picture-bridge.js matches cat-cafe web index, name, tag, and fingerprint byte-for-byte on fixed fixture', () => {
  const win = runBridgeOnFixture();
  const inspected = win.__catcafeInspectPictures();

  const comparable = JSON.parse(JSON.stringify(inspected.map(({ index, name, tag, fingerprint }) => ({ index, name, tag, fingerprint }))));
  assert.deepEqual(comparable, EXPECTED_WEB_PICTURES);

  // Interactive detection: ordinary diagrams/images/canvas stay tappable; linked image, listener SVG, and video stay with the page.
  assert.deepEqual(
    JSON.parse(JSON.stringify(inspected.map(({ index, interactive }) => ({ index, interactive })))),
    [
      { index: 2, interactive: false },
      { index: 3, interactive: false },
      { index: 4, interactive: false },
      { index: 5, interactive: false },
      { index: 6, interactive: true },
      { index: 7, interactive: true },
      { index: 8, interactive: true },
    ],
  );
});

test('work-picture-bridge.js cross-version matching mirrors picture-match.ts exactly', () => {
  const win = runBridgeOnFixture();

  // 1. Fingerprint match wins even across version change -> status "here".
  const sameFpOtherVersion = win.__catcafeMatchPictureNote({
    pictureIndex: 99,
    pictureName: 'Old Name',
    fingerprint: 'fp_a8a60429e70d2086',
    otherVersion: true,
  });
  assert.equal(sameFpOtherVersion?.index, 2);
  assert.equal(sameFpOtherVersion?.status, 'here');

  // 2. Same non-generic name on newer version with different fingerprint -> status "changed".
  const changedNamed = win.__catcafeMatchPictureNote({
    pictureIndex: 2,
    pictureName: 'Architecture Flow',
    fingerprint: 'fp_0000000000000000',
    otherVersion: true,
  });
  assert.equal(changedNamed?.index, 2);
  assert.equal(changedNamed?.status, 'changed');

  // 3. Duplicate fingerprint picks nearest index (img at 4 and linked img at 6 share fingerprint fp_15aff898ac625a6a).
  const nearestTo6 = win.__catcafeMatchPictureNote({
    pictureIndex: 6,
    pictureName: 'Linked Preview Card',
    fingerprint: 'fp_15aff898ac625a6a',
    otherVersion: false,
  });
  assert.equal(nearestTo6?.index, 6);
  assert.equal(nearestTo6?.status, 'here');

  // 4. Generic name ("Picture 2") matches by exact full-page DOM index 3 -> "changed" on another version.
  const genericMoved = win.__catcafeMatchPictureNote({
    pictureIndex: 3,
    pictureName: 'Picture 2',
    fingerprint: 'fp_deadbeef00000000',
    otherVersion: true,
  });
  assert.equal(genericMoved?.index, 3);
  assert.equal(genericMoved?.status, 'changed');
});
