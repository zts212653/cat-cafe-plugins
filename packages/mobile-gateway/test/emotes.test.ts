// The household cat emotes' pictures (protocol "Household cat emotes"): read from the Mac's web, the same files the
// desktop draws. All pictures here are made up.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createMobileGatewayPlugin } from '../src/index.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { startFakeUpstream, type FakeState } from './fake-upstream.ts';
import { memoryStorage, silentLog } from './helpers.ts';
import { call } from './https-client.ts';

async function boot(web: Map<string, Buffer>) {
  const state: FakeState = {
    cats: [],
    threads: [],
    messages: new Map(),
    executions: [],
    groups: [],
    avatars: web,
    cancel: () => ({ status: 200, body: {} }),
  };
  const upstream = await startFakeUpstream(state);
  const dataPath = await mkdtemp(join(tmpdir(), 'mg-emotes-'));
  const storage = memoryStorage();
  const host = { dataPath, storage, config: { get: async () => undefined }, log: silentLog };
  const definition = createMobileGatewayPlugin({ upstreamBase: upstream.url, webBase: upstream.url, bindHost: '127.0.0.1', listenPort: 0 }).create();
  const settings = definition.settings(host);
  const activation = await definition.start(host);
  const rows = (await settings.actions['mobile.devices']!({})) as any;
  const port = Number(/:(\d+)$|端口 (\d+)/.exec(rows.data.rows[0].detail)!.slice(1).find(Boolean));
  const { code } = await new DeviceRegistry(storage).createPairCode();
  const key = (await call(port, 'POST', '/v1/pair', { body: { code, deviceName: '示例 iPhone', platform: 'ios' } })).body.deviceKey as string;
  assert.ok(key);
  return {
    get: (path: string) => call(port, 'GET', path, { key }),
    post: (path: string) => call(port, 'POST', path, { key, body: {} }),
    anonymous: (path: string) => call(port, 'GET', path, {}),
    async close() {
      await activation.stop();
      await upstream.close();
      await rm(dataPath, { recursive: true, force: true });
    },
  };
}

test('an emote is the picture the web serves for it, kept by the phone for a day', async (t) => {
  const picture = Buffer.from('made-up-facepalm-picture');
  const g = await boot(new Map([['/emotes/home-cats/facepalm.webp', picture]]));
  t.after(g.close);

  const res = await g.get('/v1/emotes/facepalm');
  assert.equal(res.status, 200);
  assert.match(String(res.headers['content-type']), /^image\//);
  assert.equal(res.headers['cache-control'], 'private, max-age=86400');
  assert.deepEqual(res.body, picture);

  // The hidden one is a picture like the others.
  const iced = await boot(new Map([['/emotes/home-cats/iced-coffee.webp', picture]]));
  t.after(iced.close);
  assert.equal((await iced.get('/v1/emotes/iced-coffee')).status, 200);
});

test('a picture the Mac does not have is emote_not_found, and the phone keeps the code as words', async (t) => {
  const g = await boot(new Map());
  t.after(g.close);

  for (const path of ['/v1/emotes/facepalm', '/v1/emotes/..%2Fsecret', '/v1/emotes/Facepalm', '/v1/emotes/%E6%8D%82']) {
    const res = await g.get(path);
    assert.equal(res.status, 404, path);
    assert.equal(res.body.code, 'emote_not_found', path);
  }
});

test('only a paired phone reads emotes, and only reads them', async (t) => {
  const g = await boot(new Map([['/emotes/home-cats/facepalm.webp', Buffer.from('x')]]));
  t.after(g.close);

  assert.equal((await g.anonymous('/v1/emotes/facepalm')).status, 401);
  assert.equal((await g.post('/v1/emotes/facepalm')).status, 405);
});
