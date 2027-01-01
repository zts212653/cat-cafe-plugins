// Stickers and emojis stuck on a cat's message (protocol "Stickers on a cat's message"): the host's own, in and out.
// All ids, keys and pictures here are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mapMessage } from '../src/model/messages.ts';
import { reactionsOf } from '../src/model/reactions.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { call, events, until } from './https-client.ts';
import { boot, MAIN, msg, state } from './integration-world.ts';

const cats = () => ({ name: '宪宪', model: 'Opus 5.5' });
const heart = { key: '❤️', actorKind: 'owner', actorId: 'default-user', createdAt: 1_800_000_000_000, seenAt: null };
const facepalm = { key: 'emote:facepalm', actorKind: 'owner', actorId: 'default-user', createdAt: 1_800_000_000_500, seenAt: 1_800_000_001_000 };

test('a cat reply carries its stickers in the host order; the seen time and odd entries stay at home', () => {
  const reply = msg(MAIN, 'opus55', 1_800_000_000_000, { reactions: [heart, { key: '', actorKind: 'owner', actorId: 'x' }, facepalm, { key: '👀', actorKind: 'guest', actorId: 'x' }] });
  assert.deepEqual(mapMessage(reply as any, MAIN, cats)?.reactions, [
    { key: '❤️', actorKind: 'owner', actorId: 'default-user', createdAt: 1_800_000_000_000 },
    { key: 'emote:facepalm', actorKind: 'owner', actorId: 'default-user', createdAt: 1_800_000_000_500 },
  ]);
  assert.equal('reactions' in mapMessage(msg(MAIN, 'opus55', 1_800_000_000_000) as any, MAIN, cats)!, false, 'none: left out');
  assert.equal('reactions' in mapMessage(msg(MAIN, 'owner', 1_800_000_000_000, { reactions: [heart] }) as any, MAIN, cats)!, false, 'only cat replies');
  assert.deepEqual(reactionsOf('nope'), []);
  assert.deepEqual(reactionsOf([{ key: 'x'.repeat(101), actorKind: 'owner', actorId: 'a' }]), []);
});

test('a reply the host is still writing, read halfway, says so; the finished one does not', async () => {
  const writing = msg(MAIN, 'opus55', 1_800_000_000_000, { id: 'msg_demo_writing', content: '示例：写到一半', lifecycle: { status: 'processing' } });
  assert.equal(mapMessage(writing as any, MAIN, cats)?.unfinished, true);
  assert.equal(mapMessage({ ...writing, lifecycle: undefined, isDraft: true } as any, MAIN, cats)?.unfinished, true);
  assert.equal('unfinished' in mapMessage({ ...writing, lifecycle: { status: 'completed' } } as any, MAIN, cats)!, false);

  const s = state();
  s.messages.set(MAIN, [...(s.messages.get(MAIN) ?? []), writing]);
  const g = await paired(s);
  try {
    const page = await call(g.port, 'GET', `/v1/conversations/${MAIN}/messages`, { key: g.key });
    assert.equal(page.status, 200);
    const shown = (page.body.messages as any[]).find((m) => m.id === 'msg_demo_writing');
    assert.equal(shown?.unfinished, true, 'the page the phone opens halfway marks it');
  } finally {
    await g.close();
  }
});

async function paired(s = state()) {
  const g = await boot(s);
  const { code } = await new DeviceRegistry(g.storage).createPairCode();
  const key = (await call(g.port, 'POST', '/v1/pair', { body: { code, deviceName: 'Example Phone', platform: 'ios' } })).body.deviceKey as string;
  return { ...g, key };
}

