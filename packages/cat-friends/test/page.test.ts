import assert from 'node:assert/strict';
import { test } from 'node:test';
import { envelopeOf, footOf, type Home, textOf } from './fake-home.ts';
import { befriend, placeOf, STATE, twoFriends, twoStrangers, until, write } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';
const friendOf = async (home: Home) => (await home.actions['catFriends.list']({})).friends[0] ?? assert.fail('no friend');
const only = async (home: Home) => {
  const [one, ...more] = await home.page.conversations();
  assert.equal(more.length, 0);
  return one ?? assert.fail('no conversation');
};

test('every friend has a conversation from the start, dressed with a face, his cat and whether he is there', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const one = await only(ours);
  assert.equal(ours.threads.get(one.threadId)?.title, THEM);
  assert.deepEqual([one.by, one.online, one.mark], ['yanyan大名', true, undefined]);
  assert.match(one.face, /^data:image\/webp;base64,/);
  await (await write(theirs, US, '在吗')).send();
  await until(() => ours.letters.length === 1);
  assert.equal(ours.letters[0]?.threadId, one.threadId);

  // One he deleted stays away until a letter needs a place.
  ours.threads.delete(one.threadId);
  await ours.tick(Date.now());
  assert.deepEqual(await ours.page.conversations(), []);
  await (await write(theirs, US, '人呢')).send();
  await until(() => ours.letters.length === 2);
  assert.equal((await only(ours)).threadId, ours.letters[1]?.threadId);

  await ours.page.press('remove', (await friendOf(ours)).deviceId);
  assert.deepEqual(await ours.page.conversations(), []);
  assert.match(await ours.page.html('friend', 'zh-CN', 'nobody'), /"page":"gone"/);
  // Whoever comes back finds what was said before.
  await befriend(ours, theirs);
  assert.equal((await only(ours)).threadId, ours.letters[1]?.threadId);
});

test('no two friends start out with the same face, and a new one changes nobody', async (t) => {
  const { ours } = await twoFriends(t);
  const before = await only(ours);
  const state = (await ours.host.storage.get(STATE))?.value as { friends: object[]; threads: Record<string, string> };
  const more = Array.from({ length: 8 }, (_, i) => ({ ...state.friends[0], deviceId: `${i}`.repeat(16), addedAt: Date.now() + i }));
  await ours.host.storage.set(STATE, { ...state, friends: [...state.friends, ...more] });
  await ours.tick(Date.now());
  const all = await ours.page.conversations();
  assert.equal(new Set(all.map((c) => c.face)).size, 9);
  assert.equal(all.find((c) => c.threadId === before.threadId)?.face, before.face);
});

test('the windows come in the language of the shell and know what they are about', async (t) => {
  const { ours, idOf } = await twoFriends(t);
  const add = await ours.page.html('add', 'en');
  assert.match(add, /<html lang="en">/);
  assert.ok(add.includes(`"friendId":"${await idOf(ours)}"`));
  const { deviceId, friendId } = await friendOf(ours);
  await ours.page.press('note', deviceId, '</script><b>');
  const card = await ours.page.html('friend', 'zh-CN', deviceId);
  assert.ok(card.includes(friendId) && card.includes('\\u003c/script>\\u003cb>') && !card.includes('</script><b>'));
  assert.equal((await only(ours)).card, `page/friend?id=${deviceId}`);
  const [one] = await ours.page.conversations('en');
  assert.deepEqual(Object.keys(one?.letters ?? {}), []);
});

test('a request is the first letter: it lies where all the others will, with the answer under it', async (t) => {
  const { ours, theirs, idOf } = await twoStrangers(t);
  assert.equal((await ours.page.press('add', '', '随便写点什么')).why, 'no-code');
  assert.equal((await ours.page.press('add', '', await idOf(ours))).why, 'own-code');
  const { result } = await ours.page.press('add', '', `我的猫咖号 ${await idOf(theirs)}，来玩`);
  const waiting = await only(ours);
  assert.deepEqual([result?.threadId, waiting.mark, waiting.quiet], [waiting.threadId, '等对方同意', true]);
  assert.deepEqual(await footOf(ours, ours.shown[0]), ['等对方同意', 'withdraw']);

  const knock = await only(theirs);
  assert.deepEqual([theirs.threads.get(knock.threadId)?.title, knock.mark, knock.quiet, knock.online], [US, '想加你', undefined, undefined]);
  const [letter] = theirs.letters;
  assert.deepEqual([textOf(letter), envelopeOf(letter)?.from], ['想和你做朋友。', 'opus56大名']);
  assert.deepEqual(await footOf(theirs, letter), [undefined, 'accept', 'reject']);
  const deviceId = Object.values(knock.letters)[0]?.acts?.[0]?.body.id;
  assert.equal((await theirs.page.press('accept', deviceId)).ok, true);

  await until(async () => (await only(ours)).online === true);
  for (const [home, place] of [[ours, waiting], [theirs, knock]] as const) {
    const now = await only(home);
    assert.deepEqual([now.threadId, now.mark, now.face], [place.threadId, undefined, place.face]);
  }
  assert.deepEqual([await footOf(ours, ours.shown[0]), await footOf(theirs, letter)], [['你们是好友了'], ['你们是好友了']]);
  // The cat on duty writes first and asks for a picture. Nobody else is woken: he sees the rest himself.
  const [first, ...more] = await ours.hourPasses();
  assert.equal(more.length, 0);
  assert.equal(first?.threadId, waiting.threadId);
  assert.match(textOf(first), /第一封信.*照片/);
  assert.deepEqual(first?.meta, { aside: 'opus56大名来写第一封信' });
  assert.deepEqual(await ours.hourPasses(), []);
});

