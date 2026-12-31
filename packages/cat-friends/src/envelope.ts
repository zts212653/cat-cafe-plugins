import { conversationWith, nextAtTheDoor } from './conversation.ts';
import { defaultCat } from './faces.ts';
import type { Home } from './home.ts';
import { isAtHome } from './letters.ts';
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
  /** The friend's conversation, for a letter that lies in another one: what becomes of it is told there. */
  thread?: string;
}

export const IN_A_ROOM = '在两人小群里，以后进群的人也看得到';

/**
 * Puts a letter of ours into the friend's conversation, once: the first time there is something to say about it. If it
 * was written in another one, it lies there as well: he sees what went out where he asked for it.
 */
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
  const lay = async (threadId: string, again = '', more: Pick<Envelope, 'thread'> = {}) => {
    const { sourceEventId, ...parts } = await asWeWrote(home, letter.id, letter.text);
    await home.host.messaging.send({
      threadId,
      idempotencyKey: `cat-friends:letter:${letter.id}${again}`,
      identity: PLUGIN.id,
      sender: { ...PLUGIN, name: `${from}寄给${friend.name}的${to}` },
      ...parts,
      ...(sourceEventId ? { sourceEventId: `${sourceEventId}${again}` } : {}),
      meta: { letter: { ...envelope, ...more } },
    });
  };
  const place = await conversationWith(home, friend);
  await lay(place);
  if (isAtHome(await home.state.read(), letter.threadId) && (await home.host.threads.get(letter.threadId))) await lay(letter.threadId, ':there', { thread: place });
  await home.state.note(letter.id, { shown: true });
}

/** A line of ours in the conversation with a home or a group, where he looks for what he sent there. It wakes nobody. */
export async function tell(home: Home, place: { deviceId: string; name: string }, key: string, text: string): Promise<void> {
  await home.host.messaging.send({
    threadId: await conversationWith(home, place),
    idempotencyKey: `cat-friends:told:${key}`,
    identity: PLUGIN.id,
    sender: PLUGIN,
    payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('told', text) },
  });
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
