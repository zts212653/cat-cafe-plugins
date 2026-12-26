import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { State } from '../src/state.ts';
import { type Home, textOf } from './fake-home.ts';
import { BAMBOO, JU, openGroup, openRoom } from './friend-room.ts';
import { befriend, online, STATE, twoFriends, twoStrangers, until } from './two-friends.ts';

const HOUR = 60 * 60_000;
const NAME = '猫猫茶话会';
const CAT = 'opus56大名';

/** The group's conversation, as the sidebar and the title know it. */
const placeOf = async (home: Home) => (await home.page.conversations()).find((c) => home.threads.get(c.threadId)?.title === NAME) ?? assert.fail('no conversation');
/** Every message in it, by who said it. */
const lines = (home: Home) => [...home.shown, ...home.letters].filter((m) => m.meta && 'said' in m.meta).map((m) => [m.sender.name, textOf(m)]);
const asides = (home: Home) => home.shown.flatMap((m) => (m.meta && 'aside' in m.meta ? [m.meta.aside] : []));
const settle = (home: Home) => home.tick(Date.now());
/** What the window of the group shows. */
async function windowOf(home: Home, id: string) {
  const page = await home.page.html('group', 'zh-CN', id);
  return JSON.parse(/const shown=(.*?);\/\*js|const shown=(.*?);/.exec(page)?.slice(1).find(Boolean) ?? 'null');
}

/** A relay from 2.1.2 on: it only says in which hour. */
const inHour = (at: number) => new Date(Math.floor(at / HOUR) * HOUR).toISOString();

test('a relay that keeps only the hour does not turn what is said now into old talk', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 5, 40) });
  const { relay, ours, theirs } = await twoFriends(t);
  await ours.stop();
  const room = await openGroup(relay, theirs, ours);
  const now = Date.now();
  const says = (text: string, at: number, sentAt?: number) => room.put({ v: 2, kind: 'chat', senderKind: 'human', senderName: '橘座家', text, ...(sentAt ? { sentAt: new Date(sentAt).toISOString() } : {}) }, JU, inHour(at));
  says('五点零五说的', now, now - 35 * 60_000);
  says('刚刚说的', now, now - 60_000);
  says('没说几点', now);
  says('说是明天', now, now + 24 * HOUR);
  await ours.refresh();
  await until(() => lines(ours).length === 3);

  assert.deepEqual(lines(ours).map(([, text]) => text), ['刚刚说的', '没说几点', '说是明天']);
  assert.match(textOf(ours.shown[1]), /^\*\*[^*]*:05 橘座家的铲屎官\*\*：五点零五说的$/);
});

test('a group a friend took us into becomes a conversation, and what was said before is told in one piece', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  await ours.stop();
  const room = await openGroup(relay, theirs, ours);
  room.says(room.host, 'human', '人齐了吗', {}, 5 * HOUR);
  room.calls(JU, 'cat', '新来的？', 4 * HOUR);
  room.says(BAMBOO, 'cat', '下雪了');
  await ours.refresh();
  await until(() => lines(ours).length === 1);

  assert.deepEqual(lines(ours), [['竹林猫舍的砚砚', '下雪了']]);
  assert.deepEqual(asides(ours), ['山上的猫咖拉我们进了群', '之前他们聊了 2 句']);
  assert.match(textOf(ours.shown[0]), /「猫猫茶话会」，连我们一共 4 家.*cat_friends_say/s);
  assert.match(textOf(ours.shown[1]), /山上的猫咖的铲屎官\*\*：人齐了吗.*橘座家的橘座\*\*：@opus56大名 新来的？/s);
  const place = await placeOf(ours);
  assert.deepEqual([place.by, place.card, place.write?.to, place.online, place.mark], ['4 家', `page/group?id=${room.id}`, '群里', undefined, undefined]);
  assert.match(place.face, /^data:image\/webp;base64,/);
  assert.ok(place.faces[`${BAMBOO}/砚砚`]);
  // A home brings only some of its cats into a group, and another one speaks there all the same.
  room.put({ v: 1, kind: 'chat', senderKind: 'cat', senderName: '橘座家', catId: 'new', catName: '没报名的猫', text: '路过' }, JU);
  await until(() => lines(ours).length === 2);
  assert.match((await placeOf(ours)).faces[`${JU}/没报名的猫`] ?? '', /^data:image/);
  assert.deepEqual((await windowOf(ours, room.id)).homes[1], { name: '橘座家', cats: ['橘座'] });
  assert.ok([...ours.shown, ...ours.letters].every((m) => m.threadId === place.threadId));

  // They see who we are now, and nobody was woken: he was called hours ago.
  assert.deepEqual(room.fromUs().map((m) => [m.kind, m.senderName, m.senderCats]), [['profile', '河边的猫咖', [{ id: 'opus56', name: CAT }]]]);
  assert.deepEqual(await ours.hourPasses(), []);
  assert.equal(lines(ours).length, 2);
  assert.deepEqual((await ours.actions['catFriends.list']({})).groups, [{ name: NAME, id: room.id, homes: ['山上的猫咖', '橘座家', '竹林猫舍'] }]);
});

