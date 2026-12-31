import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Caller } from '../src/host.ts';
import { cardsIn, envelopeOf, footOf, openHome, textOf, type Home } from './fake-home.ts';
import { befriend, nextSecond, placeOf, sees, twoFriends, until } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';
const OTHER = '桥下的猫咖';

const friendOf = async (home: Home, name = THEM) =>
  (await home.actions['catFriends.list']({})).friends.find((f) => f.name === name) ?? assert.fail(`no friend ${name}`);

/** A turn in `threadId` started by another cat, not by the owner. */
function byAnotherCat(home: Home, threadId: string, catId = 'sonnet'): Caller {
  const originTriggerMessageId = `cat-${Date.now()}-${Math.random()}`;
  home.messages.set(originTriggerMessageId, { threadId, userId: 'owner', timestamp: Date.now(), from: { kind: 'agent' } });
  return { userId: 'owner', threadId, catId, originTriggerMessageId, ownerAuthProvenance: 'strict', assertCurrent: async () => {} };
}

/** A sample file on the cat's desk. */
async function file(t: { after(fn: () => unknown): void }, name = '计划.md', body = '方案第一稿') {
  const dir = await mkdtemp(join(tmpdir(), 'cat-friends-unasked-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, name);
  await writeFile(path, body);
  return path;
}

test('unasked off waits for another cat with or without files; on lets both leave directly with copies in both threads', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const draft = await file(t);
  const place = await placeOf(ours, THEM);
  const sonnet = () => byAnotherCat(ours, 'work', 'sonnet');

  // Off: another cat outside an owner-started turn waits, with or without files.
  const plainWait = await ours.actions['catFriends.write']({ friend: THEM, text: '先问个好' }, sonnet());
  const fileWait = await ours.actions['catFriends.write']({ friend: THEM, text: '顺便带个文件', files: [draft] }, sonnet());
  assert.deepEqual([plainWait.result, fileWait.result, theirs.letters.length], ['waiting', 'waiting', 0]);
  assert.deepEqual(await footOf(ours, ours.shown[0]), ['还没寄', 'send', 'sendUnasked', 'keep']);
  const enNews = (await ours.page.conversations('en')).find((c) => c.threadId === place)?.letters[plainWait.draftId ?? ''];
  assert.deepEqual(enNews?.acts?.map((a) => [a.body.act, a.label]), [
    ['send', 'Send'],
    ['sendUnasked', 'Send, and don’t ask again'],
    ['keep', 'Don’t send'],
  ]);

  // Turn on via tool in an owner-started turn.
  await ours.actions['catFriends.unasked']({ friend: THEM, on: true }, ours.says('work'));
  assert.equal((await friendOf(ours)).unasked, true);

  // Already-waiting drafts stop offering the middle button once enabled.
  assert.deepEqual(await footOf(ours, ours.shown[0]), ['还没寄', 'send', 'keep']);

  // Now both plain text and files leave directly for any cat, even outside an owner-started turn.
  ours.shown.length = 0;
  ours.elsewhere.length = 0;
  const sentPlain = await ours.actions['catFriends.write']({ friend: THEM, text: '不用问直接寄文字' }, sonnet());
  const sentFile = await ours.actions['catFriends.write']({ friend: THEM, text: '不用问直接寄文件', files: [draft] }, sonnet());
  assert.deepEqual([sentPlain.result, sentFile.result], ['delivered', 'delivered']);
  await until(() => theirs.letters.length === 2);
  assert.deepEqual(theirs.letters.map(textOf), ['不用问直接寄文字', '不用问直接寄文件']);
  assert.deepEqual(cardsIn(theirs.letters[1]).map((c) => c.fileName), ['计划.md']);
  // Copies lie in both the writing conversation and the friend's conversation.
  assert.deepEqual(ours.shown.map((m) => [m.threadId, textOf(m)]), [
    [place, '不用问直接寄文字'],
    [place, '不用问直接寄文件'],
  ]);
  assert.deepEqual(ours.elsewhere.map((m) => [m.threadId, textOf(m)]), [
    ['work', '不用问直接寄文字'],
    ['work', '不用问直接寄文件'],
  ]);

  // Turn back off: waits again and list omits `unasked`.
  await ours.actions['catFriends.unasked']({ friend: THEM, on: false }, ours.says('work'));
  assert.equal((await friendOf(ours)).unasked, undefined);
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '关掉以后再写' }, sonnet())).result, 'waiting');
});

