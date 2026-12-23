import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Home, textOf } from './fake-home.ts';
import { openRoom } from './friend-room.ts';
import { twoFriends, until } from './two-friends.ts';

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
    room,
    caller: ours.wokenBy(round),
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

test('an answer that could not leave waits, and leaves when the relay is back', async (t) => {
  const { relay, ours, answer, said } = await asked(t);
  relay.roomFaults.status = 503;
  assert.equal((await answer()).result, 'offline');
  relay.roomFaults.status = undefined;
  await ours.tick(Date.now());
  assert.deepEqual(said(), ['在。']);
  assert.equal(ours.shown.length, 1);
  assert.equal((await kept(ours)).length, 0);
});

for (const noAnswer of ['kept', 'lost'] as const)
  test(`an answer nobody confirmed is found or sent again, and arrives once: ${noAnswer}`, async (t) => {
    const { relay, ours, answer, said } = await asked(t);
    relay.roomFaults.noAnswer = noAnswer;
    assert.equal((await answer()).result, 'unknown');
    assert.deepEqual((await kept(ours)).map((d) => d.state), ['unknown']);
    relay.roomFaults.noAnswer = undefined;
    await ours.tick(Date.now());
    await ours.tick(Date.now());
    assert.deepEqual(said(), ['在。']);
    assert.equal(ours.shown.length, 1);
    assert.equal((await kept(ours)).length, 0);
    await assert.rejects(answer('再说一句'), /已经回过了/);
  });

test('wherever the home stops while the cat answers, it is said in the room exactly once', async (t) => {
  for (let survives = 0; survives <= 3; survives++) {
    const { ours, answer, said } = await asked(t);
    let writes = 0;
    ours.faults.beforeStoring = () => {
      if (writes++ >= survives) throw new Error('the home has stopped');
    };
    await answer().catch(() => {});
    assert.ok(writes > survives, `only ${writes} writes`);
    ours.faults.beforeStoring = undefined;
    await ours.stop();
    await ours.refresh();
    await ours.tick(Date.now());
    // The Host lets the cat continue, and it does not know whether its answer went out.
    await answer().catch(() => {});
    await ours.tick(Date.now());
    // Coming back online sends what waits as well, so the last one may still be on its way.
    await until(async () => (await kept(ours)).length === 0);
    assert.deepEqual(said(), ['在。'], `after ${survives} writes`);
    assert.equal(ours.shown.length, 1, `after ${survives} writes`);
  }
});

test('an answer that waited does not go to a room someone else has joined, nor later, and the conversation says so', async (t) => {
  const { relay, ours, answer, said, someoneJoins, theTwoOfUs } = await asked(t);
  relay.roomFaults.status = 503;
  await answer();
  relay.roomFaults.status = undefined;
  someoneJoins();
  await ours.tick(Date.now());
  theTwoOfUs();
  await ours.tick(Date.now());
  assert.deepEqual(said(), []);
  assert.deepEqual(ours.shown.map((l) => textOf(l)), ['opus56大名给山上的猫咖家主人的回信没有寄出去，那个两人小群里不再只有我们和他：\n\n在。']);
  assert.equal((await kept(ours)).length, 0);
});

for (const [noAnswer, outcome] of [
  ['kept', /已发到两人小群/],
  ['lost', /没有寄出去/],
] as const)
  test(`he left before we heard whether our answer was taken; the room itself tells: ${noAnswer}`, async (t) => {
    const { relay, ours, answer, said, heLeaves } = await asked(t);
    relay.roomFaults.noAnswer = noAnswer;
    await answer();
    relay.roomFaults.noAnswer = undefined;
    heLeaves();
    await ours.tick(Date.now());
    await ours.tick(Date.now());
    assert.equal(ours.shown.length, 1);
    assert.match(textOf(ours.shown[0]), outcome);
    assert.equal(said().length, noAnswer === 'kept' ? 1 : 0);
    assert.equal((await kept(ours)).length, 0);
  });

test('if the room is gone too, the answer stays listed as unknown and is not tried again', async (t) => {
  const { relay, ours, room, answer } = await asked(t);
  relay.roomFaults.noAnswer = 'kept';
  await answer();
  relay.roomFaults.noAnswer = undefined;
  relay.rooms.delete(room.id);
  await ours.tick(Date.now());
  relay.rooms.set(room.id, { ...room.kept, messages: [] });
  await ours.tick(Date.now());
  assert.deepEqual(room.kept.messages.length && relay.rooms.get(room.id)?.messages, []);
  assert.deepEqual(ours.shown.map((l) => textOf(l)), ['不知道opus56大名给山上的猫咖家主人的回信发出去没有，那个两人小群已经打不开了：\n\n在。']);
  assert.deepEqual((await kept(ours)).map((d) => d.state), ['unknown']);
});
