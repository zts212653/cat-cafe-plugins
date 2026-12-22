import type { Caller } from './host.ts';
import { newId } from './protocol/keys.ts';
import type { Exchange, Friend, Letter, State } from './state.ts';

/** Both homes refuse a longer exchange, so two cats cannot keep waking each other. */
export const MAX_HOPS = 6;

export type LetterStatus = 'draft' | 'unknown' | 'archived';

/** A draft written before its friend was removed can be read, not sent, even if they become friends again. */
export function statusOf(letter: Letter, friends: Friend[]): LetterStatus {
  if (letter.state === 'unknown') return 'unknown';
  const friend = friends.find((f) => f.deviceId === letter.deviceId);
  return friend && letter.at >= friend.addedAt ? 'draft' : 'archived';
}

export function describe(letter: Letter, friends: Friend[], max = Number.POSITIVE_INFINITY) {
  const { id: draftId, to, deviceId, toCat, at } = letter;
  const text = letter.text.length > max ? `${letter.text.slice(0, max)}…` : letter.text;
  return { draftId, state: statusOf(letter, friends), to, deviceId, toCat, text, at };
}

/**
 * Which exchange a new letter continues: the one it names, else the one whose letter started this turn, else the only
 * one here. Letters keep arriving while a cat writes, so with several open it has to say which.
 */
export function chooseExchange(
  state: State,
  friend: Friend,
  caller: Caller,
  replyTo?: string,
): { exchange: Letter['exchange']; writtenBy?: string | undefined } {
  if (replyTo === 'new') return { exchange: null };
  const here = (x: { deviceId: string; threadId: string }) => x.deviceId === friend.deviceId && x.threadId === caller.threadId;
  const received = state.received.filter(here);
  const wanted = replyTo ?? caller.originTriggerMessageId;
  const answered = received.find((r) => r.messageId === wanted);
  if (answered) return { exchange: { id: answered.exchangeId, hop: answered.hop }, writtenBy: answered.fromCat };
  if (replyTo) throw new Error(`这个对话里没有${friend.name}家编号 ${replyTo} 的来信`);
  const open = state.exchanges.filter(here);
  const latest = open.flatMap((e) => received.findLast((r) => r.exchangeId === e.id) ?? []).slice(-10);
  if (!open[0]) return { exchange: null };
  if (open.length === 1) return { exchange: { id: open[0].id, hop: open[0].hop }, writtenBy: latest[0]?.fromCat };
  const choices = latest.map((r) => `${r.messageId}（${r.fromCat}，${new Date(r.at).toLocaleString('zh-CN')}）`);
  throw new Error(`这个对话里和${friend.name}家有 ${open.length} 段往来。用 replyTo 写明回哪封来信，另起一封就填 new。来信：${choices.join('；') || '还没有'}`);
}

/** Moves a letter's exchange one hop on. A used-up exchange starts afresh: the owner approved this letter. */
export function advanceExchange(state: State, letter: Letter): Exchange {
  const from = letter.exchange;
  const live = state.exchanges.find((e) => e.id === from?.id && e.deviceId === letter.deviceId);
  const hop = Math.max(live?.hop ?? 0, from?.hop ?? 0) + 1;
  const next = {
    ...(from && hop <= MAX_HOPS ? { id: from.id, hop } : { id: newId('ft_'), hop: 1 }),
    deviceId: letter.deviceId,
    threadId: letter.threadId,
    at: Date.now(),
  };
  state.exchanges = state.exchanges.filter((e) => e !== live);
  // Nobody can answer the last hop, so nothing is left to route.
  if (next.hop < MAX_HOPS) keepExchange(state, next);
  return next;
}

/** Newest last. */
export function keepExchange(state: State, exchange: Exchange): void {
  const others = state.exchanges.filter((e) => e.id !== exchange.id || e.deviceId !== exchange.deviceId);
  state.exchanges = [...others, exchange];
}
