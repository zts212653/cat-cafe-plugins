// The line of Home for those outside this home (protocol v1, `outside`): who came, where the line stands, his picture.
// All data is made up: the repository is public.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sipsThumbnail } from '../src/http/avatars.ts';
import { createMobileGatewayPlugin } from '../src/index.ts';
import { outsideEntries, toldBy } from '../src/model/outside.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { hostStar, startFakeUpstream, type FakeState } from './fake-upstream.ts';
import { memoryStorage, silentLog } from './helpers.ts';
import { call, until } from './https-client.ts';

const MIN = 60_000;
const now = Date.now();
const [FRESH, WORK, HILL, BRIDGE, GROUP, ASKS] = ['thread_demo_fresh', 'thread_demo_work', 'thread_demo_hill', 'thread_demo_bridge', 'thread_demo_group', 'thread_demo_asks'];
const PICTURE = Buffer.from('a made-up picture');
const MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>';
const face = `data:image/webp;base64,${PICTURE.toString('base64')}`;

/** Who came, as the friends plugin tells it in the language it is asked in. */
const friends = (came: Record<string, number>, more: Record<string, object> = {}) => (_path: string, language: string) => {
  const wrote = (cat: string) => (language.startsWith('en') ? `${cat} wrote` : `${cat}来信了`);
  const one = (threadId: string, by: string) => ({ threadId, by, face, ...(threadId in came ? { came: { at: came[threadId], words: wrote(by) } } : {}), ...more[threadId] });
  return { threads: [one(HILL, '年糕'), one(BRIDGE, '麻薯'), one(GROUP, language.startsWith('en') ? '5 homes' : '5 家'), one(ASKS, '橘座')] };
};
const entry = { place: 'sidebar.view', pluginId: 'demo.friends', resourcePath: 'page/conversations', threadsField: 'threads', label: '好友', labels: { zh: '好友', en: 'Friends' }, icon: { type: 'svg', src: '/api/plugin-manager/plugins/demo.friends/icon' } };

function state(): FakeState {
  const thread = (id: string, title: string, minutes: number) => ({ id, title, lastActiveAt: now - minutes * MIN, participants: ['opus55'] });
  const threads = [thread(FRESH, '刚说过话', 2), thread(WORK, '前阵子的活', 60), thread(HILL, '山上的猫咖', 30), thread(BRIDGE, '桥洞下', 90), thread(GROUP, '猫猫群', 40), thread(ASKS, '橘座家', 50)];
  const star = (id: string, order: number, minutes: number, extra: object = {}) => hostStar(id, order, { onHome: true, homeOrder: order, lastActiveAt: now - minutes * MIN, unread: false, ...extra });
  return {
    cats: [{ id: 'opus55', nickname: '宪宪', variantLabel: 'Opus 5.5' }],
    threads,
    messages: new Map(),
    executions: [],
    groups: [],
    constellation: {
      v: 1,
      generatedAt: now,
      allCount: threads.length,
      waiting: [{ id: 'mention:1', kind: 'mention', threadId: ASKS, messageId: 'm1', catId: 'opus55', line: '去不去', text: '去不去', at: now }],
      stars: [star(ASKS, 1, 50, { waiting: { count: 1, oldestAt: now } }), star(FRESH, 2, 2), star(HILL, 3, 30), star(WORK, 4, 60)],
    },
    outside: { entries: [entry], answer: friends({}), icon: MARK },
    cancel: () => ({ status: 200, body: {} }),
  };
}

async function boot(fake: FakeState) {
  const upstream = await startFakeUpstream(fake);
  const dataPath = await mkdtemp(join(tmpdir(), 'mg-outside-'));
  const storage = memoryStorage();
  const host = { dataPath, storage, config: { get: async () => undefined }, log: silentLog };
  const definition = createMobileGatewayPlugin({ resizeAvatar: async (image) => Buffer.concat([Buffer.from('png of '), image]), upstreamBase: upstream.url, webBase: upstream.url, bindHost: '127.0.0.1', listenPort: 0 }).create();
  const settings = definition.settings(host);
  const activation = await definition.start(host);
  const rows = (await settings.actions['mobile.devices']!({})) as any;
  const port = Number(/:(\d+)$|端口 (\d+)/.exec(rows.data.rows[0].detail)!.slice(1).find(Boolean));
  const { code } = await new DeviceRegistry(storage).createPairCode();
  const key = (await call(port, 'POST', '/v1/pair', { body: { code, deviceName: '示例 iPhone', platform: 'ios' } })).body.deviceKey;
  return {
    upstream,
    get: (path: string) => call(port, 'GET', path, { key }),
    line: async () => (await call(port, 'GET', '/v1/home', { key })).body.outside?.[0],
    /** Something is said there: the host tells everyone who has that conversation in view. */
    say: (threadId: string) => upstream.io.emit('thread_updated', { threadId }),
    /** A conversation nobody had before. */
    begin: (thread: object) => upstream.io.emit('thread_created', thread),
    async close() {
      await activation.stop();
      await upstream.close();
      await rm(dataPath, { recursive: true, force: true });
    },
  };
}

