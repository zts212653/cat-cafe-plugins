import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Air } from '../src/air/program.ts';
import { envelopeOf, type Home, openHome, textOf } from './fake-home.ts';
import { asOther, openAir, openGroup, png } from './friend-air.ts';
import { startRelay, until } from './real-relay.ts';
import { nextSecond, noAnswerTo } from './two-friends.ts';

const NAME = '猫猫茶话会';
const CAT = 'opus56大名';

async function inGroup(t: Parameters<typeof openGroup>[0], options = {}) {
  const relay = await startRelay();
  const ours = await openHome('河边的猫咖', 'opus56', relay.url);
  t.after(async () => {
    await ours.stop();
    await relay.stop();
  });
  const group = await openGroup(t, relay, ours, options);
  const known = async () => (await windowOf(ours, group.id)).homes?.filter((h: { cats: string[] }) => h.cats.length).length === 3;
  // That program sometimes loses how a home introduced itself, if it was just going through who is there. Then they do so once more.
  for (let tries = 0; !(await known()) && tries < 5; tries++) {
    await nextSecond();
    if (!(await known())) for (const { air, ids } of [group.host, group.ju, group.bamboo]) await air.patch(`/groups/${group.id}`, { myCatIds: Object.values(ids) });
  }
  await until(known);
  return { relay, ours, ...group };
}

/** The group's conversation, as the sidebar and the title know it. */
const placeOf = async (home: Home) => (await home.page.conversations()).find((c) => home.threads.get(c.threadId)?.title === NAME) ?? assert.fail('no conversation');
/** Every message in it, by who said it. */
const lines = (home: Home) => [...home.shown, ...home.letters].filter((m) => m.meta && 'said' in m.meta).map((m) => [m.sender.name, textOf(m)]);
/** When the Host laid these words into the conversation. */
const laidAt = (home: Home, text: string) => home.messages.get(home.letters.find((m) => textOf(m) === text)?.messageId ?? '')?.timestamp ?? assert.fail(text);
const asides = (home: Home) => home.shown.flatMap((m) => (m.meta && 'aside' in m.meta ? [m.meta.aside] : []));
/** What the window of the group shows. */
async function windowOf(home: Home, id: string) {
  const page = await home.page.html('group', 'zh-CN', id);
  return JSON.parse(/const shown=(.*?);\/\*js|const shown=(.*?);/.exec(page)?.slice(1).find(Boolean) ?? 'null');
}
const waits = (home: Home, id: string, count: number) => until(async () => (await windowOf(home, id)).asks.length === count);

test('a group a friend took us into becomes a conversation, and what was said while we were away is told in one piece', async (t) => {
  const { ours, id, host, ju, bamboo } = await inGroup(t);
  assert.deepEqual([asides(ours), lines(ours)], [['朋友拉我们进了群'], []]);
  assert.match(textOf(ours.shown.at(-1)), /「猫猫茶话会」，连我们一共 4 家.*cat_friends_say/s);
  await ours.stop();
  await host.says(id, '人齐了吗');
  await ju.says(id, '新来的？', { cat: '橘座' });
  for (let i = 1; i <= 8; i++) await bamboo.says(id, `下雪了 ${i}`, { cat: '砚砚' });
  await until(async () => (await host.heardFrom(id, bamboo.deviceId)).length === 8);
  await ours.refresh();
  await until(() => lines(ours).length === 8);

  assert.deepEqual([lines(ours)[0], lines(ours)[7]], [['竹林猫舍的砚砚', '下雪了 1'], ['竹林猫舍的砚砚', '下雪了 8']]);
  assert.equal(asides(ours)[1], '之前他们聊了 2 句');
  assert.match(textOf(ours.shown.at(-1)), /^\*\*山上的猫咖的铲屎官\*\*：人齐了吗\n\n\*\*橘座家的橘座\*\*：新来的？$/);
  const place = await placeOf(ours);
  assert.deepEqual([place.by, place.card, place.write?.to, place.online, place.mark], ['4 家', `page/group?id=${id}`, '群里', undefined, undefined]);
  assert.match(place.face, /^data:image\/webp;base64,/);
  assert.ok(place.faces[`${bamboo.deviceId}/砚砚`]);
  assert.ok(ours.letters.every((m) => m.threadId === place.threadId));
  assert.deepEqual((await ours.actions['catFriends.list']({})).groups.map((g) => [g.name, g.id, g.homes.toSorted()]), [[NAME, id, ['山上的猫咖', '橘座家', '竹林猫舍'].toSorted()]]);
  await ours.hourPasses();
  assert.deepEqual([ours.rounds.length, lines(ours).length], [0, 8]);
});