test('POST …/reactions sticks or peels through the host toggle, always saying which, and answers the list', async () => {
  const s = state();
  const stuck: unknown[] = [];
  s.todoRoute = ({ method, path, body }) => {
    if (method !== 'POST') return undefined;
    if (path === '/api/messages/msg_demo_cat/reactions/toggle') {
      stuck.push(body);
      return { status: 200, body: { messageId: 'msg_demo_cat', threadId: MAIN, key: body.key, active: body.active, reactions: body.active ? [heart] : [] } };
    }
    if (path === '/api/messages/msg_demo_owner/reactions/toggle') return { status: 400, body: { error: 'Stickers can only be placed on a cat message' } };
    return undefined;
  };
  const g = await paired(s);
  try {
    const path = (conversation: string, message: string) => `/v1/conversations/${encodeURIComponent(conversation)}/messages/${encodeURIComponent(message)}/reactions`;
    const on = await call(g.port, 'POST', path(MAIN, 'msg_demo_cat'), { key: g.key, body: { key: '❤️', active: true } });
    assert.equal(on.status, 200);
    assert.deepEqual(on.body, { active: true, reactions: [{ key: '❤️', actorKind: 'owner', actorId: 'default-user', createdAt: 1_800_000_000_000 }] });
    const off = await call(g.port, 'POST', path(MAIN, 'msg_demo_cat'), { key: g.key, body: { key: '❤️', active: false } });
    assert.deepEqual(off.body, { active: false, reactions: [] });
    assert.deepEqual(stuck, [{ key: '❤️', active: true }, { key: '❤️', active: false }], 'the same route the desktop uses, with active');
    assert.ok(g.upstream.todoCalls.at(-1)!.origin, 'a state change carries the Hub origin');

    const refused = await call(g.port, 'POST', path(MAIN, 'msg_demo_owner'), { key: g.key, body: { key: '❤️', active: true } });
    assert.equal(refused.status, 400, 'the host says no: the phone hears it');

    const calls = g.upstream.todoCalls.length;
    for (const body of [{ active: true }, { key: '', active: true }, { key: 'a\nb', active: true }, { key: '❤️' }, { key: '❤️', active: 'yes' }, { key: 'x'.repeat(101), active: true }]) {
      assert.equal((await call(g.port, 'POST', path(MAIN, 'msg_demo_cat'), { key: g.key, body })).status, 400, JSON.stringify(body));
    }
    assert.equal((await call(g.port, 'POST', path('thread_demo_missing', 'msg_demo_cat'), { key: g.key, body: { key: '❤️', active: true } })).status, 404);
    assert.equal((await call(g.port, 'DELETE', path(MAIN, 'msg_demo_cat'), { key: g.key })).status, 405);
    assert.equal((await call(g.port, 'POST', path(MAIN, 'msg_demo_cat'), { body: { key: '❤️', active: true } })).status, 401);
    assert.equal(g.upstream.todoCalls.length, calls, 'refused requests never reach the host');
  } finally {
    await g.close();
  }
});

test('GET …/reactions reads the message\'s stickers from the host by id, for when the phone cannot tell which is newer', async () => {
  const s = state();
  const reply = msg(MAIN, 'opus55', 1_800_000_000_000, { id: 'msg_demo_stuck', reactions: [heart, facepalm] });
  const mine = msg(MAIN, 'owner', 1_800_000_000_100, { id: 'msg_demo_mine', reactions: [heart] });
  s.messages.set(MAIN, [...(s.messages.get(MAIN) ?? []), reply, mine]);
  const g = await paired(s);
  try {
    const path = (conversation: string, message: string) => `/v1/conversations/${encodeURIComponent(conversation)}/messages/${encodeURIComponent(message)}/reactions`;
    const read = await call(g.port, 'GET', path(MAIN, 'msg_demo_stuck'), { key: g.key });
    assert.equal(read.status, 200);
    assert.deepEqual(read.body.reactions.map((r: { key: string }) => r.key), ['❤️', 'emote:facepalm']);
    assert.equal('seenAt' in read.body.reactions[1], false);
    assert.deepEqual(g.upstream.messageReads.at(-1)?.messageIds, ['msg_demo_stuck'], 'read by id, not a page');
    assert.deepEqual((await call(g.port, 'GET', path(MAIN, 'msg_demo_mine'), { key: g.key })).body, { reactions: [] }, 'only cat replies carry stickers');
    assert.equal((await call(g.port, 'GET', path(MAIN, 'msg_demo_gone'), { key: g.key })).body.code, 'message_not_found');
    assert.equal((await call(g.port, 'GET', path('thread_demo_missing', 'msg_demo_stuck'), { key: g.key })).status, 404);
    assert.equal((await call(g.port, 'GET', path(MAIN, 'msg_demo_stuck'), {})).status, 401);
  } finally {
    await g.close();
  }
});

