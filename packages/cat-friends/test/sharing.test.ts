import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { Air, AirError } from '../src/air/program.ts';
import type { AirGroup } from '../src/air/shapes.ts';
import { patience } from '../src/handed.ts';
import { createCatFriendsPlugin } from '../src/index.ts';
import { cardsIn, envelopeOf, footOf, type Home, readIn } from './fake-home.ts';
import { asOther, type FriendAir, openAir, openGroup } from './friend-air.ts';
import { desk } from './place.ts';
import { noAnswerTo, twoFriends, twoStrangers, until } from './two-friends.ts';

const THEM = '桥下的猫咖';
const PAGE = Buffer.from('<!doctype html><h1>小游戏</h1>');
const NAME = '小游戏.html';
type Test = Pick<TestContext, 'mock'> & Parameters<typeof twoStrangers>[0];

/** Where the Host has put what he shares, under a name of its own, and what it hands in with it. */
async function handedIn(t: Test, key: string) {
  const { paths } = await desk(t, { 'work-7-v3.html': PAGE });
  return { files: [{ path: paths[0] ?? '', name: NAME }], key };
}

async function withAir(t: Test) {
  const { relay, ours } = await twoStrangers(t);
  const air = await openAir(t, relay, THEM, ['砚砚']);
  const us = await asOther(ours);
  await air.befriend(us);
  await ours.greeted();
  const room = async () => (await air.air.get<{ groups: AirGroup[] }>('/groups')).groups[0]?.id ?? '';
  return { relay, ours, air, room, came: async () => await arrived(air, await room(), us.deviceId) };
}

async function withGroup(t: Test) {
  const { relay, ours } = await twoStrangers(t);
  const { id, host, us } = await openGroup(t, relay, ours);
  await until(() => conversationOf(ours, id));
  await ours.greeted();
  return { relay, ours, id, host, came: () => arrived(host, id, us) };
}

/** What a home got from us in a room: the words, and each file with its name. */
async function arrived(air: FriendAir, room: string, us: string) {
  const all = (await air.read('group', room)).filter((m) => m.eventMeta?.title?.includes(`dev=${us}`));
  return await Promise.all(all.map(async ({ content, attachments = [] }) => [content, ...(await Promise.all(attachments.map(async ({ name, url = '' }) => `${name}: ${await air.air.file(url)}`)))]));
}
const IT = ['', `${NAME}: ${PAGE}`];

const conversationOf = async (home: Home, id: string) => (await home.page.conversations()).find((c) => c.write?.body.id === id);

/** In the words of 2.1.2, and of 2.1.3. */
const full = (newer = false) => new AirError(502, newer ? 'relay POST /relay/rooms/r1/files (500): full' : '上传群文件失败 (500): full');

/** The relay takes no files, and that program says so before anything else leaves. */
function noUploads(t: Test) {
  const { post } = Air.prototype;
  const mocked = t.mock.method(Air.prototype, 'post', async function (this: Air, to: string, body: object = {}) {
    if ('filePaths' in body) throw full();
    return await post.call(this, to, body);
  });
  return () => mocked.mock.restore();
}

/** What is said takes its time, until `go` is called. */
function slowly(t: Test, fails = false) {
  patience.ms = 50;
  t.after(() => (patience.ms = 20_000));
  let go = () => {};
  const free = new Promise<void>((resolve) => (go = resolve));
  const { post } = Air.prototype;
  t.mock.method(Air.prototype, 'post', async function (this: Air, to: string, body?: object) {
    if (to.endsWith('/messages')) await free.then(() => assert.ok(!fails, full(true)));
    return await post.call(this, to, body);
  });
  return go;
}

test('what he shares with a friend reaches the friend himself under its name, once however often it is handed in', async (t) => {
  const { ours, air, came, room } = await withAir(t);
  const more = await handedIn(t, 'one');
  const { name, write } = (await conversationOf(ours, air.deviceId)) ?? assert.fail();
  assert.deepEqual([name, write?.files], [THEM, { count: 8, each: 20 * 2 ** 20, total: 60 * 2 ** 20 }]);
  const share = () => ours.page.press('write', air.deviceId, '', more);
  const answers = await Promise.all([share(), share()]);
  assert.deepEqual(answers.map(({ ok, later, unsure }) => [ok, later, unsure]), Array(2).fill([true, undefined, undefined]));
  await until(async () => (await came()).length === 1);
  assert.deepEqual(await came(), [IT]);
  const [copy, ...others] = ours.shown;
  assert.equal(others.length, 0);
  assert.deepEqual([readIn(copy), cardsIn(copy).map((c) => c.fileName), envelopeOf(copy)?.to], ['（没写字，只有文件）', [NAME], THEM]);
  assert.deepEqual(await footOf(ours, copy), ['arrived']);

  await ours.refresh();
  assert.equal((await share()).ok, true);
  await air.air.patch(`/groups/${await room()}`, { wakePolicy: 'confirm' });
  await ours.page.press('write', air.deviceId, '给你玩', { ...more, key: 'two' });
  await ours.page.press('write', air.deviceId, '@砚砚 你也玩', { ...more, key: 'three' });
  await until(async () => (await came()).length === 3);
  assert.deepEqual((await came()).map(([words]) => words), ['', '给你玩', '@砚砚 你也玩']);
  await until(async () => (await air.calledBy(await room())).length === 1);
  assert.deepEqual([ours.rounds.length, ours.shown.length], [0, 3]);
});

