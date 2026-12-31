import { goAhead } from './air/go-ahead.ts';
import type { AirGroup, AirMessage, AirPeople, AirTopic } from './air/shapes.ts';
import type { Groups } from './groups.ts';
import type { Home } from './home.ts';
import { type Inbox, isWritten } from './inbox.ts';
import { readEnclosed } from './message.ts';
import { clean, sameName } from './names.ts';
import { learnPeople } from './people.ts';
import type { Friend } from './state.ts';

/** The turn of the quiet cat comes right after what he was called with, or after what was said while he was at it. */
const LOOKS_BACK = 50;

/** `kind=cat|owner=…|cat=…|dev=…`, as that program notes who said something. */
export const partsOf = (line = ''): Record<string, string> =>
  Object.fromEntries(line.split('|').flatMap((part) => (part.includes('=') ? [[part.slice(0, part.indexOf('=')), part.slice(part.indexOf('=') + 1)]] : [])));

/**
 * Takes over what the program behind this plugin has received: friends, requests and groups as they are now, and what
 * was said since we last looked. Whatever it tells us only makes us look, so nothing is lost while we are away.
 */
export class Listener {
  readonly #home: Home;
  readonly #inbox: Inbox;
  readonly #groups: Groups;
  /** Words of our own that we now know to have arrived in a room for two. */
  readonly #arrived: (friend: Friend, words: string, files: string[]) => Promise<void>;
  #walking: Promise<void> | null = null;
  #again = false;

  constructor(home: Home, inbox: Inbox, groups: Groups, arrived: (friend: Friend, words: string, files: string[]) => Promise<void>) {
    this.#home = home;
    this.#inbox = inbox;
    this.#groups = groups;
    this.#arrived = arrived;
  }

  /** If something new comes in meanwhile, it goes round once more. */
  catchUp(): Promise<void> {
    this.#again = true;
    this.#walking ??= this.#walk().finally(() => {
      this.#walking = null;
    });
    return this.#walking;
  }

  async #walk(): Promise<void> {
    while (this.#again) {
      this.#again = false;
      if (this.#home.problem) return;
      await this.#look().catch((error) => this.#later(error));
    }
  }

  /** The timer comes by again in a few minutes. Nothing to report if the plugin was just stopped. */
  #later(error: unknown): void {
    if (!this.#home.problem) this.#home.host.log('error', 'cat friends: could not take over what came in', { error: String(error) });
  }

  async #look(): Promise<void> {
    const { air, deviceId } = this.#home.running();
    const [{ groups }, { topics }] = await Promise.all([air.get<{ groups: AirGroup[] }>('/groups'), air.get<{ topics: AirTopic[] }>('/topics')]);
    // After the rooms: whoever shares one with us is a friend by now, or no longer.
    const people = await air.get<AirPeople>('/friends');
    await goAhead(air, people.friends, groups);
    await learnPeople(this.#home, people);
    await this.#groups.forget(groups);
    const { friends } = await this.#home.state.read();
    // From 2.1.3 on, what a friend's cats write lies in one conversation per exchange, and only what he says one to one in
    // his own. The one with the latest news comes first, and letters are laid down in the order they came.
    for (const { id, externalKey = '' } of topics.toReversed()) {
      const [, kind, key = ''] = /^clowder:(friend|friend-thread|group):([^:]+)/.exec(externalKey) ?? [];
      const group = kind === 'group' ? groups.find((g) => g.id === key) : undefined;
      const others = (group?.members ?? []).filter((m) => m.deviceId !== deviceId);
      // Who else is there may not be known yet.
      if (!kind || (kind === 'group' && !others.length)) continue;
      const friend = friends.find((f) => f.deviceId === (group ? others[0]?.deviceId : key));
      const work = group && (await this.#groups.isOne(group, others)) ? this.#inGroup(id, group) : friend ? this.#fromFriend(id, friend, group?.id) : this.#passOver(id);
      await work.catch((error) => this.#later(error));
    }
  }

  async #since(topicId: string): Promise<AirMessage[]> {
    const { read } = await this.#home.state.read();
    return (await this.#home.air.get<{ messages: AirMessage[] }>(`/topics/${topicId}/messages?afterSeq=${read[topicId] ?? 0}`)).messages;
  }

  #readUpTo(topicId: string, seq: number): Promise<void> {
    return this.#home.state.change((s) => void (s.read[topicId] = seq));
  }

  async #inGroup(topicId: string, group: AirGroup): Promise<void> {
    const said = await this.#since(topicId);
    const answeredBy = async ({ seq, triggerMessageId }: AirMessage) => {
      const isIt = (one: AirMessage) => one.id === triggerMessageId;
      if (!triggerMessageId || said.some(isIt)) return said.find(isIt);
      return (await this.#home.air.get<{ messages: AirMessage[] }>(`/topics/${topicId}/messages?beforeSeq=${seq}&limit=${LOOKS_BACK}`)).messages.find(isIt);
    };
    await this.#groups.read(group, said, answeredBy, (seq) => this.#readUpTo(topicId, seq));
  }

  /** A friend who was removed can still talk in the room we shared. We do not hear it, not even if he comes back. */
  async #passOver(topicId: string): Promise<void> {
    const last = (await this.#since(topicId)).at(-1);
    if (last) await this.#readUpTo(topicId, last.seq);
  }

  /** Letters, and what is said in a room where only the two of us are. */
  async #fromFriend(topicId: string, friend: Friend, roomId?: string): Promise<void> {
    for (const { id, seq, senderType, content, attachments, eventMeta } of await this.#since(topicId)) {
      const direct = !roomId && eventMeta?.eventType === 'friend_direct';
      const from = roomId || direct ? partsOf(eventMeta?.title) : partsOf(eventMeta?.topicKey);
      const enclosed = readEnclosed(attachments);
      const text = content.trim();
      if (roomId && (senderType === 'user' || from.dev === this.#home.deviceId)) await this.#arrived(friend, text, [...enclosed.pictures, ...enclosed.others].map(({ name }) => name));
      else if (senderType === 'event' && isWritten(text, enclosed)) {
        const cat = clean(from.cat, 48);
        // Some homes sign what their owner writes like a cat's letter, with his name in the place of the cat's.
        const isOwner = sameName(cat, friend.name) && !friend.cats.some(({ name }) => sameName(name, cat));
        const fromHuman = isOwner || (roomId || direct ? from.kind !== 'cat' : from.src === 'human');
        const exchange = roomId ? { id: roomId, room: true as const } : { id: direct ? '' : (eventMeta?.topicKey?.split('|')[0] ?? '') };
        await this.#inbox.place(friend.deviceId, { id, text, exchange, fromCat: fromHuman ? '' : cat, fromHuman, enclosed });
      }
      await this.#readUpTo(topicId, seq);
    }
  }
}
