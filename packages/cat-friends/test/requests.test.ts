import assert from 'node:assert/strict';
import { test } from 'node:test';
import { friendIdOf, openCard, readFriendId, signCard } from '../src/protocol/card.ts';
import { Identity } from '../src/protocol/keys.ts';
import type { Home } from './fake-home.ts';
import { footOf, textOf } from './fake-home.ts';
import { online, twoStrangers, until, write } from './two-friends.ts';

const listed = (home: Home) => home.actions['catFriends.list']({});
const names = async (home: Home) => (await listed(home)).friends.map((f) => f.name);
const settle = async (home: Home, from: string, accept: boolean) => home.actions['catFriends.answerRequest']({ from, accept }, home.says('work'));

test('a friend ID is found in whatever people paste, and an old code is not mistaken for one', () => {
  const id = '1a2b3c4d5e6f7890';
  for (const text of ['1A2B-3C4D-5E6F-7890', `我的猫咖号：1A2B-3C4D-5E6F-7890，快来加我`, `clowder-id:${id}`, '1a2b 3c4d 5e6f 7890'])
    assert.equal(readFriendId(text), id, text);
  for (const text of ['CAT-7259-HYS9', '2026-12-22 14:54', `${id}ff`, '你好']) assert.equal(readFriendId(text), null, text);
  assert.equal(friendIdOf(id), '1A2B-3C4D-5E6F-7890');
});

test('only the key behind an ID can answer for it, and only the question asked', () => {
  const [us, them, liar] = [Identity.generate(), Identity.generate(), Identity.generate()];
  const asked = { deviceId: them.deviceId, nonce: 'n1' };
  assert.deepEqual(openCard(us, signCard(them, us.deviceId, 'card_reply', 'n1'), 'card_reply', asked).fromPublicKey, them.publicKey);
  const forged = { ...signCard(liar, us.deviceId, 'card_reply', 'n1'), fromDeviceId: them.deviceId };
  assert.throws(() => openCard(us, forged, 'card_reply', asked), /invalid sender/);
  assert.throws(() => openCard(us, signCard(liar, us.deviceId, 'card_reply', 'n1'), 'card_reply', asked), /another question/);
  assert.throws(() => openCard(us, signCard(them, us.deviceId, 'card_reply', 'n2'), 'card_reply', asked), /another question/);
  assert.throws(() => openCard(us, { ...signCard(them, us.deviceId, 'card_reply', 'n1'), nonce: 'n2' }, 'card_reply', asked), /signature/);
});

test('asking by ID makes friends once the other owner agrees, and both owners hear about it', async (t) => {
  const { ours, theirs, idOf } = await twoStrangers(t);
  const asked = await ours.actions['catFriends.add']({ code: `加我呀 ${await idOf(theirs)}`, note: '我是河边那家' }, ours.says('work'));
  assert.ok('requested' in asked);
  assert.deepEqual([await names(ours), await names(theirs)], [[], []]);

  const [knock] = await theirs.hourPasses();
  assert.ok(knock);
  assert.equal(theirs.threads.get(knock.threadId)?.title, '河边的猫咖');
  assert.equal(textOf(theirs.letters[0]), '我是河边那家');
  assert.match(textOf(knock), /河边的猫咖.*我是河边那家/);
  assert.deepEqual(await theirs.hourPasses(), []);
  await assert.rejects(theirs.actions['catFriends.answerRequest']({ from: '河边的猫咖', accept: true }, theirs.wokenBy(knock)), /铲屎官/);
  await settle(theirs, '河边的猫咖', true);
  assert.deepEqual([await names(ours), await names(theirs)], [['山上的猫咖'], ['河边的猫咖']]);

  const [first, news, ...more] = await ours.hourPasses();
  assert.ok(news);
  assert.equal(more.length, 0);
  assert.match(textOf(first), /第一封信/);
  assert.deepEqual([news.threadId, news.wake.catId], ['work', 'opus56']);
  assert.match(textOf(news), /山上的猫咖同意了/);
  assert.deepEqual(await ours.hourPasses(), []);
  assert.equal((await (await write(ours, '山上的猫咖', '终于加上了')).send()).result, 'delivered');
});

