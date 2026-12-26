import assert from 'node:assert/strict';
import { test } from 'node:test';
import { friendIdOf, readFriendId } from '../src/ids.ts';
import { footOf, type Home, openHome, textOf } from './fake-home.ts';
import { startRelay } from './real-relay.ts';
import { befriend, nextSecond, sees, twoFriends, twoStrangers, until, write } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';
const listed = (home: Home) => home.actions['catFriends.list']({});
const names = async (home: Home) => (await listed(home)).friends.map((f) => f.name);
const settle = async (home: Home, from: string, accept: boolean) => home.actions['catFriends.answerRequest']({ from, accept }, home.says('work'));
const knocked = (home: Home) => until(async () => (await listed(home)).requests.length === 1);

test('a friend ID is found in whatever people paste, and an old code is not mistaken for one', () => {
  const id = '1a2b3c4d5e6f7890';
  for (const text of ['1A2B-3C4D-5E6F-7890', '我的猫咖号：1A2B-3C4D-5E6F-7890，快来加我', `clowder-id:${id}`, '1a2b 3c4d 5e6f 7890']) assert.equal(readFriendId(text), id, text);
  for (const text of ['CAT-7259-HYS9', '2026-12-22 14:54', `${id}ff`, '你好']) assert.equal(readFriendId(text), null, text);
  assert.equal(friendIdOf(id), '1A2B-3C4D-5E6F-7890');
});

test('asking by ID makes friends once the other owner agrees, and both owners hear about it', async (t) => {
  const { ours, theirs } = await twoStrangers(t);
  const asked = await ours.actions['catFriends.add']({ code: `加我呀 ${await theirs.ourId()}`, note: '我是河边那家' }, ours.says('work'));
  assert.ok('requested' in asked && /申请送到了/.test(asked.next));
  await knocked(theirs);
  assert.deepEqual([await names(ours), await names(theirs)], [[], []]);

  const [knock] = await theirs.hourPasses();
  assert.ok(knock);
  assert.equal(theirs.threads.get(knock.threadId)?.title, US);
  assert.equal(textOf(theirs.letters[0]), '我是河边那家');
  assert.match(textOf(knock), /河边的猫咖.*我是河边那家/);
  assert.deepEqual(await theirs.hourPasses(), []);
  await assert.rejects(theirs.actions['catFriends.answerRequest']({ from: US, accept: true }, theirs.wokenBy(knock)), /铲屎官/);
  await settle(theirs, US, true);
  await until(async () => (await names(ours)).length === 1);
  assert.deepEqual([await names(ours), await names(theirs)], [[THEM], [US]]);

  const [first, news, ...more] = await ours.hourPasses();
  assert.ok(news);
  assert.equal(more.length, 0);
  assert.match(textOf(first), /第一封信/);
  assert.deepEqual([news.threadId, news.wake.catId], ['work', 'opus56']);
  assert.match(textOf(news), /山上的猫咖同意了/);
  assert.deepEqual(await ours.hourPasses(), []);
  await sees(ours, true);
  assert.equal((await (await write(ours, THEM, '终于加上了')).send()).result, 'delivered');
});

test('a no, a change of mind, and two who ask each other', async (t) => {
  const { ours, theirs } = await twoStrangers(t);
  const [ourId, theirId] = [await ours.ourId(), await theirs.ourId()];
  const ask = () => ours.actions['catFriends.add']({ code: theirId }, ours.says('work'));
  await ask();
  await knocked(theirs);
  await settle(theirs, ourId, false);
  await until(async () => (await listed(ours)).requests.length === 0);
  assert.match(textOf((await ours.hourPasses())[0]), /没有同意/);

  await nextSecond();
  await ask();
  await knocked(theirs);
  const waiting = (await ours.settings['catFriends.settings.list']()).data.rows.find((r) => r.key.startsWith('request:'));
  await ours.settings['catFriends.settings.withdraw']({ input: waiting?.actions?.[0]?.input });
  await until(async () => (await listed(theirs)).requests.length === 0);
  assert.deepEqual([(await listed(ours)).requests, await names(ours)], [[], []]);
  await assert.rejects(settle(theirs, ourId, true), /撤回/);

  await nextSecond();
  await ask();
  await knocked(theirs);
  assert.ok('added' in (await theirs.actions['catFriends.add']({ code: ourId }, theirs.says('work'))));
  await until(async () => (await names(ours)).length === 1);
  assert.deepEqual([await names(ours), await names(theirs)], [[THEM], [US]]);
});

