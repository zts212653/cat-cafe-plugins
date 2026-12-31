import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { goAhead } from '../src/air/go-ahead.ts';
import { Air } from '../src/air/program.ts';
import { programIn, VERSION } from '../src/air/release.ts';
import type { AirAgent, AirGroup, AirMessage, AirPeople, AirTopic } from '../src/air/shapes.ts';
import { friendIdOf } from '../src/ids.ts';
import { partsOf } from '../src/listen.ts';
import type { Home } from './fake-home.ts';
import { newPlace, PROGRAMS } from './place.ts';
import { type Relay, until } from './real-relay.ts';

type Test = { after(fn: () => unknown): void };

export const png = (size = 40) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), randomBytes(size)]);

/** A home that has clowder-ai itself, as most friends do, and uses it for all it can. */
export async function openAir(t: Test, relay: Relay, name: string, cats: string[], catId?: string) {
  const directory = await newPlace();
  const air = new Air(() => {});
  t.after(() => air.stop());
  await air.start(await programIn(PROGRAMS, VERSION), directory);
  const ids: Record<string, string> = {};
  for (const cat of cats) ids[cat] = (await air.post<AirAgent>('/agents', { ...(catId ? { id: catId } : {}), name: cat, displayName: cat, adapter: 'ourcat', customName: true, available: true })).id;
  await air.put('/relay/config', { relayUrl: relay.url, deviceName: name });
  await air.patch('/friends/profile', { activated: true, displayName: name, defaultCatId: Object.values(ids)[0], exposedCatIds: Object.values(ids), acceptRequests: true, lanEnabled: false });
  const people = () => air.get<AirPeople>('/friends');
  await until(async () => (await people()).relayConnected);
  const { deviceId } = await people();
  /** What lies in its conversations of this kind, oldest first. */
  const read = async (kind: 'friend' | 'group', key: string): Promise<AirMessage[]> => {
    const { topics } = await air.get<{ topics: AirTopic[] }>('/topics');
    // From 2.1.3 on, each exchange with a friend's cats has its own. The one with the latest news comes first.
    const its = topics.filter(({ externalKey = '' }) => externalKey === `clowder:${kind}:${key}` || externalKey.startsWith(`clowder:${kind}-thread:${key}:`)).reverse();
    return (await Promise.all(its.map(({ id }) => air.get<{ messages: AirMessage[] }>(`/topics/${id}/messages`)))).flatMap(({ messages }) => messages);
  };
  /** Its owner lets everything out without looking at it first. */
  const letsOut = async () => await goAhead(air, (await people()).friends, (await air.get<{ groups: AirGroup[] }>('/groups')).groups);
  /** Files as its owner attaches them. */
  const attached = async (files: Record<string, Buffer>) =>
    await Promise.all(
      Object.entries(files).map(async ([file, bytes]) => {
        const path = join(directory, file);
        await writeFile(path, bytes);
        return path;
      }),
    );
  return {
    air,
    directory,
    name,
    deviceId,
    ids,
    people,
    read,
    /** Asks and is let in, by another of its kind or by one of ours. */
    async befriend(other: { deviceId: string; accept(from: string): Promise<unknown> }) {
      await air.post('/friends/add', { code: friendIdOf(other.deviceId), note: '' });
      await other.accept(deviceId);
      await until(async () => (await people()).friends.some((f) => f.deviceId === other.deviceId));
    },
    async accept(from: string) {
      await until(async () => (await people()).incomingRequests.some((r) => r.deviceId === from));
      await air.post(`/friends/requests/${from}/accept`);
    },
    writes: async (to: string, text: string, { cat = cats[0] ?? '', files = {} }: { cat?: string; files?: Record<string, Buffer> } = {}) => {
      await letsOut();
      await air.post('/friends/send', { friend: to, text, agentId: ids[cat], filePaths: await attached(files) });
    },
    /** Without a cat it is the owner who speaks. */
    says: async (group: string, text: string, { cat, files = {} }: { cat?: string; files?: Record<string, Buffer> } = {}) => {
      await letsOut();
      await air.post(`/groups/${group}/messages`, { text, ...(cat ? { agentId: ids[cat] } : {}), filePaths: await attached(files) });
    },
    /** What was said in the group that called a cat of this home, in the order it came. With `confirm` it only asks whether to wake him, and at once. */
    async calledBy(group: string) {
      const all = await read('group', group);
      return all.filter(({ id }, at) => all.some((m) => m.triggerMessageId === id) || /^收到群内 @ 唤醒请求/.test(all[at + 1]?.content ?? '')).map((m) => m.content);
    },
    /** What this home has heard from that one in the group. */
    heardFrom: async (group: string, device: string) =>
      (await read('group', group)).flatMap(({ content, eventMeta }) => {
        const { dev, kind, cat } = partsOf(eventMeta?.title);
        return dev === device ? [[kind === 'cat' ? cat : '铲屎官', content]] : [];
      }),
  };
}
export type FriendAir = Awaited<ReturnType<typeof openAir>>;

/** One of our homes, as something the others can befriend. */
export async function asOther(home: Home) {
  const deviceId = await home.deviceId();
  return {
    deviceId,
    async accept(from: string) {
      await until(async () => (await home.actions['catFriends.list']({})).requests.some((r) => r.deviceId === from));
      const { ok, reason } = await home.page.press('accept', from);
      if (!ok) throw new Error(`could not accept: ${reason}`);
      await home.greeted();
    },
  };
}

/** A group chat as people make them there: the friend takes us in, together with two that we do not know. `alsoThere` lives with one of them. */
export async function openGroup(t: Test, relay: Relay, ours: Home, { alone = false, alsoThere = [] as string[] } = {}) {
  const host = await openAir(t, relay, '山上的猫咖', ['年糕']);
  const ju = await openAir(t, relay, '橘座家', ['橘座']);
  const bamboo = await openAir(t, relay, '竹林猫舍', ['砚砚', 'Al', '橘座', ...alsoThere]);
  const us = await asOther(ours);
  for (const other of [us, ju, bamboo]) await host.befriend(other);
  const members = alone ? [us] : [us, ju, bamboo];
  const { id } = await host.air.post<AirGroup>('/groups', { name: '猫猫茶话会', myCatIds: Object.values(host.ids), friendDeviceIds: members.map((m) => m.deviceId) });
  if (!alone) for (const { air } of [ju, bamboo]) await until(async () => (await air.get<{ groups: AirGroup[] }>('/groups')).groups.some((g) => g.id === id));
  return { id, host, ju, bamboo, us: us.deviceId, fromUs: () => host.heardFrom(id, us.deviceId) };
}