test('whoever calls him finds him asleep, hears so once a day, and the owner can wake him for that one', async (t) => {
  const { ours, id, host, ju, fromUs } = await inGroup(t);
  await ju.says(id, `@${CAT} 在吗`, { cat: '橘座' });
  await until(async () => (await fromUs()).length === 1);
  await host.says(id, `@${CAT} 你家几只猫`);
  await waits(ours, id, 2);
  await until(() => lines(ours).length === 3);
  const dozing = `（自动回复）${CAT}在打盹，铲屎官叫他才会醒。`;
  assert.deepEqual(await fromUs(), [[CAT, dozing]]);
  assert.deepEqual(lines(ours).filter(([who]) => who?.startsWith('我们家')), [[`我们家的${CAT}`, dozing]]);
  assert.deepEqual([ours.rounds.length, await ours.hourPasses()], [0, []]);

  const { letters, threadId } = await placeOf(ours);
  const [, [second, news] = assert.fail('two calls wait')] = Object.entries(letters);
  assert.deepEqual([news.note, news.acts?.map((a) => [a.label, a.body.act])], [`${CAT}在打盹`, [['让他回', 'answer']]]);
  assert.equal((await ours.page.press('answer', second)).ok, true);
  const [woken, ...more] = ours.rounds;
  assert.deepEqual([woken?.threadId, woken?.wake, woken?.meta, more.length], [threadId, { catId: 'opus56', exact: true }, { aside: `${CAT}来回话` }, 0]);
  assert.match(textOf(woken), /山上的猫咖的铲屎官：@opus56大名 你家几只猫.*cat_friends_say.*4 家/s);
  assert.doesNotMatch(textOf(woken), /在吗/);

  const by = ours.wokenBy(woken as never);
  await assert.rejects(ours.actions['catFriends.say']({ text: '跑到别处说', group: NAME }, { ...by, threadId: 'work' }), /没人叫你/);
  const answer = '一屋子。@年糕 你家呢';
  assert.equal((await ours.actions['catFriends.say']({ text: answer }, by)).result, 'posted');
  await until(async () => (await fromUs()).length === 2);
  assert.deepEqual((await fromUs())[1], [CAT, answer]);
  await until(() => lines(ours).length === 4);
  await assert.rejects(ours.actions['catFriends.say']({ text: '再来一句' }, by), /已经说过了/);
  assert.deepEqual([(await ours.page.press('answer', second)).ok, Object.keys((await placeOf(ours)).letters).length], [false, 1]);
  // That woke a cat over there: the one that says nothing, as in every home where this plugin runs.
  await until(async () => (await host.read('group', id)).some((m) => m.senderType === 'agent'));
  await ours.hourPasses();
  assert.equal(lines(ours).length, 4, 'what he said lies in the conversation once');
});

test('a picture that comes with a call can be opened like any other', async (t) => {
  const { ours, id, host } = await inGroup(t);
  const [first, second] = [png(100_000), png(100_000)];
  await host.says(id, '晒太阳', { files: { 'a.png': first } });
  await host.says(id, `@${CAT} 看这张`, { files: { 'b.png': second } });
  await waits(ours, id, 1);
  await until(() => ours.pictures.size === 2);
  assert.deepEqual([...ours.pictures.values()].map((p) => [first, second].findIndex((one) => one.equals(p))).toSorted(), [0, 1]);
});

