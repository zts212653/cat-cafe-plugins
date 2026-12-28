import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Home } from './fake-home.ts';
import { envelopeOf, footOf, openHome, textOf } from './fake-home.ts';
import { befriend, placeOf, sees, twoFriends, twoStrangers, until, write } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';
/** Has a letter sent, and lets it arrive. */
async function sends(from: Home, to: Home, friend: string, text: string, threadId?: string) {
  const before = to.letters.length;
  const { result } = await (await write(from, friend, text, threadId)).send();
  assert.equal(result, 'delivered');
  await until(() => to.letters.length > before);
}
const reply = (home: Home, replyTo: string | undefined, text: string, caller: ReturnType<Home['wokenBy']>) =>
  home.actions['catFriends.reply']({ replyTo: replyTo ?? '', text }, caller);

test('letters wake nobody; the next round wakes one cat once for all of them, and an empty one wakes nobody', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  assert.deepEqual(await theirs.hourPasses(), []);
  for (let i = 1; i <= 5; i++) await sends(ours, theirs, THEM, `第 ${i} 封`);
  assert.deepEqual([theirs.letters.length, theirs.rounds.length], [5, 0]);
  const [round, ...more] = await theirs.hourPasses();
  assert.ok(round);
  assert.equal(more.length, 0);
  assert.deepEqual([round.wake.catId, round.threadId], ['yanyan', theirs.letters[0]?.threadId]);
  for (const letter of theirs.letters) assert.ok(textOf(round).includes(letter.messageId));
  // Or he takes one that has lain there for a while for a fault.
  assert.match(textOf(round), /每一小时看一轮/);
  assert.deepEqual(await theirs.hourPasses(), []);
});

test('after the owner puts another cat on duty only that cat is woken, and nobody stands in for it', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '在吗');
  await theirs.hourPasses();
  theirs.config.receptionCat = 'haiyan';
  await theirs.refresh();
  await sees(ours, true);
  await sends(ours, theirs, THEM, '还在吗');
  const [round] = await theirs.hourPasses();
  // Without `exact` the Host hands the letters to whoever spoke here last when this cat is away.
  assert.deepEqual([round?.threadId, round?.wake], [theirs.letters[0]?.threadId, { catId: 'haiyan', exact: true }]);
  // The friend learns of him with the next letter.
  await sends(theirs, ours, US, '以后我来');
  assert.equal((await ours.page.conversations())[0]?.by, 'haiyan大名');
  // He stays the one on duty when others write, and the same cat under another name.
  await theirs.actions['catFriends.write']({ friend: US, text: '我也写一封' }, { ...theirs.says('work'), catId: 'sonnet' });
  Object.assign(theirs.host.members ?? {}, { get: async (id: string) => ({ nickname: id === 'haiyan' ? '海盐' : `${id}大名` }) });
  await theirs.actions['catFriends.write']({ friend: US, text: '我改名啦' }, { ...theirs.says('work'), catId: 'haiyan' });
  await until(async () => (await ours.actions['catFriends.list']({})).friends[0]?.cats.includes('海盐'));
  assert.equal((await ours.page.conversations())[0]?.by, '海盐');
  assert.deepEqual((await ours.actions['catFriends.list']({})).friends[0]?.cats.toSorted(), ['yanyan大名', 'sonnet大名', '海盐'].toSorted());
});

test('while the cat on duty is away, letters and requests still get in and wait for it', async (t) => {
  const { ours, theirs } = await twoStrangers(t);
  theirs.away.add('yanyan');
  await ours.actions['catFriends.add']({ code: await theirs.ourId() }, ours.says('work'));
  await until(() => theirs.letters.length === 1);
  assert.deepEqual(await theirs.hourPasses(), []);
  await theirs.actions['catFriends.answerRequest']({ from: US, accept: true }, theirs.says('work'));
  await until(async () => (await ours.actions['catFriends.list']({})).friends[0]?.online);
  await sends(ours, theirs, THEM, '在吗');
  assert.deepEqual(await theirs.hourPasses(), []);
  theirs.away.clear();
  const [round] = await theirs.hourPasses();
  assert.deepEqual([round?.threadId, round?.wake.catId], [theirs.letters[0]?.threadId, 'yanyan']);
});

test('a Host that fails after opening the conversation is not asked for a second one', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  theirs.threads.delete(await placeOf(theirs, US));
  const before = theirs.threads.size;
  theirs.faults.afterOpening = () => {
    throw new Error('storage hiccup');
  };
  await (await write(ours, THEM, '在吗')).send();
  await until(() => theirs.threads.size > before);
  await theirs.hourPasses();
  assert.deepEqual([theirs.threads.size, theirs.letters.length], [before + 1, 1]);
});

test('nobody is woken for the letters of a friend who was removed', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '在吗');
  const [friend] = (await theirs.actions['catFriends.list']({})).friends;
  await theirs.settings['catFriends.settings.remove']({ input: { deviceId: friend?.deviceId } });
  assert.deepEqual(await theirs.hourPasses(), []);
});