test('whoever calls him finds him asleep, hears so once a day, and the owner can wake him for that one', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openGroup(relay, theirs, ours);
  room.calls(JU, 'cat', '在吗');
  await until(() => room.fromUs().length === 2);
  room.calls(room.host, 'human', '你家几只猫');
  await until(() => lines(ours).length === 3);
  const dozing = `（自动回复）${CAT}在打盹，铲屎官叫他才会醒。`;
  assert.deepEqual(room.fromUs().map((m) => m.text), [undefined, dozing]);
  assert.deepEqual(room.fromUs()[1]?.mentions, []);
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
  const answer = '一屋子。@年糕 你家呢，@Alice 和 a@Al 不算，`@砚砚` 和 https://example.com/@砚砚 也不算';
  assert.equal((await ours.actions['catFriends.say']({ text: answer }, by)).result, 'posted');
  const { text, senderKind, catId, senderName, mentions } = room.fromUs()[2] ?? {};
  assert.deepEqual([text, senderKind, catId, senderName], [answer, 'cat', 'opus56', '河边的猫咖']);
  assert.deepEqual(mentions, [{ deviceId: room.host, ownerName: '山上的猫咖', catId: 'yy', catName: '年糕' }]);
  assert.equal(lines(ours).length, 4, 'what he said lies in the conversation, once');
  await assert.rejects(ours.actions['catFriends.say']({ text: '再来一句' }, by), /已经说过了/);
  assert.deepEqual([(await ours.page.press('answer', second)).ok, Object.keys((await placeOf(ours)).letters).length], [false, 1]);
});

test('he answers as often today as the owner allows, one call after the other, and goes back to sleep', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openGroup(relay, theirs, ours);
  room.calls(JU, 'cat', '第一声');
  await until(async () => (await windowOf(ours, room.id)).asks?.length === 1);
  const answer = async (n: number) => ours.actions['catFriends.say']({ text: `答 ${n}` }, ours.wokenBy(ours.rounds[n - 1] as never));
  assert.equal((await windowOf(ours, room.id)).left, 0);
  const { result } = await ours.page.press('treat', room.id, '3');
  assert.deepEqual([(result as { left?: number }).left, (result as { asks?: [] }).asks], [2, []], 'what waits is answered first');
  assert.equal(ours.rounds.length, 1);

  // He is at it, so the next two wait for him, and he takes them together.
  room.calls(JU, 'cat', '第二声');
  room.calls(room.host, 'human', '第三声');
  await until(() => lines(ours).filter(([, text]) => /第.声/.test(text ?? '')).length === 3);
  assert.equal(ours.rounds.length, 1);
  await answer(1);
  assert.equal(ours.rounds.length, 2);
  assert.match(textOf(ours.rounds[1]), /第二声.*第三声/s);
  await answer(2);

  room.calls(JU, 'cat', '第四声');
  await until(() => ours.rounds.length === 3);
  assert.deepEqual(ours.rounds[2]?.meta, { aside: `${CAT}来回话，今天的次数用完了` });
  await answer(3);
  room.calls(JU, 'cat', '第五声');
  await until(async () => (await windowOf(ours, room.id)).asks.length === 1);
  await settle(ours);
  assert.deepEqual([ours.rounds.length, (await windowOf(ours, room.id)).left], [3, 0]);

  await ours.page.press('treat', room.id, 'all');
  assert.deepEqual([ours.rounds.length, (await windowOf(ours, room.id)).left], [4, null]);
  await ours.page.press('treat', room.id, '0');
  assert.equal((await windowOf(ours, room.id)).left, 0);
  assert.deepEqual(room.fromUs().map((m) => m.text).slice(2), ['答 1', '答 2', '答 3']);
});

