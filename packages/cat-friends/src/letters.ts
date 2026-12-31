import type { Caller } from './host.ts';
import { cut } from './names.ts';
import { Refusal } from './refusal.ts';
import type { Friend, Letter, Link, Received, State } from './state.ts';

export type LetterStatus = 'draft' | 'queued' | 'unknown' | 'archived';

/** A draft written before its friend was removed can be read, not sent, even if they become friends again. */
export function statusOf(letter: Letter, friends: Friend[]): LetterStatus {
  if (letter.state === 'unknown') return 'unknown';
  if (isArchived(letter, friends)) return 'archived';
  return letter.queued ? 'queued' : 'draft';
}

/** Its friend was removed since, even if they are friends again. */
export function isArchived(letter: Letter, friends: Friend[]): boolean {
  const friend = friends.find((f) => f.deviceId === letter.deviceId);
  return !friend || letter.at < friend.addedAt;
}

export const linkTo = (id: string, room?: true): Link => ({ id, ...(room ? { room } : {}) });

/** The cat on duty answers a letter once: its answer has left, or is still kept here. */
export function isAnswered(received: Received, letters: Letter[]): boolean {
  return received.answered || letters.some((l) => l.answers === received.messageId);
}

export const shorten = (text: string, max: number) => (max < text.length ? `${cut(text, max)}…` : text);

export function describe(letter: Letter, friends: Friend[], max = Number.POSITIVE_INFINITY) {
  const { id: draftId, to, deviceId, toCat, at } = letter;
  const text = shorten(letter.text, max);
  return { draftId, state: statusOf(letter, friends), to, deviceId, toCat, text, at };
}

/**
 * Which exchange a new letter continues: the one of the letter it names, else of the one that started this turn, else
 * at home the one that was written from this conversation, so that every answer finds its way back, else the one the
 * two homes last talked in. Null starts a new one.
 */
export function chooseExchange(state: State, friend: Friend, caller: Pick<Caller, 'threadId' | 'originTriggerMessageId'>, replyTo?: string): { exchange: Link | null; writtenBy?: string | undefined } {
  if (replyTo === 'new') return { exchange: null };
  const received = state.received.filter((r) => r.deviceId === friend.deviceId);
  const answered = received.find((r) => r.messageId === (replyTo ?? caller.originTriggerMessageId));
  if (answered) return { exchange: linkTo(answered.exchangeId, answered.room), writtenBy: answered.fromCat };
  if (replyTo) throw new Refusal(`没有${friend.name}家编号 ${replyTo} 的来信`);
  const last = isAtHome(state, caller.threadId) ? lastFrom(state, friend, caller.threadId) : friend.last;
  return { exchange: last ?? null, writtenBy: received.findLast((r) => r.exchangeId === (last ?? friend.last)?.id)?.fromCat };
}

/** One of the conversations that he and his cats have among themselves: nobody outside is talked to in it. */
export const isAtHome = ({ threads }: State, threadId: string): boolean => Boolean(threadId) && !Object.values(threads).includes(threadId);

/** Not the room for two: what a cat writes there everyone reads who joins it later. */
function lastFrom({ origins, received }: State, { deviceId }: Friend, threadId: string): Link | undefined {
  const isRoom = (id: string) => received.some((r) => r.room && r.exchangeId === id);
  const [found] = Object.entries(origins).filter(([id, o]) => o.deviceId === deviceId && o.threadId === threadId && o.catId && !isRoom(id)).sort(([, a], [, b]) => b.at - a.at);
  return found && linkTo(found[0]);
}

/** Records a letter that left, or may have. */
export function noteSent(state: State, letter: Letter, last: Link | null): void {
  for (const r of state.received) if (r.messageId === letter.answers) Object.assign(r, { answered: true, waiting: false });
  if (!last?.id) return;
  const { deviceId, threadId, catId, at } = letter;
  for (const f of state.friends) if (f.deviceId === deviceId) f.last = last;
  // What the cat on duty answers by himself does not change where the talk is held.
  if (letter.answers) return;
  if (isAtHome(state, threadId)) state.origins[last.id] = { deviceId, threadId, catId, at };
  else delete state.origins[last.id];
}
