import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCatFriendsPlugin } from '../src/index.ts';
import type { State } from '../src/state.ts';
import type { Home } from './fake-home.ts';
import { online, twoFriends, until, write } from './two-friends.ts';

const US = '河边的猫咖';
const THEM = '山上的猫咖';
const roundsOf = async (home: Home) => new Set(((await home.host.storage.get('cat-friends.state.v1'))?.value as State).exchanges.map((e) => e.id)).size;

test('an attempt that never left does not use up the exchange', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  for (let i = 1; i <= 5; i++) await (await write(ours, THEM, `第 ${i} 封`)).send();
  const fifth = theirs.letters[4];
  assert.ok(fifth);
  const answer = await write(theirs, US, '回第五封', fifth.threadId, theirs.wokenBy(fifth));
  await theirs.stop();
  await online(relay, 1);
  const sixth = await write(ours, THEM, '第 6 封');
  assert.equal((await sixth.send()).result, 'offline');
  await ours.settings['catFriends.settings.discard']({ input: { draftId: sixth.draft.draftId } });
  await theirs.refresh();
  await online(relay, 2);
  await answer.send();
  assert.equal(await roundsOf(ours), 1);
});

test('a first letter that needed a second try is followed up in one exchange', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  await theirs.stop();
  await online(relay, 1);
  const first = await write(ours, THEM, '在吗');
  assert.equal((await first.send()).result, 'offline');
  await theirs.refresh();
  await until(async () => (await ours.actions['catFriends.list']({})).drafts.length === 0);
  await (await write(ours, THEM, '补一句')).send();
  assert.equal(theirs.letters.length, 2);


  assert.equal(await roundsOf(theirs), 1);
});

test('a failure while getting ready leaves the draft and the exchange as they were, even after a restart', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const letter = await write(ours, THEM, '再来');
  const before = structuredClone(await ours.host.storage.list());
  ours.faults.beforeStoring = (value) => {
    if (Object.hasOwn(value as object, 'text')) throw new Error('disk full');
  };
  await assert.rejects(letter.send(), /CONTRIBUTION_FAILED/);
  ours.faults.beforeStoring = undefined;
  assert.deepEqual(await ours.host.storage.list(), before);
  await ours.stop();
  const again = await createCatFriendsPlugin().create().start(ours.host);
  t.after(() => again.stop());
  const send = () => again.actions['catFriends.send']({ draftId: letter.draft.draftId }, ours.says('work'));
  assert.equal((await send()).result, 'delivered');
  assert.equal(theirs.letters.length, 1);
});

test('letters that cross on the last hop still belong to one exchange', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  for (let i = 1; i <= 5; i++) await (await write(ours, THEM, `第 ${i} 封`)).send();
  const fifth = theirs.letters[4];
  assert.ok(fifth);
  const answer = await write(theirs, US, '回第五封', fifth.threadId, theirs.wokenBy(fifth));
  const sixth = await write(ours, THEM, '第 6 封');
  relay.faults.onTheWay = async () => {
    relay.faults.onTheWay = undefined;
    await sixth.send();
  };
  await answer.send();
  assert.equal(theirs.letters.length, 6);
  assert.equal(await roundsOf(ours), 1);
});

test('an answer that overtakes the acknowledgement still belongs to the exchange', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  theirs.faults.afterPlacing = async () => {
    theirs.faults.afterPlacing = undefined;
    const [letter] = theirs.letters;
    assert.ok(letter);
    await (await write(theirs, US, '秒回', letter.threadId)).send();
  };
  assert.equal((await (await write(ours, THEM, '快问')).send()).result, 'delivered');
  assert.equal(await roundsOf(ours), 1);
});
