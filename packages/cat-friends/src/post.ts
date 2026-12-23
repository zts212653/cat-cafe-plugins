import type { Caller } from './host.ts';
import type { Home } from './home.ts';
import { elementsOf } from './inbox.ts';
import { chooseExchange, isAnswered, isDue, linkTo, MAX_HOPS, nextHop, noteSent, statusOf } from './letters.ts';
import { findFriend } from './names.ts';
import { requireOwnerMessage } from './owner.ts';
import { fromB64u, newId } from './protocol/keys.ts';
import { DeliveryUnknownError, FriendOfflineError, RefusedError } from './protocol/relay.ts';
import { Refusal } from './refusal.ts';
import type { Rooms } from './rooms.ts';
import type { Letter, StateStore } from './state.ts';

const MAX_TEXT = 20_000;

interface Clearance {
  /** Runs when the letter is taken up and again right before it leaves; throws if it may not go. */
  still(): Promise<unknown>;
  letter?(letter: Letter): void;
  /** The letter goes out by itself: whatever becomes of it, nobody is there to be told. */
  unattended?: true;
}

type Outcome = 'arrived' | 'unknown' | 'posted' | 'changed' | 'unsure';

/** What the conversation says about an answer, `who` being "X's answer to Y". */
const OUTCOME: Record<Outcome, (who: string) => string> = {
  arrived: (who) => `${who}，已寄到：`,
  unknown: (who) => `${who}，没等到对方确认，可能已经寄到：`,
  posted: (who) => `${who}，已发到两人小群（以后进群的人也看得到）：`,
  changed: (who) => `${who}没有寄出去，那个两人小群里不再只有我们和他：`,
  unsure: (who) => `不知道${who}发出去没有，那个两人小群已经打不开了：`,
};

/** Letters that leave this home: drafts the owner approves, and answers the cat on duty may give by itself. */
export class Post {
  readonly #home: Home;
  readonly #state: StateStore;
  readonly #rooms: Rooms;
  /** Letters somebody is sending right now, which `flush` must leave alone. */
  readonly #inHand = new Set<string>();

  constructor(home: Home, rooms: Rooms) {
    this.#home = home;
    this.#rooms = rooms;
    this.#state = home.state;
  }

  async draft(input: { friend: string; toCat?: string; text: string; replyTo?: string }, caller: Caller) {
    const text = readText(input.text);
    const state = await this.#state.read();
    const friend = findFriend(state.friends, input.friend);
    const { exchange, writtenBy } = chooseExchange(state, friend, caller, input.replyTo?.trim());
    const wanted = input.toCat?.trim();
    const cat = friend.cats.find((c) => c.name === wanted) ?? friend.cats.find((c) => c.isDefault) ?? friend.cats[0];
    if (wanted && wanted !== writtenBy && wanted !== cat?.name) throw new Refusal(`${friend.name}家没有公开叫「${wanted}」的猫`);
    const letter: Letter = {
      id: newId('d_'),
      state: 'draft',
      deviceId: friend.deviceId,
      to: friend.name,
      toCat: wanted || writtenBy || cat?.name || '',
      threadId: caller.threadId,
      catId: caller.catId,
      text,
      at: Date.now(),
      exchange,
    };
    await this.#state.addLetter(() => letter);
    return { draftId: letter.id, to: letter.to, toCat: letter.toCat, text, sent: false, next: '把原文给主人看，等主人说发再调 cat_friends_send' };
  }