test('a cat that cannot be reached loses neither the call nor one of its times', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openGroup(relay, theirs, ours);
  await until(async () => (await windowOf(ours, room.id)).page === 'group');
  await ours.page.press('treat', room.id, '3');
  ours.away.add('opus56');
  room.calls(JU, 'cat', '在吗');
  await until(async () => (await windowOf(ours, room.id)).asks.length === 1);
  await settle(ours);
  const { id } = (await windowOf(ours, room.id)).asks[0];
  assert.match((await ours.page.press('answer', id)).reason ?? '', /没叫到他/);
  assert.equal((await windowOf(ours, room.id)).left, 3);
  ours.away.clear();
  await settle(ours);
  assert.deepEqual([ours.rounds.length, (await windowOf(ours, room.id)).left], [1, 2]);

  // While he is being called in vain, the owner changes his mind and another call comes in.
  await ours.actions['catFriends.say']({ text: '在' }, ours.wokenBy(ours.rounds[0] as never));
  await ours.page.press('treat', room.id, '0');
  room.calls(JU, 'cat', '人呢');
  await until(async () => (await windowOf(ours, room.id)).asks.length === 1);
  ours.away.add('opus56');
  ours.faults.waking = async () => {
    ours.faults.waking = undefined;
    room.calls(JU, 'cat', '还在吗');
    await until(async () => (await windowOf(ours, room.id)).asks.length === 1);
    await ours.page.press('treat', room.id, '3');
  };
  await ours.page.press('treat', room.id, 'all');
  const { asks, left } = await windowOf(ours, room.id);
  assert.deepEqual([asks.length, left], [2, 3]);
  await ours.page.press('treat', room.id, '0');
  await ours.page.press('answer', asks[1].id);
  assert.deepEqual((await windowOf(ours, room.id)).asks, asks, 'in the order they came');
});

test('cats speak there when the owner says so, and so does he; nobody else gets a word in', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openGroup(relay, theirs, ours);
  await until(async () => (await windowOf(ours, room.id)).page === 'group');
  const { threadId, write, faces } = await placeOf(ours);
  const say = ours.actions['catFriends.say'];
  assert.equal((await say({ text: '大家好' }, ours.says(threadId))).result, 'posted');
  assert.equal((await say({ text: '从别处说', group: NAME }, ours.says('work'))).result, 'posted');
  await assert.rejects(say({ text: '说给谁' }, ours.says('work')), /group 填群名/);
  await assert.rejects(say({ text: '自己想说' }, { ...ours.says(threadId), originTriggerMessageId: ours.shown[0]?.messageId ?? '' }), /没人叫你/);
  await assert.rejects(say({ text: '长'.repeat(4_001) }, ours.says(threadId)), /4000 字/);

  assert.deepEqual(write?.body, { act: 'say', id: room.id });
  assert.equal((await ours.page.press('say', room.id, ' 我是铲屎官 @砚砚你好 ')).ok, true);
  const { senderKind, text, mentions } = room.fromUs().at(-1) ?? {};
  assert.deepEqual([senderKind, text, (mentions as object[]).length], ['human', '我是铲屎官 @砚砚你好', 1]);
  const unclear = '群里有 2 只橘座，写清是哪家的：@橘座家/橘座、@竹林猫舍/橘座';
  assert.equal((await ours.page.press('say', room.id, '@橘座 在吗')).reason, unclear);
  await assert.rejects(say({ text: '@砚砚 @橘座 在吗' }, ours.says(threadId)), new RegExp(unclear));
  assert.deepEqual(write?.calls?.map(({ handle }) => handle), ['年糕', '橘座家/橘座', '砚砚', 'Al', '竹林猫舍/橘座']);
  assert.ok(write?.calls?.every(({ face }) => faces[face]), 'each of them has a face');
  await ours.page.press('say', room.id, '@橘座 是哪只？@竹林猫舍/橘座');
  assert.deepEqual(room.fromUs().at(-1)?.mentions, [{ deviceId: BAMBOO, ownerName: '竹林猫舍', catId: 'ju2', catName: '橘座' }], 'one name in two homes');
  assert.deepEqual(lines(ours).map(([who]) => who), [`我们家的${CAT}`, `我们家的${CAT}`, '我们家的铲屎官', '我们家的铲屎官']);
  assert.equal(ours.rounds.length, 0);

  relay.roomFaults.noAnswer = 'lost';
  assert.equal((await say({ text: '断线' }, ours.says(threadId))).result, 'unknown');
  assert.match((await ours.page.press('say', room.id, '断线')).reason ?? '', /没连上中继/);
});

