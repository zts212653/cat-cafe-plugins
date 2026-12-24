import { conversationWith } from './conversation.ts';
import { elementsOf, type Envelope, IN_A_ROOM } from './envelope.ts';
import type { Home } from './home.ts';
import { keepExchange, MAX_HOPS } from './letters.ts';
import { clean } from './names.ts';
import { type Enclosed, hangUp, readEnclosed } from './pictures.ts';
import { NOT_A_FRIEND, PacketError } from './protocol/packet.ts';
import type { Link } from './state.ts';

/** A letter as it reached us, whichever way it came. */
export interface Incoming {
  id: string;
  text: string;
  exchange: Link;
  /** Empty when the friend himself wrote. */
  fromCat: string;
  fromHuman: boolean;
  enclosed: Enclosed;
}

export function readLetter(deviceId: string, body: Record<string, unknown>): Incoming {
  const enclosed = readEnclosed(body.files, { deviceId });
  const text = String(body.text ?? '').trim();
  const id = String(body.reqId ?? '');
  const exchange = { id: String(body.threadId ?? ''), hop: Number(body.hop) };
  if (!isWritten(text, enclosed) || !id || !/^[A-Za-z0-9_-]{1,64}$/.test(exchange.id) || !(exchange.hop >= 1 && exchange.hop <= MAX_HOPS)) throw new PacketError('invalid letter');
  return { id, text, exchange, fromCat: clean(body.fromCatName, 48), fromHuman: body.fromHuman === true, enclosed };
}

export const isWritten = (text: string, { pictures, others }: Enclosed): boolean => Boolean(text || pictures.length || others.length);

/** Puts letters from friends into the conversation they belong to. No cat is woken: the next round tells them. */
export class Inbox {
  readonly #home: Home;
  #tail: Promise<unknown> = Promise.resolve();

  constructor(home: Home) {
    this.#home = home;
  }

  /** Letters are placed one at a time, so a retry never races its first copy. */
  place(deviceId: string, letter: Incoming): Promise<void> {
    const placed = this.#tail.then(() => this.#place(deviceId, letter));
    this.#tail = placed.catch(() => {});
    return placed;
  }

  async #place(deviceId: string, { id, text, exchange, fromCat, fromHuman, enclosed }: Incoming): Promise<void> {
    const { host, state } = this.#home;
    const { friends, received } = await state.read();
    const friend = friends.find((f) => f.deviceId === deviceId);
    if (!friend) throw new PacketError(NOT_A_FRIEND);
    const receipt = `${deviceId}:${id}`;
    if (received.some((r) => r.receipt === receipt)) return;
    const threadId = await conversationWith(this.#home, friend);
    const from = fromHuman ? '铲屎官' : fromCat || '一只猫';
    const envelope: Envelope = { id: receipt, from, home: friend.name, at: Date.now(), ...(exchange.room ? { note: IN_A_ROOM } : {}) };
    await state.change((s) => keepExchange(s, { ...exchange, deviceId, at: Date.now() }));
    const { pictures, others } = enclosed;
    const words = [text, others.length ? `（还寄来 ${others.length} 个文件，这边打不开：${others.join('、')}）` : ''].filter(Boolean).join('\n\n');
    const { messageId } = await host.messaging.send({
      threadId,
      idempotencyKey: `cat-friends:${receipt}`,
      identity: 'cat-friends',
      sender: { id: deviceId, name: `${friend.name}的${from}` },
      payload: { provenance: { epistemicStatus: 'observation' }, elements: [...elementsOf(id, words), ...(await hangUp(this.#home, receipt, pictures))] },
      ...(pictures.length ? { sourceEventId: receipt, ...(words ? { contentBlocks: [{ type: 'text', text: words }] } : {}) } : {}),
      meta: { letter: envelope },
    });
    // The letter is in the conversation now. Reporting a failure here would make the friend send it twice; what was said
    // in a room we fetch again ourselves, and the Host does not lay it there a second time.
    await state
      .change((s) => void s.received.push({ receipt, messageId, deviceId, threadId, exchangeId: exchange.id, hop: exchange.hop, ...(exchange.room ? { room: true } : {}), fromCat, at: Date.now(), ...(pictures.length ? { pictures: pictures.length } : {}), waiting: true }))
      .catch((error) => {
        if (exchange.room) throw error;
        host.log('error', 'cat friends: could not note a letter that arrived', { error: String(error) });
      });
  }
}
