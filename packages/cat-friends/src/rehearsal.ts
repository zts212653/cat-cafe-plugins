import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { goAhead } from './air/go-ahead.ts';
import { Air, launch } from './air/program.ts';
import { programIn } from './air/release.ts';
import type { AirAgent, AirGroup, AirMessage, AirPeople, AirTopic } from './air/shapes.ts';
import { CatFriends } from './friends.ts';
import type { Caller, CatFriendsHost } from './host.ts';
import { friendIdOf, readFriendId } from './ids.ts';

const EACH_WITHIN_MS = 60_000;
const OWNER = 'owner';
const OUR_CAT = '小满';
const HERE = 'here';
/** One dot. */
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const PAGE = '<!doctype html><p>试演</p>';

type Sent = Parameters<CatFriendsHost['messaging']['send']>[0];

/** A Host that keeps everything in memory and never wakes a cat. Its owner has just told the cat to do whatever the cat does. */
function stage(dataPath: string, relayUrl: string) {
  const sent: Sent[] = [];
  const stored = new Map<string, unknown>();
  const config: Record<string, string> = { homeName: '试演的猫咖', receptionCat: 'cat', relayUrl };
  const entry = (key: string) => ({ revision: 1, value: stored.get(key) });
  const host: CatFriendsHost = {
    dataPath,
    config: { get: async (key) => config[key] },
    storage: {
      get: async (key) => (stored.has(key) ? entry(key) : undefined),
      list: async () => Object.fromEntries([...stored.keys()].map((key) => [key, entry(key)])),
      set: async (key, value) => stored.set(key, structuredClone(value)),
      delete: async (key) => stored.delete(key),
    },
    members: { get: async () => ({ displayName: OUR_CAT }) },
    threads: { get: async (id) => ({ id, createdBy: OWNER }), create: async ({ title }) => ({ id: title }), update: async () => {} },
    messaging: {
      get: async () => ({ threadId: HERE, userId: OWNER, timestamp: Date.now(), from: { kind: 'user', userId: OWNER } }),
      send: async (message) => ({ messageId: `m${sent.push(message)}` }),
    },
    log: () => {},
  };
  const caller: Caller = { userId: OWNER, threadId: HERE, catId: 'cat', originTriggerMessageId: 'm', ownerAuthProvenance: 'strict', assertCurrent: async () => {} };
  return { host, sent, caller };
}

/** A relay does not say which port it took. */
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

/**
 * Tries out a version of clowder-ai between two homes that nobody knows, over a relay of their own: this plugin with that
 * version behind it, and a friend who uses it directly. Throws, saying what, at the first thing that does not go as it does between real friends.
 */
export async function rehearse(programs: string, version: string, directory: string, signal: AbortSignal): Promise<void> {
  const sees = patiently(signal);
  const program = await realpath(await programIn(programs, version, signal));
  await rm(directory, { recursive: true, force: true });
  await Promise.all(['relay', 'ours'].map((one) => mkdir(join(directory, one), { recursive: true })));
  const own = await realpath(join(directory, 'relay'));
  const port = await freePort();
  const relayUrl = `http://127.0.0.1:${port}`;
  const relay = launch(own, program, ['relay', '--addr', `127.0.0.1:${port}`, '--rooms-dir', join(own, 'rooms'), '--telemetry-dir', 'off']);
  // Left unread, what it says there would stop it one day.
  relay.stderr?.resume();
  const { host, sent, caller } = stage(join(directory, 'ours'), relayUrl);
  const ours = new CatFriends(host, { programs, version });
  const others = [new Air(() => {}), new Air(() => {})] as const;
  // What a cat of ours encloses comes from outside of what this plugin keeps.
  const desk = await mkdtemp(join(tmpdir(), 'cat-friends-'));
  try {
    await sees('中继没起来', () => fetch(relayUrl).then(() => true, () => false));
    // One after the other: if the first fails, the second must not come up once all is cleared away.
    const friend = await settleIn(others[0], 'friend', '试演的朋友', '年糕');
    const third = await settleIn(others[1], 'third', '试演的路人', '橘座');
    await ours.start();
    await sees('连不上中继', async () => !(await ours.list()).problem);
    await play({ ours, friend, third, sent, caller, sees, picture: join(directory, 'friend/dot.png'), page: join(desk, 'page.html') });
  } finally {
    const relayEnds = new Promise<void>((resolve) => (relay.exitCode === null && relay.signalCode === null ? void relay.once('close', () => resolve()).stdin?.end() : resolve()));
    await Promise.all([ours.stop(), ...others.map((air) => air.stop()), relayEnds]);
    await Promise.all([directory, desk].map((one) => rm(one, { recursive: true, force: true })));
  }

  /** A home that uses that program itself, with one cat. */
  async function settleIn(air: Air, place: string, name: string, catName: string) {
    await air.start(program, join(directory, place));
    const { id: cat } = await air.post<AirAgent>('/agents', { name: catName, displayName: catName, adapter: 'ourcat', customName: true, available: true });
    await air.put('/relay/config', { relayUrl, deviceName: name });
    await air.patch('/friends/profile', { activated: true, displayName: name, defaultCatId: cat, exposedCatIds: [cat], acceptRequests: true, lanEnabled: false });
    const people = () => air.get<AirPeople>('/friends');
    return { air, name, cat, people, id: (await people()).deviceId };
  }
}
type Neighbour = { air: Air; name: string; cat: string; id: string; people(): Promise<AirPeople> };

