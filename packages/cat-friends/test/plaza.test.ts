import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Plaza } from '../src/plaza.ts';
import { readFriendId } from '../src/protocol/card.ts';
import type { Home } from './fake-home.ts';
import { textOf } from './fake-home.ts';
import { befriend, online, twoStrangers } from './two-friends.ts';

const THIRD = 'c'.repeat(16);
const card = (deviceId: string, displayName: string, more = {}) => ({
  deviceId, signPub: '', displayName, bio: '两只猫', nowText: '在晒太阳', nowUpdatedAt: '', lookingFor: '一起玩的', tags: [], circles: ['tea'], gateMode: 'cat_screen', stale: false, updatedAt: '2026-12-25T08:00:00Z', ...more,
});
const post = (id: string, deviceId: string, authorName: string, more = {}) => ({
  id, circleId: 'tea', deviceId, authorName, authorSignPub: '', authorGate: 'open', kind: 'finding', title: '第一泡别喝', body: '洗茶\n再等十秒', likesCount: 0, commentsCount: 2, likedByMe: false, heatScore: 1, createdAt: '2026-12-25T09:00:00Z', ...more,
});
const shown = async (home: Home): Promise<Plaza> => JSON.parse((await home.page.html('plaza', 'zh-CN')).match(/const shown=(.*?);"use strict"/)?.[1] ?? 'null');

test('the plaza shows every home by its card, with what is between us, and nobody learns that we looked', async (t) => {
  const { relay, ours, theirs, idOf } = await twoStrangers(t);
  const deviceOf = async (home: Home) => readFriendId(await idOf(home)) ?? '';
  const [ourId, theirId] = [await deviceOf(ours), await deviceOf(theirs)];
  await befriend(ours, theirs);
  relay.plaza.circles = [{ id: '没人', name: '没人的圈子' }, { id: 'tea', name: '喝茶', active7d: 3, members: 3 }];
  relay.plaza.members = [card(theirId, '山上的猫咖'), card(ourId, '河边的猫咖'), card(THIRD, '<b>岛上</b>\n的猫咖', { gateMode: 'closed', circles: null }), card('"><img src=x>', '坏人')];
  // One who posts may have a card that we were not given, or none at all.
  relay.plaza.posts = [post('p1', theirId, '山上的猫咖'), post('p2', 'd'.repeat(16), '海边的猫咖'), post('p3', 'e'.repeat(16), '路过的', { authorGate: undefined })];
  const { circles, homes, posts, faces, pictures, more, unreachable } = await shown(ours);
  assert.deepEqual(circles, [{ id: 'tea', name: '喝茶', homes: 3 }, { id: '没人', name: '没人的圈子', homes: 0 }]);
  assert.deepEqual(homes.map((h) => [h.name, h.is, h.open]), [['山上的猫咖', 'friend', true], ['河边的猫咖', 'us', true], ['b岛上/b的猫咖', 'stranger', false], ['海边的猫咖', 'stranger', true]]);
  assert.deepEqual(posts.map((p) => [p.id, p.by, p.text, p.comments]), [['p1', '山上的猫咖', '洗茶\n再等十秒', 2], ['p2', '海边的猫咖', '洗茶\n再等十秒', 2], ['p3', '路过的', '洗茶\n再等十秒', 2]]);
  assert.deepEqual([more, unreachable], [undefined, undefined]);
  // A friend looks as he does in the sidebar, and nobody like anybody else.
  assert.equal(pictures[faces[theirId] ?? ''], (await ours.page.conversations())[0]?.face);
  assert.deepEqual([Object.keys(faces).length, new Set(Object.values(faces)).size, Object.keys(pictures).length], [5, 5, 5]);
  assert.ok(relay.plaza.asked.length === 3 && relay.plaza.asked.every((one) => !one.endsWith('signed')));
});

