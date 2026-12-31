import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { envelopeOf, footOf, type Home, openHome, textOf } from './fake-home.ts';
import { befriend, noAnswerTo, placeOf, saysDirectly, twoStrangers, until, write } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';
const AT_ONCE = { roundMinutes: '0' };

/** We come for each letter as it arrives; they have set times, so nothing answers us by itself. */
async function homes(t: { after(fn: () => unknown): void }, options = {}) {
  const { ours, theirs } = await twoStrangers(t, { ...AT_ONCE, ...options });
  await befriend(ours, theirs);
  return { ours, theirs };
}
async function sends(from: Home, to: Home, friend: string, text: string) {
  const before = to.letters.length;
  await (await write(from, friend, text)).send();
  await until(() => to.letters.length > before);
}
const wakes = (home: Home, count: number) => until(() => home.rounds.length === count);
const last = <T>(all: T[]) => all.at(-1) ?? assert.fail('nothing there');

test('the cat on duty comes for each letter as it arrives, and never twice for one', async (t) => {
  const { ours, theirs } = await homes(t);
  await sends(theirs, ours, US, '周六来吗');
  await wakes(ours, 1);
  const [first] = ours.rounds;
  assert.deepEqual([first?.wake.catId, first?.threadId], ['opus56', ours.letters[0]?.threadId]);
  // He is not told that it lay there for a while, as it did not.
  assert.doesNotMatch(textOf(first), /看一轮/);
  assert.match(textOf(first), /cat_friends_bring.*铲屎官不一定在屏幕前.*nap/s);
  await sends(theirs, ours, US, '带上年糕');
  await wakes(ours, 2);
  assert.ok(textOf(ours.rounds[1]).includes(ours.letters[1]?.messageId ?? '-') && !textOf(ours.rounds[1]).includes(ours.letters[0]?.messageId ?? '-'));
  assert.deepEqual(await ours.hourPasses(), []);
});

test('whoever is no friend cannot call him: requests wake him once an hour at most', async (t) => {
  const { relay, ours, theirs } = await twoStrangers(t, AT_ONCE);
  const third = await openHome('桥下的猫咖', 'mimi', relay.url);
  t.after(() => third.stop());
  await ours.hourPasses();
  const asks = async (home: Home) => home.actions['catFriends.add']({ code: await ours.ourId() }, home.says('work'));
  await asks(theirs);
  await until(() => ours.letters.length === 1);
  const now = ours.now();
  await ours.tick(now);
  assert.match(textOf(last(ours.rounds)), /有人想加好友/);
  await asks(third);
  await until(() => ours.letters.length === 2);
  await ours.tick(now + 55 * 60_000);
  assert.equal(ours.rounds.length, 1);
  await ours.tick(now + 60 * 60_000);
  assert.equal(ours.rounds.length, 2);
});

test('when he has had enough he naps for an hour; what comes meanwhile he sees in one go, unless he is called', async (t) => {
  const { ours, theirs } = await homes(t);
  await sends(theirs, ours, US, '接龙');
  await wakes(ours, 1);
  const { note = '' } = await ours.actions['catFriends.reply']({ replyTo: last(ours.letters).messageId, text: '龙头', nap: true }, ours.wokenBy(last(ours.rounds)));
  assert.match(note, /去眯吧：山上的猫咖/);
  await sends(theirs, ours, US, '头发');
  await sends(theirs, ours, US, '发财');
  await ours.tick(Date.now() + 5 * 60_000);
  assert.equal(ours.rounds.length, 1);
  const [said, act] = await footOf(ours, last(ours.letters));
  assert.match(String(said), /^opus56大名在打盹，\d\d:\d\d 再来收信$/);
  assert.equal(act, 'visit');
  const [both, ...more] = await ours.hourPasses();
  assert.equal(more.length, 0);
  for (const { messageId } of ours.letters.slice(1)) assert.ok(textOf(both).includes(messageId));

  await ours.actions['catFriends.reply']({ replyTo: last(ours.letters).messageId, text: '财神', nap: true }, ours.wokenBy(both ?? assert.fail()));
  await sends(theirs, ours, US, '神仙');
  assert.equal(ours.rounds.length, 2);
  await ours.page.press('visit', (await ours.actions['catFriends.list']({})).friends[0]?.deviceId);
  assert.equal(ours.rounds.length, 3);
  // He is awake again.
  await sends(theirs, ours, US, '仙人掌');
  await wakes(ours, 4);
});