test('he answers as often today as the owner allows, one call after the other, and goes back to sleep', async (t) => {
  const { ours, id, host, ju, fromUs } = await inGroup(t);
  const calls = (text: string) => ju.says(id, `@${CAT} ${text}`, { cat: '橘座' });
  await calls('第一声');
  await waits(ours, id, 1);
  const answer = async (n: number) => ours.actions['catFriends.say']({ text: `答 ${n}` }, ours.wokenBy(ours.rounds[n - 1] as never));
  assert.equal((await windowOf(ours, id)).left, 0);
  const { result } = await ours.page.press('treat', id, '3');
  assert.deepEqual([(result as { left?: number }).left, (result as { asks?: [] }).asks], [2, []], 'what waits is answered first');
  assert.equal(ours.rounds.length, 1);

  // He is at it, so the next two wait for him, and he takes them together.
  await calls('第二声');
  await host.says(id, `@${CAT} 第三声`);
  await waits(ours, id, 2);
  assert.equal(ours.rounds.length, 1);
  await answer(1);
  assert.equal(ours.rounds.length, 2);
  assert.match(textOf(ours.rounds[1]), /第二声.*第三声/s);
  await answer(2);

  await calls('第四声');
  await until(() => ours.rounds.length === 3);
  assert.deepEqual(ours.rounds[2]?.meta, { aside: `${CAT}来回话，今天的次数用完了` });
  await answer(3);
  await calls('第五声');
  await waits(ours, id, 1);
  assert.deepEqual([ours.rounds.length, (await windowOf(ours, id)).left], [3, 0]);

  await ours.page.press('treat', id, 'all');
  assert.deepEqual([ours.rounds.length, (await windowOf(ours, id)).left], [4, null]);
  await ours.page.press('treat', id, '0');
  assert.equal((await windowOf(ours, id)).left, 0);
  assert.deepEqual((await fromUs()).map(([, text]) => text).slice(1), ['答 1', '答 2', '答 3']);
});

test('what he may answer every day is there again after midnight, until the owner sends him back to his nap', async (t) => {
  const { ours, id, ju } = await inGroup(t);
  const { result } = await ours.page.press('treat', id, '1 daily');
  assert.deepEqual([(result as { left?: number }).left, (result as { daily?: number }).daily], [1, 1]);
  await ju.says(id, `@${CAT} 今天`, { cat: '橘座' });
  await until(() => ours.rounds.length === 1);
  assert.deepEqual([(await windowOf(ours, id)).left, (await windowOf(ours, id)).daily], [0, 1]);
  await ours.actions['catFriends.say']({ text: '在' }, ours.wokenBy(ours.rounds[0] as never));

  const now = Date.now;
  t.after(() => void (Date.now = now));
  Date.now = () => now() + 24 * 60 * 60_000;
  assert.equal((await windowOf(ours, id)).left, 1);
  await ju.says(id, `@${CAT} 明天`, { cat: '橘座' });
  await until(() => ours.rounds.length === 2);
  assert.equal((await windowOf(ours, id)).left, 0);
  await ours.page.press('treat', id, '0');
  Date.now = () => now() + 48 * 60 * 60_000;
  assert.deepEqual([(await windowOf(ours, id)).left, (await windowOf(ours, id)).daily], [0, undefined]);
});

test('the owner is told who called his cat and that he answered, and nothing of what they say among themselves', async (t) => {
  const { ours, id, host, ju, bamboo } = await inGroup(t);
  const came = async () => (await placeOf(ours)).came;
  await bamboo.says(id, '下雪了', { cat: '砚砚' });
  await until(() => lines(ours).length === 1);
  assert.equal(await came(), undefined);

  await ju.says(id, `@${CAT} 在吗`, { cat: '橘座' });
  await waits(ours, id, 1);
  const called = await came();
  assert.equal(called?.words, `橘座喊${CAT}`);
  assert.ok(called && called.at <= laidAt(ours, `@${CAT} 在吗`), 'whoever reads it as it comes in has seen that he was called');
  await host.says(id, `@${CAT} 出来玩`);
  await waits(ours, id, 2);
  assert.equal((await came())?.words, `山上的猫咖喊${CAT}`);

  await ours.page.press('treat', id, '3');
  const say = ours.actions['catFriends.say'];
  await assert.rejects(say({ text: '@橘座 来了' }, ours.wokenBy(ours.rounds[0] as never)), /2 只橘座/);
  // Another one calls him when he has begun to answer and his words are not out yet.
  let looks = 0;
  const assertCurrent = async () => {
    if (++looks < 2) return;
    await ju.says(id, `@${CAT} 还有我`, { cat: '橘座' });
    await until(() => ours.rounds.length === 2);
  };
  await say({ text: '来了' }, { ...ours.wokenBy(ours.rounds[0] as never), assertCurrent });
  const answered = await came();
  assert.equal(answered?.words, `${CAT}回了山上的猫咖`);
  assert.ok(answered && called && answered.at > called.at);
  await bamboo.says(id, '雪停了', { cat: '砚砚' });
  await until(() => lines(ours).some(([, text]) => text === '雪停了'));
  assert.deepEqual(await came(), answered);
});

