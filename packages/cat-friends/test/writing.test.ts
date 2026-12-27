import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AirGroup } from '../src/air/shapes.ts';
import { opening } from '../src/called.ts';
import { partsOf } from '../src/listen.ts';
import { envelopeOf, footOf, textOf } from './fake-home.ts';
import { asOther, openAir } from './friend-air.ts';
import { nextSecond, noAnswerTo, placeOf, sees, twoFriends, twoStrangers, until, write } from './two-friends.ts';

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

  await until(() => theirs.letters.length === 1);
  assert.deepEqual([theirs.letters[0]?.sender.name, envelopeOf(theirs.letters[0])?.from], [`${US}的sonnet大名`, 'sonnet大名']);
  const [round] = await theirs.hourPasses();
  await theirs.actions['catFriends.reply']({ replyTo: theirs.letters[0]?.messageId ?? '', text: '22px' }, theirs.wokenBy(round ?? assert.fail()));
  await until(() => ours.letters.length === 1);
  assert.deepEqual([ours.letters[0]?.threadId, envelopeOf(theirs.shown[0])?.to], [place, 'sonnet大名']);
  const [woken] = await ours.hourPasses();
  assert.deepEqual([woken?.threadId, woken?.wake.catId], [place, 'opus56']);
});

test('a letter he should see first waits with its buttons, and goes or stays as he presses', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const ask = (text: string) => ours.actions['catFriends.write']({ friend: THEM, text, ask: true }, ours.says('work'));
  assert.equal((await ask('周六来玩吗')).result, 'waiting');
  assert.equal((await ask('当我没说')).result, 'waiting');
  const [first, second] = ours.shown;
  assert.equal(envelopeOf(first)?.at, undefined);
  assert.deepEqual(await footOf(ours, first), ['还没寄', 'send', 'keep']);
  assert.equal((await ours.page.press('send', envelopeOf(first)?.id)).result?.result, 'delivered');
  assert.equal((await ours.page.press('keep', envelopeOf(second)?.id)).ok, true);
  assert.deepEqual([await footOf(ours, first), await footOf(ours, second)], [['arrived'], ['没寄']]);
  await until(() => theirs.letters.length > 0);
  await ours.hourPasses();
  assert.deepEqual([theirs.letters.map(textOf), ours.shown.length], [['周六来玩吗'], 2]);
  assert.match((await ours.page.press('keep', envelopeOf(first)?.id)).reason ?? '', /已经不在/);
});

test('one that waits for the friend says so, can be held back, and otherwise leaves by itself', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await theirs.stop();
  await sees(ours, false);
  for (const text of ['在吗', '算了']) assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text }, ours.says('work'))).result, 'offline');
  const [first, second] = ours.shown;
  assert.deepEqual(await footOf(ours, first), ['等山上的猫咖上线就寄出', 'keep']);
  await ours.page.press('keep', envelopeOf(second)?.id);
  await theirs.refresh();
  await until(async () => (await footOf(ours, first))[0] === 'arrived');
  await until(() => theirs.letters.length > 0);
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
  assert.equal((await pass('明天一起去直播吗？')).result, 'posted');
  await until(() => theirs.letters.length === 1);
  assert.equal(envelopeOf(theirs.letters[0])?.from, '铲屎官');
  assert.deepEqual([ours.shown[0]?.threadId, envelopeOf(ours.shown[0])?.as, textOf(ours.shown[0])], [place, 'owner', '明天一起去直播吗？']);
});

