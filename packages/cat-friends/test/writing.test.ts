import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Home, textOf } from './fake-home.ts';
import { openRoom } from './friend-room.ts';
import { online, twoFriends, until, write } from './two-friends.ts';

const friendOf = async (home: Home) => (await home.page.view()).friends[0] ?? assert.fail('no friend');
const openOf = async (home: Home) => (await home.page.view({ friend: (await friendOf(home)).deviceId })).open ?? assert.fail('no letters');

test('what the owner writes on the page leaves at once as his own words, and our cats can read it', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { deviceId } = await friendOf(ours);
  const done = await ours.page.press('write', deviceId, '  明天一起去直播吗？ ');
  assert.equal(done.result?.result, 'delivered');
  await until(() => theirs.letters.length === 1);
  assert.equal(theirs.letters[0]?.sender.name, '河边的猫咖的铲屎官');
  assert.deepEqual((await openOf(ours)).letters.map(({ mine, from, catId, text }) => [mine, from, catId, text]), [[true, '', undefined, '明天一起去直播吗？']]);
  assert.deepEqual((await openOf(theirs)).letters.map((l) => [l.mine, l.from]), [[false, '']]);
  assert.equal(textOf(ours.shown[0]), '铲屎官给山上的猫咖家的信，已寄到：\n\n明天一起去直播吗？');
  assert.equal(ours.threads.get(ours.shown[0]?.threadId ?? '')?.title, '猫猫好友');
  assert.equal(ours.rounds.length, 0, 'his own words wake no cat of ours');

  // The answer comes back to that conversation, for the cat on duty.
  const [round] = await theirs.hourPasses();
  await theirs.actions['catFriends.reply']({ replyTo: theirs.letters[0]?.messageId ?? '', text: '去！' }, theirs.wokenBy(round ?? assert.fail()));
  await until(() => ours.letters.length === 1);
  assert.equal(ours.letters[0]?.threadId, ours.shown[0]?.threadId);
});

test('to a friend who is away his words wait, and leave by themselves', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const { deviceId } = await friendOf(ours);
  await theirs.stop();
  await online(relay, 1);
  assert.equal((await ours.page.press('write', deviceId, '睡了？')).result?.result, 'offline');
  assert.deepEqual((await openOf(ours)).unsent.map((l) => [l.state, l.from, l.text]), [['queued', '', '睡了？']]);
});

test('his words go where the two last talked, and once somebody else is there, to the friend alone', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const { deviceId } = await friendOf(ours);
  const room = await openRoom(relay, theirs, ours);
  room.ownerSays('在吗？');
  await until(() => ours.letters.length === 1);
  assert.equal((await ours.page.press('write', deviceId, '在')).result?.result, 'posted');
  assert.deepEqual(room.fromUs().filter((m) => m.kind === 'chat').map((m) => [m.senderKind, m.senderName, m.catName, m.text]), [['human', '河边的猫咖', undefined, '在']]);

  room.kept.members.push('0123456789abcdef');
  assert.equal((await ours.page.press('write', deviceId, '只跟你说')).result?.result, 'delivered');
  assert.deepEqual(room.fromUs().flatMap((m) => m.text ?? []), ['在']);
  assert.match(textOf(theirs.letters.at(-1)), /^只跟你说/);
  assert.deepEqual((await openOf(ours)).unsent, []);
});

test('words that could not leave are not kept a second time: he still has them in front of him', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const { deviceId } = await friendOf(ours);
  (await openRoom(relay, theirs, ours)).ownerSays('在吗？');
  await until(() => ours.letters.length === 1);
  relay.roomFaults.status = 503;
  const { ok, why } = await ours.page.press('write', deviceId, '在');
  assert.deepEqual([ok, why, (await openOf(ours)).unsent], [false, 'no-relay', []]);
});

test('once a third one is in the newest room, his words do not go into an older one', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const { deviceId } = await friendOf(ours);
  const older = await openRoom(relay, theirs, ours);
  older.ownerSays('在吗？');
  await until(() => ours.letters.length === 1);
  const joined = async () => {
    const room = await openRoom(relay, theirs, ours);
    const before = ours.letters.length;
    room.ownerSays('换到这里说');
    await until(() => ours.letters.length === before + 1);
    room.kept.members.push('0123456789abcdef');
    return room;
  };
  const rooms = [older, await joined()];
  assert.equal((await ours.page.press('write', deviceId, '只跟你说')).result?.result, 'delivered');

  assert.deepEqual(rooms.flatMap((room) => room.fromUs().flatMap((m) => m.text ?? [])), []);
  await until(() => theirs.letters.length === 1);
  assert.deepEqual((await openOf(ours)).unsent, []);
});