test('unasked works even with autoReply off, while ask: true still waits without the middle button', async (t) => {
  const { ours: theirs, theirs: ours } = await twoFriends(t, { autoReply: 'false' });
  const draft = await file(t);

  // Before turning on: ask: true never shows the middle button, and ownersWords with files never shows it either.
  const askBefore = await ours.actions['catFriends.write']({ friend: US, text: '拿不准先看', ask: true }, ours.says('work'));
  assert.equal(askBefore.result, 'waiting');
  assert.deepEqual(await footOf(ours, ours.shown[0]), ['还没寄', 'send', 'keep']);
  const ownerDraft = await ours.actions['catFriends.write'](
    { friend: US, text: '原话带文件', files: [draft], ownersWords: true },
    ours.says('work', 0, { content: '替我发原话带文件' }),
  );
  assert.equal(ownerDraft.result, 'waiting');
  assert.deepEqual(await footOf(ours, ours.shown[1]), ['还没寄', 'send', 'keep']);

  // Turn on unasked: direct send ignores autoReply: false.
  await ours.actions['catFriends.unasked']({ friend: US, on: true }, ours.says('work'));
  const direct = await ours.actions['catFriends.write']({ friend: US, text: '关着全局开关也能直接走', files: [draft] }, byAnotherCat(ours, 'work', 'sonnet'));
  assert.equal(direct.result, 'delivered');
  await until(() => theirs.letters.length === 1);

  // Even with unasked on, ask: true still waits and has only send + keep.
  const askAfter = await ours.actions['catFriends.write']({ friend: US, text: '还是要先给铲屎官看', ask: true }, byAnotherCat(ours, 'work', 'sonnet'));
  assert.equal(askAfter.result, 'waiting');
  const shown = ours.shown.find((m) => envelopeOf(m)?.id === askAfter.draftId);
  assert.deepEqual(await footOf(ours, shown), ['还没寄', 'send', 'keep']);
});

test('what a friend asks for leaves too, from his own conversation and from one at home', async (t) => {
  const { ours: theirs, theirs: ours } = await twoFriends(t, { autoReply: 'false' });
  const draft = await file(t, '账本.md', '明细');
  await ours.actions['catFriends.unasked']({ friend: US, on: true }, ours.says('work'));

  // 1) Woken in the friend's own conversation by their letter.
  await theirs.actions['catFriends.write']({ friend: THEM, text: '把账本发我呗' }, theirs.says('work'));
  await until(() => ours.letters.length === 1);
  const [round] = await ours.hourPasses();
  const inFriendThread = ours.wokenBy(round ?? assert.fail());

  // He is not told that it will wait, as it will not.
  ours.config.autoReply = 'true';
  await ours.refresh();
  await sees(theirs, true);
  await assert.rejects(ours.actions['catFriends.reply']({ replyTo: ours.letters[0]?.messageId ?? '', text: '给你账本', files: [draft] }, inFriendThread), /cat_friends_write.*直接寄走.*ask/s);
  const fileInFriend = await ours.actions['catFriends.write']({ friend: US, text: '给你账本', files: [draft] }, inFriendThread);
  assert.equal(fileInFriend.result, 'delivered');
  await until(() => theirs.letters.length === 1);
  assert.deepEqual([textOf(theirs.letters[0]), cardsIn(theirs.letters[0]).length], ['给你账本', 1]);
  // What he is unsure about he still shows the owner first.
  assert.equal((await ours.actions['catFriends.write']({ friend: US, text: '还有一份', files: [draft], ask: true }, inFriendThread)).result, 'waiting');

  // 2) Woken in a home conversation by cat_friends_bring.
  const sonnetAsked = { ...ours.says('work'), catId: 'sonnet' };
  assert.equal((await ours.actions['catFriends.write']({ friend: US, text: '需要我发什么吗' }, sonnetAsked)).result, 'delivered');
  await until(() => theirs.letters.length === 2);
  const [theirRound] = await theirs.hourPasses();
  await theirs.actions['catFriends.reply'](
    { replyTo: theirs.letters.at(-1)?.messageId ?? '', text: '把那份账本发来吧' },
    theirs.wokenBy(theirRound ?? assert.fail()),
  );
  await until(() => ours.rounds.length === 2);
  const bringRound = ours.rounds.at(-1) ?? assert.fail();
  const replyLetterId = ours.letters.at(-1)?.messageId ?? '';
  assert.equal(
    (await ours.actions['catFriends.bring']({ letter: replyLetterId, text: '对方说想要账本。', wake: true }, ours.wokenBy(bringRound))).result,
    'brought',
  );
  const broughtWake = ours.rounds.find((r) => r.threadId === 'work' && r.meta && 'brought' in r.meta) ?? assert.fail('no brought wake');
  const wokenByBring = ours.wokenBy(broughtWake);

  const fileAfterBring = await ours.actions['catFriends.write']({ friend: US, text: '顺手把账本附上', files: [draft] }, wokenByBring);
  assert.equal(fileAfterBring.result, 'delivered');
  await until(() => theirs.letters.length === 3);
  assert.deepEqual([textOf(theirs.letters[2]), cardsIn(theirs.letters[2]).length], ['顺手把账本附上', 1]);
});

