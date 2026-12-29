import { type Envelope, IN_A_ROOM, PLUGIN } from './envelope.ts';
import type { Home } from './home.ts';
import type { Caller } from './host.ts';
import { elementsOf } from './message.ts';
import { Refusal } from './refusal.ts';
import type { Received } from './state.ts';

/** The gist, not the letter: other cats read what is said in that conversation. */
const MAX_GIST = 300;
/** If the cat on duty has not come for a first answer by then, it is laid there without his words. */
const WAITS_MS = 15 * 60_000;

/** What the Host draws where an answer is taken home: who brought it, and under his words the letter itself, for the owner only. */
export interface Brought {
  /** Our cat that brought it. Without him it came by itself. */
  by?: string;
  letter: Envelope;
  /** Where the letter lies. The words in it are not in this message, so no cat reads them here. */
  thread: string;
  message: string;
}

/**
 * Takes an answer to the conversation of ours in which it was asked for. The letter stays in the friend's own, where only
 * the owner and the cat on duty read it; over there he tells in a sentence or two what it says.
 */
export class Homeward {
  readonly #home: Home;

  constructor(home: Home) {
    this.#home = home;
  }

  async bring(input: { letter: string; text: string; wake?: boolean }, caller: Caller) {
    const text = input.text.trim().toWellFormed();
    if (!text) throw new Refusal('还没写他说了什么');
    if (text.length > MAX_GIST) throw new Refusal(`太长了，一两句说清就行（最多 ${MAX_GIST} 字）。原文别抄：那个对话里别的猫也看得到你这句，信铲屎官自己会看`);
    const received = (await this.#home.state.read()).received.find((r) => r.messageId === input.letter.trim() && r.threadId === caller.threadId);
    if (!received) throw new Refusal(`这个对话里没有编号 ${input.letter} 的来信`);
    if (!received.home) throw new Refusal('这封回的不是别的对话里写的信，不用带');
    if (caller.catId !== this.#home.running().settings.receptionCat && caller.catId !== received.givenTo) throw new Refusal('带信是值班猫的事');
    await caller.assertCurrent();
    if (!(await this.#take(received, { by: caller.catId, text, wake: input.wake === true }))) throw new Refusal('这封已经带过去了');
    return { result: 'brought', note: '那个对话里已经有了：你这句，下面是信，信只有铲屎官看得到。这里不用再说一遍' };
  }

  /** First answers that nobody came for. The owner still sees them where he asked. */
  async overdue(now = Date.now()): Promise<void> {
    const { received } = await this.#home.state.read();
    for (const one of received) if (one.prompt && !one.brought && one.at < now - WAITS_MS) await this.#take(one, { text: `${one.fromCat || '他的铲屎官'}回信了。`, wake: false });
  }

  /** False if it is there already. */
  async #take(received: Received, { by, text, wake }: { by?: string; text: string; wake: boolean }): Promise<boolean> {
    const { host, state } = this.#home;
    const { receipt, messageId, deviceId, threadId, home, fromCat, room, at } = received;
    const mark = (brought: boolean) =>
      state.change((s) => {
        const one = s.received.find((r) => r.receipt === receipt);
        const changes = one && Boolean(one.brought) !== brought;
        if (changes) one.brought = brought;
        return Boolean(changes);
      });
    if (!home || !(await mark(true))) return false;
    const friend = (await state.read()).friends.find((f) => f.deviceId === deviceId);
    const letter: Envelope = { id: receipt, from: fromCat || '铲屎官', home: friend?.name ?? '', at, ...(room ? { note: IN_A_ROOM } : {}) };
    const brought: Brought = { ...(by ? { by } : {}), letter, thread: threadId, message: messageId };
    const name = by && (await this.#home.catName(by));
    const lay = (catId?: string) =>
      host.messaging.send({
        threadId: home.threadId,
        idempotencyKey: `cat-friends:brought:${receipt}`,
        identity: PLUGIN.id,
        sender: { ...PLUGIN, ...(name ? { name } : {}) },
        payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('gist', text) },
        ...(catId ? { wake: { catId, exact: true as const } } : {}),
        meta: { brought },
      });
    // He who wrote goes on with it, if it was one of our cats and not the one who brings it.
    const next = wake && home.catId && home.catId !== by ? home.catId : undefined;
    let sent: { messageId: string };
    try {
      // If that cat is away, the owner can still read it there.
      sent = await (next ? lay(next).catch(() => lay()) : lay());
    } catch (error) {
      await mark(false);
      throw error;
    }
    await state.change((s) => {
      const one = s.received.find((r) => r.receipt === receipt);
      if (one) one.broughtMessageId = sent.messageId;
    });
    return true;
  }
}