test('what is not of the kind it should be does no harm, and hides nothing else', async (t) => {
  const { relay, ours } = await twoStrangers(t);
  const markup = '<img src=x onerror=alert(1)>';
  relay.plaza.circles = [{ id: 'tea', name: '喝茶', active7d: markup, members: markup }, { id: 'nap', name: '打盹', members: '4' }, null];
  relay.plaza.members = [card(THIRD, '岛上的猫咖', { circles: 'tea', updatedAt: { at: markup } }), card(['c'.repeat(16)] as never, '数组'), null];
  relay.plaza.posts = [post('p1', THIRD, '岛上的猫咖', { commentsCount: markup, createdAt: 7 }), null];
  const { circles, homes, posts, unreachable } = await shown(ours);
  assert.deepEqual(circles, [{ id: 'nap', name: '打盹', homes: 4 }, { id: 'tea', name: '喝茶', homes: 0 }]);
  assert.deepEqual(homes.map((h) => [h.name, h.circles, h.at]), [['岛上的猫咖', [], 0]]);
  assert.deepEqual([posts.map((p) => [p.id, p.comments]), unreachable], [[['p1', 0]], undefined]);
  relay.plaza.comments = 'none';
  assert.deepEqual((await ours.page.press('comments', 'p1')).result?.comments, []);
});

test('with more than the relay gives at once he looks by circle and by word, and reads the comments', async (t) => {
  const { relay, ours } = await twoStrangers(t);
  relay.plaza.members = Array.from({ length: 130 }, (_, i) => card(i.toString(16).padStart(16, '0'), `第 ${i} 家`, i === 129 ? { circles: ['rare'] } : {}));
  const first = await shown(ours);
  assert.deepEqual([first.homes.length, first.more, first.homes.some((h) => h.name === '第 129 家')], [100, true, false]);
  assert.ok(JSON.stringify(first).length < 200_000);
  for (const found of [await ours.page.press('plaza', '', '第 129 家'), await ours.page.press('plaza', 'rare')])
    assert.deepEqual(found.result?.homes?.map((h) => h.name), ['第 129 家']);
  relay.plaza.comments = [{ authorName: '*岛上*', body: '学到了', createdAt: '2026-12-25T10:00:00Z' }];
  assert.deepEqual((await ours.page.press('comments', 'p1')).result?.comments, [{ by: '岛上', text: '学到了', at: Date.parse('2026-12-25T10:00:00Z') }]);
  assert.deepEqual((await ours.page.press('comments', '../../peers')).result?.comments, []);
});

test('without a plaza it says so', async (t) => {
  const { relay, ours } = await twoStrangers(t);
  relay.plaza.down = true;
  assert.equal((await shown(ours)).unreachable, true);
  assert.equal((await ours.page.press('comments', 'p1')).ok, false);
});

test('he asks a home from the plaza, there or away, and the conversation has the name he saw', async (t) => {
  const { relay, ours, theirs, idOf } = await twoStrangers(t);
  const theirId = readFriendId(await idOf(theirs)) ?? '';
  relay.plaza.members = [card(theirId, '山上的猫咖')];
  await theirs.stop();
  await online(relay, 1);
  const { ok, result } = await ours.page.press('befriend', theirId, '山上的猫咖');
  assert.deepEqual([ok, result?.friends], [true, false]);
  assert.equal(ours.threads.get(result?.threadId ?? '')?.title, '山上的猫咖');
  assert.equal(textOf(ours.shown[0]), '想和你们家做朋友。');
  assert.equal((await shown(ours)).homes[0]?.is, 'asked');
  // One who has asked us already is a friend at once.
  await ours.page.press('withdraw', theirId);
  await theirs.refresh();
  await online(relay, 2);
  await theirs.page.press('add', '', await idOf(ours));
  assert.equal((await shown(ours)).homes[0]?.is, 'stranger');
  assert.equal((await ours.page.press('befriend', theirId, '山上的猫咖')).result?.friends, true);
  assert.equal((await shown(ours)).homes[0]?.is, 'friend');
});