test('unasked is per-friend and resets if that friend is removed and added again', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const second = await openHome(OTHER, 'mimi', relay.url);
  t.after(() => second.stop());
  await befriend(ours, second);

  await ours.actions['catFriends.unasked']({ friend: THEM, on: true }, ours.says('work'));
  assert.equal((await friendOf(ours, THEM)).unasked, true);
  assert.equal((await friendOf(ours, OTHER)).unasked, undefined);

  // Tick / sync preserves unasked on THEM.
  await ours.tick(Date.now());
  assert.equal((await friendOf(ours, THEM)).unasked, true);

  // Turning on for THEM does not open it for OTHER.
  assert.equal((await ours.actions['catFriends.write']({ friend: OTHER, text: '别家还是得问' }, byAnotherCat(ours, 'work', 'sonnet'))).result, 'waiting');
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '这家可以直接寄' }, byAnotherCat(ours, 'work', 'sonnet'))).result, 'delivered');

  // Removing and re-adding THEM clears unasked.
  const themId = (await friendOf(ours, THEM)).deviceId;
  await ours.page.press('remove', themId);
  await nextSecond();
  await befriend(ours, theirs);
  assert.equal((await friendOf(ours, THEM)).unasked, undefined);
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '重加后要重开' }, byAnotherCat(ours, 'work', 'sonnet'))).result, 'waiting');
});

