import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Brought } from '../src/homeward.ts';
import { findFriend } from '../src/names.ts';
import type { Friend } from '../src/state.ts';
import { envelopeOf, footOf, type Home, textOf } from './fake-home.ts';
import { placeOf, twoFriends, until, write } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';
const broughtIn = (home: Home) => [...home.elsewhere, ...home.rounds].flatMap((one) => (one.meta && 'brought' in one.meta ? [{ ...one, brought: one.meta.brought as Brought }] : []));

/** Their cat sees to what came and answers the last of it. */
async function answers(theirs: Home, text: string, count: number) {
  await until(() => theirs.letters.length === count);
  const [round] = await theirs.hourPasses();
  await theirs.actions['catFriends.reply']({ replyTo: theirs.letters.at(-1)?.messageId ?? '', text }, theirs.wokenBy(round ?? assert.fail()));
}

test('what is asked in another conversation is answered there, in a sentence of the cat on duty; the letter is for the owner', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const place = await placeOf(ours, THEM);
  const sonnet = { ...ours.says('work'), catId: 'sonnet' };
  // His home and his name, not quite as they are written.
  const { result, note = '' } = await ours.actions['catFriends.write']({ friend: `@${THEM}`, toCat: 'YanYan大名', text: '周六谁先讲？' }, sonnet);
  assert.equal(result, 'delivered');
  assert.match(note, /opus56大名就把信带到这里，说一两句大意/);
  const [copy, ...more] = ours.elsewhere;
  assert.deepEqual([copy?.threadId, textOf(copy), envelopeOf(copy)?.thread, more.length], ['work', '周六谁先讲？', place, 0]);
  assert.equal(envelopeOf(copy)?.id, envelopeOf(ours.shown[0])?.id);

  const answer = '我先讲，讲雪兔子。';
  await answers(theirs, answer, 1);
  await until(() => ours.rounds.length === 1);
  const [woken] = ours.rounds;
  assert.deepEqual([woken?.threadId, woken?.wake.catId], [place, 'opus56']);
  assert.match(textOf(woken), /回的是别的对话里写的信.*cat_friends_bring/s);
  const by = ours.wokenBy(woken ?? assert.fail());
  const letter = ours.letters[0]?.messageId ?? '';
  const bring = (text: string, caller = by) => ours.actions['catFriends.bring']({ letter, text, wake: true }, caller);
  await assert.rejects(bring('他先讲', { ...by, catId: 'sonnet' }), /值班猫/);
  await assert.rejects(bring('他先讲', { ...by, threadId: 'work' }), /没有编号/);
  await assert.rejects(bring('讲'.repeat(301)), /原文别抄/);
  assert.equal((await bring('砚砚回信了：周六他先讲。')).result, 'brought');
  await assert.rejects(bring('再说一遍'), /已经带过去了/);

  const [there, ...others] = broughtIn(ours);
  assert.deepEqual([there?.threadId, there?.wake?.catId, there?.sender.name, textOf(there), others.length], ['work', 'sonnet', 'opus56大名', '砚砚回信了：周六他先讲。', 0]);
  const { at, ...envelope } = there?.brought.letter ?? assert.fail();
  assert.deepEqual([there?.brought.by, there?.brought.thread, there?.brought.message, envelope], ['opus56', place, letter, { id: ours.letters[0]?.idempotencyKey.slice('cat-friends:'.length), from: 'yanyan大名', home: THEM }]);
  assert.ok(at);
  assert.doesNotMatch(JSON.stringify(there), new RegExp(answer));
  // He hears of it once: where he asked.
  assert.equal((await ours.page.conversations())[0]?.came, undefined);
  assert.deepEqual(await ours.hourPasses(), []);
});

test('he writes to a friend from any conversation in his own words, and is told there what comes back', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const place = await placeOf(ours, THEM);
  const { calls, faces, path, hint, forCats } = await ours.page.elsewhere();
  assert.match(forCats, /cat_friends_write/);
  const [call, ...more] = calls;
  assert.deepEqual([call?.name, call?.home, call?.handle, call?.away, more.length, path, hint], ['yanyan大名', THEM, 'yanyan大名', undefined, 0, 'page/act', '你的原话，直接给他']);
  assert.match(faces[call?.face ?? ''] ?? '', /^data:image/);
  const { act, id, ...body } = call?.body ?? assert.fail();
  assert.equal((await ours.page.press(act, id, '周六来吗', { ...body, threadId: 'work' })).result?.result, 'posted');
  const [copy] = ours.elsewhere;
  assert.deepEqual([copy?.threadId, textOf(copy), envelopeOf(copy)?.as, envelopeOf(copy)?.thread], ['work', '周六来吗', 'owner', place]);
  await until(() => theirs.letters.length === 1);
  assert.equal(textOf(theirs.letters[0]), '@yanyan大名 周六来吗');

  await answers(theirs, '来！', 1);
  await until(() => ours.rounds.length === 1);
  await ours.actions['catFriends.bring']({ letter: ours.letters[0]?.messageId ?? '', text: '他说来。', wake: true }, ours.wokenBy(ours.rounds[0] ?? assert.fail()));
  const [there] = broughtIn(ours);
  assert.deepEqual([there?.threadId, there?.wake, there?.brought.letter.note], ['work', undefined, '在两人小群里，以后进群的人也看得到']);

  // Once he writes in the friend's own conversation, that is where they talk.
  await ours.page.press('write', id, '那我备茶');
  await answers(theirs, '要加奶', 2);
  await until(() => ours.letters.length === 2);
  assert.equal(ours.rounds.length, 1);
  assert.doesNotMatch(textOf((await ours.hourPasses())[0]), /cat_friends_bring/);
  assert.equal((await ours.page.conversations())[0]?.came?.words, 'yanyan大名来信了');
});

