// What the name card says beside the call's own state. Each of these answers is held back till the check lets it through, so what is
// already standing there when it comes does not depend on how fast the machine is.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createPreviewServer } from '../scripts/preview.mjs';

let browser, origin, server;

before(async () => {
  server = createPreviewServer();
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser?.close();
  await new Promise(resolve => { server.close(resolve); });
});

/** held: the Host does these at once, and its answer waits for letGo(); answers: what it says instead, by kind */
async function openCard({ held = [], answers = {}, appAssist = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 540, height: 800 } }), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({ held, answers }) => {
    let bridge, open;
    const gate = new Promise(resolve => { open = resolve; });
    window.__asked = [];
    window.__letGo = open;
    Object.defineProperty(window, 'clowderCompanion', { configurable: true, get: () => bridge, set: value => {
      bridge = value;
      const request = value.request.bind(value);
      value.request = async command => {
        window.__asked.push(command.kind);
        const answer = answers[command.kind] ?? await request(command);
        if (held.includes(command.kind)) await gate;
        return answer;
      };
    } });
    // the preview has no system picker: this one hands out a small canvas
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 48;
      setInterval(() => canvas.getContext('2d').fillRect(0, 0, 4, 4), 60);
      return canvas.captureStream(4);
    };
  }, { held, answers: { 'screen.pick': { kind: 'selection', selectionId: 'canvas-1' }, ...answers } });
  await page.goto(`${origin}/index.html?cat=absent&pending=1&autoTranscript=0&appAssist=${appAssist ? 1 : 0}`);
  return {
    page, errors,
    asked: kind => page.waitForFunction(kind => window.__asked.includes(kind), kind),
    letGo: () => page.evaluate(() => window.__letGo()),
    says: () => page.locator('#menu-status').textContent(),
    said: text => page.waitForFunction(text => document.getElementById('menu-status').textContent.includes(text), text),
    call: async () => {
      await page.click('#pet');
      await page.click('#begin');
      await page.waitForFunction(() => document.getElementById('call-state').textContent === '通话中');
    },
    callFails: () => page.evaluate(() => window.__previewEmit({ kind: 'audio', type: 'error', callId: window.__previewCallId, code: 'carrier_unavailable' })),
  };
}

test('a click before anything has been read is answered, and breaks nothing', async () => {
  const { page, errors, asked, letGo, said } = await openCard({ held: ['state', 'settings.read'] });
  try {
    await asked('state');
    await page.click('#pet');
    await page.click('#menu-size-toggle');
    await said('大小设置仍在读取');
    await letGo();
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

for (const failed of [false, true])
  test(`the answer to an old application prompt keeps still when a call ${failed ? 'has failed' : 'is on'} by then`, async () => {
    const { page, errors, asked, letGo, says, said, call, callFails } = await openCard({ held: ['app-assist.settle'], appAssist: true });
    try {
      await page.click('#app-assist-start');
      await asked('app-assist.settle');
      await call();
      if (failed) { await callFails(); await said('实时语音暂不可用'); }
      const before = await says();
      await letGo();
      await page.waitForTimeout(1400);
      assert.equal(await says(), before);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });

test('you are asked to choose a screen for as long as the picker is open, and no longer', async () => {
  const { page, errors, asked, letGo, says, said, call } = await openCard({ held: ['screen.pick'] });
  try {
    await call();
    await page.hover('#pet');
    await page.click('#share');
    await asked('screen.pick');
    await page.waitForTimeout(5000);
    assert.match(await says(), /请在系统选择器中选择/u, 'he is still choosing');
    await letGo();
    await page.waitForFunction(() => !document.getElementById('call-share-context').hidden);
    assert.doesNotMatch(await says(), /请在系统选择器中选择/u);
    await said('正在听');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('a call that fails while the picker is open: that is what stays there', async () => {
  const { page, errors, asked, letGo, says, said, call, callFails } = await openCard({ held: ['screen.pick'] });
  try {
    await call();
    await page.hover('#pet');
    await page.click('#share');
    await asked('screen.pick');
    await callFails();
    await said('实时语音暂不可用');
    await letGo();
    await page.waitForTimeout(1400);
    assert.match(await says(), /实时语音暂不可用/u);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('a chat that may not have opened: it says so long enough to be read', async () => {
  const { page, errors, says, said } = await openCard({ answers: { 'conversation.open': { kind: 'navigation', delivery: 'unconfirmed' } } });
  try {
    await page.waitForFunction(() => document.getElementById('menu-status').textContent !== '');
    const before = await says();
    await page.evaluate(() => document.getElementById('history').click());
    await said('打开聊天尚未确认');
    await page.waitForTimeout(1500);
    assert.match(await says(), /打开聊天尚未确认/u);
    await said(before);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