test('stuck or peeled on the desktop, the phone hears it as a reactions event, and the conversation does not move', async () => {
  const g = await paired();
  try {
    await until(async () => (await g.upstream.roomSize(`thread:${MAIN}`)) > 0);
    const sse = events(g.port, g.key);
    await sse.opened;
    g.upstream.io.to(`thread:${MAIN}`).emit('message_reactions_updated', { threadId: MAIN, messageId: 'msg_demo_cat', reactions: [facepalm] });
    const got = await sse.waitFor((e) => e.event === 'reactions');
    assert.deepEqual(got.data, {
      conversationId: MAIN,
      messageId: 'msg_demo_cat',
      reactions: [{ key: 'emote:facepalm', actorKind: 'owner', actorId: 'default-user', createdAt: 1_800_000_000_500 }],
    });
    g.upstream.io.to(`thread:${MAIN}`).emit('message_reactions_updated', { threadId: MAIN, messageId: 'msg_demo_cat', reactions: [] });
    const peeled = await sse.waitFor((e) => e.event === 'reactions' && e.data.reactions.length === 0);
    assert.equal(peeled.data.messageId, 'msg_demo_cat');
    sse.close();
  } finally {
    await g.close();
  }
});

test('a sticker stuck from the desktop is the picture the host serves for it, cached no longer than the host allows', async () => {
  const s = state();
  const picture = Buffer.from('made-up-sticker-picture');
  s.stickers = new Map([['xianxian-applied', picture]]);
  s.avatars = new Map([['/api/message-stickers/opus55-action', Buffer.from('an-older-host')]]);
  const g = await paired(s);
  try {
    const res = await call(g.port, 'GET', '/v1/stickers/xianxian-applied', { key: g.key });
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'private, no-store', "the host's no-store is passed on");
    assert.deepEqual(res.body, picture);
    const unsaid = await call(g.port, 'GET', '/v1/stickers/opus55-action', { key: g.key });
    assert.equal(unsaid.headers['cache-control'], 'private, no-cache', 'a host that says nothing: asked again each time');
    for (const path of ['/v1/stickers/opus56-orange', '/v1/stickers/..%2Fsecret', '/v1/stickers/Xianxian']) {
      const gone = await call(g.port, 'GET', path, { key: g.key });
      assert.equal(gone.body.code, 'sticker_not_found', path);
    }
    assert.equal((await call(g.port, 'GET', '/v1/stickers/xianxian-applied', {})).status, 401);
    assert.equal((await call(g.port, 'POST', '/v1/stickers/xianxian-applied', { key: g.key, body: {} })).status, 405);
  } finally {
    await g.close();
  }
});

test('the App list of reaction emojis is read from the host file, and anything but plain quoted lists is refused', async () => {
  const { tableFrom } = await import('../scripts/sync-message-reactions.mjs');
  const host = "export const MESSAGE_REACTION_QUICK_EMOJIS = ['❤️', '👍'] as const;\nexport const MESSAGE_REACTION_CAT_EMOJIS = ['😺'] as const;";
  assert.deepEqual(tableFrom(host), { source: 'cat-cafe packages/shared/src/types/message-reactions.ts', quick: ['❤️', '👍'], cats: ['😺'] });
  assert.throws(() => tableFrom(host.replace("'👍'", 'THUMB')), /not a plain quoted string/);
  assert.throws(() => tableFrom(host.replace('MESSAGE_REACTION_CAT_EMOJIS', 'OTHER')), /No exported const MESSAGE_REACTION_CAT_EMOJIS/);
  assert.throws(() => tableFrom(host.replace("'😺'", "'❤️'")), /in both lists/);
  // What the compiler reads: an old list left in a comment is not the list, and a trailing comma is still one list.
  const moved = `// export const MESSAGE_REACTION_QUICK_EMOJIS = ['👍', '❤️'] as const;\n${host.replace("'👍']", "'👍',]")}`;
  assert.deepEqual(tableFrom(moved).quick, ['❤️', '👍']);
  assert.deepEqual(tableFrom(`/* export const MESSAGE_REACTION_QUICK_EMOJIS = ['👀'] as const; */\n${host}`).quick, ['❤️', '👍']);
  assert.throws(() => tableFrom(host.replace("'❤️', '👍'", "'❤️',, '👍'")), /an empty slot at 1/);
  assert.throws(() => tableFrom(host.replace("'👍'", '`👍`')), /not a plain quoted string/);
});