test('he writes to a friend himself, whether that one is there or not; it calls their cat, and none of ours', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const [friend] = (await ours.actions['catFriends.list']({})).friends;
  const offered = (await ours.page.conversations())[0]?.write;
  assert.deepEqual([offered?.to, offered?.hint, offered?.body, offered?.usual], [THEM, '你自己写，不叫醒opus56大名', { act: 'write', id: friend?.deviceId }, undefined]);
  await theirs.stop();
  await sees(ours, false);
  assert.equal((await ours.page.press('write', friend?.deviceId, ' 圣诞快乐 ')).result?.result, 'posted');
  assert.deepEqual([textOf(ours.shown[0]), envelopeOf(ours.shown[0])?.as, await footOf(ours, ours.shown[0])], ['圣诞快乐', 'owner', ['arrived']]);
  assert.match(envelopeOf(ours.shown[0])?.note ?? '', /以后进群的人也看得到/);
  await theirs.refresh();
  await until(() => theirs.letters.length === 1);
  assert.deepEqual([textOf(theirs.letters[0]), envelopeOf(theirs.letters[0])?.from], ['@yanyan大名 圣诞快乐', '铲屎官']);
  assert.equal(ours.rounds.length, 0);
  assert.match((await ours.page.press('write', friend?.deviceId, '  ')).reason ?? '', /空的/);

  // The answer goes back to where he asked, and so does what comes after it.
  const [round] = await theirs.hourPasses();
  assert.match(textOf(round), /两人小群.*新进群的人看得到/s);
  assert.equal((await theirs.actions['catFriends.reply']({ replyTo: theirs.letters[0]?.messageId ?? '', text: '同乐喵' }, theirs.wokenBy(round ?? assert.fail()))).result, 'posted');
  await until(() => ours.letters.length === 1);
  assert.deepEqual([textOf(ours.letters[0]), envelopeOf(ours.letters[0])?.from], ['同乐喵', 'yanyan大名']);
  const { send } = await write(ours, THEM, '晚安', ours.letters[0]?.threadId);
  assert.equal((await send()).result, 'posted');
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '只跟你说', replyTo: 'new' }, ours.says('work'))).result, 'delivered');
  await until(() => theirs.letters.length === 3);
  await ours.hourPasses();
  assert.equal(ours.shown.length, 3, 'what lies in the room is not laid here twice');
});

test('he picks which of their cats he calls, and otherwise it is the one they are known by', async (t) => {
  const { relay, ours } = await twoStrangers(t);
  const us = await ours.deviceId();
  // They have one of the same name as ours.
  const they = await openAir(t, relay, '橘座家', ['橘座', '砚砚', 'opus56大名']);
  await they.befriend(await asOther(ours));
  await until(async () => ((await ours.page.conversations())[0]?.write?.calls ?? []).length === 3);
  const { write: offered, faces, face } = (await ours.page.conversations())[0] ?? assert.fail();
  assert.deepEqual(offered?.calls, ['橘座', '砚砚', 'opus56大名'].map((name) => ({ name, home: '橘座家', handle: name, face: name })));
  assert.deepEqual([faces.橘座 === face, new Set(Object.values(faces)).size], [true, 3], 'they look different');

  await sees(ours, true);
  const says = async (text: string) => assert.equal((await ours.page.press('write', they.deviceId, text)).result?.result, 'posted');
  await says('都在吗');
  await until(async () => (await they.air.get<{ groups: AirGroup[] }>('/groups')).groups.length === 1);
  const room = (await they.air.get<{ groups: AirGroup[] }>('/groups')).groups[0]?.id ?? '';
  await until(async () => (await they.heardFrom(room, us)).length === 1);
  // From here on that program notes under each message that it would have woken someone for it.
  await they.air.patch(`/groups/${room}`, { wakePolicy: 'confirm' });
  const calling = [
    ['@砚砚 圣诞快乐', '砚砚', '@砚砚 圣诞快乐'],
    ['@砚砚你好', '砚砚', '@砚砚 你好'],
    ['圣诞快乐@砚砚，早', '砚砚', '圣诞快乐 @砚砚，早'],
    ['帮我问问 @橘座 和 @砚砚', '橘座', '帮我问问 @橘座 和 @砚砚'],
    ['@opus56大名 你也叫这个', 'opus56大名', '@橘座家/opus56大名 你也叫这个'],
    ['@opus56大名，早', 'opus56大名', '@橘座家/opus56大名，早'],
    ['你也叫 @opus56大名 吗', 'opus56大名', '@橘座家/opus56大名 你也叫 @opus56大名 吗'],
    // These call nobody there.
    ['@砚砚·丰 是谁', '橘座', '@橘座 @砚砚·丰 是谁'],
    ['@橘座家/新来的 在吗', '橘座', '@橘座 @橘座家/新来的 在吗'],
    ['@橘座é 是谁', '橘座', '@橘座 @橘座é 是谁'],
    ['写给 a@砚砚.com', '橘座', '@橘座 写给 a@砚砚.com'],
    ['代码是 `@砚砚你好`', '橘座', '@橘座 代码是 `@砚砚你好`'],
  ] as const;
  for (const [text] of calling) await says(text);
  const heard = async () => (await they.read('group', room)).filter((m) => /^收到群内 @ 唤醒请求/.test(m.content) || partsOf(m.eventMeta?.title).dev === us).map((m) => (m.eventMeta ? m.content : 'wakes'));
  await until(async () => (await heard()).filter((line) => line !== 'wakes').length === calling.length + 1);
  await nextSecond();
  assert.deepEqual((await heard()).slice(-2 * calling.length), calling.flatMap(([, , said]) => [said, 'wakes']));
  assert.deepEqual(ours.shown.slice(1).map((m) => envelopeOf(m)?.to), calling.map(([, to]) => to));
});

