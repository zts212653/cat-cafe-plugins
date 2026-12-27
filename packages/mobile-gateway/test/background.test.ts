// The phone's background (protocol "Background"): the desktop's default picture and the desktop's own pictures, read
// from the Mac. The phone keeps its own choice and strength; nothing here writes the desktop's. All data is made up.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createMobileGatewayPlugin } from '../src/index.ts';
import { BACKGROUND_CHOICES, desktopBackground } from '../src/http/background-routes.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { startFakeUpstream, type FakeState } from './fake-upstream.ts';
import { memoryStorage, silentLog } from './helpers.ts';
import { call } from './https-client.ts';

const MIN = 60_000;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

async function boot(extra: Partial<FakeState>, web: Map<string, Buffer>, resizeFails = false) {
  const resized: number[] = [];
  const state: FakeState = {
    cats: [],
    threads: [],
    messages: new Map(),
    executions: [],
    groups: [],
    avatars: web,
    cancel: () => ({ status: 200, body: {} }),
    ...extra,
  };
  const upstream = await startFakeUpstream(state);
  let clock = Date.now();
  const dataPath = await mkdtemp(join(tmpdir(), 'mg-background-'));
  const storage = memoryStorage();
  const host = { dataPath, storage, config: { get: async () => undefined }, log: silentLog };
  const resizeAvatar = async (image: Buffer) => {
    if (resizeFails) throw new Error('resizer timed out');
    resized.push(image.length);
    return Buffer.from(`thumb-of-${image.length}`);
  };
  const definition = createMobileGatewayPlugin({ upstreamBase: upstream.url, webBase: upstream.url, bindHost: '127.0.0.1', listenPort: 0, now: () => clock, resizeAvatar }).create();
  const settings = definition.settings(host);
  const activation = await definition.start(host);
  const rows = (await settings.actions['mobile.devices']!({})) as any;
  const port = Number(/:(\d+)$|端口 (\d+)/.exec(rows.data.rows[0].detail)!.slice(1).find(Boolean));
  const { code } = await new DeviceRegistry(storage).createPairCode();
  const key = (await call(port, 'POST', '/v1/pair', { body: { code, deviceName: '示例 iPhone', platform: 'ios' } })).body.deviceKey as string;
  assert.ok(key);
  return {
    state,
    resized,
    get: (path: string) => call(port, 'GET', path, { key }),
    anonymous: (path: string) => call(port, 'GET', path, {}),
    advance: (ms: number) => void (clock += ms),
    async close() {
      await activation.stop();
      await upstream.close();
      await rm(dataPath, { recursive: true, force: true });
    },
  };
}

const image = (fill: number, size = 64) => Buffer.alloc(size, fill);
const image64 = (path: string) => `/v1/background/image?u=${encodeURIComponent(path)}`;

test('the state is the desktop default and the desktop pictures the Mac serves now, in the desktop order', async (t) => {
  // The newest picture is not on this Mac yet; the rest are.
  const web = new Map(BACKGROUND_CHOICES.filter((c) => c.key !== 'familyHome').map((c, i) => [c.url, image(i + 1)] as const));
  const g = await boot(
    {
      chatBackgrounds: {
        global: { kind: 'image', url: '/backgrounds/cafe-night.jpg', name: '示例夜景', placement: 'fill', opacity: { light: 0.09, dark: 0.03 }, recommendedOpacity: { light: 0.09, dark: 0.03 } },
        threads: { thread_demo: { kind: 'image', url: '/uploads/demo.png', name: '示例对话图', placement: 'fill', opacity: { light: 0.2, dark: 0.1 }, recommendedOpacity: { light: 0.2, dark: 0.1 } } },
      },
    },
    web,
  );
  t.after(g.close);

  const res = await g.get('/v1/background');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.desktop, { kind: 'image', url: '/backgrounds/cafe-night.jpg', name: '示例夜景' }); // not a conversation's own
  assert.deepEqual(res.body.choices.map((c: any) => c.key), ['cafe', 'study', 'sunset', 'familyWindow', 'familyCloud', 'familyNap']);
  assert.deepEqual(Object.keys(res.body.choices[0]).sort(), ['key', 'url']);

  // Once the Mac has the new picture, it is offered after the gateway looks again.
  web.set('/backgrounds/family-home-lights.webp', image(9));
  assert.equal((await g.get('/v1/background')).body.choices.length, 6);
  g.advance(10 * MIN);
  assert.equal((await g.get('/v1/background')).body.choices[0].key, 'familyHome');

  assert.equal((await g.anonymous('/v1/background')).status, 401);
});

test('a host without backgrounds, or without a default one, gives none; a failing host is an error', async (t) => {
  const g = await boot({}, new Map());
  t.after(g.close);
  assert.deepEqual((await g.get('/v1/background')).body, { desktop: { kind: 'none' }, choices: [] });

  g.state.chatBackgrounds = { threads: {} };
  assert.deepEqual((await g.get('/v1/background')).body.desktop, { kind: 'none' });

  g.state.chatBackgroundStatus = 500;
  const failed = await g.get('/v1/background');
  assert.deepEqual([failed.status, failed.body.code], [502, 'upstream_error']);
});

