// The helpers a cat sent off (cat-cafe `include=subexecutions`): the host counts, orders and folds them, the
// gateway passes that on without the reports, and reads one helper's reports when the phone opens it.
// Everything here is made up: the repository is public.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createMobileGatewayPlugin } from '../src/index.ts';
import { mapMessage, type UpstreamMessage } from '../src/model/messages.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { startFakeUpstream } from './fake-upstream.ts';
import { memoryStorage, silentLog } from './helpers.ts';
import { call, events, until } from './https-client.ts';

const T = 'thread_demo_helpers';
const REPLY = 'msg_demo_helpers';
const START = Date.now() - 60_000;
const cats = (catId: string) => ({ name: catId === 'opus56' ? '宪宪' : catId, model: null });

const finished = {
  key: '[["demo","turn"],"a"]',
  title: '示例：查门牌号',
  taskId: 'a',
  name: 'Explore',
  status: 'completed',
  depth: 0,
  startedAt: START,
  durationMs: 42_000,
  reports: [{ id: 'r1', at: START + 42_000, phase: 'final_answer', content: '示例：门牌号是 12。' }],
};
const running = {
  key: '[["demo","turn"],"b"]',
  title: '示例：量走廊',
  taskId: 'b',
  status: 'running',
  depth: 0,
  startedAt: START + 1000,
  durationMs: 5000,
  action: { kind: 'search', tool: 'Grep' },
  toolUses: 9,
  reports: [],
};
const view = (shown: unknown[], counts: Record<string, number>, folded: unknown[] = []) => ({
  total: shown.length + folded.length,
  running: 0,
  failed: 0,
  interrupted: 0,
  completed: 0,
  ...counts,
  phases: [{ finished: counts.completed ?? 0, total: shown.length + folded.length, shown, folded }],
});
const both = view([finished, running], { running: 1, completed: 1 });

const reply = (over: Partial<UpstreamMessage> & Record<string, unknown> = {}): UpstreamMessage => ({
  id: REPLY,
  type: 'assistant',
  from: { kind: 'agent', catId: 'opus56' },
  catId: 'opus56',
  content: '示例：都问到了。',
  timestamp: START,
  lifecycle: { kind: 'response', status: 'completed', invocationId: 'inv_demo_helpers' },
  subexecutions: both,
  ...over,
});
const unfinished = (over: Record<string, unknown> = {}) =>
  reply({ lifecycle: { kind: 'response', status: 'processing', invocationId: 'inv_demo_helpers' }, isDraft: true, ...over });

test('a reply carries its helpers as the host counted them, each with how many reports it has instead of the reports', () => {
  const { reports: _, ...first } = finished;
  const { reports: __, ...second } = running;
  assert.deepEqual(mapMessage(reply(), T, cats)?.subagents, {
    ...both,
    phases: [{ finished: 1, total: 2, shown: [{ ...first, reports: 1 }, { ...second, reports: 0 }], folded: [] }],
  });
  assert.ok(!JSON.stringify(mapMessage(reply(), T, cats)).includes('门牌号是'));
  // No helpers, or a host that does not count them: the field is left out.
  assert.ok(!('subagents' in mapMessage(reply({ subexecutions: undefined }), T, cats)!));
  assert.ok(!('subagents' in mapMessage(reply({ subexecutions: { total: 2 } }), T, cats)!));
});

test('a reply with helpers and no words of its own is still a reply', () => {
  const mapped = mapMessage(reply({ content: '' }), T, cats);
  assert.deepEqual([mapped?.text, mapped?.subagents?.total], ['', 2]);
  assert.equal(mapMessage(reply({ content: '', subexecutions: undefined }), T, cats), null);
});

const ASK = { id: 'msg_demo_ask', type: 'user', from: { kind: 'user', userId: 'default-user' }, catId: null, content: '示例：派两个帮手去问问', timestamp: START - 1000 };