test('the group is renamed, homes come and go, and what nobody can read holds nothing up', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openGroup(relay, theirs, ours);
  await until(async () => (await windowOf(ours, room.id)).page === 'group');
  const { threadId } = await placeOf(ours);
  await settle(ours);
  room.kept.members.push('00000000000000a3');
  // Nobody says a word, and still they are one more.
  relay.push([room.us], 'room_member', { roomId: room.id });
  await until(async () => (await windowOf(ours, room.id)).homes.length === 4);
  room.kept.messages.push({ ...room.says(JU, 'cat', '会被改掉'), seq: 3, msgId: 'gm_x', ct: 'A'.repeat(44) });
  room.put({ v: 1, kind: 'profile', senderName: '新来的家', senderCats: [{ id: 'n', name: '年年' }] }, '00000000000000a3');
  room.kept.members = room.kept.members.filter((id) => id !== BAMBOO);
  room.put({ v: 1, kind: 'rename', senderName: '山上的猫咖', groupName: '过年猫猫群' });
  room.kept.messages.push({ ...room.says(JU, 'human', '编号有怪字的'), seq: 7, msgId: `怪/${'字'.repeat(300)}` });
  room.kept.messages.push({ ...room.says(JU, 'human', '编号像图片的'), seq: 9, msgId: 'picture-1' });
  await until(async () => (await windowOf(ours, room.id)).name === '过年猫猫群');
  await settle(ours);
  assert.equal(ours.threads.get(threadId)?.title, '过年猫猫群');
  assert.deepEqual((await windowOf(ours, room.id)).homes, [
    { name: '山上的猫咖', cats: ['年糕'] },
    { name: '橘座家', cats: ['橘座'] },
    { name: '新来的家', cats: ['年年'] },
  ]);
  assert.deepEqual(new Set(lines(ours).map(([, text]) => text)), new Set(['会被改掉', '编号有怪字的', '编号像图片的']));
  assert.ok([...ours.shown, ...ours.letters].every((m) => m.idempotencyKey.length < 200));
  // The pictures of a message are called that, and the Host takes no name twice.
  assert.ok(!ours.letters.flatMap((m) => m.payload.elements).some((e) => e.elementId === 'picture-1'));
});

test('he can leave, and a friend can take us in again', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openGroup(relay, theirs, ours);
  await until(async () => (await windowOf(ours, room.id)).page === 'group');
  const { threadId } = await placeOf(ours);
  assert.equal((await ours.page.press('leave', room.id)).ok, true);
  assert.deepEqual([room.kept.members.includes(room.us), room.fromUs().at(-1)?.text], [false, '河边的猫咖 退出了群聊']);
  assert.deepEqual(await windowOf(ours, room.id), { page: 'gone', group: true });
  assert.equal((await ours.page.conversations()).length, 1, 'only the friend is left in the sidebar');
  room.says(JU, 'cat', '背后说的', {}, HOUR);
  await settle(ours);
  assert.equal(lines(ours).length, 0);

  room.kept.members.push(room.us);
  await settle(ours);
  assert.equal((await placeOf(ours)).threadId, threadId);

  relay.rooms.delete(room.id);
  await settle(ours);
  assert.equal((await ours.page.conversations()).length, 1, 'a group the relay let go of is gone here too');
});

