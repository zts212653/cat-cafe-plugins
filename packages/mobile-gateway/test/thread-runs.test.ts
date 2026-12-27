// What runs in a sub-thread is the host's call (`threadRuns`, the groups of Home's "Happening now"): a cat at work, a
// command running on its own, or one to look at. The gateway passes it on and never says a cat is thinking where only
// a command runs. Made-up data (public repository).
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseThreadRuns } from '../src/model/thread-run.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { call, events, until } from './https-client.ts';
import { boot, CHILD, LEARN, MAIN, MIN, now, state } from './integration-world.ts';

const COMMAND = 'thread_demo_command';
const SILENT = 'thread_demo_silent';
const OVERDUE = 'thread_demo_overdue';
const DONE = 'thread_demo_done';

const live = (id: string, threadId: string, catId: string, startedAt: number) => ({
  kind: 'live_invocation', executionId: id, turnInvocationId: `inv_${id}`, threadId, catId, startedAt, cancelability: { state: 'cancelable' },
});
const command = (id: string, threadId: string, startedAt: number) => ({
  kind: 'managed_command', executionId: id, threadId, catId: 'opus55', startedAt, cancelability: { state: 'cancelable' },
});

function world() {
  const fake = state();
  const kid = (id: string, minutesAgo: number) => ({ id, title: `示例：${id}`, parentThreadId: MAIN, lastActiveAt: now - minutesAgo * MIN, createdAt: now - 300 * MIN, participants: ['opus55'] });
  // The one nothing runs in spoke last, so only what runs decides the order.
  fake.threads.push(kid(DONE, 1), kid(COMMAND, 50), kid(OVERDUE, 60), kid(SILENT, 20));
  fake.executions = [
    command('job_demo', COMMAND, now - 52 * MIN),
    live('exec_demo_child', CHILD, 'gemini-neon', now - 3 * MIN),
    live('exec_demo_silent', SILENT, 'codex61-sol', now - 40 * MIN),
    command('job_demo_overdue', OVERDUE, now - 90 * MIN),
  ];
  fake.threadRuns = [
    { threadId: SILENT, kind: 'needsLook', catIds: ['codex61-sol'], activity: { kind: 'quiet', elapsedMs: 20 * MIN + 12_345, stuck: true, step: { kind: 'tool', toolName: 'Bash', input: '示例-参数不该到手机' } } },
    { threadId: OVERDUE, kind: 'needsLook', catIds: ['opus55'], job: { startedAt: now - 90 * MIN, limitMs: 60 * MIN, finalizing: false } },
    { threadId: CHILD, kind: 'working', catIds: ['gemini-neon'] },
    { threadId: COMMAND, kind: 'jobs', catIds: ['opus55'], job: { startedAt: now - 52 * MIN, limitMs: null, finalizing: false } },
  ];
  return fake;
}

async function start(fake: ReturnType<typeof world>) {
  const g = await boot(fake);
  const { code } = await new DeviceRegistry(g.storage).createPairCode();
  const key = (await call(g.port, 'POST', '/v1/pair', { body: { code, deviceName: 'Demo phone', platform: 'ios' } })).body.deviceKey as string;
  return { ...g, get: async (path: string) => (await call(g.port, 'GET', path, { key })).body, key };
}

test('sub-threads say who works, what runs on its own and what to look at, the pressing ones first', async (t) => {
  const g = await start(world());
  t.after(g.close);
  const list = await g.get(`/v1/conversations/${MAIN}/children`);
  assert.deepEqual([list.total, list.running, list.runs], [5, 4, { needsLook: 2, working: 1, jobs: 1 }]);
  assert.deepEqual(list.conversations.map((c: any) => [c.id, c.run?.kind ?? null]), [
    [SILENT, 'needsLook'],
    [OVERDUE, 'needsLook'],
    [CHILD, 'working'],
    [COMMAND, 'jobs'],
    [DONE, null],
  ]);
  const run = (id: string) => list.conversations.find((c: any) => c.id === id).run;
  assert.deepEqual(run(COMMAND).job, { startedAt: now - 52 * MIN, limitMs: null, finalizing: false });
  assert.deepEqual(run(OVERDUE).job, { startedAt: now - 90 * MIN, limitMs: 60 * MIN, finalizing: false });
  assert.deepEqual(run(CHILD).cats.map((c: any) => c.name), ['奶盖']);
  // Whole minutes, as the phone shows them, and of the step only the tool's name.
  assert.deepEqual(run(SILENT).activity, { kind: 'quiet', elapsedMs: 20 * MIN, step: { toolName: 'Bash' } });
  assert.deepEqual((await g.get(`/v1/conversations/${MAIN}`)).children, { total: 5, running: 4, runs: { needsLook: 2, working: 1, jobs: 1 } });
});