/** All that this plugin needs of that program, once. */
async function play({ ours, friend, third, sent, caller, sees, picture, page }: { ours: CatFriends; friend: Neighbour; third: Neighbour; sent: Sent[]; caller: Caller; sees: ReturnType<typeof patiently>; picture: string; page: string }) {
  const us = readFriendId((await ours.list()).ourFriendId ?? '') ?? '';
  const came = (text: string) => sent.find(({ payload }) => payload.elements.some((e) => e.kind === 'text' && e.payload.text.includes(text)));
  const reached = async (text: string) => {
    const { topics } = await friend.air.get<{ topics: AirTopic[] }>('/topics');
    const said = await Promise.all(topics.map(({ id }) => friend.air.get<{ messages: AirMessage[] }>(`/topics/${id}/messages`)));
    return said.flatMap(({ messages }) => messages).find((m) => m.content.includes(text));
  };

  for (const id of [us, third.id]) await friend.air.post('/friends/add', { code: friendIdOf(id), note: '' });
  await sees('收不到好友申请', async () => (await ours.list()).requests.length && (await third.people()).incomingRequests.length);
  await third.air.post(`/friends/requests/${friend.id}/accept`);
  await ours.befriend.settle(friend.id, true, async () => {});
  await sees('加不上好友', async () => (await ours.list()).friends.some((f) => f.online) && (await friend.people()).friends.length === 2);
  await goAhead(friend.air, (await friend.people()).friends, []);

  await Promise.all([writeFile(picture, PICTURE), writeFile(page, PAGE)]);
  await friend.air.post('/friends/send', { friend: us, text: '试演来信', agentId: friend.cat, filePaths: [picture] });
  await sees('收不到信', () => came('试演来信'));
  const [hung] = came('试演来信')?.payload.elements.flatMap((e) => (e.kind === 'media_ref' ? [e.payload.reference] : [])) ?? [];
  const pieces: Uint8Array[] = [];
  if (hung) for await (const piece of ours.picture(hung)) pieces.push(piece);
  if (!Buffer.concat(pieces).equals(PICTURE)) throw new Error('打不开信里的图');
  await ours.post.write({ friend: friend.name, text: '试演去信', files: [page] }, caller);
  await sees('寄不出信', () => reached('试演去信'));
  const [{ path = '' } = {}] = (await reached('试演去信'))?.attachments ?? [];
  if (!path || (await readFile(path, 'utf8')) !== PAGE) throw new Error('信里的文件没寄到');
  await ours.post.writeOwn(friend.id, '试演悄悄话', HERE);
  await sees('两人小群里说不了话', () => reached('试演悄悄话'));

  const theirs = await friend.air.post<AirGroup>('/groups', { name: '试演的群', myCatIds: [friend.cat], friendDeviceIds: [us, third.id] });
  await goAhead(friend.air, [], [theirs]);
  const group = theirs.id;
  await sees('进不了群', async () => (await ours.list()).groups.some((g) => g.id === group && g.homes.length === 2));
  await friend.air.post(`/groups/${group}/messages`, { text: `@${OUR_CAT} 试演点名` });
  await sees('听不到群里的话', () => came('试演点名'));
  await sees('认不出群里谁叫了我们的猫', () => reached('打盹'));
  await ours.groups.calls.say({ text: '试演发言', group }, caller);
  await sees('在群里说不了话', () => reached('试演发言'));
}

/** Waits for each thing to come about, until it is called off. */
const patiently = (signal: AbortSignal) => async (otherwise: string, ready: () => unknown): Promise<void> => {
  for (const end = Date.now() + EACH_WITHIN_MS; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
    signal.throwIfAborted();
    if (await ready()) return;
  }
  throw new Error(otherwise);
};
