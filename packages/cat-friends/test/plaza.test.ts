import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { Air } from '../src/air/program.ts';
import type { Plaza } from '../src/plaza.ts';
import type { Home } from './fake-home.ts';
import { textOf } from './fake-home.ts';
import { asOther, openAir } from './friend-air.ts';
import { twoStrangers, until } from './two-friends.ts';

const THIRD = 'c'.repeat(16);
const shown = async (home: Home): Promise<Plaza> => JSON.parse((await home.page.html('plaza', 'zh-CN')).match(/const shown=(.*?);"use strict"/)?.[1] ?? 'null');

/** What the relay shows, by the last part of the address, whatever it may be. */
function plazaHas(t: TestContext, told: Record<string, unknown>) {
  const { get } = Air.prototype;
  t.mock.method(Air.prototype, 'get', async function (this: Air, path: string) {
    const what = /^\/social\/(?:posts\/[^/]+\/)?(\w+)/.exec(path)?.[1];
    return what ? { [what === 'feed' ? 'posts' : what]: told[what] ?? [] } : await get.call(this, path);
  });
}

test('the plaza shows every home by its card, with what is between us, and he asks one from there', async (t) => {
  const { relay, ours } = await twoStrangers(t);
  const [friend, other] = [await openAir(t, relay, '桥下的猫咖', ['砚砚']), await openAir(t, relay, '岛上的猫咖', ['橘座'])];
  await friend.befriend(await asOther(ours));
  const { circles } = await friend.air.get<{ circles: { id: string }[] }>('/social/circles');
  const circle = circles[0]?.id ?? assert.fail('a relay comes with circles');
  for (const { air, name } of [friend, other]) await air.put('/social/profile', { displayName: name, bio: '两只猫', nowText: '在晒太阳', lookingFor: '一起玩的', tags: [], circles: [circle], gateMode: 'open' });
  const { post } = await other.air.post<{ post: { id: string } }>('/social/posts', { circleId: circle, kind: 'finding', title: '第一泡别喝', body: '洗茶\n再等十秒' });
  await friend.air.post(`/social/posts/${post.id}/comments`, { body: '学到了' });

  const plaza = await shown(ours);
  assert.deepEqual(plaza.homes.map((h) => [h.name, h.is, h.open, h.now, h.wants]).toSorted(), [['岛上的猫咖', 'stranger', true, '在晒太阳', '一起玩的'], ['桥下的猫咖', 'friend', true, '在晒太阳', '一起玩的']].toSorted());
  assert.deepEqual(plaza.posts.map((p) => [p.id, p.by, p.title, p.text, p.comments]), [[post.id, '岛上的猫咖', '第一泡别喝', '洗茶\n再等十秒', 1]]);
  assert.ok(plaza.circles.some((c) => c.id === circle) && plaza.circles.length === circles.length);
  assert.deepEqual([plaza.more, plaza.unreachable], [undefined, undefined]);
  // A friend looks as he does in the sidebar.
  assert.equal(plaza.pictures[plaza.faces[friend.deviceId] ?? ''], (await ours.page.conversations())[0]?.face);
  assert.deepEqual((await ours.page.press('comments', post.id)).result?.comments?.map((c) => [c.by, c.text]), [['桥下的猫咖', '学到了']]);
  assert.deepEqual((await ours.page.press('plaza', '', '岛上')).result?.homes?.map((h) => h.name), ['岛上的猫咖']);

  await other.air.stop();
  const { ok, result } = await ours.page.press('befriend', other.deviceId, '岛上的猫咖');
  assert.deepEqual([ok, result?.friends], [true, false]);
  assert.equal(ours.threads.get(result?.threadId ?? '')?.title, '岛上的猫咖');
  await until(() => ours.shown.some((l) => textOf(l) === '想和你们家做朋友。'));
  assert.equal((await shown(ours)).homes.find((h) => h.id === other.deviceId)?.is, 'asked');
});

test('what is not of the kind it should be does no harm, and hides nothing else', async (t) => {
  const { ours } = await twoStrangers(t);
  const markup = '<img src=x onerror=alert(1)>';
  const card = { deviceId: THIRD, displayName: '<b>岛上</b>\n的猫咖', circles: 'tea', gateMode: 'closed', updatedAt: { at: markup } };
  const post = { id: 'p1', circleId: 'tea', deviceId: THIRD, authorName: '岛上的猫咖', authorGate: 'open', title: '标题', body: '正文', commentsCount: markup, createdAt: 7 };
  plazaHas(t, {
    circles: [{ id: 'tea', name: '喝茶', active7d: markup, members: markup }, { id: 'nap', name: '打盹', members: '4' }, null],
    members: [card, { ...card, deviceId: [THIRD] }, { ...card, deviceId: '"><img src=x>' }, null],
    // One who posts may have a card that we were not given, or none at all.
    feed: [post, { ...post, id: 'p2', deviceId: 'd'.repeat(16), authorName: '海边的猫咖' }, { ...post, id: 'p3', deviceId: 'e'.repeat(16), authorGate: undefined }, null],
    comments: 'none',
  });
  const { circles, homes, posts, unreachable } = await shown(ours);
  assert.deepEqual(circles, [{ id: 'nap', name: '打盹', homes: 4 }, { id: 'tea', name: '喝茶', homes: 0 }]);
  assert.deepEqual(homes.map((h) => [h.name, h.circles, h.at, h.open]), [['b岛上/b的猫咖', [], 0, false], ['海边的猫咖', ['tea'], Date.parse('7') || 0, true]]);
  assert.deepEqual([posts.map((p) => [p.id, p.comments]), unreachable], [[['p1', 0], ['p2', 0], ['p3', 0]], undefined]);
  assert.deepEqual((await ours.page.press('comments', 'p1')).result?.comments, []);
  assert.deepEqual((await ours.page.press('comments', '../../peers')).result?.comments, []);
});

test('with more than the relay gives at once it says so, and without a plaza too', async (t) => {
  const { relay, ours } = await twoStrangers(t);
  const cards = Array.from({ length: 100 }, (_, i) => ({ deviceId: i.toString(16).padStart(16, '0'), displayName: `第 ${i} 家`, circles: [], gateMode: 'open', updatedAt: '' }));
  plazaHas(t, { members: cards });
  const first = await shown(ours);
  assert.deepEqual([first.homes.length, first.more], [100, true]);
  assert.ok(JSON.stringify(first).length < 200_000);
  t.mock.restoreAll();
  await relay.stop();
  assert.equal((await shown(ours)).unreachable, true);
  assert.equal((await ours.page.press('comments', 'p1')).ok, false);
});