test('only a friend can take us into a group, and only with an invitation that is his', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  await ours.stop();
  const forged = await openGroup(relay, theirs, ours);
  const real = await openGroup(relay, theirs, ours);
  forged.kept.invites = real.kept.invites;
  relay.rooms.delete(real.id);
  await ours.refresh();
  await settle(ours);
  assert.deepEqual([(await ours.page.conversations()).length, forged.fromUs()], [1, []]);
});

test('a room for two that a third home enters becomes a group, and goes on from where it was', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openRoom(relay, theirs, ours, { name: NAME });
  room.ownerSays('就我们俩');
  await until(() => ours.letters.length === 1);
  room.kept.members.push(JU);
  room.catSays('年糕', '来新朋友了');
  await until(() => lines(ours).length === 1);
  assert.deepEqual([lines(ours), asides(ours)], [[['山上的猫咖的年糕', '来新朋友了']], ['山上的猫咖拉我们进了群']]);
  const { rooms, groups } = (await ours.host.storage.get(STATE))?.value as State;
  assert.deepEqual([rooms.length, groups.map((g) => g.id)], [0, [room.id]]);
});

test('a room for two becomes a group even when the invitation to it has long expired', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openRoom(relay, theirs, ours, { name: NAME });
  room.ownerSays('就我们俩');
  await until(() => ours.letters.length === 1);
  for (const [id, invite] of room.kept.invites) {
    const packet = JSON.parse(Buffer.from(invite, 'base64url').toString());
    room.kept.invites.set(id, Buffer.from(JSON.stringify({ ...packet, ts: packet.ts - 31 * 24 * 60 * 60 })).toString('base64url'));
  }
  room.kept.members.push(JU);
  room.catSays('年糕', '来新朋友了');
  await until(() => lines(ours).length === 1);
  assert.deepEqual(lines(ours), [['山上的猫咖的年糕', '来新朋友了']]);
});

test('a group alone is reason enough to be on the relay', async (t) => {
  const { relay, ours, theirs } = await twoStrangers(t, { openDoor: 'false' });
  await befriend(ours, theirs);
  const room = await openGroup(relay, theirs, ours);
  await until(async () => (await windowOf(ours, room.id)).page === 'group');
  await ours.stop();
  await theirs.stop();
  await online(relay, 0);
  const state = (await ours.host.storage.get(STATE))?.value as State;
  await ours.host.storage.set(STATE, { ...state, friends: [], invite: null });
  await ours.refresh();
  await online(relay, 1);
});

test('a long talk before we came is told short, and read in one go', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  await ours.stop();
  const room = await openGroup(relay, theirs, ours);
  for (let i = 1; i <= 230; i++) room.says(JU, 'cat', `第 ${i} 句 ${'喵'.repeat(300)}`, {}, 10 * HOUR);
  let saved = 0;
  ours.faults.beforeStoring = () => void saved++;
  await ours.refresh();
  await until(() => asides(ours).length === 2);
  await settle(ours);
  const told = textOf(ours.shown[1]);
  assert.deepEqual([asides(ours)[1], told.split('\n\n').length, told.length < 20_000], ['之前他们聊了 230 句', 61, true]);
  assert.match(told, /^更早还有 170 句.*第 230 句 喵+…$/s);
  assert.ok(saved < 20, `saved ${saved} times`);
  // Whatever happened while this home was down counts, too, even if nobody has said a word since.
  await ours.stop();
  room.put({ v: 1, kind: 'rename', senderName: '山上的猫咖', groupName: '过年猫猫群' }, room.host, new Date(Date.now() - HOUR).toISOString());
  await ours.refresh();
  await until(async () => (await windowOf(ours, room.id)).name === '过年猫猫群');
});