test('with the relay away what he writes waits, and leaves by itself when it is back', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  await relay.stop();
  await until(async () => (await ours.actions['catFriends.list']({})).problem !== null);
  const { deviceId } = (await ours.actions['catFriends.list']({})).friends[0] ?? assert.fail();
  assert.equal((await ours.page.press('write', deviceId, '断网了')).result?.result, 'offline');
  assert.equal((await footOf(ours, ours.shown[0]))[1], 'keep');
  await relay.start();
  await until(async () => (await footOf(ours, ours.shown[0]))[0] === 'arrived');
  await until(() => theirs.letters.length === 1);
  assert.deepEqual([textOf(theirs.letters[0]), ours.shown.length], ['@yanyan大名 断网了', 1]);
});

test('what went into the room without an answer is found there, and otherwise stays unknown and is not said twice', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { deviceId } = (await ours.actions['catFriends.list']({})).friends[0] ?? assert.fail();
  await ours.page.press('write', deviceId, '开个头');
  let again = noAnswerTo(t, '/messages', true);
  assert.equal((await ours.page.press('write', deviceId, '听见了吗')).result?.result, 'unknown');
  again();
  await until(async () => (await footOf(ours, ours.shown[1]))[0] === 'arrived');
  again = noAnswerTo(t, '/messages', false);
  assert.equal((await ours.page.press('write', deviceId, '丢了')).result?.result, 'unknown');
  again();
  await ours.hourPasses();
  assert.deepEqual(await footOf(ours, ours.shown[2]), ['没等到对方确认，可能已经到了']);
  await until(() => theirs.letters.length === 2);
  assert.deepEqual(theirs.letters.map(textOf), ['@yanyan大名 开个头', '@yanyan大名 听见了吗']);
  // Something else that ends in the same words is not that letter, wherever that one was meant to go.
  again = noAnswerTo(t, '/friends/send', false);
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '好的', replyTo: 'new' }, ours.says('work'))).result, 'unknown');
  again();
  await ours.page.press('write', deviceId, '别丢了');
  await ours.page.press('write', deviceId, '今天挺 好的');
  await until(() => theirs.letters.length === 4);
  await ours.hourPasses();
  assert.deepEqual((await ours.actions['catFriends.list']({})).drafts.map((d) => [d.text, d.state]), [['丢了', 'unknown'], ['好的', 'unknown']]);
});

test('an answer goes into the room only after the relay has said who is in it now', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { deviceId } = (await ours.actions['catFriends.list']({})).friends[0] ?? assert.fail();
  await ours.page.press('write', deviceId, '就我们俩吗');
  await until(() => theirs.letters.length === 1);
  const [round] = await theirs.hourPasses();
  const again = noAnswerTo(t, '/topic', false);
  const answer = await theirs.actions['catFriends.reply']({ replyTo: theirs.letters[0]?.messageId ?? '', text: '就我们俩' }, theirs.wokenBy(round ?? assert.fail()));
  assert.equal(answer.result, 'offline');
  again();
  await theirs.hourPasses();
  await until(() => ours.letters.length === 1);
});

test('a letter that opens with what it answers calls his cat above that', () => {
  const cat = { cat: { deviceId: 'a', ownerName: '山上的猫咖', catName: '年糕' }, handle: '年糕' };
  assert.deepEqual(['好', '> 来玩\n\n好', '@年糕 好'].map((text) => opening(text, cat)), ['@年糕 好', '@年糕\n\n> 来玩\n\n好', '@年糕 好']);
});