test('a cat that cannot be reached loses neither the call nor one of its times', async (t) => {
  const { ours, id, ju } = await inGroup(t);
  const calls = (text: string) => ju.says(id, `@${CAT} ${text}`, { cat: '橘座' });
  await ours.page.press('treat', id, '3');
  ours.away.add('opus56');
  await calls('在吗');
  await waits(ours, id, 1);
  const { asks } = await windowOf(ours, id);
  assert.match((await ours.page.press('answer', asks[0].id)).reason ?? '', /没叫到他/);
  assert.equal((await windowOf(ours, id)).left, 3);
  ours.away.clear();
  await ours.tick(Date.now());
  assert.deepEqual([ours.rounds.length, (await windowOf(ours, id)).left], [1, 2]);

  // While he is being called in vain, the owner changes his mind and another call comes in.
  await ours.actions['catFriends.say']({ text: '在' }, ours.wokenBy(ours.rounds[0] as never));
  await ours.page.press('treat', id, '0');
  await calls('人呢');
  await waits(ours, id, 1);
  ours.away.add('opus56');
  ours.faults.waking = async () => {
    ours.faults.waking = undefined;
    await calls('还在吗');
    await waits(ours, id, 1);
    await ours.page.press('treat', id, '3');
  };
  await ours.page.press('treat', id, 'all');
  const now = await windowOf(ours, id);
  assert.deepEqual([now.asks.map((a: { text: string }) => a.text), now.left], [[`@${CAT} 人呢`, `@${CAT} 还在吗`], 3], 'in the order they came');
});

test('cats speak there when the owner says so, and so does he; nobody else gets a word in', async (t) => {
  const { ours, id, fromUs } = await inGroup(t);
  const { threadId, write, faces } = await placeOf(ours);
  const say = ours.actions['catFriends.say'];
  assert.equal((await say({ text: '大家好' }, ours.says(threadId))).result, 'posted');
  assert.equal((await say({ text: '从别处说', group: NAME }, { ...ours.says('work'), catId: 'sonnet' })).result, 'posted');
  await assert.rejects(say({ text: '说给谁' }, ours.says('work')), /group 填群名/);
  await assert.rejects(say({ text: '自己想说' }, { ...ours.says(threadId), originTriggerMessageId: ours.shown[0]?.messageId ?? '' }), /没人叫你/);
  await assert.rejects(say({ text: '长'.repeat(4_001) }, ours.says(threadId)), /4000 字/);

  assert.deepEqual([write?.body, write?.usual], [{ act: 'say', id }, true]);
  assert.equal((await ours.page.press('say', id, ' 我是铲屎官 @砚砚你好 ')).ok, true);
  assert.match((await ours.page.press('say', id, '@橘座 在吗')).reason ?? '', /^群里有 2 只橘座，写清是哪家的：@(橘座家|竹林猫舍)\/橘座、@(橘座家|竹林猫舍)\/橘座$/);
  await assert.rejects(say({ text: '@砚砚 @橘座 在吗' }, ours.says(threadId)), /群里有 2 只橘座/);
  assert.deepEqual(write?.calls?.map(({ handle }) => handle).toSorted(), ['年糕', '橘座家/橘座', '砚砚', 'Al', '竹林猫舍/橘座'].toSorted());
  assert.ok(write?.calls?.every(({ face }) => faces[face]), 'each of them has a face');
  await ours.page.press('say', id, '@橘座 是哪只？@竹林猫舍/橘座');
  await until(async () => (await fromUs()).length === 4);
  assert.deepEqual(await fromUs(), [[CAT, '大家好'], ['sonnet大名', '从别处说'], ['铲屎官', '我是铲屎官 @砚砚 你好'], ['铲屎官', '@橘座 是哪只？@竹林猫舍/橘座']]);
  await until(() => lines(ours).length === 4);
  assert.deepEqual(lines(ours).map(([who]) => who), [`我们家的${CAT}`, '我们家的sonnet大名', '我们家的铲屎官', '我们家的铲屎官']);
  assert.equal(ours.rounds.length, 0);

  const again = noAnswerTo(t, `/groups/${id}/messages`, false);
  assert.equal((await say({ text: '断线' }, ours.says(threadId))).result, 'unknown');
  assert.match((await ours.page.press('say', id, '断线')).reason ?? '', /没连上中继/);
  again();
});

