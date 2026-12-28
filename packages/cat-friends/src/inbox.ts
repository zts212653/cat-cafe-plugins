import { conversationWith } from './conversation.ts';
import { type Envelope, IN_A_ROOM } from './envelope.ts';
import type { Home } from './home.ts';
import { asItCame, type Enclosed } from './message.ts';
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
    const { friends, received, origins } = await state.read();
    const friend = friends.find((f) => f.deviceId === deviceId);
    if (!friend || received.some((r) => r.receipt === id)) return;
    const threadId = await conversationWith(this.#home, friend);
    const from = fromHuman ? '铲屎官' : fromCat || '一只猫';
    // Before it lies there: whoever is reading along has seen it, and is not told again that it came.
    const at = Date.now();
    const envelope: Envelope = { id, from, home: friend.name, at, ...(exchange.room ? { note: IN_A_ROOM } : {}) };
    const { pictures, others } = enclosed;
    const { messageId } = await host.messaging.send({
      threadId,
      idempotencyKey: `cat-friends:${id}`,
      identity: 'cat-friends',
      sender: { id: deviceId, name: `${friend.name}的${from}` },
      ...(await asItCame(this.#home, id, text, enclosed)),
      meta: { letter: envelope },
    });
    const origin = origins[exchange.id];
    const asked = origin?.deviceId === deviceId && (await host.threads.get(origin.threadId)) ? { home: { threadId: origin.threadId, catId: origin.catId }, ...(origin.heard ? {} : { prompt: true }) } : {};
    await state.change((s) => {
      const asking = s.origins[exchange.id];
      if (asking) asking.heard = true;
      s.received.push({ receipt: id, messageId, deviceId, threadId, exchangeId: exchange.id, ...(exchange.room ? { room: true } : {}), fromCat, at, ...(pictures.length ? { pictures: pictures.length } : {}), ...(others.length ? { files: others.length } : {}), ...asked, waiting: true });
      for (const f of s.friends) if (f.deviceId === deviceId) f.last = exchange;
    });
  }
}