test('only a background the host could keep is read; anything else is refused before the host is asked', () => {
  assert.deepEqual(desktopBackground({ global: { kind: 'image', url: 'https://example.com/x.jpg', name: 'x' } }), { kind: 'none' });
  assert.deepEqual(desktopBackground({ global: { kind: 'image', url: '/backgrounds/../secret.jpg', name: 'x' } }), { kind: 'none' });
  assert.deepEqual(desktopBackground({ global: { kind: 'none' } }), { kind: 'none' });
  assert.deepEqual(desktopBackground({ global: { kind: 'image', url: '/uploads/a.webp', name: '  ' } }), { kind: 'image', url: '/uploads/a.webp', name: 'a.webp' });
});

test('a picture comes as its upright drawing when there is one, an upload with the owner session, a thumbnail once', async (t) => {
  const upright = image(7, 200);
  const wide = image(8, 300);
  const web = new Map([
    ['/backgrounds/family-home-lights.webp', wide],
    ['/backgrounds/phone/family-home-lights.webp', upright],
    ['/backgrounds/sunset-clouds.jpg', image(3, 120)],
  ]);
  const g = await boot({ media: new Map([['/uploads/demo-upload.jpg', { type: 'image/jpeg', body: JPEG }]]) }, web);
  t.after(g.close);

  const family = await g.get(image64('/backgrounds/family-home-lights.webp'));
  assert.deepEqual([family.status, family.body.length, family.headers['cache-control']], [200, upright.length, 'private, max-age=86400']);
  const sunset = await g.get(image64('/backgrounds/sunset-clouds.jpg'));
  assert.deepEqual([sunset.status, sunset.body.length, sunset.headers['content-type']], [200, 120, 'image/png']);
  const upload = await g.get(image64('/uploads/demo-upload.jpg'));
  assert.deepEqual([upload.status, upload.headers['content-type'], upload.body.length], [200, 'image/jpeg', JPEG.length]);

  // Without its upright drawing (taken away), the picture itself.
  web.delete('/backgrounds/phone/family-home-lights.webp');
  assert.equal((await g.get(image64('/backgrounds/family-home-lights.webp'))).body.length, wide.length);

  const [a, b] = await Promise.all([g.get(`${image64('/backgrounds/sunset-clouds.jpg')}&thumb=1`), g.get(`${image64('/backgrounds/sunset-clouds.jpg')}&thumb=1`)]);
  for (const res of [a, b]) assert.deepEqual([res.status, res.headers['content-type'], String(res.body)], [200, 'image/png', 'thumb-of-120']);
  assert.deepEqual(g.resized, [120]);
});

test('a missing picture is background_not_found; a path the host could not keep is refused', async (t) => {
  const g = await boot({}, new Map());
  t.after(g.close);
  const missing = await g.get(image64('/backgrounds/not-here.jpg'));
  assert.deepEqual([missing.status, missing.body.code], [404, 'background_not_found']);
  const missingThumb = await g.get(`${image64('/uploads/gone.png')}&thumb=1`);
  assert.deepEqual([missingThumb.status, missingThumb.body.code], [404, 'background_not_found']);
  for (const bad of ['/api/workspace/file/raw?path=x', '/backgrounds/a.svg', '/backgrounds/../x.jpg', '/backgrounds/phone/x.jpg', 'https://example.com/a.jpg']) {
    const res = await g.get(image64(bad));
    assert.deepEqual([res.status, res.body.code], [400, 'bad_request'], bad);
  }
  assert.equal((await g.get(`${image64('/backgrounds/a.jpg')}&thumb=2`)).status, 400);
  assert.equal((await g.get(`${image64('/backgrounds/a.jpg')}&size=big`)).status, 400);
});

test('a web that is restarting (5xx) is not remembered as having no pictures', async (t) => {
  const web = new Map(BACKGROUND_CHOICES.map((c, i) => [c.url, image(i + 1)] as const));
  const g = await boot({ webBackgroundStatus: 503 }, web);
  t.after(g.close);
  assert.deepEqual((await g.get('/v1/background')).body.choices, []);
  g.state.webBackgroundStatus = undefined;
  // Without waiting out the ten minutes: the failed look was not kept.
  assert.equal((await g.get('/v1/background')).body.choices.length, BACKGROUND_CHOICES.length);
});

test('a thumbnail the resizer could not make is an upstream error, not a missing picture', async (t) => {
  const g = await boot({}, new Map([['/backgrounds/sunset-clouds.jpg', image(3, 120)]]), true);
  t.after(g.close);
  const res = await g.get(`${image64('/backgrounds/sunset-clouds.jpg')}&thumb=1`);
  assert.deepEqual([res.status, res.body.code], [502, 'thumbnail_failed']);
});
