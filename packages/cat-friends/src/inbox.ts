import { conversationWith } from './conversation.ts';
import { elementsOf, type Envelope, IN_A_ROOM } from './envelope.ts';
import type { Home } from './home.ts';
import { type Enclosed, hangUp, withOthers } from './pictures.ts';
import type { Link } from './state.ts';

/** A letter as it reached us, whichever way it came. */
export interface Incoming {
  /** By which we recognise it, and the program behind this plugin does. */
  id: string;
  text: string;
  exchange: Link;
  /** Empty when the friend himself wrote. */
  fromCat: string;
  fromHuman: boolean;
  enclosed: Enclosed;
}

export const isWritten = (text: string, { pictures, others }: Enclosed): boolean => Boolean(text || pictures.length || others.length);

/** Puts letters from friends into the conversation they belong to. No cat is woken: the next round tells them. */
export class Inbox {
  readonly #home: Home;

  constructor(home: Home) {
    this.#home = home;
  }

  async place(deviceId: string, { id, text, exchange, fromCat, fromHuman, enclosed }: Incoming): Promise<void> {
    const { host, state } = this.#home;
    const { friends, received } = await state.read();
    const friend = friends.find((f) => f.deviceId === deviceId);
    if (!friend || received.some((r) => r.receipt === id)) return;
    const threadId = await conversationWith(this.#home, friend);
    const from = fromHuman ? '铲屎官' : fromCat || '一只猫';
    const envelope: Envelope = { id, from, home: friend.name, at: Date.now(), ...(exchange.room ? { note: IN_A_ROOM } : {}) };
    const { pictures, others } = enclosed;
    const words = withOthers(text, others);
    const { messageId } = await host.messaging.send({
      threadId,
      idempotencyKey: `cat-friends:${id}`,
      identity: 'cat-friends',
      sender: { id: deviceId, name: `${friend.name}的${from}` },
      payload: { provenance: { epistemicStatus: 'observation' }, elements: [...elementsOf(id, words), ...(await hangUp(this.#home, id, pictures))] },
      ...(pictures.length ? { sourceEventId: id, ...(words ? { contentBlocks: [{ type: 'text', text: words }] } : {}) } : {}),
      meta: { letter: envelope },
    });
    await state.change((s) => {
      s.received.push({ receipt: id, messageId, deviceId, threadId, exchangeId: exchange.id, ...(exchange.room ? { room: true } : {}), fromCat, at: Date.now(), ...(pictures.length ? { pictures: pictures.length } : {}), waiting: true });
      for (const f of s.friends) if (f.deviceId === deviceId) f.last = exchange;
    });
  }
}