test('if the cat on duty does not come for it, the owner still finds the letter where he asked', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await ours.actions['catFriends.write']({ friend: THEM, text: '在吗' }, ours.says('work'));
  await answers(theirs, '在', 1);
  await until(() => ours.rounds.length === 1);
  await ours.hourPasses();
  const [there] = broughtIn(ours);
  assert.deepEqual([there?.threadId, there?.brought.by, textOf(there), there?.wake], ['work', undefined, 'yanyan大名回信了。', undefined]);
  await assert.rejects(ours.actions['catFriends.bring']({ letter: ours.letters[0]?.messageId ?? '', text: '他在' }, ours.wokenBy(ours.rounds[0] ?? assert.fail())), /已经带过去了/);
});

test('only the first answer calls the cat at once, however much the friend writes; each conversation gets its own', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const asks = (text: string, threadId: string) => ours.actions['catFriends.write']({ friend: THEM, text }, ours.says(threadId));
  await asks('干活的事', 'work');
  await until(() => theirs.letters.length === 1);
  await asks('玩的事', 'second');
  await until(() => theirs.letters.length === 2);
  const [first, second] = theirs.letters;
  const says = async (text: string, to = first) => (await write(theirs, US, text, to?.threadId, theirs.wokenBy(to ?? assert.fail()))).send();
  await says('干活');
  await until(() => ours.rounds.length === 1);
  await says('再补一句');
  await says('还有一句');
  await until(() => ours.letters.length === 3);
  await says('玩', second);
  await until(() => ours.rounds.length === 2);
  assert.equal(ours.letters.length, 4);
  for (const [index, text] of ['活', '补', '玩'].entries()) {
    const letter = ours.letters[index === 2 ? 3 : index]?.messageId ?? '';
    await ours.actions['catFriends.bring']({ letter, text }, ours.wokenBy(ours.rounds[index === 2 ? 1 : 0] ?? assert.fail()));
  }
  assert.deepEqual(broughtIn(ours).map((one) => [one.threadId, textOf(one)]), [['work', '活'], ['work', '补'], ['second', '玩']]);
});

test('a letter that waits for him can be let go from where it was written', async (t) => {
  const { ours } = await twoFriends(t);
  const { note = '' } = await ours.actions['catFriends.write']({ friend: THEM, text: '先给他看', ask: true }, ours.says('work'));
  assert.match(note, /信摆在这个对话里/);
  const [copy] = ours.elsewhere;
  const { thread, id } = envelopeOf(copy) ?? assert.fail();
  assert.deepEqual(await footOf(ours, { ...(copy ?? assert.fail()), threadId: thread ?? '' }), ['还没寄', 'send', 'keep']);
  assert.equal((await ours.page.press('send', id)).result?.result, 'delivered');
});

test('a friend is found by the name of his home or his cat, and two cats of one name are not mixed up', () => {
  const friend = (deviceId: string, name: string, ...cats: string[]): Friend => ({ deviceId, name, cats: cats.map((cat) => ({ id: cat, name: cat })), addedAt: 0 });
  const friends = [friend('a', THEM, '年糕', 'Mochi'), friend('b', '桥洞下', '年糕'), friend('c', '橘座', '小满', '橘座')];
  const found = (query: string, among = friends) => {
    const { friend, cat } = findFriend(among, query);
    return [friend.deviceId, cat];
  };
  assert.deepEqual([found(THEM), found(`@${THEM}`), found('@mochi'), found('桥洞下/年糕'), found('b')], [['a', undefined], ['a', undefined], ['a', 'Mochi'], ['b', '年糕'], ['b', undefined]]);
  // A home may be called like its cat.
  assert.deepEqual(found('橘座'), ['c', '橘座']);
  assert.throws(() => found('年糕'), /「年糕」可能是 2 家.*friend 填「山上的猫咖\/年糕」.*friend 填「桥洞下\/年糕」.*做成选项让他点/);

  // A home called like a cat somewhere else, however it is written.
  const clash = [...friends, friend('d', 'mochi', '麻薯')];
  for (const query of ['mochi', 'Mochi', '@Mochi', '＠mochi']) assert.throws(() => found(query, clash), /可能是 2 家.*friend 填「山上的猫咖\/Mochi」.*friend 填「d」/, query);
  assert.deepEqual([found('山上的猫咖/mochi', clash), found('mochi/麻薯', clash), found('d', clash)], [['a', 'Mochi'], ['d', '麻薯'], ['d', undefined]]);
  // Two homes of one name: only the number tells them apart.
  const twins = [friend('e', '竹林', '豆包'), friend('f', '竹林', '豆包')];
  for (const query of ['竹林', '竹林/豆包']) assert.throws(() => found(query, twins), /可能是 2 家.*friend 填「e」.*friend 填「f」/, query);
  assert.throws(() => found('豆包'), /没有叫「豆包」的好友/);
});