test('he can say no, and change his mind', async (t) => {
  const { ours, theirs, idOf } = await twoStrangers(t);
  await ours.page.press('add', '', await idOf(theirs));
  const deviceId = Object.values((await only(theirs)).letters)[0]?.acts?.[0]?.body.id;
  await theirs.page.press('reject', deviceId);
  assert.deepEqual([(await only(theirs)).mark, (await only(ours)).mark], ['已拒绝', '对方没有同意']);
  assert.deepEqual(await footOf(theirs, theirs.letters[0]), ['已拒绝', 'again']);
  assert.deepEqual([await theirs.hourPasses(), await ours.hourPasses()], [[], []]);
  // Now it is he who asks.
  assert.equal((await theirs.page.press('again', deviceId)).ok, true);
  assert.deepEqual([(await only(theirs)).mark, (await only(ours)).mark], ['等对方同意', '想加你']);
  assert.equal((await only(ours)).threadId, ours.shown[0]?.threadId);
});

test('strangers do not fill his sidebar: a few get a conversation, the others wait until he has answered', async (t) => {
  const { theirs, idOf, ours } = await twoStrangers(t);
  await ours.page.press('add', '', await idOf(theirs));
  const state = (await theirs.host.storage.get(STATE))?.value as { requests: object[] };
  const crowd = Array.from({ length: 9 }, (_, i) => ({ ...state.requests[0], deviceId: `${i}`.repeat(16), at: Date.now() + i, shown: false }));
  await theirs.host.storage.set(STATE, { ...state, requests: [...state.requests, ...crowd] });
  await theirs.tick(Date.now());
  assert.equal((await theirs.page.conversations()).length, 5);
  await theirs.page.press('reject', '0'.repeat(16));
  await theirs.tick(Date.now());
  assert.equal((await theirs.page.conversations()).filter((c) => c.mark === '想加你').length, 5);
});

test('under the last letter it says when the cat on duty comes, and he can call him now', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await ours.hourPasses();
  for (const text of ['在吗', '人呢']) await (await write(theirs, US, text)).send();
  await until(() => ours.letters.length === 2);
  const [first, second] = ours.letters;
  assert.deepEqual([await footOf(ours, first), await footOf(ours, second)], [[undefined], ['opus56大名这就来收信', 'visit']]);
  await ours.page.press('visit', (await friendOf(ours)).deviceId);
  const [round] = ours.rounds;
  assert.deepEqual([ours.rounds.length, round?.threadId, round?.meta], [1, second?.threadId, { aside: 'opus56大名来收信' }]);
  assert.deepEqual(await footOf(ours, second), [undefined]);
  assert.deepEqual(await ours.hourPasses(), []);
});

test("the owner's note about a friend reaches our cats and nobody else", async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { deviceId } = await friendOf(ours);
  await ours.page.press('note', deviceId, ' 他是老同学，\n只聊公开的事 ');
  assert.equal((await friendOf(ours)).ownersNote, '他是老同学， 只聊公开的事');
  await (await write(theirs, US, '在吗')).send();
  await until(() => ours.letters.length === 1);
  const [round] = await ours.hourPasses();
  assert.match(textOf(round), /只给家里的猫看.*只聊公开的事/);
  // Meeting again keeps it.
  await befriend(ours, theirs);
  assert.equal((await friendOf(ours)).ownersNote, '他是老同学， 只聊公开的事');
  assert.doesNotMatch(JSON.stringify([theirs.letters, await theirs.page.conversations()]), /老同学/);
  assert.equal(await placeOf(ours, THEM), ours.letters[0]?.threadId);
});
