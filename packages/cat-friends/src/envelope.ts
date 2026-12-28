import { conversationWith, nextAtTheDoor } from './conversation.ts';
import { defaultCat } from './faces.ts';
import type { Home } from './home.ts';
import { asWeWrote, elementsOf } from './message.ts';
import type { Fate, Letter, Request } from './state.ts';

export const OWNER = 'owner';
export const PLUGIN = { id: 'cat-friends', name: '猫猫好友' };

/**
 * What the Host draws around a message that is a letter. The message itself is only its words, so a phone, a search and a
 * cat read it like any other. What becomes of the letter later is not in here: `conversations` tells it by the ID.
 */
export interface Envelope {
  id: string;
  from: string;
  home: string;
  to?: string;
  /** Whose letter it is, when it is ours: one of our cats, or `owner`. */
  as?: string;
  at?: number;
  note?: string;
}

export const IN_A_ROOM = '在两人小群里，以后进群的人也看得到';

/** Puts a letter of ours into the friend's conversation, once: the first time there is something to say about it. */
export async function show(home: Home, letter: Letter, arrivedAt?: number): Promise<void> {
  if (letter.shown) return;
  const friend = (await home.state.read()).friends.find((f) => f.deviceId === letter.deviceId);
  if (!friend) return;
  const from = letter.catId ? await home.catName(letter.catId) : '铲屎官';
  const to = letter.toCat || friend.name;
  const envelope: Envelope = {
    id: letter.id,
    from,
    home: friend.name,
    to,
    as: letter.catId || OWNER,
    ...(arrivedAt ? { at: arrivedAt } : {}),
    ...(letter.exchange?.room ? { note: IN_A_ROOM } : {}),
  };
  await home.host.messaging.send({
    threadId: await conversationWith(home, friend),
    idempotencyKey: `cat-friends:letter:${letter.id}`,
    identity: PLUGIN.id,
    sender: { ...PLUGIN, name: `${from}寄给${friend.name}的${to}` },
    ...(await asWeWrote(home, letter.id, letter.text)),
    meta: { letter: envelope },
  });
  await home.state.note(letter.id, { shown: true });
}

export const requestId = ({ deviceId, at }: Request) => `r_${deviceId}_${at}`;

/** A request is the first letter between two homes, and lies where all the others will. */
async function showRequest(home: Home, request: Request): Promise<void> {
  const { deviceId, name, note, by, at } = request;
  const id = requestId(request);
  const cat = defaultCat(request.cats);
  const text = note || (by === 'us' ? '想和你们家做朋友。' : '想和你做朋友。');
  await home.host.messaging.send({
    threadId: await conversationWith(home, request),
    idempotencyKey: `cat-friends:request:${id}`,
    identity: PLUGIN.id,
    ...(by === 'us'
      ? { sender: { ...PLUGIN, name: `我们家寄给${name}的好友申请` }, meta: { letter: { id, from: '铲屎官', home: name, to: name, as: OWNER, at } satisfies Envelope } }
      : { sender: { id: deviceId, name: `${name}的好友申请` }, meta: { letter: { id, from: cat || name, home: name, at } satisfies Envelope } }),
    payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf(id, text) },
  });
  await home.state.change((s) => {
    for (const r of s.requests) if (r.deviceId === deviceId && r.at === at) r.shown = true;
  });
}

/** Every friend has a conversation, so that the owner can write first, and so has everyone who asks. */
export async function openMissing(home: Home): Promise<void> {
  const { friends, requests, threads } = await home.state.read();
  // One he deleted stays away until there is something to put in it.
  for (const friend of friends) if (!threads[friend.deviceId]) await conversationWith(home, friend);
  for (const request of nextAtTheDoor(requests)) await showRequest(home, request);
}

export const settled = (deviceId: string, id: string, more: Pick<Fate, 'at' | 'end'>): Fate => ({ id, deviceId, ...more });
