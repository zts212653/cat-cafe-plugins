import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Home, textOf } from './fake-home.ts';
import { openRoom } from './friend-room.ts';
import type { FakeRoom } from './fake-relay.ts';
import { befriend, twoFriends, until } from './two-friends.ts';

const THIRD = '0123456789abcdef';

/** He said something in a room for two, and the cat on duty was sent to look. */
async function asked(t: { after(fn: () => unknown): void }) {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openRoom(relay, theirs, ours);
  room.ownerSays('在吗？');
  await until(() => ours.letters.length === 1);
  const [round] = await ours.hourPasses();
  assert.ok(round);
  const members = [...room.kept.members];
  return {
    relay,
    ours,
    theirs,
    room,
    caller: ours.wokenBy(round),
    /** The timer runs, long enough after for the relay to have settled. */
    later: () => ours.tick(Date.now() + 2 * 60_000),
    answer: (text = '在。', caller = ours.wokenBy(round)) => ours.actions['catFriends.reply']({ replyTo: ours.letters[0]?.messageId ?? '', text }, caller),
    said: () => room.fromUs().flatMap((m) => m.text ?? []),
    heLeaves: () => void (room.kept.members = members.slice(1)),
    someoneJoins: () => void (room.kept.members = [...members, THIRD]),
    theTwoOfUs: () => void (room.kept.members = members),
  };
}
const kept = async (home: Home) => (await home.actions['catFriends.list']({})).drafts;

for (const what of ['heLeaves', 'someoneJoins'] as const)
  test(`an answer to a conversation that is no longer between the two of us is not sent, and the cat is told: ${what}`, async (t) => {
    const { ours, answer, said, ...room } = await asked(t);
    // The relay goes on taking our words: we are still a member.
    room[what]();
    await assert.rejects(answer(), /不再只有我们和他.*没有寄出去/);
    assert.deepEqual(said(), []);
    assert.equal((await kept(ours)).length, 0);
  });

test('what was said in a room is never called received, even if he left at the last moment', async (t) => {
  const { ours, caller, answer, heLeaves } = await asked(t);
  let looks = 0;
  const { result } = await answer('在。', { ...caller, assertCurrent: async () => void (++looks === 3 && heLeaves()) });
  assert.equal(looks, 3, 'he leaves after we looked who is there');
  assert.equal(result, 'posted');
  assert.match(textOf(ours.shown[0]), /已发到两人小群/);
  assert.doesNotMatch(textOf(ours.shown[0]), /已寄到/);
});

test('with the relay away nothing goes out later by itself: the cat is sent to look once more, and answers then', async (t) => {
  const { relay, ours, answer, later, said } = await asked(t);
  relay.roomFaults.status = 503;
  await assert.rejects(answer(), /没连上中继.*下次看信会再叫你回/);
  relay.roomFaults.status = undefined;
  await later();
  assert.deepEqual(said(), []);
  const [again] = await ours.hourPasses();
  assert.ok(again);
  assert.match(textOf(again), /上次的回信没发出去，要再回一次/);
  assert.equal((await answer('还在。', ours.wokenBy(again))).result, 'posted');
  assert.deepEqual(said(), ['还在。']);
  assert.deepEqual(await ours.hourPasses(), []);
});

test('two failures are enough: the owner reads the answer in the conversation, and nobody is woken for it again', async (t) => {
  const { relay, ours, answer, later, said } = await asked(t);
  relay.roomFaults.noAnswer = 'lost';
  assert.equal((await answer('第一次')).result, 'unknown');
  await later();
  assert.equal(ours.shown.length, 0);
  const [again] = await ours.hourPasses();
  assert.ok(again);
  assert.equal((await answer('第二次', ours.wokenBy(again))).result, 'unknown');
  await later();
  assert.deepEqual(ours.shown.map((l) => textOf(l)), ['opus56大名给山上的猫咖家主人的回信没有发出去：\n\n第二次']);
  assert.deepEqual(await ours.hourPasses(), []);
  assert.deepEqual([said(), await kept(ours)], [[], []]);
});

for (const stays of [true, false])
  test(`an answer the relay took without telling us is found in the room, and not sent again, ${stays ? 'with him there' : 'after he left'}`, async (t) => {
    const { relay, ours, answer, later, said, heLeaves } = await asked(t);
    relay.roomFaults.noAnswer = 'kept';
    assert.equal((await answer()).result, 'unknown');
    await ours.tick(Date.now());
    assert.equal((await kept(ours)).length, 1, 'the relay may still be at it');
    relay.roomFaults.noAnswer = undefined;
    if (!stays) heLeaves();
    // The conversation cannot be written to the first time round.
    ours.faults.afterPlacing = async () => {
      throw new Error('the Host is busy');
    };
    await later();
    ours.faults.afterPlacing = undefined;
    await later();
    await later();
    assert.deepEqual(said(), ['在。']);
    assert.match(textOf(ours.shown[0]), /已发到两人小群/);
    assert.equal(ours.shown.length, 1);
    assert.equal((await kept(ours)).length, 0);
    await assert.rejects(answer('再说一句'), /已经回过了/);
  });