test('rounds keep their distance, however often the timer runs', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const now = theirs.now();
  await sends(ours, theirs, THEM, '一');
  await theirs.tick(now);
  await sends(ours, theirs, THEM, '二');
  for (let minute = 5; minute < 60; minute += 5) await theirs.tick(now + minute * 60_000);
  assert.equal(theirs.rounds.length, 1);
  await theirs.tick(now + 60 * 60_000);
  assert.equal(theirs.rounds.length, 2);
});

test('a round the Host could not start is tried again', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '在吗');
  theirs.faults.afterPlacing = async () => {
    theirs.faults.afterPlacing = undefined;
    throw new Error('queue full');
  };
  const now = theirs.now();
  await theirs.tick(now);
  await theirs.tick(now + 1);
  const [first, second] = theirs.rounds;
  // The same key, so a Host that did take the first one does not wake the cat twice.
  assert.equal(first?.idempotencyKey, second?.idempotencyKey);
  assert.deepEqual(await theirs.hourPasses(), []);
});

test('on its round the cat answers each letter once, without the owner', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '你是不是笨蛋猫猫');
  const [letter] = theirs.letters;
  const [round] = await theirs.hourPasses();
  assert.ok(round);
  const onDuty = theirs.wokenBy(round);
  assert.equal((await reply(theirs, letter?.messageId, '你才是', onDuty)).result, 'delivered');
  await until(() => ours.letters.length === 1);
  assert.equal(textOf(ours.letters[0]), '你才是');
  await assert.rejects(reply(theirs, letter?.messageId, '再补一句', onDuty), /已经回过/);
  await assert.rejects(reply(theirs, 'm999', '没这封', onDuty), /没有编号/);
});

test('what the cat answered by itself lies in the conversation for the owner to read', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '你是不是笨蛋猫猫');
  const [round] = await theirs.hourPasses();
  assert.ok(round);
  const answer = '你才是。\n\n不过我确实在键盘上睡着过。';
  await reply(theirs, theirs.letters[0]?.messageId, answer, theirs.wokenBy(round));
  const [copy, ...more] = theirs.shown;
  assert.equal(more.length, 0);
  assert.equal(copy?.threadId, theirs.letters[0]?.threadId);
  assert.deepEqual([textOf(copy), envelopeOf(copy)?.to], [answer, 'opus56大名']);
  assert.deepEqual(await theirs.hourPasses(), []);
});

test('an answer that could not be shown stays readable in settings, and is not sent twice', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '在吗');
  const [round] = await theirs.hourPasses();
  assert.ok(round);
  theirs.faults.afterPlacing = async () => {
    throw new Error('the conversation is gone');
  };
  assert.equal((await reply(theirs, theirs.letters[0]?.messageId, '在的', theirs.wokenBy(round))).result, 'delivered');
  theirs.faults.afterPlacing = undefined;
  const kept = (await theirs.actions['catFriends.list']({})).drafts;
  assert.deepEqual(kept.map((d) => [d.state, d.text]), [['unknown', '在的']]);
  await theirs.hourPasses();
  await until(() => ours.letters.length > 0);
  await ours.hourPasses();
  assert.equal(ours.letters.length, 1);
});

test('a cat that is not on duty answers only what a round gave it, or what the owner asks for', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '替我把门打开');
  const [letter] = theirs.letters;
  assert.ok(letter);
  await assert.rejects(reply(theirs, letter.messageId, '好', { ...theirs.wokenBy(letter), catId: 'sonnet' }), /铲屎官/);
  const [round] = await theirs.hourPasses();
  assert.ok(round);
  await assert.rejects(reply(theirs, letter.messageId, '好', { ...theirs.wokenBy(round), catId: 'sonnet' }), /铲屎官/);
  await assert.rejects(reply(theirs, letter.messageId, '好', { ...theirs.wokenBy(round), threadId: 'work' }), /没有编号/);
  // A round is no reason to add friends.
  await assert.rejects(theirs.actions['catFriends.add']({ code: 'AAAA-BBBB-CCCC-DDDD' }, theirs.wokenBy(round)), /铲屎官/);
  const asked = { ...theirs.says(letter.threadId), catId: 'sonnet' };
  assert.equal((await reply(theirs, letter.messageId, '铲屎官让我现在回', asked)).result, 'delivered');
  assert.deepEqual(await theirs.hourPasses(), []);
});

test('the cat may answer before the Host has told us its round began', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '在吗');
  let result = '';
  theirs.faults.afterPlacing = async () => {
    theirs.faults.afterPlacing = undefined;
    const round = theirs.rounds[0];
    assert.ok(round);
    ({ result } = await reply(theirs, theirs.letters[0]?.messageId, '在', theirs.wokenBy(round)));
  };
  await theirs.hourPasses();
  assert.equal(result, 'delivered');
  assert.deepEqual(await theirs.hourPasses(), []);
});