test('a no, a change of mind, and two who ask each other', async (t) => {
  const { ours, theirs, idOf } = await twoStrangers(t);
  const [ourId, theirId] = [await idOf(ours), await idOf(theirs)];
  const ask = () => ours.actions['catFriends.add']({ code: theirId }, ours.says('work'));
  await ask();
  await settle(theirs, ourId, false);
  assert.match(textOf((await ours.hourPasses())[0]), /没有同意/);

  await ask();
  const waiting = (await ours.settings['catFriends.settings.list']()).data.rows.find((r) => r.key.startsWith('request:'));
  await ours.settings['catFriends.settings.withdraw']({ input: waiting?.actions?.[0]?.input });
  assert.deepEqual([(await listed(ours)).requests, (await listed(theirs)).requests], [[], []]);
  await assert.rejects(settle(theirs, ourId, true), /撤回/);

  await ask();
  assert.ok('added' in (await theirs.actions['catFriends.add']({ code: ourId }, theirs.says('work'))));
  assert.deepEqual([await names(ours), await names(theirs)], [['山上的猫咖'], ['河边的猫咖']]);
});

test('saying yes to someone who took it back meanwhile makes no friend on either side', async (t) => {
  const { relay, ours, theirs, idOf } = await twoStrangers(t);
  await ours.actions['catFriends.add']({ code: await idOf(theirs) }, ours.says('work'));
  // The withdrawal gets lost on the way.
  relay.mail.off = true;
  await theirs.stop();
  await online(relay, 1);
  const waiting = (await ours.settings['catFriends.settings.list']()).data.rows.find((r) => r.key.startsWith('request:'));
  await ours.settings['catFriends.settings.withdraw']({ input: waiting?.actions?.[0]?.input });
  await theirs.refresh();
  await online(relay, 2);
  await assert.rejects(settle(theirs, '河边的猫咖', true), /撤回/);
  assert.deepEqual([await names(ours), await names(theirs), (await listed(theirs)).requests], [[], [], []]);
});

test('a yes given while the asking home was away reaches it when it comes back', async (t) => {
  const { relay, ours, theirs, idOf } = await twoStrangers(t);
  await ours.actions['catFriends.add']({ code: await idOf(theirs) }, ours.says('work'));
  await ours.stop();
  await online(relay, 1);
  const row = (await theirs.settings['catFriends.settings.list']()).data.rows.find((r) => r.key.startsWith('request:'));
  await theirs.settings['catFriends.settings.accept']({ input: row?.actions?.[0]?.input });
  assert.deepEqual([await names(ours), await names(theirs)], [[], ['河边的猫咖']]);
  await ours.refresh();
  await until(async () => (await names(ours)).length === 1);
  assert.match(textOf((await ours.hourPasses())[1]), /同意了/);
});

test('a home that is away finds the request when it comes back, and its yes reaches us while we are away', async (t) => {
  const { relay, ours, theirs, idOf } = await twoStrangers(t);
  const theirId = await idOf(theirs);
  const comeBack = async (home: Home) => {
    await home.refresh();
    await online(relay, 1);
  };
  await theirs.stop();
  await online(relay, 1);
  // He takes his word back when all that is left to do is to leave it there.
  const recalled = ours.says('work');
  let checks = 0;
  const assertCurrent = async () => void (++checks > 6 && ours.messages.delete(recalled.originTriggerMessageId ?? ''));
  await assert.rejects(ours.actions['catFriends.add']({ code: theirId }, { ...recalled, assertCurrent }), /铲屎官/);
  assert.deepEqual([relay.mail.left, await ours.page.conversations()], [[], []]);
  const asked = await ours.actions['catFriends.add']({ code: theirId, note: '我是河边那家' }, ours.says('work'));
  assert.ok('requested' in asked && /留在中继上/.test(asked.next));
  assert.equal((await ours.page.conversations())[0]?.mark, '等对方同意');
  await ours.stop();
  await online(relay, 0);

  // Days later.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 24 * 60 * 60_000 });
  relay.mail.deaf = true;
  await comeBack(theirs);
  await until(() => theirs.letters.length === 1);
  assert.equal(textOf(theirs.letters[0]), '我是河边那家');
  // The relay still has it, and we do not take it for a second one.
  await theirs.tick(Date.now());
  assert.equal(theirs.letters.length, 1);
  assert.deepEqual(await footOf(theirs, theirs.letters[0]), [undefined, 'accept', 'reject']);
  relay.mail.deaf = false;
  await theirs.tick(Date.now());
  assert.deepEqual(relay.mail.left, []);

  await settle(theirs, '河边的猫咖', true);
  await theirs.stop();
  await online(relay, 0);
  await comeBack(ours);
  await until(async () => (await names(ours)).length === 1);
  assert.deepEqual([await names(ours), await names(theirs)], [['山上的猫咖'], ['河边的猫咖']]);
  await until(() => relay.mail.left.length === 0);
});