test('wherever the home stops while the cat answers, it is said in the room exactly once', async (t) => {
  for (let survives = 0; survives <= 3; survives++) {
    const { ours, answer, later, said } = await asked(t);
    let writes = 0;
    ours.faults.beforeStoring = () => {
      if (writes++ >= survives) throw new Error('the home has stopped');
    };
    await answer().catch(() => {});
    assert.ok(writes > survives, `only ${writes} writes`);
    ours.faults.beforeStoring = undefined;
    await ours.stop();
    await ours.refresh();
    // The Host lets the cat continue, and it does not know whether its answer went out.
    await answer().catch(() => {});
    await later();
    const [again] = await ours.hourPasses();
    if (again) await answer('在。', ours.wokenBy(again));
    assert.deepEqual(said(), ['在。'], `after ${survives} writes`);
    assert.equal(ours.shown.length, 1, `after ${survives} writes`);
    assert.equal((await kept(ours)).length, 0);
  }
});

test('what was refused once is not sent later, whoever is in the room by then and whatever fails on the way', async (t) => {
  const { relay, ours, answer, later, said, someoneJoins, theTwoOfUs } = await asked(t);
  relay.roomFaults.status = 503;
  await assert.rejects(answer());
  const { draftId } = await ours.actions['catFriends.draft']({ friend: '山上的猫咖', text: '主人看过的' }, ours.says(ours.letters[0]?.threadId ?? '', 0));
  const send = () => ours.actions['catFriends.send']({ draftId }, ours.says(ours.letters[0]?.threadId ?? ''));
  await assert.rejects(send(), /没连上中继.*草稿还在/);
  relay.roomFaults.status = undefined;
  someoneJoins();
  await assert.rejects(send(), /不再只有我们和他/);
  // Deleting the refused answer fails, as if the home had stopped there.
  let deletions = 0;
  ours.faults.beforeStoring = (value) => {
    if (value === undefined && deletions++ === 0) throw new Error('the disk is full');
  };
  const [again] = await ours.hourPasses();
  assert.ok(again);
  await assert.rejects(answer('再试一次', ours.wokenBy(again)));
  ours.faults.beforeStoring = undefined;
  theTwoOfUs();
  await later();
  await later();
  assert.deepEqual(said(), []);
  assert.deepEqual((await kept(ours)).map((d) => [d.draftId, d.state]), [[draftId, 'draft']]);
  assert.equal((await send()).result, 'posted');
  assert.deepEqual(said(), ['主人看过的']);
});

test('a letter that may have reached a room is not sent again by hand, not even after the friend was removed and added anew', async (t) => {
  const { relay, ours, theirs, later, said } = await asked(t);
  const threadId = ours.letters[0]?.threadId ?? '';
  const { draftId } = await ours.actions['catFriends.draft']({ friend: '山上的猫咖', text: '旧草稿' }, ours.says(threadId, 0));
  const send = () => ours.actions['catFriends.send']({ draftId }, ours.says(threadId));
  relay.roomFaults.noAnswer = 'lost';
  assert.equal((await send()).result, 'unknown');
  relay.roomFaults.noAnswer = undefined;
  await assert.rejects(send(), /不能再发/);
  const { friends } = await ours.actions['catFriends.list']({});
  await ours.settings['catFriends.settings.remove']({ input: { deviceId: friends[0]?.deviceId } });
  await befriend(ours, theirs);
  await later();
  await assert.rejects(send(), /不能再发/);
  assert.deepEqual(said(), []);
  assert.deepEqual((await kept(ours)).map((d) => d.state), ['unknown']);
});

for (const [what, forget] of [
  ['the relay let old words go', (room: FakeRoom) => void room.messages.splice(0, room.messages.length - 1)],
  ['the room is gone', (_: FakeRoom, rooms: Map<string, FakeRoom>) => rooms.clear()],
] as const)
  test(`if nobody can tell whether an answer arrived, it stays listed as unknown and is left alone: ${what}`, async (t) => {
    const { relay, ours, room, answer, later, said } = await asked(t);
    relay.roomFaults.noAnswer = 'kept';
    await answer();
    relay.roomFaults.noAnswer = undefined;
    await ours.stop();
    room.ownerSays('一个月以后');
    forget(room.kept, relay.rooms);
    await ours.refresh();
    await later();
    await later();
    assert.deepEqual(ours.shown.map((l) => textOf(l)), ['不知道opus56大名给山上的猫咖家主人的回信发出去没有，那个两人小群里已经查不到了：\n\n在。']);
    assert.deepEqual((await kept(ours)).map((d) => d.state), ['unknown']);
    if (what !== 'the room is gone') assert.deepEqual(said(), []);
    const rounds = await ours.hourPasses();
    assert.ok(rounds.every((r) => !/要再回一次/.test(textOf(r))));
  });