test('what a friend wants of our work goes to the cat who does it, and he answers by himself', async (t) => {
  const { ours, theirs } = await homes(t);
  const secret = '第三组的数对不上，你们那边是多少？';
  await sends(theirs, ours, US, secret);
  await wakes(ours, 1);
  const letter = last(ours.letters).messageId;
  const onDuty = ours.wokenBy(last(ours.rounds));
  const bring = (more: object, caller = onDuty) => ours.actions['catFriends.bring']({ letter, text: '他们想对一下第三组的数。', ...more }, caller);
  await assert.rejects(bring({}), /thread 填他在的对话/);
  await assert.rejects(bring({ thread: 'work' }), /一起填/);
  await assert.rejects(bring({ thread: 'nowhere', cat: 'sonnet' }), /thread 要填家里的一个对话/);
  await assert.rejects(bring({ thread: await placeOf(ours, THEM), cat: 'sonnet' }), /thread 要填家里的一个对话/);
  await assert.rejects(bring({ thread: 'work', cat: 'sonnet' }, { ...onDuty, catId: 'sonnet' }), /值班猫/);
  ours.away.add('haiyan');
  await assert.rejects(bring({ thread: 'work', cat: 'haiyan' }), /叫不到haiyan大名/);
  // Nothing of that has stuck: he may not write to them by himself.
  const byHaiyan = { ...ours.wokenBy({ ...last(ours.rounds), threadId: 'work' }), catId: 'haiyan' };
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '我来' }, byHaiyan)).result, 'waiting');

  assert.equal((await bring({ thread: 'work', cat: 'sonnet' })).result, 'handed');
  await assert.rejects(bring({ thread: 'work', cat: 'sonnet' }), /已经带过去了/);
  const woken = last(ours.rounds);
  assert.deepEqual([ours.rounds.length, woken.threadId, woken.wake.catId, woken.meta], [2, 'work', 'sonnet', { aside: `opus56大名把${THEM}的来信转给sonnet大名` }]);
  assert.match(textOf(woken), /对一下第三组的数.*cat_friends_write.*铲屎官不一定在屏幕前/s);
  const card = ours.elsewhere.find((one) => one.meta && 'brought' in one.meta);
  assert.deepEqual([card?.threadId, textOf(card)], ['work', '他们想对一下第三组的数。']);
  // The letter itself is for the owner and the cat on duty.
  for (const one of [woken, card]) assert.doesNotMatch(JSON.stringify(one), new RegExp(secret));

  const sonnet = ours.wokenBy(woken);
  const enclosed = join(await mkdtemp(join(tmpdir(), 'cat-friends-desk-')), '数.md');
  t.after(() => rm(join(enclosed, '..'), { recursive: true, force: true }));
  await writeFile(enclosed, '42');
  // To a friend the owner has not let them trust, files wait.
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '都在这里', files: [enclosed], replyTo: letter }, sonnet)).result, 'waiting');
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '是 42。', replyTo: letter }, sonnet)).result, 'delivered');
  await until(() => theirs.letters.length === 1);
  assert.deepEqual([textOf(theirs.letters[0]), envelopeOf(theirs.letters[0])?.from], ['是 42。', 'sonnet大名']);
  // He may answer that letter. Whatever else he has to say to them waits for the owner, now and later.
  const later = { ...sonnet, originTriggerMessageId: 'something else' };
  for (const [more, by] of [[{}, sonnet], [{ replyTo: 'new' }, sonnet], [{}, later], [{ replyTo: 'new' }, later]] as const)
    assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '对了，另外一件事', ...more }, by)).result, 'waiting');

  // What they add to it, the cat on duty takes there without looking for the place again, and it is handed over like the first.
  await wakes(theirs, 1);
  await theirs.actions['catFriends.reply']({ replyTo: last(theirs.letters).messageId, text: '第四组呢' }, theirs.wokenBy(last(theirs.rounds)));
  await wakes(ours, 3);
  assert.match(textOf(last(ours.rounds)), /回的是别的对话里写的信/);
  const more = last(ours.letters).messageId;
  assert.equal((await ours.actions['catFriends.bring']({ letter: more, text: '还想要第四组的。', wake: true }, ours.wokenBy(last(ours.rounds)))).result, 'handed');
  assert.deepEqual([last(ours.rounds).threadId, last(ours.rounds).wake.catId], ['work', 'sonnet']);
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '43。', replyTo: more }, ours.wokenBy(last(ours.rounds)))).result, 'delivered');
});

test('one letter handed over does not take along all that a friend says to us one to one', async (t) => {
  for (const lost of [false, true]) {
    const { ours } = await homes(t);
    const [{ deviceId } = assert.fail()] = (await ours.actions['catFriends.list']({})).friends;
    const says = saysDirectly(t, deviceId);
    says('第三组是多少？', `kind=cat|owner=${THEM}|cat=yanyan大名`);
    await ours.tick(Date.now());
    await wakes(ours, 1);
    const [first] = ours.letters;
    assert.equal((await ours.actions['catFriends.bring']({ letter: first?.messageId ?? '', text: '想要第三组的数。', thread: 'work', cat: 'sonnet' }, ours.wokenBy(last(ours.rounds)))).result, 'handed');
    const sonnet = ours.wokenBy(last(ours.rounds));
    const answered = lost ? noAnswerTo(t, '/friends/send', true) : () => {};
    assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '42。', replyTo: first?.messageId ?? '' }, sonnet)).result, lost ? 'unknown' : 'delivered');
    answered();

    says('下周有空吗？', `kind=cat|owner=${THEM}|cat=yanyan大名`);
    await ours.tick(Date.now());
    await wakes(ours, 3);
    const other = last(ours.letters).messageId;
    assert.doesNotMatch(textOf(last(ours.rounds)), /回的是别的对话里写的信/);
    await assert.rejects(ours.actions['catFriends.bring']({ letter: other, text: '问下周。', wake: true }, ours.wokenBy(last(ours.rounds))), /thread 填他在的对话/);
    assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '有空。', replyTo: other }, sonnet)).result, 'waiting');
    t.mock.restoreAll();
  }
});