  async send(draftId: string, caller: Caller) {
    const owner = () => requireOwnerMessage(this.#home.host, caller);
    const said = await owner();
    return await this.#alone(draftId, () =>
      this.#deliver(draftId, {
        still: owner,
        letter(letter) {
          if (letter.threadId !== caller.threadId) throw new Refusal('草稿是在另一个对话里写的，要在那里发');
          if (said.timestamp <= letter.at) throw new Refusal('主人还没看过这份草稿。先给主人看原文，等主人回话');
        },
      }),
    );
  }

  async #alone<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (this.#inHand.has(id)) throw new Refusal('这封信正在发');
    this.#inHand.add(id);
    try {
      return await work();
    } finally {
      this.#inHand.delete(id);
    }
  }

  /**
   * Answers one letter without asking the owner: only the cat a round gave it to, only in that friend's own
   * conversation, and once per letter. The right to answer belongs to the letter, not to the turn, so a cat that a
   * restart cut off can still finish.
   */
  async reply(input: { replyTo: string; text: string }, caller: Caller) {
    const text = readText(input.text);
    const replyTo = input.replyTo.trim();
    if (!this.#home.running().settings.autoReply) throw new Refusal('主人没开「让猫自己回信」。用 cat_friends_draft 存草稿，给主人看');
    let given = false;
    const still = () => (given ? caller.assertCurrent() : requireOwnerMessage(this.#home.host, caller));
    const id = newId('d_');
    return await this.#alone(id, async () => {
      await this.#state.addLetter(async (s, letters) => {
        const received = s.received.find((r) => r.messageId === replyTo && r.threadId === caller.threadId);
        const friend = s.friends.find((f) => f.deviceId === received?.deviceId);
        if (!received || !friend) throw new Refusal(`这个对话里没有编号 ${replyTo} 的来信`);
        given = received.givenTo === caller.catId;
        await still();
        if (friend.threadId !== caller.threadId) throw new Refusal('这是家里干活的对话，回信要主人点头。用 cat_friends_draft 存草稿，给主人看');
        if (isAnswered(received, letters)) throw new Refusal('这封已经回过了。还想说就等对方下一封，或者存草稿问主人');
        const letter: Letter = {
          id,
          state: 'draft',
          deviceId: friend.deviceId,
          to: friend.name,
          toCat: received.fromCat || (received.room && '主人') || friend.cats.find((c) => c.isDefault)?.name || friend.cats[0]?.name || '',
          threadId: caller.threadId,
          catId: caller.catId,
          text,
          at: Date.now(),
          exchange: linkTo(received.exchangeId, received),
          queued: true,
          answers: replyTo,
        };
        if (nextHop(s, letter).hop === 1) throw new Refusal(`这一轮已经来回 ${MAX_HOPS} 封了，先歇歇。等对方另起一封，或者存草稿问主人`);
        return letter;
      });
      return await this.#deliver(id, { still }).catch(async (error) => {
        await this.#state.deleteLetter(id);
        throw error;
      });
    });
  }

  /** Letters already cleared to leave that can: the friend is online now, or the relay keeps them in a room for him. */
  async flush(deviceId?: string): Promise<void> {
    if (this.#home.problem) return;
    const { friends } = await this.#state.read();
    for (const letter of await this.#state.letters()) {
      if (!isDue(letter, friends) || this.#inHand.has(letter.id) || !(letter.exchange?.room || this.#home.online.has(letter.deviceId))) continue;
      if (deviceId && letter.deviceId !== deviceId) continue;
      await this.#alone(letter.id, () => this.#deliver(letter.id, { still: async () => {}, unattended: true })).catch((error) => {
        // Another attempt took it first, or the owner just deleted it.
        if (!(error instanceof Refusal)) this.#home.host.log('error', 'cat friends: a waiting letter did not go out', { error: String(error) });
      });
    }
  }

  async #deliver(draftId: string, clearance: Clearance) {
    this.#home.running();
    const author = (await this.#state.letter(draftId))?.catId;
    const { name, cats } = await this.#home.card();
    const fromCatName = author ? await this.#home.catName(author) : cats[0]?.name;
    const { letter, friend, sentAs } = await this.#state.claim(draftId, (state, letter) => {
      clearance.letter?.(letter);
      const friend = state.friends.find((f) => f.deviceId === letter.deviceId);
      if (!friend || statusOf(letter, state.friends) === 'archived') throw new Refusal('写完这封信以后，这位好友被删除过。信只能看，要发请重新起草');
      return { letter, friend, sentAs: nextHop(state, letter) };
    });
    // Settings can change while the relay connects, and the owner can take the message back.
    const stillWanted = async () => {
      await clearance.still();
      const { friends } = await this.#state.read();
      const kept = (await this.#state.letter(draftId)) && friends.some((f) => f.deviceId === friend.deviceId && f.addedAt === friend.addedAt);
      if (!kept) throw new Refusal('这封信或这位好友刚在设置页删掉了，信没有发');
    };
    const left = (arrived: boolean) =>
      this.#state
        .change((s) => noteSent(s, letter, sentAs))
        .then(() => (letter.answers ? this.#show(letter, fromCatName, !arrived ? 'unknown' : sentAs.room ? 'posted' : 'arrived') : undefined))
        .then(() => (arrived ? this.#state.deleteLetter(draftId) : undefined))
        .catch((error) => this.#home.host.log('error', 'cat friends: a letter that left stays listed as unknown', { error: String(error) }));
    const unknown = async (why: string) => {
      await left(false);
      return { result: 'unknown', to: friend.name, draftId, note: `${why}。信可能已经送到，留作待核实，不能再发` };
    };
    try {
      if (sentAs.room) {
        const words = { id: letter.id, text: letter.text, again: letter.state === 'unknown' };
        const outcome = await this.#rooms.say(sentAs.id, words, { id: letter.catId, name: fromCatName }, stillWanted);
        if (outcome === 'posted') {
          await left(true);
          return { result: 'posted', to: friend.name, note: '已发到两人小群。他看没看到不知道；以后进群的人也看得到这句' };
        }
        if (outcome === 'changed' && !clearance.unattended)
          throw new Refusal('这个两人小群里不再只有我们和他：他退出了，或者拉了别人进来。信没有寄出去。还想说，就用 cat_friends_draft 另起一封，replyTo 填 new');
        await this.#show(letter, fromCatName, outcome);
        if (outcome === 'changed') await this.#state.deleteLetter(draftId);
        // Without its room it is an ordinary unknown letter: kept to be read, never sent again.
        else await this.#state.release({ ...letter, exchange: null }, false);
        return { result: 'unknown', to: friend.name, draftId, note: '那个两人小群已经打不开了，信发出去没有查不到，留作待核实' };
      }
      const body = {
        reqId: letter.id,
        threadId: sentAs.id,
        hop: sentAs.hop,
        fromCatName,
        toCatName: letter.toCat,
        text: letter.text,
        senderName: name,
        senderCats: cats,
      };
      const reply = await this.#home.ask(fromB64u(friend.publicKey), 'message', body, stillWanted);
      if (reply.body.accepted !== true) return await unknown('对方没有确认收下');
      this.#home.online.add(friend.deviceId);
      await left(true);
      return { result: 'delivered', to: friend.name, toCat: String(reply.body.targetCat ?? letter.toCat) };
    } catch (error) {
      if (error instanceof DeliveryUnknownError && sentAs.room)
        return { result: 'unknown', to: friend.name, draftId, note: '没等到中继确认。过几分钟插件会自己核对，没发出去就补发，不用重写' };
      if (error instanceof DeliveryUnknownError) return await unknown('没等到对方确认');
      if (error instanceof RefusedError) return await unknown(`${friend.name}家回了个错误，也许已经把我们删了`);
      // Everything else happened before the letter left.
      const offline = error instanceof FriendOfflineError;
      const kept = await this.#state.release(letter, offline);
      if (!offline) throw error;
      if (!sentAs.room) this.#home.online.delete(friend.deviceId);
      const next = kept ? '信留着，能送到了会自动寄出；不想寄了，请主人在设置页删掉' : '信也已经被主人在设置页删掉了';
      return { result: 'offline', to: friend.name, draftId, note: `对方不在线，或者我们没连上中继。${next}` };
    }
  }

  /** An answer the cat gave by itself is otherwise only in its tool call, where the owner would not look. */
  async #show(letter: Letter, fromCatName: string | undefined, outcome: Outcome): Promise<void> {
    const head = OUTCOME[outcome](`${fromCatName || '猫'}给${letter.to}家${letter.toCat}的回信`);
    await this.#home.host.messaging.send({
      threadId: letter.threadId,
      idempotencyKey: `cat-friends:sent:${letter.id}`,
      identity: 'cat-friends',
      sender: { id: 'cat-friends', name: '猫猫好友' },
      payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf(letter.id, `${head}\n\n${letter.text}`) },
    });
  }
}

function readText(raw: string): string {
  const text = raw.trim().toWellFormed();
  if (!text || text.length > MAX_TEXT) throw new Refusal('信是空的，或者太长了');
  return text;
}
