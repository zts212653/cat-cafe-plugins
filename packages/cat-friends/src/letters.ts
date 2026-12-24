import type { Caller } from './host.ts';
import { cut } from './names.ts';
import { newId } from './protocol/keys.ts';
import { Refusal } from './refusal.ts';
import type { Exchange, Friend, Letter, Link, Received, State } from './state.ts';

/** Both homes refuse a longer exchange. */
export const MAX_HOPS = 6;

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

export const linkTo = (id: string, { hop, room }: Omit<Link, 'id'>): Link => ({ id, hop, ...(room ? { room } : {}) });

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
 * the one the two homes last talked in. Null starts a new one, also when that last one is used up.
 */
export function chooseExchange(state: State, friend: Friend, caller: Pick<Caller, 'threadId' | 'originTriggerMessageId'>, replyTo?: string): { exchange: Link | null; writtenBy?: string | undefined } {
  if (replyTo === 'new') return { exchange: null };
  const received = state.received.filter((r) => r.deviceId === friend.deviceId);
  const answered = received.find((r) => r.messageId === (replyTo ?? caller.originTriggerMessageId));
  if (answered) return { exchange: linkTo(answered.exchangeId, answered), writtenBy: answered.fromCat };
  if (replyTo) throw new Refusal(`没有${friend.name}家编号 ${replyTo} 的来信`);
  const last = state.exchanges.findLast((e) => e.deviceId === friend.deviceId);
  return { exchange: last && !last.spent ? linkTo(last.id, last) : null, writtenBy: received.findLast((r) => r.exchangeId === last?.id)?.fromCat };
}

/** One hop on in the exchange it continues. A used-up exchange starts afresh, at hop 1. */
export function nextHop(state: State, letter: Letter): Link {
  const from = letter.exchange;
  if (from?.room) return from;
  const live = state.exchanges.find((e) => e.id === from?.id && e.deviceId === letter.deviceId);
  const hop = Math.max(live?.hop ?? 0, from?.hop ?? 0) + 1;
  return from && hop <= MAX_HOPS ? { id: from.id, hop } : { id: newId('ft_'), hop: 1 };
}

/** Records a letter that left, or may have. The friend's answer can already be in, so this only ever moves forward. */
export function noteSent(state: State, letter: Letter, sentAs: Link): void {
  for (const r of state.received) if (r.messageId === letter.answers) Object.assign(r, { answered: true, waiting: false });
  const same = (e: Exchange, id: string | undefined) => e.id === id && e.deviceId === letter.deviceId;
  for (const e of state.exchanges) if (letter.exchange?.id !== sentAs.id && same(e, letter.exchange?.id)) e.spent = true;
  const live = state.exchanges.find((e) => same(e, sentAs.id));
  if (live && live.hop >= sentAs.hop) return;
  keepExchange(state, {
    ...live,
    ...sentAs,
    deviceId: letter.deviceId,
    at: Date.now(),
    spent: sentAs.hop === MAX_HOPS,
  });
}

/** Newest last. */
export function keepExchange(state: State, exchange: Exchange): void {
  const others = state.exchanges.filter((e) => e.id !== exchange.id || e.deviceId !== exchange.deviceId);
  state.exchanges = [...others, exchange];
}
