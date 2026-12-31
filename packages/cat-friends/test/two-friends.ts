import type { TestContext } from 'node:test';
import { Air, AirError } from '../src/air/program.ts';
import type { AirMessage, AirTopic } from '../src/air/shapes.ts';
import { type Home, openHome } from './fake-home.ts';
import { startRelay, until } from './real-relay.ts';

export { until } from './real-relay.ts';
export const STATE = 'cat-friends.state.v2';
type Test = { after(fn: () => unknown): void };

export async function twoFriends(t: Test, theirOptions = {}) {
  const homes = await twoStrangers(t, {}, theirOptions);
  await befriend(homes.ours, homes.theirs);
  return homes;
}

/** That program knows to the second when a request was made and since when we are friends. */
export const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1000));

const friendsOf = async (home: Home) => (await home.actions['catFriends.list']({})).friends;

/** The first letters between them are written, so that rounds are about what the test sends. */
export async function befriend(ours: Home, theirs: Home) {
  const [us, them] = [await ours.deviceId(), await theirs.deviceId()];
  const { result } = await ours.page.press('add', '', await theirs.ourId());
  if (!result?.friends) {
    await until(async () => (await theirs.actions['catFriends.list']({})).requests.some((r) => r.deviceId === us));
    await theirs.page.press('accept', us);
  }
  await until(async () => (await friendsOf(ours)).some((f) => f.deviceId === them && f.online) && (await friendsOf(theirs)).some((f) => f.deviceId === us && f.online));
  await Promise.all([ours.greeted(), theirs.greeted()]);
}

/** Two homes that have not met. */
export async function twoStrangers(t: Test, ourOptions = {}, theirOptions = {}) {
  const relay = await startRelay();
  const [ours, theirs] = await Promise.all([openHome('河边的猫咖', 'opus56', relay.url, ourOptions), openHome('山上的猫咖', 'yanyan', relay.url, theirOptions)]);
  t.after(async () => {
    await Promise.all([ours.stop(), theirs.stop()]);
    await relay.stop();
  });
  return { relay, ours, theirs };
}

/** Resolves once this home sees its friends there, or gone. */
export const sees = (home: Home, online: boolean) => until(async () => (await friendsOf(home)).every((f) => f.online === online));

/** The conversation a home has with a friend. */
export const placeOf = async (home: Home, name: string) =>
  (await home.page.conversations()).find((c) => home.threads.get(c.threadId)?.title === name)?.threadId ?? '';

/** A letter that is put before the owner, and sent when he says so. */
export async function write(home: Home, friend: string, text: string, threadId = 'work', caller = home.says(threadId, 0)) {
  const draft = await home.actions['catFriends.write']({ friend, text, ask: true }, caller);
  const { draftId = '' } = draft;
  return { draft: { ...draft, draftId }, send: (by = home.says(threadId)) => home.actions['catFriends.send']({ draftId }, by) };
}

/** From here on the program behind the homes gives no answer to such a request, whether it did what was asked or not. */
export function noAnswerTo(t: { mock: TestContext['mock'] }, path: string, done: boolean) {
  const { post } = Air.prototype;
  const mocked = t.mock.method(Air.prototype, 'post', async function (this: Air, to: string, body: unknown) {
    const lost = to.includes(path);
    const answer = !lost || done ? await post.call(this, to, body) : null;
    if (lost) throw new AirError(502, 'lost');
    return answer;
  });
  return () => mocked.mock.restore();
}

/** A friend speaks to us one to one. The release these tests run has no such thing yet, so its newer form is put in here. */
export function saysDirectly(t: { mock: TestContext['mock'] }, deviceId: string) {
  const topicId = 'topic-direct';
  const messages: AirMessage[] = [];
  const { get } = Air.prototype;
  t.mock.method(Air.prototype, 'get', async function (this: Air, path: string) {
    if (path === '/topics') {
      const told = (await get.call(this, path)) as { topics: AirTopic[] };
      return { topics: [...told.topics, { id: topicId, externalKey: `clowder:friend:${deviceId}` }] };
    }
    if (path.startsWith(`/topics/${topicId}/messages`)) {
      const after = Number(new URLSearchParams(path.split('?')[1]).get('afterSeq') ?? 0);
      return { messages: messages.filter((m) => m.seq > after) };
    }
    return await get.call(this, path);
  });
  return (content: string, title: string) => {
    const seq = messages.length + 1;
    messages.push({ id: `fd-${seq}`, seq, senderType: 'event', content, eventMeta: { eventType: 'friend_direct', topicKey: 'via=relay', title: `${title}|dev=${deviceId}` } });
  };
}