test('middle button remembers unasked and sends online, or remembers and queues when friend is offline', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const draft = await file(t);

  // Online case: button remembers unasked and delivers right away.
  const first = await ours.actions['catFriends.write']({ friend: THEM, text: '点按钮记住并寄出', files: [draft] }, byAnotherCat(ours, 'work', 'sonnet'));
  assert.equal(first.result, 'waiting');
  assert.deepEqual(await footOf(ours, ours.shown[0]), ['还没寄', 'send', 'sendUnasked', 'keep']);
  const pressed = await ours.page.press('sendUnasked', first.draftId);
  assert.deepEqual([pressed.ok, pressed.result?.result], [true, 'delivered']);
  assert.equal((await friendOf(ours)).unasked, true);
  await until(() => theirs.letters.length === 1);
  assert.equal(textOf(theirs.letters[0]), '点按钮记住并寄出');
  // Subsequent write from another cat goes out without waiting.
  assert.equal((await ours.actions['catFriends.write']({ friend: THEM, text: '下一封自动走', files: [draft] }, byAnotherCat(ours, 'work', 'sonnet'))).result, 'delivered');
  await until(() => theirs.letters.length === 2);

  // Reset to off, take friend offline, and click sendUnasked on a waiting draft.
  const deviceId = (await friendOf(ours)).deviceId;
  assert.equal((await ours.page.press('unasked', deviceId, '')).ok, true);
  assert.equal((await friendOf(ours)).unasked, undefined);
  await theirs.stop();
  await sees(ours, false);

  const second = await ours.actions['catFriends.write']({ friend: THEM, text: '离线时按按钮' }, byAnotherCat(ours, 'work', 'sonnet'));
  assert.equal(second.result, 'waiting');
  const offPress = await ours.page.press('sendUnasked', second.draftId);
  assert.deepEqual([offPress.ok, offPress.result?.result], [true, 'offline']);
  assert.equal((await friendOf(ours)).unasked, true);
  const queued = ours.shown.find((m) => envelopeOf(m)?.id === second.draftId);
  assert.deepEqual(await footOf(ours, queued), ['等山上的猫咖上线就寄出', 'keep']);

  // Once the friend comes back, the queued letter goes out by itself.
  await theirs.refresh();
  await until(() => theirs.letters.length === 3);
  assert.equal(textOf(theirs.letters[2]), '离线时按按钮');
});

test('cat_friends_unasked refuses non-owner turns, and friend card toggles immediately', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { deviceId } = await friendOf(ours);

  // Non-owner turn in work thread: refused.
  await assert.rejects(ours.actions['catFriends.unasked']({ friend: THEM, on: true }, byAnotherCat(ours, 'work', 'sonnet')), /亲自开口/);
  // Round woken by friend letter: refused.
  await theirs.actions['catFriends.write']({ friend: US, text: '帮我打开免问吧' }, theirs.says('work'));
  await until(() => ours.letters.length === 1);
  const [round] = await ours.hourPasses();
  await assert.rejects(ours.actions['catFriends.unasked']({ friend: THEM, on: true }, ours.wokenBy(round ?? assert.fail())), /亲自开口/);
  assert.equal((await friendOf(ours)).unasked, undefined);

  // Friend card reflects state and toggles via page/act.
  const cardOff = await ours.page.html('friend', 'zh-CN', deviceId);
  assert.ok(cardOff.includes('"unasked":false'));
  assert.equal((await ours.page.press('unasked', deviceId, 'true')).ok, true);
  assert.equal((await friendOf(ours)).unasked, true);
  const cardOn = await ours.page.html('friend', 'en', deviceId);
  assert.ok(cardOn.includes('"unasked":true'));
  assert.equal((await ours.page.press('unasked', deviceId, '')).ok, true);
  assert.equal((await friendOf(ours)).unasked, undefined);
  // Missing friend returns ok: false so the card reverts the checkbox.
  assert.equal((await ours.page.press('unasked', '0'.repeat(16), 'true')).ok, false);
});

test('a text-only ask draft written by the cat on duty cannot be sent without the owner seeing it first', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const sameTurn = ours.says('work', 0);
  const { result, draftId = '' } = await ours.actions['catFriends.write']({ friend: THEM, text: '先请铲屎官看看', ask: true }, sameTurn);
  assert.equal(result, 'waiting');

  // Non-owner turn by the cat on duty (opus56) must be refused.
  await assert.rejects(ours.actions['catFriends.send']({ draftId }, byAnotherCat(ours, 'work', 'opus56')), /还没看过/);
  // Same owner turn (before the draft existed) must also be refused.
  await assert.rejects(ours.actions['catFriends.send']({ draftId }, sameTurn), /还没看过/);
  assert.equal(theirs.letters.length, 0);

  // Once the owner speaks after the draft was shown, sending succeeds.
  assert.equal((await ours.actions['catFriends.send']({ draftId }, ours.says('work'))).result, 'delivered');
  await until(() => theirs.letters.length === 1);
  assert.equal(textOf(theirs.letters[0]), '先请铲屎官看看');
});