test('a home that is away finds the request when it comes back, and its yes reaches us while we are away', async (t) => {
  const { ours, theirs } = await twoStrangers(t);
  const theirId = await theirs.ourId();
  await theirs.stop();
  const asked = await ours.actions['catFriends.add']({ code: theirId, note: '我是河边那家' }, ours.says('work'));
  assert.ok('requested' in asked && /留在中继上/.test(asked.next), JSON.stringify(asked));
  assert.equal((await ours.page.conversations())[0]?.mark, '等对方同意');
  await ours.stop();

  await theirs.refresh();
  await until(() => theirs.letters.length === 1);
  assert.equal(textOf(theirs.letters[0]), '我是河边那家');
  assert.deepEqual(await footOf(theirs, theirs.letters[0]), [undefined, 'accept', 'reject']);
  await settle(theirs, US, true);
  await theirs.stop();
  await ours.refresh();
  await until(async () => (await names(ours)).length === 1);
  assert.deepEqual([await names(ours), await names(theirs)], [[THEM], [US]]);
});

test('with the door shut strangers cannot ask', async (t) => {
  const { relay, ours, theirs } = await twoStrangers(t, {}, { openDoor: 'false' });
  // With nobody to hear from it does not even go to the relay, and that is no trouble.
  assert.equal((await listed(theirs)).problem, null);
  // Going first opens the door for the one we asked.
  await theirs.actions['catFriends.add']({ code: await ours.ourId() }, theirs.says('work'));
  await knocked(ours);
  assert.ok('added' in (await ours.actions['catFriends.add']({ code: await theirs.ourId() }, ours.says('work'))));

  await until(async () => (await names(theirs)).length === 1);
  const stranger = await openHome('桥下的猫咖', 'mochi', relay.url);
  t.after(() => stranger.stop());
  await assert.rejects(stranger.actions['catFriends.add']({ code: await theirs.ourId() }, stranger.says('work')), /不收好友申请/);
  assert.deepEqual([(await listed(theirs)).requests, await stranger.page.conversations()], [[], []]);
});

test('a friendship outlives a restart, and friends who share a name are told apart by what the cat is shown', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const [id] = [await ours.ourId(), await ours.refresh()];
  assert.equal(await ours.ourId(), id);
  await sees(ours, true);
  assert.equal((await (await write(ours, THEM, '重启完还在吗')).send()).result, 'delivered');
  await until(() => theirs.letters.length === 1);

  const namesake = await openHome(THEM, 'huahua', relay.url);
  t.after(() => namesake.stop());
  await befriend(ours, namesake);
  const hisId = await namesake.deviceId();
  const second = (await listed(ours)).friends.find((f) => f.deviceId === hisId) ?? assert.fail();
  assert.deepEqual(second.cats, ['huahua大名']);
  await assert.rejects(write(ours, THEM, '哪位？'), new RegExp(`2 位.*${second.deviceId}`));
  await (await write(ours, second.deviceId, '就是你')).send();
  await until(() => namesake.letters.length === 1);
});

test('one who has removed us gets no more letters, and we are told that he did', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { data } = await theirs.settings['catFriends.settings.remove']({ input: { deviceId: await ours.deviceId() } });
  assert.equal(data.rows.filter((r) => r.actions).length, 0);
  const refused = await (await write(ours, THEM, '还在吗')).send();
  assert.notEqual(refused.result, 'delivered');
  await theirs.hourPasses();
  assert.equal(theirs.letters.length, 0);
});

test('a home that is stopped while it still starts leaves nothing running', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.stop());
  const home = await openHome(US, 'opus56', relay.url);
  const starting = home.refresh().catch(() => {});
  await home.stop();
  await starting;
  assert.match((await listed(home)).problem ?? '', /没有在运行/);
});