test('what lies at the relay: a request taken back is gone, two that cross make friends, and nobody can slip in a letter', async (t) => {
  const { relay, ours, theirs, idOf } = await twoStrangers(t);
  const [ourId, theirId] = [await idOf(ours), await idOf(theirs)];
  await theirs.stop();
  await online(relay, 1);
  await ours.page.press('add', '', theirId);
  await ours.page.press('withdraw', Object.values((await ours.page.conversations())[0]?.letters ?? {})[0]?.acts?.[0]?.body.id);
  assert.deepEqual(relay.mail.left.map((one) => one.kind), ['friend_cancel']);
  await theirs.refresh();
  await until(() => relay.mail.left.length === 0);
  assert.deepEqual([(await listed(theirs)).requests, theirs.letters], [[], []]);

  await theirs.stop();
  await online(relay, 1);
  await ours.page.press('add', '', theirId);
  await ours.stop();
  await online(relay, 0);
  relay.mail.left = relay.mail.left.map((one) => ({ ...one, payload: { ...one.payload, kind: 'message' } }));
  await theirs.refresh();
  await until(() => relay.mail.left.length === 0);
  assert.deepEqual([(await listed(theirs)).requests, theirs.letters], [[], []]);

  // Each asks while the other is away. Whoever comes back first finds it, and the yes goes on by itself.
  await theirs.page.press('add', '', ourId);
  await theirs.stop();
  await online(relay, 0);
  await ours.refresh();
  await until(() => relay.mail.left.some((one) => one.kind === 'friend_accept'));
  assert.deepEqual(await names(ours), ['山上的猫咖']);
  await ours.stop();
  await online(relay, 0);
  await theirs.refresh();
  await until(async () => (await names(theirs)).length === 1);
});

test('one who asks twice has one letter, and a new one when he says something else', async (t) => {
  const { ours, theirs, idOf } = await twoStrangers(t);
  const ask = async (note: string) => ours.actions['catFriends.add']({ code: await idOf(theirs), note }, ours.says('work'));
  for (const note of ['我是河边那家', '我是河边那家', '上次一起钓鱼的']) await ask(note);
  assert.deepEqual(theirs.letters.map(textOf), ['我是河边那家', '上次一起钓鱼的']);
  assert.deepEqual([await footOf(theirs, theirs.letters[0]), await footOf(theirs, theirs.letters[1])], [[undefined], [undefined, 'accept', 'reject']]);
});

test('with the door shut strangers learn nothing, and nobody stays on the relay for them', async (t) => {
  const { relay, ours, theirs, idOf } = await twoStrangers(t, {}, { openDoor: 'false' });
  const theirId = await idOf(theirs);
  await online(relay, 1);
  await assert.rejects(ours.actions['catFriends.add']({ code: theirId }, ours.says('work')), /没见过这个猫咖号/);
  await theirs.actions['catFriends.invite'](null, theirs.says('work'));
  await online(relay, 2);
  await assert.rejects(ours.actions['catFriends.add']({ code: theirId }, ours.says('work')), /没让查/);
  assert.deepEqual((await listed(theirs)).requests, []);
  // Going first opens the door for the one we asked.
  await theirs.actions['catFriends.add']({ code: await idOf(ours) }, theirs.says('work'));
  assert.ok('added' in (await ours.actions['catFriends.add']({ code: theirId }, ours.says('work'))));
});
