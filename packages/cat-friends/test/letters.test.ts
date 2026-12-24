import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { State } from '../src/state.ts';
import type { Home } from './fake-home.ts';
import { envelopeOf } from './fake-home.ts';
import { befriend, twoFriends, until, write } from './two-friends.ts';

const saved = async (home: Home) => (await home.actions['catFriends.list']({})).drafts;

test('saving another letter never drops an older one, even when they are long', async (t) => {
  const { ours } = await twoFriends(t);
  const first = await write(ours, '山上的猫咖', `第一封${'喵'.repeat(19_000)}`);
  for (let i = 0; i < 50; i++) await write(ours, '山上的猫咖', '喵'.repeat(19_000));
  const [oldest] = await saved(ours);
  assert.equal(oldest?.draftId, first.draft.draftId);
  assert.equal((await first.send()).result, 'delivered');
});

test('a full letter box refuses new letters out loud and keeps the old ones', async (t) => {
  const { ours } = await twoFriends(t);
  for (let i = 0; i < 200; i++) await write(ours, '山上的猫咖', `${i}`);
  await assert.rejects(write(ours, '山上的猫咖', '再来一封'), /满了/);
  const kept = await saved(ours);
  assert.deepEqual([kept.length, kept[0]?.text], [200, '0']);
  await ours.settings['catFriends.settings.discard']({ input: { draftId: kept[0]?.draftId } });
  await write(ours, '山上的猫咖', '再来一封');
});

test('removing a friend keeps unsent letters readable but never sendable', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const letter = await write(ours, '山上的猫咖', `没寄出去的话${'。'.repeat(200)}尾巴`);
  const deviceId = (await ours.actions['catFriends.list']({})).friends[0]?.deviceId;
  const before = await ours.settings['catFriends.settings.list']();
  assert.match(JSON.stringify(before), /1 封没寄出的信会留着/);
  await ours.settings['catFriends.settings.remove']({ input: { deviceId } });
  assert.equal((await saved(ours))[0]?.state, 'archived');
  const { draftId } = letter.draft;
  const full = (await ours.actions['catFriends.list']({ draftId })).drafts[0];
  assert.match(full?.text ?? '', /尾巴$/);
  await assert.rejects(letter.send(), /只能看/);
  await befriend(ours, theirs);
  await assert.rejects(letter.send(), /只能看/);
  assert.equal(theirs.letters.length, 0);
});

test('once a letter has left, losing the answer never offers to send it again', async (t) => {
  for (const interruption of ['our settings change', 'their home fails after placing it'] as const) {
    await t.test(interruption, async (t) => {
      const { ours, theirs } = await twoFriends(t);
      let release = () => {};
      theirs.faults.afterPlacing = async () => {
        if (interruption !== 'our settings change') throw new Error('disk full');
        await new Promise<void>((resolve) => (release = resolve));
      };
      const letter = await write(ours, '山上的猫咖', '只该有一封');
      const outcome = letter.send();
      if (interruption === 'our settings change') {
        await until(() => theirs.letters.length === 1);
        await ours.refresh();
      }
      assert.equal((await outcome).result, 'unknown');
      release();
      theirs.faults.afterPlacing = undefined;
      assert.equal((await saved(ours))[0]?.state, 'unknown');
      await assert.rejects(letter.send(), /可能已经送到/);
      assert.equal(theirs.letters.length, 1);
    });
  }
});

test('a letter that landed is acknowledged even when noting it down fails', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  theirs.faults.afterPlacing = async () => {
    theirs.faults.beforeStoring = () => {
      theirs.faults.beforeStoring = undefined;
      throw new Error('disk full');
    };
  };
  assert.equal((await (await write(ours, '山上的猫咖', '落地了')).send()).result, 'delivered');
  assert.equal(theirs.letters.length, 1);
  assert.equal((await saved(ours)).length, 0);
});

test('an answer goes to the question it was written for, whatever arrives in between', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const asks = async (text: string) => {
    const caller = ours.says('work', 0);
    await ours.actions['catFriends.write']({ friend: '山上的猫咖', text, replyTo: 'new' }, caller);
  };
  await asks('第一问');
  const [first] = theirs.letters;
  assert.ok(first);
  const answer = await write(theirs, '河边的猫咖', '答第一问', first.threadId, theirs.wokenBy(first));
  await asks('第二问');
  await answer.send();
  await theirs.actions['catFriends.write']({ friend: '河边的猫咖', text: '再答第一问', replyTo: first.messageId }, theirs.says(first.threadId));
  // Without a word about which, it goes on where the two last talked: that is the first one again by now.
  await (await write(theirs, '河边的猫咖', '接着说', first.threadId)).send();
  await until(() => ours.letters.length === 3);
  const { received } = (await ours.host.storage.get('cat-friends.state.v1'))?.value as State;
  assert.equal(new Set(received.map((r) => r.exchangeId)).size, 1);
  await assert.rejects(theirs.actions['catFriends.write']({ friend: '河边的猫咖', text: '没这封', replyTo: 'm999' }, theirs.says(first.threadId, 0)), /没有河边的猫咖家编号 m999/);
});

test('an answer is addressed to the cat that wrote, not to the default one', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const writer = { ...ours.says('work', 0), catId: 'sonnet' };
  await (await write(ours, '山上的猫咖', '我是另一只猫', 'work', writer)).send();
  const [letter] = theirs.letters;
  assert.ok(letter);
  assert.deepEqual([letter.sender.name, envelopeOf(letter)?.from], ['河边的猫咖的sonnet大名', 'sonnet大名']);
  await write(theirs, '河边的猫咖', '你好', letter.threadId, theirs.wokenBy(letter));
  await theirs.actions['catFriends.write']({ friend: '河边的猫咖', text: '新话题', replyTo: 'new' }, theirs.says('work', 0));
  assert.deepEqual(theirs.shown.map((l) => envelopeOf(l)?.to), ['sonnet大名', 'opus56大名']);
});

test("for a cat that is not on duty only the owner's own delivered message, in his own conversation, lets a letter out", async (t) => {
  const { relay, ours: home } = await twoFriends(t);
  const ours = { ...home, says: (...input: Parameters<Home['says']>) => ({ ...home.says(...input), catId: 'sonnet' }) };
  const letter = await write(ours, '山上的猫咖', '还不能发');
  const packets = relay.packets.length;
  await assert.rejects(letter.send(ours.says('work', 5, { deliveryStatus: 'queued' })), /铲屎官/);
  await assert.rejects(letter.send({ ...ours.says('work'), toolExecutionPolicy: { mode: 'limited' } }), /铲屎官/);
  await assert.rejects(letter.send({ ...ours.says('work'), source: { kind: 'adopted_hold' } }), /铲屎官/);
  ours.threads.set('work', { title: '别人的对话', createdBy: 'someone' });
  await assert.rejects(letter.send(), /铲屎官/);
  ours.threads.set('work', { title: '干活的对话', createdBy: 'owner' });
  // The owner takes the message back while the letter is being prepared.
  const recalled = ours.says('work');
  let checks = 0;
  const assertCurrent = async () => void (++checks > 1 && ours.messages.delete(recalled.originTriggerMessageId ?? ''));
  await assert.rejects(letter.send({ ...recalled, assertCurrent }), /铲屎官/);
  assert.equal(relay.packets.length, packets);
  assert.equal((await letter.send(ours.says('work', 5, { deliveryStatus: 'delivered' }))).result, 'delivered');
});
