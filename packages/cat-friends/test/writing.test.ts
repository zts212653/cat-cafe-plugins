import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Air } from '../src/air/program.ts';
import type { AirGroup, AirMessage, AirTopic } from '../src/air/shapes.ts';
import { callsOwner, opening, spaced } from '../src/called.ts';
import type { State } from '../src/state.ts';
import { envelopeOf, footOf, textOf } from './fake-home.ts';
import { asOther, openAir } from './friend-air.ts';
import { noAnswerTo, placeOf, sees, STATE, twoFriends, twoStrangers, until, write } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';

test('a letter the owner asked for leaves at once and lies in the conversation of the friend, wherever it was written', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const place = await placeOf(ours, THEM);
  const sonnet = { ...ours.says('work'), catId: 'sonnet' };
  const { result, note = '' } = await ours.actions['catFriends.write']({ friend: THEM, text: '热区**多宽**？' }, sonnet);
  assert.equal(result, 'delivered');
  // Who writes is not who is woken by the answer, and would wait for it.
  assert.match(note, /对方一回，opus56大名就把信带到这里，说一两句大意/);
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
  await until(() => ours.rounds.length === 1);
  const [woken] = ours.rounds;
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
  await until(async () => ((await ours.page.conversations())[0]?.write?.calls ?? []).length === 4);
  const { write: offered, faces, face } = (await ours.page.conversations())[0] ?? assert.fail();
  assert.deepEqual(offered?.calls, [
    ...['橘座', '砚砚', 'opus56大名'].map((name) => ({ name, home: '橘座家', handle: name, face: name })),
    { name: '橘座家', home: '铲屎官', handle: '橘座家', face: '铲屎官' },
  ]);
  assert.equal(faces.铲屎官, undefined, 'an owner without a photo does not get a cat face');
  assert.deepEqual([faces.橘座 === face, new Set(Object.values(faces)).size], [true, 3], 'they look different');
  const enOffered = (await ours.page.conversations('en'))[0]?.write;
  assert.deepEqual(enOffered?.calls?.at(-1), { name: '橘座家', home: 'Owner', handle: '橘座家', face: 'Owner' });

  await sees(ours, true);
  const says = async (text: string) => assert.equal((await ours.page.press('write', they.deviceId, text)).result?.result, 'posted');
  await says('都在吗');
  await until(async () => (await they.air.get<{ groups: AirGroup[] }>('/groups')).groups.length === 1);
  const room = (await they.air.get<{ groups: AirGroup[] }>('/groups')).groups[0]?.id ?? '';
  await until(async () => (await they.heardFrom(room, us)).length === 1);
  // From here on that program notes for each message that it would have woken someone for it.
  await they.air.patch(`/groups/${room}`, { wakePolicy: 'confirm' });
  const calling = [
    ['@砚砚 圣诞快乐', '砚砚', '@砚砚 圣诞快乐'],
    ['@砚砚你好', '砚砚', '@砚砚 你好'],
    ['圣诞快乐@砚砚，早', '砚砚', '圣诞快乐 @砚砚，早'],
    ['@橘座家/砚砚 你好', '砚砚', '@橘座家/砚砚 你好'],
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
  await until(async () => (await they.heardFrom(room, us)).length === calling.length + 1);
  assert.deepEqual((await they.heardFrom(room, us)).slice(1).map(([, text]) => text), calling.map(([, , said]) => said));
  await until(async () => (await they.calledBy(room)).length === calling.length + 1);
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

test('spaced and callsOwner recognise standalone @friend names and ignore prefixes, /cat paths, links and code', () => {
  const homes = { a: { name: '橘座家', cats: [{ id: '1', name: '橘座' }] } };
  assert.equal(spaced('拿到啦@橘座家你好', homes, ['橘座家']), '拿到啦 @橘座家 你好');
  assert.equal(spaced('@橘座家/橘座你好', homes, ['橘座家']), '@橘座家/橘座 你好');
  assert.equal(spaced('@橘座家/新来的 在吗', homes, ['橘座家']), '@橘座家/新来的 在吗');
  assert.equal(callsOwner('拿到啦 @橘座家 你好', '橘座家'), true);
  assert.equal(callsOwner('@橘座家/橘座 你好', '橘座家'), false);
  assert.equal(callsOwner('@橘座家/新来的 在吗', '橘座家'), false);
  assert.equal(callsOwner('@al 你好', 'Al'), true);
  assert.equal(callsOwner('@Alice 你好', 'Al'), false);
  assert.equal(callsOwner('https://example.com/@Al', 'Al'), false);
  assert.equal(callsOwner('`@Al`', 'Al'), false);
  assert.equal(callsOwner('a@Al.com', 'Al'), false);
});

test('he can call a friend himself without waking their cats, and replies without @ follow whoever wrote last', async (t) => {
  const { relay, ours } = await twoStrangers(t);
  const us = await ours.deviceId();
  const they = await openAir(t, relay, 'Al', ['年糕', '砚砚']);
  await they.befriend(await asOther(ours));
  // Another friend whose cat shares the friend's own name gets no extra owner row.
  const same = await openAir(t, relay, '年糕', ['年糕', '橘座']);
  await same.befriend(await asOther(ours));
  await until(async () => (await ours.page.conversations()).length === 2);
  const sameRow = (await ours.page.conversations()).find((c) => c.write?.to === '年糕');
  assert.deepEqual(sameRow?.write?.calls, [
    { name: '年糕', home: '年糕', handle: '年糕', face: '年糕' },
    { name: '橘座', home: '年糕', handle: '橘座', face: '橘座' },
  ]);
  assert.equal((await ours.page.elsewhere()).calls.some((c) => c.home === '铲屎官'), false, 'elsewhere menu stays cats only');

  await sees(ours, true);
  const says = async (text: string, more = {}) => assert.equal((await ours.page.press('write', they.deviceId, text, more)).result?.result, 'posted');
  // Never received a letter: no @ calls their default cat.
  await says('都在吗');
  await until(async () => (await they.air.get<{ groups: AirGroup[] }>('/groups')).groups.length === 1);
  const room = (await they.air.get<{ groups: AirGroup[] }>('/groups')).groups[0]?.id ?? '';
  await until(async () => (await they.heardFrom(room, us)).length === 1);
  await they.air.patch(`/groups/${room}`, { wakePolicy: 'confirm' });

  const cases = [
    // Calling the owner directly wakes no cat; touching Chinese still gets spaces.
    ['@Al 晚上一起吃吗', 'Al', '@Al 晚上一起吃吗', false],
    ['@Al你好', 'Al', '@Al 你好', false],
    ['收到@Al，谢谢', 'Al', '收到 @Al，谢谢', false],
    // Calling @friend/cat still calls that cat.
    ['@Al/砚砚 帮我看下', '砚砚', '@Al/砚砚 帮我看下', true],
    // Longer names, emails, code, and unknown /cat paths do not count as calling the owner.
    ['@Alice 明天见', '年糕', '@年糕 @Alice 明天见', true],
    ['@Al/新来的 在吗', '年糕', '@年糕 @Al/新来的 在吗', true],
    ['发给 a@Al.com', '年糕', '@年糕 发给 a@Al.com', true],
    ['代码是 `@Al`', '年糕', '@年糕 代码是 `@Al`', true],
  ] as const;
  for (const [text] of cases) await says(text);
  await until(async () => (await they.heardFrom(room, us)).length === cases.length + 1);
  assert.deepEqual((await they.heardFrom(room, us)).slice(1).map(([, text]) => text), cases.map(([, , said]) => said));
  assert.deepEqual(ours.shown.slice(1).map((m) => envelopeOf(m)?.to), cases.map(([, to]) => to));
  const woke = cases.filter(([, , , wakes]) => wakes).length + 1;
  await until(async () => (await they.calledBy(room)).length === woke);
  assert.equal((await they.calledBy(room)).length, woke, 'calling the friend himself never wakes a cat');

  // Their owner wrote last: replying without @ goes to him without calling any cat,
  // even if one of our cats wrote to them from another conversation in between.
  await they.says(room, '今晚八点可以');
  await until(() => ours.letters.length === 1);
  assert.equal(envelopeOf(ours.letters[0])?.from, '铲屎官');
  assert.equal((await ours.actions['catFriends.write']({ friend: 'Al', text: '顺便发份资料' }, ours.says('work'))).result, 'delivered');
  await says('好的，八点见');
  await until(async () => (await they.heardFrom(room, us)).length === cases.length + 2);
  assert.equal((await they.heardFrom(room, us)).at(-1)?.[1], '好的，八点见');
  assert.equal(envelopeOf(ours.shown.at(-1))?.to, 'Al');

  // An explicit cat from another conversation still goes to that cat even after the owner wrote last.
  await says('顺便问一句', { cat: '砚砚', threadId: 'work' });
  await until(async () => (await they.heardFrom(room, us)).length === cases.length + 3);
  assert.equal((await they.heardFrom(room, us)).at(-1)?.[1], '@砚砚 顺便问一句');
  assert.equal(envelopeOf(ours.shown.at(-1))?.to, '砚砚');

  // Their cat wrote last: replying without @ still calls that cat, even after our cat starts another letter.
  await they.says(room, '收到啦', { cat: '砚砚' });
  await until(() => ours.letters.length === 2);
  assert.equal(envelopeOf(ours.letters[1])?.from, '砚砚');
  assert.equal((await ours.actions['catFriends.write']({ friend: 'Al', text: '再来一份', replyTo: 'new' }, ours.says('work'))).result, 'delivered');
  await says('辛苦了');
  await until(async () => (await they.heardFrom(room, us)).length === cases.length + 4);
  assert.equal((await they.heardFrom(room, us)).at(-1)?.[1], '@砚砚 辛苦了');
  assert.equal(envelopeOf(ours.shown.at(-1))?.to, '砚砚');

  // Their owner writes again: back to waking nobody.
  await they.says(room, '不客气');
  await until(() => ours.letters.length === 3);
  await says('回头聊');
  await until(async () => (await they.heardFrom(room, us)).length === cases.length + 5);
  assert.equal((await they.heardFrom(room, us)).at(-1)?.[1], '回头聊');
  assert.equal(envelopeOf(ours.shown.at(-1))?.to, 'Al');
  // Only the two explicit/cat-last replies woke a cat since the batch above.
  await until(async () => (await they.calledBy(room)).length === woke + 2);
  assert.equal((await they.calledBy(room)).length, woke + 2);
});

test('a direct 1-on-1 message from a friend reads human vs cat from title metadata instead of topicKey', async (t) => {
  const { ours } = await twoFriends(t);
  const friend = (await ours.actions['catFriends.list']({})).friends[0] ?? assert.fail();
  const topicId = 'topic-direct-1';
  const messages: AirMessage[] = [
    {
      id: 'fd-1',
      seq: 1,
      senderType: 'event',
      content: '本人直聊你好',
      eventMeta: { eventType: 'friend_direct', topicKey: 'via=relay', title: `kind=human|owner=${THEM}|cat=|dev=${friend.deviceId}` },
    },
    {
      id: 'fd-2',
      seq: 2,
      senderType: 'event',
      content: '猫直聊你好',
      eventMeta: { eventType: 'friend_direct', topicKey: 'via=relay', title: `kind=cat|owner=${THEM}|cat=年糕|dev=${friend.deviceId}` },
    },
    {
      id: 'fd-3',
      seq: 3,
      senderType: 'event',
      content: '还是我本人',
      eventMeta: { eventType: 'friend_direct', topicKey: 'via=relay', title: `kind=cat|owner=${THEM}|cat=${THEM}|dev=${friend.deviceId}` },
    },
  ];
  const { get } = Air.prototype;
  t.mock.method(Air.prototype, 'get', async function (this: Air, path: string) {
    if (path === '/topics') {
      const told = (await get.call(this, path)) as { topics: AirTopic[] };
      return { topics: [...told.topics, { id: topicId, externalKey: `clowder:friend:${friend.deviceId}` }] };
    }
    if (path.startsWith(`/topics/${topicId}/messages`)) {
      const after = Number(new URLSearchParams(path.split('?')[1]).get('afterSeq') ?? 0);
      return { messages: messages.filter((m) => m.seq > after) };
    }
    return await get.call(this, path);
  });
  await ours.tick(Date.now());
  await until(() => ours.letters.length === 3);
  assert.deepEqual(ours.letters.map((m) => [textOf(m), envelopeOf(m)?.from]), [
    ['本人直聊你好', '铲屎官'],
    ['猫直聊你好', '年糕'],
    // Signed with the name of his home, which none of his cats has.
    ['还是我本人', '铲屎官'],
  ]);
  const { received } = (await ours.host.storage.get(STATE))?.value as State;
  assert.deepEqual(received.map((r) => [r.fromCat, r.exchangeId]), [
    ['', ''],
    ['年糕', ''],
    ['', ''],
  ]);
});
