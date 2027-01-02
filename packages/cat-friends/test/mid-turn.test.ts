import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Caller } from '../src/host.ts';
import { cardsIn, textOf, type Home } from './fake-home.ts';
import { desk } from './place.ts';
import { twoFriends, until } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';

/** The same turn after he put these words in, as the Host tells it. */
const andThen = (home: Home, turn: Caller, content = '', later = 5): Caller => {
  const { originTriggerMessageId: id = '' } = home.says(turn.threadId, later, { content });
  return { ...turn, laterOwnerMessageIds: [...(turn.laterOwnerMessageIds ?? []), id] };
};

/** A friend's letter wakes the cat on duty. */
async function wokenByLetter(t: Parameters<typeof twoFriends>[0]) {
  const { ours, theirs } = await twoFriends(t);
  const { paths } = await desk(t, { '报告.html': Buffer.from('<p>报告</p>') });
  await theirs.actions['catFriends.write']({ friend: US, text: '报告好了吗' }, theirs.says('work'));
  await until(() => ours.letters.length === 1);
  await ours.hourPasses();
  const [letter = assert.fail('no letter')] = ours.letters;
  // The Host says of such a turn that nobody signed in for it.
  return { ours, theirs, files: paths, turn: { ...ours.wokenBy(letter), ownerAuthProvenance: 'unknown' } };
}

test('what he asks for while the cat is at work leaves at once, with the file', async (t) => {
  const { ours, theirs, files, turn } = await wokenByLetter(t);
  const write = (text: string, by: Caller) => ours.actions['catFriends.write']({ friend: THEM, text, files }, by);

  assert.equal((await write('猫自己想附的', turn)).result, 'waiting');
  await assert.rejects(ours.actions['catFriends.unasked']({ friend: THEM, on: true }, turn), /亲自开口/);

  const asked = andThen(ours, turn, '把报告发给他');
  assert.equal((await write('给，报告', asked)).result, 'delivered');
  await until(() => theirs.letters.length === 1);
  assert.deepEqual(theirs.letters.map((one) => [textOf(one), cardsIn(one).map((c) => c.fileName)]), [['给，报告', ['报告.html']]]);
  await ours.actions['catFriends.unasked']({ friend: THEM, on: true }, asked);
  assert.equal((await ours.actions['catFriends.list']({})).friends.find((f) => f.name === THEM)?.unasked, true);
});

test('a letter that waits goes when he says so after it was written, not because of what he said before', async (t) => {
  const { ours, files, turn } = await wokenByLetter(t);
  const before = andThen(ours, turn, '先让我看看', -1000);
  const { draftId = '' } = await ours.actions['catFriends.write']({ friend: THEM, text: '给', files, ask: true }, before);
  await assert.rejects(ours.actions['catFriends.send']({ draftId }, before), /还没看过/);
  assert.equal((await ours.actions['catFriends.send']({ draftId }, andThen(ours, before, '寄吧'))).result, 'delivered');
});

test('his exact words may stand in anything he said this turn', async (t) => {
  const { ours } = await wokenByLetter(t);
  const turn = andThen(ours, ours.says('work', 0, { content: '原话跟他说：明天见' }), '快点哈哈');
  const pass = (text: string) => ours.actions['catFriends.write']({ friend: THEM, text, ownersWords: true }, turn);
  assert.equal((await pass('明天见')).result, 'posted');
  await assert.rejects(pass('后天见'), /一字不差/);
});

test('another cat, another conversation and words he took back do not speak for him', async (t) => {
  const { ours, theirs, files, turn } = await wokenByLetter(t);
  ours.messages.set('cat', { threadId: turn.threadId, userId: 'owner', timestamp: Date.now(), from: { kind: 'agent' } });
  const elsewhere = ours.says('elsewhere').originTriggerMessageId ?? '';
  for (const id of ['cat', elsewhere, 'taken-back']) {
    const { result } = await ours.actions['catFriends.write']({ friend: THEM, text: '给', files }, { ...turn, laterOwnerMessageIds: [id] });
    assert.equal(result, 'waiting', id);
  }
  assert.equal(theirs.letters.length, 0);
});