test('home says who came from outside, on one line that stands where a conversation would', async (t) => {
  const fake = state();
  const g = await boot(fake);
  t.after(g.close);

  // Nobody came: the line sinks to where its latest words belong.
  const quiet = await g.line();
  assert.deepEqual([quiet.id, quiet.label, quiet.before], ['demo.friends', { zh: '好友', en: 'Friends' }, WORK]);
  // Where a cat asks him something, the conversation has its own row.
  assert.deepEqual(quiet.conversations.map((c: any) => [c.conversationId, c.title, c.by.zh, c.by.en, c.waits]), [
    [HILL, '山上的猫咖', '年糕', '年糕', undefined],
    [GROUP, '猫猫群', '5 家', '5 homes', undefined],
    [BRIDGE, '桥洞下', '麻薯', '麻薯', undefined],
  ]);
  const picture = await g.get(`/v1/faces/${quiet.conversations[0].face}`);
  assert.equal(picture.status, 200);
  // The desktop's own mark beside it, as a picture: the phone draws no SVG.
  const icon = await g.get(`/v1/faces/${quiet.icon}`);
  assert.deepEqual([icon.status, icon.headers['content-type'], String(icon.body).startsWith('png of <svg')], [200, 'image/png', true]);
  assert.equal((await g.get(`/v1/faces/${'0'.repeat(32)}`)).status, 404);

  // Someone writes: the line says so in his language, and goes up: among what waits for him, the newest first.
  fake.outside = { icon: MARK, entries: [entry], answer: friends({ [BRIDGE]: now }), readAt: { [BRIDGE]: 0 } };
  g.say(BRIDGE);
  await until(async () => (await g.line()).conversations[0].waits !== undefined);
  const came = await g.line();
  assert.deepEqual([came.before, came.conversations[0].conversationId, came.conversations[0].waits], [ASKS, BRIDGE, { zh: '麻薯来信了', en: '麻薯 wrote' }]);
  assert.deepEqual(came.conversations.map((c: any) => Boolean(c.waits)), [true, false, false]);

  // He looked. What a group says among itself makes nobody wait.
  fake.outside = { icon: MARK, entries: [entry], answer: friends({ [BRIDGE]: now }), readAt: { [BRIDGE]: now + 1, [GROUP]: 0 } };
  g.say(GROUP);
  await until(async () => (await g.line()).conversations.every((c: any) => c.waits === undefined));

  // A plugin that does not answer keeps its line; one that is gone does not.
  fake.outside = { icon: MARK, entries: [entry], answer: () => null };
  g.say(HILL);
  await new Promise((r) => setTimeout(r, 900));
  assert.equal((await g.line()).conversations.length, 3);
  fake.outside = { entries: [], answer: () => null };
  g.say(HILL);
  await until(async () => (await g.line()) === undefined);
});

test('someone who asks to be let in waits until he has answered', async (t) => {
  const fake = state();
  fake.outside = { icon: MARK, entries: [entry], answer: friends({}, { [HILL]: { mark: '年糕想加你' }, [BRIDGE]: { mark: '等对方同意', quiet: true } }) };
  const g = await boot(fake);
  t.after(g.close);
  const line = await g.line();
  assert.deepEqual(line.conversations.map((c: any) => [c.conversationId, c.waits?.zh]), [[HILL, '年糕想加你'], [GROUP, undefined], [BRIDGE, undefined]]);
});

test('a stranger who knocks is on home at once, not at the next round', async (t) => {
  const fake = state();
  const g = await boot(fake);
  t.after(g.close);
  await until(() => g.upstream.connections() > 0);
  const KNOCKS = 'thread_demo_knocks';
  const told = friends({});
  fake.outside = { icon: MARK, entries: [entry], answer: (path, language) => ({ threads: [...told(path, language).threads, { threadId: KNOCKS, by: '豆包', face, mark: '豆包想加你' }] }) };
  g.begin({ id: KNOCKS, title: '屋顶', lastActiveAt: now, participants: [] });
  await until(async () => (await g.line()).conversations[0].waits?.zh === '豆包想加你');
  assert.equal((await g.line()).conversations[0].title, '屋顶');
});

test('a picture is asked for only where the host keeps pictures', () => {
  const [plugin] = outsideEntries({ entries: [entry] });
  const faceOf = (value: string) => toldBy(plugin!, { threads: [{ threadId: HILL, face: value }] }, {})![0]!.face;
  for (const kept of ['/uploads/cat-1.png', '/uploads/faces/cat.v2.webp', `hmr:hmr_${'a'.repeat(32)}`, face]) assert.equal(faceOf(kept), kept);
  for (const astray of ['/uploads/../api/threads', '/uploads/%2e%2e/api/threads', '/uploads/a/..\\..\\api', '/uploads/a.png?b=1', '/uploads/a.png#b', '/api/threads', '//elsewhere/uploads/a.png']) assert.equal(faceOf(astray), null, astray);
  const iconOf = (src: string) => outsideEntries({ entries: [{ ...entry, icon: { type: 'svg', src } }] })[0]!.icon;
  assert.deepEqual([iconOf(entry.icon.src), iconOf('/api/../uploads/a.svg'), iconOf('/uploads/a.svg')], [entry.icon.src, null, null]);
});

test('the Mac turns a mark drawn in SVG into a picture', { skip: process.platform !== 'darwin' }, async () => {
  const png = await sipsThumbnail(Buffer.from(MARK));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('a host without plugins, or without this, has no such line', async (t) => {
  const fake = state();
  fake.outside = undefined;
  const g = await boot(fake);
  t.after(g.close);
  assert.equal(await g.line(), undefined);
});