test('in a group it says how many get it, and lies there once for all of them', async (t) => {
  const { ours, id, came } = await withGroup(t);
  const more = await handedIn(t, 'one');
  const { name, write } = (await conversationOf(ours, id)) ?? assert.fail();
  assert.deepEqual([name, write?.homes, write?.files.count], ['猫猫茶话会', 3, 8]);
  const share = () => ours.page.press('say', id, '大家来玩', more);
  const answers = await Promise.all([share(), share()]);
  assert.deepEqual(answers.map(({ ok, later }) => [ok, later]), Array(2).fill([true, undefined]));
  await ours.refresh();
  assert.equal((await share()).ok, true);
  assert.equal((await ours.page.press('say', id, '', { ...more, key: 'two' })).ok, true);
  await until(async () => (await came()).length === 2);
  assert.deepEqual(await came(), [['大家来玩', IT[1]], IT]);
  await until(() => ours.shown.length === 2);
  assert.deepEqual(ours.shown.map((l) => [readIn(l), cardsIn(l).map((c) => c.fileName)]), [['大家来玩', [NAME]], ['（没写字，只有文件）', [NAME]]]);
});

test('with the relay away it waits for the friend, and a group is told of nothing', async (t) => {
  const { relay, ours, id, host, came } = await withGroup(t);
  const more = await handedIn(t, 'one');
  await relay.stop();
  await until(async () => (await ours.actions['catFriends.list']({})).problem !== null);
  const toFriend = () => ours.page.press('write', host.deviceId, '', more);
  for (let i = 0; i < 2; i++) assert.deepEqual([(await toFriend()).ok, (await toFriend()).later], [true, true]);
  assert.equal((await footOf(ours, ours.shown[0]))[1], 'keep');
  const refused = await ours.page.press('say', id, '', more);
  assert.deepEqual([refused.ok, refused.unsure], [false, undefined]);
  assert.match(refused.reason ?? '', /没有发到群里/);
  await relay.start();
  await until(async () => (await footOf(ours, ours.shown[0]))[0] === 'arrived');
  assert.deepEqual([(await toFriend()).ok, (await toFriend()).later, ours.shown.length], [true, undefined, 1]);
  await until(async () => (await ours.page.press('say', id, '', more)).ok);
  await until(async () => (await came()).length === 1);
});

test('when nobody knows whether it left, it is not sent again, and is found if it did', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { deviceId } = (await ours.actions['catFriends.list']({})).friends[0] ?? assert.fail();
  await ours.page.press('write', deviceId, '开个头');
  const [one, two] = [await handedIn(t, 'one'), await handedIn(t, 'two')];
  const share = async (more: object) => {
    const { ok, unsure } = await ours.page.press('write', deviceId, '', more);
    return [ok, unsure];
  };
  let again = noAnswerTo(t, '/messages', false);
  assert.deepEqual(await share({ ...two, files: [{ ...two.files[0], name: '另一个.html' }] }), [false, true]);
  again();
  again = noAnswerTo(t, '/messages', true);
  assert.deepEqual(await share(one), [false, true]);
  again();
  await until(async () => (await footOf(ours, ours.shown[2]))[0] === 'arrived');
  assert.deepEqual([await share(one), await share(two)], [[true, undefined], [false, true]]);
  await ours.refresh();
  assert.deepEqual([await share(one), await share(two)], [[true, undefined], [false, true]]);
  await until(() => theirs.letters.length === 2);
  await ours.hourPasses();
  assert.deepEqual([theirs.letters.length, cardsIn(theirs.letters[1]).map((c) => c.fileName)], [2, [NAME]]);
});

test('the same in a group', async (t) => {
  const { ours, id, came } = await withGroup(t);
  const more = await handedIn(t, 'one');
  const again = noAnswerTo(t, '/messages', true);
  const share = async () => {
    const { ok, unsure } = await ours.page.press('say', id, '', more);
    return [ok, unsure];
  };
  assert.deepEqual(await share(), [false, true]);
  again();
  assert.deepEqual(await share(), [false, true]);
  await ours.refresh();
  assert.deepEqual(await share(), [false, true]);
  await until(() => ours.shown.length === 1);
  assert.deepEqual(await came(), [IT]);
});

