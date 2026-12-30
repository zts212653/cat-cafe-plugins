// The way back up from a sub-thread: the phone opens conversations from home, the mailbox, search and links, where the
// system's back button does not lead to the conversation that opened them. Made-up data (public repository).
import assert from 'node:assert/strict';
import test from 'node:test';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { call } from './https-client.ts';
import { boot, CHILD, MAIN, MIN, now, state } from './integration-world.ts';

const GRANDCHILD = 'thread_demo_grandchild';
const ORPHAN = 'thread_demo_orphan';
const UNDER_SYSTEM = 'thread_demo_under_system';

test('a conversation names the one it was opened from: one level up, and only while that one is listed', async (t) => {
  const fake = state();
  const kid = (id: string, parentThreadId: string) => ({ id, title: `示例：${id}`, parentThreadId, lastActiveAt: now - 9 * MIN, createdAt: now - 300 * MIN, participants: ['opus55'] });
  fake.threads.push(kid(GRANDCHILD, CHILD), kid(ORPHAN, 'thread_demo_deleted'), kid(UNDER_SYSTEM, 'thread_demo_system'));
  const g = await boot(fake);
  t.after(g.close);
  const { code } = await new DeviceRegistry(g.storage).createPairCode();
  const key = (await call(g.port, 'POST', '/v1/pair', { body: { code, deviceName: 'Demo phone', platform: 'ios' } })).body.deviceKey as string;
  const parentOf = async (id: string) => (await call(g.port, 'GET', `/v1/conversations/${id}`, { key })).body.parent;

  assert.deepEqual(await parentOf(CHILD), { id: MAIN, title: '「总」「指挥」家里的大事' });
  assert.deepEqual(await parentOf(GRANDCHILD), { id: CHILD, title: '示例：手机 App 第一版' });
  assert.equal(await parentOf(MAIN), null, 'the top has nothing above it');
  assert.equal(await parentOf(ORPHAN), null, 'a deleted parent is not offered');
  assert.equal(await parentOf(UNDER_SYSTEM), null, 'nor one the phone does not list');
});

test('the family of a conversation: the one above, those beside it, and which one opened each below', async (t) => {
  const fake = state();
  const kid = (id: string, parentThreadId: string, minutes: number) => ({ id, title: `示例：${id}`, parentThreadId, lastActiveAt: now - minutes * MIN, createdAt: now - 300 * MIN, participants: ['opus55'] });
  fake.threads.push(kid(GRANDCHILD, CHILD, 9), ...Array.from({ length: 15 }, (_, i) => kid(`thread_demo_beside_${i}`, MAIN, 20 + i)));
  const g = await boot(fake);
  t.after(g.close);
  const { code } = await new DeviceRegistry(g.storage).createPairCode();
  const key = (await call(g.port, 'POST', '/v1/pair', { body: { code, deviceName: 'Demo phone', platform: 'ios' } })).body.deviceKey as string;
  const family = async (id: string) => (await call(g.port, 'GET', `/v1/conversations/${id}/children`, { key })).body;
  type Row = { id: string; parentId?: string | null };

  const middle = await family(CHILD);
  assert.equal(middle.parent.id, MAIN);
  assert.equal(middle.parent.title, '「总」「指挥」家里的大事');
  assert.deepEqual(middle.conversations.map((c: Row) => [c.id, c.parentId]), [[GRANDCHILD, CHILD]]);
  assert.equal(middle.siblings.length, 12, 'no more than the map has dots for');
  assert.ok(!middle.siblings.some((c: Row) => c.id === CHILD || c.id === GRANDCHILD), 'beside it, not itself nor what is below');

  const top = await family(MAIN);
  assert.equal(top.parent, null);
  assert.deepEqual(top.siblings, []);
  assert.equal(top.conversations.find((c: Row) => c.id === GRANDCHILD).parentId, CHILD);
  assert.equal(top.conversations.find((c: Row) => c.id === CHILD).parentId, MAIN);
});
