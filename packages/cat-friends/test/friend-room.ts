import { loadIdentity } from '../src/identity.ts';
import { b64u, newId } from '../src/protocol/keys.ts';
import { sealPacket } from '../src/protocol/packet.ts';
import { openWords, sealWords } from '../src/protocol/rooms.ts';
import type { Home } from './fake-home.ts';
import type { FakeRoom, startRelay } from './fake-relay.ts';

type Relay = Awaited<ReturnType<typeof startRelay>>;

/** What clowder-ai-air 2.0.51 does when its owner opens a conversation with a friend: a room for two, kept by the relay. */
export async function openRoom(relay: Relay, theirs: Home, ours: Home, options: { alsoIn?: string[]; name?: string; members?: object[] } = {}) {
  const [from, to] = [await loadIdentity(theirs.host.dataPath), await loadIdentity(ours.host.dataPath)];
  const id = newId('rm_');
  const room = { id, key: b64u(crypto.getRandomValues(new Uint8Array(32))), epoch: 1 };
  const { name = '山上的猫咖 的好友对话', members } = options;
  const invitation = { roomId: id, hubUrl: relay.url, name, roomKey: room.key, epoch: 1, inviterName: '山上的猫咖', ...(members ? { members } : {}) };
  const sealedInvite = b64u(Buffer.from(JSON.stringify(sealPacket(from, to.publicKey, 'group_invite', invitation))));
  const kept: FakeRoom = { members: [from.deviceId, to.deviceId, ...(options.alsoIn ?? [])], invites: new Map([[to.deviceId, sealedInvite]]), messages: [] };
  relay.rooms.set(id, kept);
  relay.push([to.deviceId], 'room_invite', { roomId: id, fromDeviceId: from.deviceId, sealedInvite });
  const put = (words: object, senderDeviceId = from.deviceId, createdAt = new Date().toISOString()) => {
    const message = { seq: kept.messages.length + 1, msgId: newId('gm_'), senderDeviceId, epoch: 1, ct: sealWords(room, words), createdAt };
    kept.messages.push(message);
    relay.push([to.deviceId], 'room_msg', { roomId: id, ...message });
    return message;
  };
  return {
    id,
    kept,
    put,
    ownerSays: (text: string, extra = {}) => put({ v: 1, kind: 'chat', senderKind: 'human', senderName: '山上的猫咖', text, ...extra }),
    catSays: (catName: string, text: string) => put({ v: 1, kind: 'chat', senderKind: 'cat', senderName: '山上的猫咖', catId: 'x', catName, text }),
    /** Everything our home put in the room, as the friend's app reads it. */
    fromUs: () => kept.messages.filter((m) => m.senderDeviceId === to.deviceId).map((m): Record<string, unknown> => ({ msgId: m.msgId, ...openWords(room, m) })),
  };
}

/** Homes in the group that nobody here is friends with. They are only voices: nothing of them runs. */
const OTHERS = {
  '00000000000000a1': { name: '橘座家', cats: [{ id: 'ju', name: '橘座' }] },
  '00000000000000a2': { name: '竹林猫舍', cats: [{ id: 'yan', name: '砚砚' }, { id: 'ab', name: 'Al' }, { id: 'ju2', name: '橘座' }] },
} as const;
export const JU = '00000000000000a1';
export const BAMBOO = '00000000000000a2';

/** A group chat as clowder-ai-air makes it. The friend took us in, and others were there already. */
export async function openGroup(relay: Relay, theirs: Home, ours: Home) {
  const { deviceId } = await loadIdentity(theirs.host.dataPath);
  const us = (await loadIdentity(ours.host.dataPath)).deviceId;
  const host = { deviceId, displayName: '山上的猫咖', cats: [{ id: 'yy', name: '年糕' }] };
  const members = [host, ...Object.entries(OTHERS).map(([id, { name, cats }]) => ({ deviceId: id, displayName: name, cats }))];
  const room = await openRoom(relay, theirs, ours, { alsoIn: Object.keys(OTHERS), name: '猫猫茶话会', members });
  const says = (from: string, kind: 'human' | 'cat', text: string, extra: object = {}, ago = 0) => {
    const home = members.find((m) => m.deviceId === from);
    const cat = kind === 'cat' ? { catId: home?.cats[0]?.id, catName: home?.cats[0]?.name } : {};
    return room.put({ v: 1, kind: 'chat', senderKind: kind, senderName: home?.displayName, ...cat, text, ...extra }, from, new Date(Date.now() - ago).toISOString());
  };
  /** The sender works out who is meant, and says so next to his words. */
  const calls = (from: string, kind: 'human' | 'cat', text: string, ago = 0) =>
    says(from, kind, `@opus56大名 ${text}`, { mentions: [{ deviceId: us, ownerName: '河边的猫咖', catId: 'opus56', catName: 'opus56大名' }] }, ago);
  return { ...room, host: deviceId, us, says, calls };
}