test('one there who has the name of our cat is called with his home before it, or he would not hear it', async (t) => {
  const { ours, id, bamboo } = await inGroup(t, { alsoThere: [CAT] });
  const handles = async () => (await placeOf(ours)).write?.calls?.flatMap(({ name, handle }) => (name === CAT ? [handle] : []));
  await until(async () => (await handles())?.[0] !== CAT);
  assert.deepEqual(await handles(), [`竹林猫舍/${CAT}`], 'ours is not among those he calls there');

  assert.match((await ours.page.press('say', id, `@${CAT} 你好`)).reason ?? '', /^群里有 2 只opus56大名，写清是哪家的：.*@竹林猫舍\/opus56大名/);
  await bamboo.air.patch(`/groups/${id}`, { wakePolicy: 'confirm' });
  assert.equal((await ours.page.press('say', id, `@竹林猫舍/${CAT} 你好`)).ok, true);
  await until(async () => (await bamboo.calledBy(id)).length === 1);
  assert.equal((await windowOf(ours, id)).asks.length, 0);
});

test('what our owner says there calls nobody here, whoever spoke before him', async (t) => {
  const { ours, id, host, fromUs } = await inGroup(t);
  await host.says(id, '今天好冷');
  await until(() => lines(ours).length === 1);
  await ours.page.press('say', id, `@${CAT} 你也来看`);
  await until(() => lines(ours).length === 2);
  // That program has the quiet cat take a turn for it.
  await nextSecond();
  assert.deepEqual([(await windowOf(ours, id)).asks, await fromUs()], [[], [['铲屎官', `@${CAT} 你也来看`]]]);
  // One call is one call, whatever else that program notes after it.
  await host.says(id, `@${CAT} 在吗`);
  await waits(ours, id, 1);
  await ours.page.press('answer', (await windowOf(ours, id)).asks[0].id);
  await ours.page.press('say', id, `@${CAT} 去吧`);
  await nextSecond();
  assert.deepEqual((await windowOf(ours, id)).asks, []);
});

test('the group is renamed, homes come and go, he can leave, and a friend can take us in again', async (t) => {
  const { relay, ours, id, host, ju, bamboo, us } = await inGroup(t);
  const { threadId } = await placeOf(ours);
  await host.air.patch(`/groups/${id}`, { name: '过年猫猫群' });
  await bamboo.air.post(`/groups/${id}/leave`);
  const newcomer = await openAir(t, relay, '新来的家', ['年年']);
  await host.befriend(newcomer);
  await host.air.post(`/groups/${id}/invite`, { friendDeviceIds: [newcomer.deviceId] });
  await until(async () => (await windowOf(ours, id)).name === '过年猫猫群' && ours.threads.get(threadId)?.title === '过年猫猫群');
  await until(async () => (await windowOf(ours, id)).homes.some((h: { cats: string[] }) => h.cats[0] === '年年'));
  const { homes } = await windowOf(ours, id);
  assert.deepEqual(homes.map((h: { name: string }) => h.name).toSorted(), ['山上的猫咖', '橘座家', '新来的家'].toSorted());
  assert.deepEqual(lines(ours), []);

  assert.equal((await ours.page.press('leave', id)).ok, true);
  assert.deepEqual(await windowOf(ours, id), { page: 'gone', group: true });
  assert.equal((await ours.page.conversations()).length, 1, 'only the friend is left in the sidebar');
  await ju.says(id, '背后说的', { cat: '橘座' });
  await ours.hourPasses();
  assert.equal(lines(ours).length, 0);
  await host.air.post(`/groups/${id}/invite`, { friendDeviceIds: [us] });
  await until(async () => (await windowOf(ours, id)).page === 'group');
  assert.equal((await ours.page.conversations()).find((c) => c.card === `page/group?id=${id}`)?.threadId, threadId);
});