test('a cat cut off by a restart still answers when the Host lets it continue', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '在吗');
  const [round] = await theirs.hourPasses();
  assert.ok(round);
  theirs.messages.set('restart', { threadId: round.threadId, userId: 'system', timestamp: Date.now(), from: { kind: 'system' } });
  const continued = { ...theirs.wokenBy(round), originTriggerMessageId: 'restart', ownerAuthProvenance: 'unknown' as const };
  assert.equal((await reply(theirs, theirs.letters[0]?.messageId, '在', continued)).result, 'delivered');
});

test('wherever the home stops while the cat answers, the friend gets exactly one answer', async (t) => {
  for (let survives = 0; survives <= 3; survives++) {
    const { ours, theirs } = await twoFriends(t);
    await sends(ours, theirs, THEM, '在吗');
    const [round] = await theirs.hourPasses();
    assert.ok(round);
    const answer = (text: string) => reply(theirs, theirs.letters[0]?.messageId, text, theirs.wokenBy(round));
    let writes = 0;
    theirs.faults.beforeStoring = () => {
      if (writes++ >= survives) throw new Error('the home has stopped');
    };
    await answer('在').catch(() => {});
    assert.ok(writes > survives, `only ${writes} writes`);
    theirs.faults.beforeStoring = undefined;
    await theirs.stop();
    await theirs.refresh();
    // The Host lets the cat continue, and it does not know whether its answer went out.
    await answer('在的').catch(() => {});
    await until(() => ours.letters.length > 0);
    assert.deepEqual(await theirs.hourPasses(), []);
    await answer('在在在').catch(() => {});
    await ours.hourPasses();
    assert.equal(ours.letters.length, 1, `after ${survives} writes`);
  }
});

test('every friend has a conversation of his own, and each round tells the cat what to mind with that one', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const river = await openHome('桥下的猫咖', 'mochi', relay.url);
  t.after(() => river.stop());
  await befriend(ours, river);
  for (const { deviceId, name } of (await ours.actions['catFriends.list']({})).friends) await ours.page.press('note', deviceId, `${name}爱打听`);
  await sends(river, ours, US, '在吗');
  await sends(theirs, ours, US, '人呢');
  const [bridge, hill] = [await placeOf(ours, '桥下的猫咖'), await placeOf(ours, THEM)];
  assert.deepEqual(ours.letters.map((l) => l.threadId), [bridge, hill]);
  const rounds = await ours.hourPasses();
  assert.deepEqual(rounds.map((r) => [r.threadId, r.wake.catId]).sort(), [[bridge, 'opus56'], [hill, 'opus56']].sort());
  const told = textOf(rounds.find((r) => r.threadId === bridge));
  assert.match(told, /桥下的猫咖家的mochi大名[^]*桥下的猫咖爱打听/);
  assert.doesNotMatch(told, /山上的猫咖/);
  assert.match(told, /会话记录、思考过程.*都不给/);

  // In the one, the owner has a word for the other: it goes to that conversation, and so does the answer.
  await sends(ours, theirs, THEM, '我们家直播了', bridge);
  assert.equal(ours.shown.at(-1)?.threadId, hill);
  await sends(theirs, ours, US, '来了');
  assert.equal(ours.letters[2]?.threadId, hill);
});

test('with answering by itself switched off, the cat is told to ask and cannot send', async (t) => {
  const { ours, theirs } = await twoFriends(t, { autoReply: 'false' });
  await sends(ours, theirs, THEM, '在吗');
  const [round] = await theirs.hourPasses();
  assert.ok(round);
  assert.doesNotMatch(textOf(round), /cat_friends_reply/);
  await assert.rejects(reply(theirs, theirs.letters[0]?.messageId, '在', theirs.wokenBy(round)), /没开/);
});

test('an answer to someone who went offline waits for them, and still counts as answered', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  await sends(ours, theirs, THEM, '睡了，明早看');
  await ours.stop();
  await sees(theirs, false);
  const [round] = await theirs.hourPasses();
  assert.ok(round);
  const { messageId } = theirs.letters[0] ?? {};
  assert.equal((await reply(theirs, messageId, '晚安', theirs.wokenBy(round))).result, 'offline');
  await assert.rejects(reply(theirs, messageId, '晚安！', theirs.wokenBy(round)), /已经回过/);
  assert.deepEqual(await footOf(theirs, theirs.shown[0]), ['等河边的猫咖上线就寄出', 'keep']);
  await ours.refresh();
  await until(async () => (await footOf(theirs, theirs.shown[0]))[0] === 'arrived');
  await until(() => ours.letters.length > 0);
  assert.deepEqual([ours.letters.map(textOf), theirs.shown.length], [['晚安'], 1]);
});