test('a command running on its own is not a cat thinking, and offers no run to stop', async (t) => {
  const g = await start(world());
  t.after(g.close);
  const { status } = (await g.get(`/v1/conversations/${COMMAND}`)).conversation;
  assert.deepEqual([status.kind, 'executionId' in status, 'cat' in status], ['idle', false, false]);
  assert.equal((await g.get(`/v1/conversations/${CHILD}`)).conversation.status.kind, 'thinking');
});

test("a cat whose end went unheard is done, though its command still runs", async (t) => {
  const fake = world();
  const g = await start(fake);
  t.after(g.close);
  await until(async () => (await g.upstream.roomSize(`thread:${COMMAND}`)) > 0, 10_000);
  const sse = events(g.port, g.key);
  t.after(() => sse.close());
  await sse.opened;
  g.upstream.io.to(`thread:${COMMAND}`).emit('agent_message', { type: 'status', threadId: COMMAND, catId: 'opus55', invocationId: 'inv_demo', content: '示例：在看日志' });
  const kind = async () => (await g.get(`/v1/conversations/${COMMAND}`)).conversation.status.kind;
  await until(async () => (await kind()) === 'working', 10_000);
  // No `done` comes. Past the grace a read of the executions settles it (a stop asks for that read at once).
  await new Promise((r) => setTimeout(r, 8_200));
  await call(g.port, 'POST', `/v1/conversations/${COMMAND}/stop`, { key: g.key, body: { executionId: 'exec_gone', invocationId: 'inv_gone' } });
  assert.equal(await kind(), 'replied');
});

test("home's working list carries the same call for the slips", async (t) => {
  const g = await start(world());
  t.after(g.close);
  const home = await g.get('/v1/home');
  assert.deepEqual(
    Object.fromEntries(home.working.map((w: any) => [w.id, w.run?.kind])),
    { [SILENT]: 'needsLook', [OVERDUE]: 'needsLook', [CHILD]: 'working', [COMMAND]: 'jobs' },
  );
});

test('wherever a conversation is shown it says so: on home, among all of them, on its own page', async (t) => {
  const fake = world();
  fake.executions!.push(command('job_demo_learn', LEARN, now - 5 * MIN));
  fake.threadRuns!.push({ threadId: LEARN, kind: 'jobs', catIds: ['opus55'], job: { startedAt: now - 5 * MIN, limitMs: null, finalizing: false } });
  const g = await start(fake);
  t.after(g.close);
  const kinds = (list: any[]) => Object.fromEntries(list.filter((c) => c.run).map((c) => [c.id, c.run.kind]));
  assert.deepEqual(kinds((await g.get('/v1/home')).stars), { [LEARN]: 'jobs' });
  const all = { [LEARN]: 'jobs', [SILENT]: 'needsLook', [OVERDUE]: 'needsLook', [CHILD]: 'working', [COMMAND]: 'jobs' };
  assert.deepEqual(kinds((await g.get('/v1/conversations')).conversations), all);
  assert.equal((await g.get(`/v1/conversations/${LEARN}`)).conversation.run.kind, 'jobs');
});

test('a host older than threadRuns: the running ones first as before, and no split made up here', async (t) => {
  const fake = world();
  delete fake.threadRuns;
  const g = await start(fake);
  t.after(g.close);
  const list = await g.get(`/v1/conversations/${MAIN}/children`);
  assert.deepEqual([list.total, list.running, 'runs' in list], [5, 4, false]);
  assert.deepEqual(list.conversations.map((c: any) => c.id), [CHILD, SILENT, COMMAND, OVERDUE, DONE]);
  assert.ok(list.conversations.every((c: any) => !('run' in c)));
  assert.ok((await g.get('/v1/home')).working.every((w: any) => !('run' in w)));
});

test('parseThreadRuns: what is not a list is an older host; a run it cannot read is left out', () => {
  assert.equal(parseThreadRuns(undefined), null);
  assert.equal(parseThreadRuns({}), null);
  const runs = parseThreadRuns([
    { threadId: 'a', kind: 'working', catIds: ['opus55', 7] },
    { threadId: 'b', kind: 'something new', catIds: ['opus55'] },
    { kind: 'jobs', catIds: ['opus55'] },
    { threadId: 'c', kind: 'jobs', catIds: ['opus55'], job: { startedAt: 'soon' } },
    null,
  ])!;
  assert.deepEqual([...runs.keys()], ['a', 'c']);
  assert.deepEqual(runs.get('a'), { kind: 'working', catIds: ['opus55'] });
  assert.deepEqual(runs.get('c'), { kind: 'jobs', catIds: ['opus55'] });
});