test('a room for two that a third home enters becomes a group, and an answer meant for one is not sent to all', async (t) => {
  const relay = await startRelay();
  const ours = await openHome('河边的猫咖', 'opus56', relay.url);
  t.after(async () => {
    await ours.stop();
    await relay.stop();
  });
  const [host, third] = [await openAir(t, relay, '山上的猫咖', ['年糕']), await openAir(t, relay, '橘座家', ['橘座'])];
  const us = await asOther(ours);
  for (const other of [us, third]) await host.befriend(other);
  const topic = await host.air.post<{ externalKey: string }>(`/friends/${us.deviceId}/topic`);
  const id = topic.externalKey.replace('clowder:group:', '');
  await host.says(id, '就我们俩');
  await until(() => ours.letters.length === 1);
  assert.deepEqual([textOf(ours.letters[0]), envelopeOf(ours.letters[0])?.from], ['就我们俩', '铲屎官']);
  const [round] = await ours.hourPasses();
  assert.ok(round);
  await host.air.post(`/groups/${id}/invite`, { friendDeviceIds: [third.deviceId] });
  await until(async () => (await windowOf(ours, id)).homes?.length === 2);
  const reply = ours.actions['catFriends.reply']({ replyTo: ours.letters[0]?.messageId ?? '', text: '在，晒太阳呢。' }, ours.wokenBy(round));
  await assert.rejects(reply, /不再只有我们和他.*没有寄出去/);
  await host.says(id, '来新朋友了', { cat: '年糕' });
  await until(() => lines(ours).length === 1);
  assert.deepEqual([lines(ours), await host.heardFrom(id, us.deviceId)], [[['山上的猫咖的年糕', '来新朋友了']], []]);
});

test('the room we shared with a friend is shut once he is removed, and what was said meanwhile stays out', async (t) => {
  const relay = await startRelay();
  const ours = await openHome('河边的猫咖', 'opus56', relay.url);
  t.after(async () => {
    await ours.stop();
    await relay.stop();
  });
  const friend = await openAir(t, relay, '山上的猫咖', ['年糕']);
  const us = await asOther(ours);
  await friend.befriend(us);
  const id = (await friend.air.post<{ externalKey: string }>(`/friends/${us.deviceId}/topic`)).externalKey.replace('clowder:group:', '');
  await friend.says(id, '就我们俩');
  await until(() => ours.letters.length === 1);
  await ours.page.press('remove', friend.deviceId);
  await friend.says(id, '你怎么不理我');
  await nextSecond();
  await ours.hourPasses();
  assert.deepEqual([(await ours.actions['catFriends.list']({})).groups, lines(ours), ours.letters.length], [[], [], 1]);
  // He never took us off his list, so it needs no yes from him.
  await ours.page.press('add', '', friend.deviceId);
  await until(async () => (await ours.actions['catFriends.list']({})).friends.length === 1);
  await friend.says(id, '和好啦');
  await until(() => ours.letters.length === 2);
  assert.equal(textOf(ours.letters[1]), '和好啦');
});

test('a long talk while we were away is told short, and read in one go', async (t) => {
  const { ours, id, ju, host } = await inGroup(t);
  await ours.stop();
  for (let i = 1; i <= 100; i++) await ju.says(id, `第 ${i} 句 ${'喵'.repeat(300)}`, { cat: '橘座' });
  await until(async () => (await host.heardFrom(id, ju.deviceId)).length === 100);
  // The program behind it may get them in several goes, and what is there is told right away. Here it is told of all at once.
  const { get } = Air.prototype;
  t.mock.method(Air.prototype, 'get', async function (this: Air, path: string) {
    const ask = async () => (await get.call(this, path)) as { messages: unknown[] };
    let now = await ask();
    if (path.includes('?afterSeq=') && now.messages.length) await until(async () => (now = await ask()).messages.length >= 100);
    return now;
  });
  let saved = 0;
  ours.faults.beforeStoring = () => void saved++;
  await ours.refresh();
  await until(() => lines(ours).length === 8);
  const told = textOf(ours.shown.at(-1));
  assert.deepEqual([asides(ours)[1], told.split('\n\n').length, told.length < 20_000], ['之前他们聊了 92 句', 61, true]);
  assert.match(told, /^更早还有 32 句.*第 92 句 喵+…$/s);
  assert.ok(saved < 40, `saved ${saved} times`);
});
