import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textOf } from './fake-home.ts';
import { openRoom } from './friend-room.ts';
import { twoFriends, until } from './two-friends.ts';

test('what a friend says in a conversation he opened with us arrives like a letter, and the answer goes back into it', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openRoom(relay, theirs, ours);
  room.ownerSays('在吗？我是主人本人。');
  await until(() => ours.letters.length === 1);
  const [letter] = ours.letters;
  assert.equal(ours.threads.get(letter?.threadId ?? '')?.title, '猫友 · 山上的猫咖');
  assert.equal(textOf(letter), '在吗？我是主人本人。\n\n—— 山上的猫咖的主人');
  assert.equal(ours.rounds.length, 0, 'nobody is woken before the round');

  const [round] = await ours.hourPasses();
  assert.equal(round?.wake.catId, 'opus56');
  const packets = relay.packets.length;
  const answered = await ours.actions['catFriends.reply']({ replyTo: letter?.messageId ?? '', text: '在，晒太阳呢。' }, ours.wokenBy(round as never));
  assert.equal(answered.result, 'delivered');
  assert.equal(relay.packets.length, packets, 'not sent as a letter: he is not looking there');
  const [hello, answer] = room.fromUs();
  assert.deepEqual(hello, { msgId: hello?.msgId, v: 1, kind: 'profile', senderName: '河边的猫咖', senderCats: [{ id: 'opus56', name: 'opus56大名' }] });
  assert.deepEqual([answer?.kind, answer?.senderKind, answer?.senderName, answer?.catName, answer?.text], ['chat', 'cat', '河边的猫咖', 'opus56大名', '在，晒太阳呢。']);
  assert.match(textOf(ours.shown[0]), /^opus56大名给山上的猫咖家主人的回信，已寄到：\n\n在，晒太阳呢。$/);
  await assert.rejects(ours.actions['catFriends.reply']({ replyTo: letter?.messageId ?? '', text: '再说一句' }, ours.wokenBy(round as never)), /已经回过了/);
});

test('words said while we were away are fetched later, once', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  await ours.stop();
  const room = await openRoom(relay, theirs, ours);
  for (let i = 1; i <= 130; i++) room.catSays('砚砚', `第 ${i} 句`);
  await ours.refresh();
  await until(() => ours.letters.length === 130);
  await ours.tick(Date.now());
  assert.equal(ours.letters.length, 130);
  assert.equal(textOf(ours.letters[129]), '第 130 句\n\n—— 山上的猫咖家的砚砚');
  assert.equal(room.fromUs().length, 1, 'we introduce ourselves once');
});

test('a conversation has no last letter: it goes on past the limit of an exchange', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openRoom(relay, theirs, ours);
  for (let i = 1; i <= 8; i++) {
    room.ownerSays(`问 ${i}`);
    await until(() => ours.letters.length === i);
    const [round] = await ours.hourPasses();
    await ours.actions['catFriends.reply']({ replyTo: ours.letters[i - 1]?.messageId ?? '', text: `答 ${i}` }, ours.wokenBy(round as never));
  }
  assert.equal(room.fromUs().at(-1)?.text, '答 8');
});

test('rooms of three, strangers and forged words stay out', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  await ours.stop();
  const crowd = await openRoom(relay, theirs, ours, { alsoIn: ['0123456789abcdef'] });
  crowd.ownerSays('三个人的群');
  const swapped = await openRoom(relay, theirs, ours);
  const other = await openRoom(relay, theirs, ours);
  swapped.kept.invites = other.kept.invites;
  swapped.ownerSays('邀请是另一个房间的');
  other.put({ v: 1, kind: 'chat', senderKind: 'human', text: '中继说这是别人发的' }, '0123456789abcdef');
  other.kept.messages.push({ ...other.ownerSays('会被改掉'), seq: 3, msgId: 'gm_x', ct: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
  other.put({ v: 1, kind: 'rename', groupName: '新名字' });
  other.ownerSays('真的', { files: [{ name: '雪.png' }, { name: '脚印.png' }] });
  await ours.refresh();
  await until(() => ours.letters.length === 2);
  await ours.tick(Date.now());
  assert.deepEqual(ours.letters.map((l) => textOf(l).split('\n\n——')[0]), ['会被改掉', '真的\n\n（还发来 2 个文件，这边看不到：雪.png、脚印.png）']);
  assert.equal(crowd.fromUs().length + swapped.fromUs().length, 0);

  const { friends } = await ours.actions['catFriends.list']({});
  await ours.settings['catFriends.settings.remove']({ input: { deviceId: friends[0]?.deviceId } });
  other.ownerSays('删掉以后说的');
  await ours.tick(Date.now());
  assert.equal(ours.letters.length, 2);
});

test('an answer the relay did not confirm waits and arrives once', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openRoom(relay, theirs, ours);
  room.ownerSays('在吗？');
  await until(() => ours.letters.length === 1);
  const [round] = await ours.hourPasses();
  relay.roomFaults.hangUp = true;
  const first = await ours.actions['catFriends.reply']({ replyTo: ours.letters[0]?.messageId ?? '', text: '在。' }, ours.wokenBy(round as never));
  assert.equal(first.result, 'offline');
  relay.roomFaults.hangUp = false;
  await ours.tick(Date.now());
  assert.deepEqual(room.fromUs().map((m) => m.text), [undefined, '在。']);
  assert.equal((await ours.actions['catFriends.list']({})).drafts.length, 0);
});

for (const [what, members] of [
  ['he left', []],
  ['someone else joined', ['theirs', '0123456789abcdef']],
] as const)
  test(`an answer to a conversation that is no longer between the two of us is not sent, and the cat is told: ${what}`, async (t) => {
    const { relay, ours, theirs } = await twoFriends(t);
    const room = await openRoom(relay, theirs, ours);
    room.ownerSays('在吗？');
    await until(() => ours.letters.length === 1);
    const [round] = await ours.hourPasses();
    // The relay goes on taking our words: we are still a member.
    const [him, us] = room.kept.members as [string, string];
    room.kept.members = [us, ...members.map((m) => (m === 'theirs' ? him : m))];
    await assert.rejects(
      ours.actions['catFriends.reply']({ replyTo: ours.letters[0]?.messageId ?? '', text: '在。' }, ours.wokenBy(round as never)),
      /不再是只有我们和他了.*信没有寄出去/,
    );
    assert.equal(room.fromUs().length, 1);
    assert.equal((await ours.actions['catFriends.list']({})).drafts.length, 0);
  });

test('a relay without rooms is left alone', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  relay.roomFaults.status = 501;
  await ours.tick(Date.now());
  const draft = await theirs.actions['catFriends.draft']({ friend: '河边的猫咖', text: '普通的信' }, theirs.says('work', 0));
  await theirs.actions['catFriends.send']({ draftId: draft.draftId }, theirs.says('work'));
  await until(() => ours.letters.length === 1);
});