/** One conversation the owner just asked something in, and the reply to it as it is now. */
async function boot(first: UpstreamMessage) {
  const upstream = await startFakeUpstream({
    cats: [{ id: 'opus56', nickname: '宪宪' }],
    threads: [{ id: T, title: '示例：派帮手的线', lastActiveAt: Date.now(), participants: ['opus56'] }],
    messages: new Map([[T, [ASK, first] as any[]]]),
    executions: [],
    groups: [],
    constellation: null,
    cancel: () => ({ status: 200, body: {} }),
  });
  const dataPath = await mkdtemp(join(tmpdir(), 'mg-helpers-'));
  const storage = memoryStorage();
  const host = { dataPath, storage, config: { get: async () => undefined }, log: silentLog };
  const definition = createMobileGatewayPlugin({ upstreamBase: upstream.url, webBase: upstream.url, bindHost: '127.0.0.1', listenPort: 0 }).create();
  const settings = definition.settings(host);
  const activation = await definition.start(host);
  const rows = (await settings.actions['mobile.devices']!({})) as any;
  const port = Number(/:(\d+)$|端口 (\d+)/.exec(rows.data.rows[0].detail)!.slice(1).find(Boolean));
  const { code } = await new DeviceRegistry(storage).createPairCode();
  const key = (await call(port, 'POST', '/v1/pair', { body: { code, deviceName: '示例 iPhone', platform: 'ios' } })).body.deviceKey as string;
  await call(port, 'GET', '/v1/home', { key });
  await until(async () => (await upstream.roomSize(`thread:${T}`)) > 0);
  return {
    upstream,
    port,
    key,
    room: upstream.io.to(`thread:${T}`),
    set: (m: UpstreamMessage) => upstream.state.messages.set(T, [ASK, m]),
    async close() {
      await activation.stop();
      await upstream.close();
      await rm(dataPath, { recursive: true, force: true });
    },
  };
}

test('opening a conversation shows the helpers of a reply still being written, words or not, and a helper opens to its report', async () => {
  const g = await boot(unfinished({ content: '' }));
  try {
    const opened = await call(g.port, 'GET', `/v1/conversations/${T}`, { key: g.key });
    assert.deepEqual(opened.body.messages.map((m: any) => [m.id, m.text, m.subagents?.running]), [[ASK.id, ASK.content, undefined], [REPLY, '', 1]]);
    assert.ok(g.upstream.messageReads.every((r) => r.include === 'subexecutions'), 'every read asks the host to count them');

    const path = (id: string, helper: string) => `/v1/conversations/${T}/messages/${id}/subagents/${encodeURIComponent(helper)}`;
    const report = await call(g.port, 'GET', path(REPLY, finished.key), { key: g.key });
    assert.deepEqual([report.status, report.body], [200, { messageId: REPLY, key: finished.key, reports: finished.reports }]);
    assert.deepEqual((await call(g.port, 'GET', path(REPLY, running.key), { key: g.key })).body.reports, []);
    const gone = await call(g.port, 'GET', path(REPLY, 'nobody'), { key: g.key });
    assert.deepEqual([gone.status, gone.body.code], [404, 'subagent_not_found']);
    const noMessage = await call(g.port, 'GET', path('msg_demo_gone', finished.key), { key: g.key });
    assert.deepEqual([noMessage.status, noMessage.body.code], [404, 'message_not_found']);
  } finally {
    await g.close();
  }
});

test('while a reply runs, an open conversation hears how its helpers are doing; the finished reply carries them itself', async () => {
  const g = await boot(unfinished({ content: '', subexecutions: view([running], { running: 1 }) }));
  const sse = events(g.port, g.key);
  try {
    await sse.opened;
    const child = { type: 'provider_signal', catId: 'opus56', threadId: T, messageId: REPLY, semanticEvent: { kind: 'subexecution', stage: 'started' } };
    // Nobody has it open: nothing is read for it.
    const before = g.upstream.messageReads.length;
    g.room.emit('agent_message', child);
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(g.upstream.messageReads.length, before);

    await call(g.port, 'POST', '/v1/focus', { key: g.key, body: { conversationId: T } });
    // A burst of news about many helpers is one read.
    for (let i = 0; i < 20; i++) g.room.emit('agent_message', child);
    const first = await sse.waitFor((e) => e.event === 'subagents');
    assert.deepEqual([first.data.conversationId, first.data.messageId, first.data.catId, first.data.subagents.running], [T, REPLY, 'opus56', 1]);
    assert.deepEqual(first.data.subagents.phases[0].shown[0].action, { kind: 'search', tool: 'Grep' });
    assert.equal(g.upstream.messageReads.slice(before).filter((r) => r.messageIds?.includes(REPLY)).length, 1);

    // Any other signal of the turn says nothing about helpers.
    const quiet = g.upstream.messageReads.length;
    g.room.emit('agent_message', { ...child, semanticEvent: { kind: 'compaction' } });
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(g.upstream.messageReads.length, quiet);

    g.set(reply({ subexecutions: view([finished], { completed: 1 }) }));
    g.upstream.io.to(`thread:${T}`).emit('message_lifecycle_updated', { threadId: T, commit: 'applied', message: { id: REPLY, lifecycle: { status: 'completed' } } });
    const final = await sse.waitFor((e) => e.event === 'message' && e.data.message.id === REPLY);
    assert.deepEqual([final.data.message.subagents.completed, final.data.message.subagents.running], [1, 0]);
  } finally {
    sse.close();
    await g.close();
  }
});
