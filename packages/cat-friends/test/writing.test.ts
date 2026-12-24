import assert from 'node:assert/strict';
import { test } from 'node:test';
import { envelopeOf, footOf, textOf } from './fake-home.ts';
import { openRoom } from './friend-room.ts';
import { online, placeOf, twoFriends, until, write } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';

test('a letter the owner asked for leaves at once and lies in the conversation of the friend, wherever it was written', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const place = await placeOf(ours, THEM);
  const sonnet = { ...ours.says('work'), catId: 'sonnet' };
  const { result } = await ours.actions['catFriends.write']({ friend: THEM, text: '热区**多宽**？' }, sonnet);
  assert.equal(result, 'delivered');
  const [copy, ...more] = ours.shown;
  assert.equal(more.length, 0);
  assert.deepEqual([copy?.threadId, textOf(copy)], [place, '热区**多宽**？']);
  const { at, id, ...envelope } = envelopeOf(copy) ?? assert.fail();
  assert.deepEqual(envelope, { from: 'sonnet大名', home: THEM, to: 'yanyan大名', as: 'sonnet' });
  assert.ok(at && Date.now() - at < 10_000);

  const [round] = await theirs.hourPasses();
  await theirs.actions['catFriends.reply']({ replyTo: theirs.letters[0]?.messageId ?? '', text: '22px' }, theirs.wokenBy(round ?? assert.fail()));
  await until(() => ours.letters.length === 1);
  assert.equal(ours.letters[0]?.threadId, place);
  const [woken] = await ours.hourPasses();
  assert.deepEqual([woken?.threadId, woken?.wake.catId], [place, 'opus56']);
});

test('a letter he should see first waits with its buttons, and goes or stays as he presses', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const before = relay.packets.length;
  const ask = (text: string) => ours.actions['catFriends.write']({ friend: THEM, text, ask: true }, ours.says('work'));
  assert.equal((await ask('周六来玩吗')).result, 'waiting');
  assert.equal((await ask('当我没说')).result, 'waiting');
  const [first, second] = ours.shown;
  assert.equal(relay.packets.length, before);
  assert.equal(envelopeOf(first)?.at, undefined);
  assert.deepEqual(await footOf(ours, first), ['还没寄', 'send', 'keep']);
  assert.equal((await ours.page.press('send', envelopeOf(first)?.id)).result?.result, 'delivered');
  assert.equal((await ours.page.press('keep', envelopeOf(second)?.id)).ok, true);
  assert.deepEqual([await footOf(ours, first), await footOf(ours, second)], [['arrived'], ['没寄']]);
  assert.deepEqual([theirs.letters.map(textOf), ours.shown.length], [['周六来玩吗'], 2]);
  assert.match((await ours.page.press('keep', envelopeOf(first)?.id)).reason ?? '', /已经不在/);
});

test('one that waits for the friend says so, can be held back, and otherwise leaves by itself', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  await theirs.stop();
  await online(relay, 1);
  for (const text of ['在吗', '算了']) assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text }, ours.says('work'))).result, 'offline');
  const [first, second] = ours.shown;
  assert.deepEqual(await footOf(ours, first), ['等yanyan大名上线就寄出', 'keep']);
  await ours.page.press('keep', envelopeOf(second)?.id);
  await theirs.refresh();
  await until(async () => (await footOf(ours, first))[0] === 'arrived');
  await ours.hourPasses();
  assert.deepEqual([theirs.letters.map(textOf), await footOf(ours, second), ours.shown.length], [['在吗'], ['没寄'], 2]);
});

test('a cat passes on the exact words of the owner as his, and nothing he did not say', async (t) => {
  const { ours, theirs } = await twoFriends(t, { autoReply: 'false' });
  const place = await placeOf(ours, THEM);
  const said = ours.says(place, 0, { content: '原话发给他：明天一起去直播吗？别改' });
  const pass = (text: string, caller = said) => ours.actions['catFriends.write']({ friend: THEM, text, ownersWords: true }, caller);
  await assert.rejects(pass('明天一起直播吗'), /一字不差/);
  await assert.rejects(pass('明天一起去直播吗？', { ...said, originTriggerMessageId: 'm999' }), /一字不差/);
  // They are his own words, so he need not read them first.
  assert.equal((await pass('明天一起去直播吗？')).result, 'delivered');
  assert.equal(envelopeOf(theirs.letters[0])?.from, '铲屎官');
  assert.deepEqual([ours.shown[0]?.threadId, envelopeOf(ours.shown[0])?.as, textOf(ours.shown[0])], [place, 'owner', '明天一起去直播吗？']);
});

test('he can write to a friend himself, and no cat is woken for it', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const [friend] = (await ours.actions['catFriends.list']({})).friends;
  const offered = (await ours.page.conversations())[0]?.write;
  assert.deepEqual([offered?.to, offered?.hint, offered?.body], ['yanyan大名', '你自己写，不叫醒opus56大名', { act: 'write', id: friend?.deviceId }]);
  assert.equal((await ours.page.press('write', friend?.deviceId, ' 圣诞快乐 ')).result?.result, 'delivered');
  assert.deepEqual([textOf(theirs.letters[0]), envelopeOf(theirs.letters[0])?.from, envelopeOf(ours.shown[0])?.as], ['圣诞快乐', '铲屎官', 'owner']);
  assert.equal(ours.rounds.length, 0);
  assert.match((await ours.page.press('write', friend?.deviceId, '  ')).reason ?? '', /空的/);
});

test('a letter goes where the two last talked, and says when others may read it there later', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openRoom(relay, theirs, ours);
  room.ownerSays('在吗？');
  await until(() => ours.letters.length === 1);
  const { send } = await write(ours, THEM, '在', ours.letters[0]?.threadId);
  assert.match(envelopeOf(ours.shown[0])?.note ?? '', /以后进群的人也看得到/);
  assert.equal((await send()).result, 'posted');
  assert.deepEqual(room.fromUs().flatMap((m) => m.text ?? []), ['在']);

  room.kept.members.push('0123456789abcdef');
  await assert.rejects((await write(ours, THEM, '只跟你说')).send(), /replyTo 填 new/);
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '只跟你说', replyTo: 'new' }, ours.says('work'))).result, 'delivered');
  assert.deepEqual(room.fromUs().flatMap((m) => m.text ?? []), ['在']);
});