test('what certainly did not leave can be tried again, from there or in the conversation', async (t) => {
  const { ours, id, host, came } = await withGroup(t);
  const more = await handedIn(t, 'one');
  const works = noUploads(t);
  const toFriend = (more: object) => ours.page.press('write', host.deviceId, '', more);
  for (const { ok, unsure, reason } of [await toFriend(more), await toFriend(more), await toFriend({ ...more, key: 'two' }), await ours.page.press('say', id, '', more)]) {
    assert.deepEqual([ok, unsure], [false, undefined]);
    assert.match(reason ?? '', /文件没传上去/);
  }
  assert.equal(ours.shown.length, 2);
  assert.deepEqual((await footOf(ours, ours.shown[0])).slice(1), ['send', 'keep']);
  works();
  assert.equal((await toFriend(more)).ok, true);
  assert.deepEqual([ours.shown.length, await footOf(ours, ours.shown[0])], [2, ['arrived']]);
  await ours.page.press('keep', envelopeOf(ours.shown[1])?.id);
  const dropped = await toFriend({ ...more, key: 'two' });
  assert.deepEqual([dropped.ok, dropped.unsure], [false, undefined]);
  assert.match(dropped.reason ?? '', /不寄/);
  assert.equal((await ours.page.press('say', id, '', more)).ok, true);
  await until(async () => (await came()).length === 1);
});

test('what takes long goes on without him, and the conversation tells how it went', async (t) => {
  const { ours, id, host, came } = await withGroup(t);
  const more = await handedIn(t, 'one');
  const go = slowly(t);
  const share = async (act: string, to: string) => {
    const { ok, later } = await ours.page.press(act, to, '', more);
    return [ok, later];
  };
  for (let i = 0; i < 2; i++) assert.deepEqual([await share('write', host.deviceId), await share('say', id)], Array(2).fill([true, true]));
  assert.deepEqual(await footOf(ours, ours.shown[0]), ['正在寄']);
  go();
  await until(async () => (await footOf(ours, ours.shown[0]))[0] === 'arrived');
  await until(async () => (await came()).length === 1 && ours.shown.length === 2);
  assert.deepEqual([await share('write', host.deviceId), await share('say', id)], Array(2).fill([true, undefined]));
  assert.deepEqual([ours.shown.length, (await came()).length], [2, 1]);
});

test('and if it comes to nothing then, the conversation says so', async (t) => {
  const { ours, id, host } = await withGroup(t);
  const more = await handedIn(t, 'one');
  const go = slowly(t, true);
  assert.equal((await ours.page.press('say', id, '', more)).later, true);
  assert.equal((await ours.page.press('write', host.deviceId, '', more)).later, true);
  const [letter] = ours.shown;
  go();
  await until(() => ours.shown.length === 3);
  assert.deepEqual(ours.shown.slice(1).map(readIn).sort(), ['刚才那封没寄出去：文件没传上去。', '刚才那条没发到群里：文件没传上去。']);
  assert.deepEqual((await footOf(ours, letter)).slice(1), ['send', 'keep']);
  assert.equal(ours.rounds.length, 0);
});

test('nor does it take the plugin down when that cannot be said either', async (t) => {
  const { ours, id, host } = await withGroup(t);
  const more = await handedIn(t, 'one');
  const go = slowly(t, true);
  const escaped: unknown[] = [];
  const caught = (error: unknown) => void escaped.push(error);
  process.on('unhandledRejection', caught);
  t.after(() => process.off('unhandledRejection', caught));
  assert.equal((await ours.page.press('say', id, '', more)).later, true);
  assert.equal((await ours.page.press('write', host.deviceId, '', more)).later, true);
  let refused = 0;
  const { send } = ours.host.messaging;
  t.mock.method(ours.host.messaging, 'send', async (input: Parameters<typeof send>[0]) => {
    if (!input.idempotencyKey.startsWith('cat-friends:told:')) return await send(input);
    refused++;
    throw new Error('the Host is away');
  });
  go();
  await until(() => refused === 2);
  await setTimeout(50);
  assert.deepEqual(escaped, []);
});

test('what was still on its way to the group when this plugin ended is told as well, once', async (t) => {
  const { ours, id } = await withGroup(t);
  const more = await handedIn(t, 'one');
  slowly(t);
  assert.equal((await ours.page.press('say', id, '', more)).later, true);
  await ours.stop();
  const next = await createCatFriendsPlugin().create().start(ours.host);
  t.after(() => next.stop());
  for (let i = 0; i < 2; i++) await until(async () => (await next.actions['catFriends.list']({})).problem === null).then(() => next.tick(Date.now()));
  assert.deepEqual(ours.shown.map(readIn), ['刚才那条断线了，不确定发出去没有。先别再发，问群里一声收到没有。']);
});

test('what may not leave is refused by its name', async (t) => {
  const { ours, air, came } = await withAir(t);
  const { files } = await handedIn(t, 'one');
  const share = async (more: object) => await ours.page.press('write', air.deviceId, '', { files, key: 'one', ...more });
  for (const path of ['work.html', '/nowhere/work.html']) {
    const { ok, unsure, reason } = await share({ files: [{ path, name: NAME }] });
    assert.deepEqual([ok, unsure], [false, undefined]);
    assert.ok(reason?.includes(NAME) && !reason.includes('nowhere'));
  }
  assert.match((await share({ files: [] })).reason ?? '', /空的/);
  assert.equal(ours.shown.length, 0);
  assert.deepEqual((await share({})).reason, undefined);
  await until(async () => (await came()).length === 1);
});
