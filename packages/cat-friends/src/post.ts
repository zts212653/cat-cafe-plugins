import { settled, show } from './envelope.ts';
import { defaultCat } from './faces.ts';
import type { Caller } from './host.ts';
import type { Home } from './home.ts';
import { chooseExchange, isAnswered, isArchived, linkTo, MAX_HOPS, nextHop, noteSent, statusOf } from './letters.ts';
import { findFriend } from './names.ts';
import { requireOwnerMessage } from './owner.ts';
import { fromB64u, newId } from './protocol/keys.ts';
import { DeliveryUnknownError, FriendOfflineError, RefusedError } from './protocol/relay.ts';
import { Refusal } from './refusal.ts';
import type { Rooms } from './rooms.ts';
import type { Friend, Letter, Link, State, StateStore } from './state.ts';

const MAX_TEXT = 20_000;

/** What became of a letter, for the cat that sent it. */
type Sent = { result: string; to: string; toCat?: string; draftId?: string; note?: string };

interface Clearance {
  /** Runs when the letter is taken up and again right before it leaves; throws if it may not go. */
  still(): Promise<unknown>;
  letter?(letter: Letter): void;
}

/** The relay may still be putting words in a room after we stopped waiting for its answer. */
const SETTLES_AFTER_MS = 60_000;

/** Letters that leave this home: what the owner asks for or approves, and what the cat on duty may send by itself. */
export class Post {
  readonly #home: Home;
  readonly #state: StateStore;
  readonly #rooms: Rooms;
  /** Letters a cat is sending right now, which the timer must leave alone. */
  readonly #inHand = new Set<string>();

  constructor(home: Home, rooms: Rooms) {
    this.#home = home;
    this.#rooms = rooms;
    this.#state = home.state;
  }

  /**
   * A new letter. It leaves at once when the owner asked for it in this turn, and when the cat on duty writes by itself.
   * Whatever the cat wants him to see first, and with `autoReply` off everything but his own words, waits in the
   * friend's conversation until he presses a button there or says so.
   */
  async write(input: { friend: string; toCat?: string; text: string; replyTo?: string; ownersWords?: boolean; ask?: boolean }, caller: Caller) {
    const text = readText(input.text);
    const state = await this.#state.read();
    const friend = findFriend(state.friends, input.friend);
    const { autoReply } = this.#home.running().settings;
    const said = await this.#ownerIn(caller);
    if (input.ownersWords && !said?.content?.includes(text))
      throw new Refusal('ownersWords 是替铲屎官原样捎话，text 要和他这条消息里的那一段一字不差。改过的就用你自己的名义写，别填 ownersWords');
    const { exchange, writtenBy } = chooseExchange(state, friend, caller, input.replyTo?.trim());
    const wanted = input.toCat?.trim();
    const cat = friend.cats.find((c) => c.name === wanted)?.name ?? defaultCat(friend.cats);
    if (wanted && wanted !== writtenBy && wanted !== cat) throw new Refusal(`${friend.name}家没有公开叫「${wanted}」的猫`);
    const letter = await this.#keep(friend, { toCat: wanted || writtenBy || cat, catId: input.ownersWords ? '' : caller.catId, text, exchange, threadId: caller.threadId });
    const mayLeave = said ? autoReply || input.ownersWords : this.#onDuty(caller);
    if (input.ask || !mayLeave) {
      await show(this.#home, letter);
      return { result: 'waiting', draftId: letter.id, to: friend.name, note: `信摆在「${friend.name}」的对话里，还没寄。铲屎官点「寄出」就走；他要是说发，调 cat_friends_send。跟他说一声有封信等他看` };
    }
    const still = () => (said ? requireOwnerMessage(this.#home.host, caller) : caller.assertCurrent());
    return await this.#alone(letter.id, () => this.#deliver(letter.id, { still })).catch(notInTheRoom);
  }

  async #keep(friend: Friend, words: Pick<Letter, 'toCat' | 'catId' | 'text' | 'exchange' | 'threadId'>): Promise<Letter> {
    const letter: Letter = { id: newId('d_'), state: 'draft', deviceId: friend.deviceId, to: friend.name, at: Date.now(), ...words };
    return await this.#state.addLetter(() => letter);
  }

  /** What the owner said to start this turn, or null if he did not. */
  #ownerIn(caller: Caller) {
    return requireOwnerMessage(this.#home.host, caller).catch((error) => {
      if (error instanceof Refusal) return null;
      throw error;
    });
  }

  /** One that waited for him: he said yes to a cat, where it was written or where it lies. */
  async send(draftId: string, caller: Caller) {
    const said = await this.#ownerIn(caller);
    const still = () => (said || !this.#onDuty(caller) ? requireOwnerMessage(this.#home.host, caller) : caller.assertCurrent());
    if (!said) await still();
    const { autoReply } = this.#home.running().settings;
    const { threads } = await this.#state.read();
    return await this.#alone(draftId, () =>
      this.#deliver(draftId, {
        still,
        letter(letter) {
          if (caller.threadId !== letter.threadId && caller.threadId !== threads[letter.deviceId]) throw new Refusal('这封信是在另一个对话里写的，要在那里或者在这位好友的对话里发');
          if (!autoReply && (!said || said.timestamp <= letter.at)) throw new Refusal('铲屎官还没看过这封信。它摆在这位好友的对话里，等铲屎官回话');
        },
      }),
    ).catch(notInTheRoom);
  }

  /** He pressed "send" under it himself. */
  async sendNow(id: string): Promise<Sent> {
    return await this.#alone(id, () => this.#deliver(id, { still: async () => {} })).catch(notInTheRoom);
  }

  /** What he wrote to a friend himself, past the cats. */
  async writeOwn(deviceId: string, raw: string, threadId: string): Promise<Sent> {
    const state = await this.#state.read();
    const friend = state.friends.find((f) => f.deviceId === deviceId);
    if (!friend) throw new Refusal('这位好友刚被删掉了');
    const { exchange, writtenBy } = chooseExchange(state, friend, { threadId });
    const letter = await this.#keep(friend, { toCat: writtenBy || defaultCat(friend.cats), catId: '', text: readText(raw), exchange, threadId });
    return await this.sendNow(letter.id);
  }

  /** It does not leave after all: he pressed so under it. */
  async drop(id: string): Promise<void> {
    await this.#alone(id, async () => {
      const letter = await this.#state.letter(id);
      if (!letter) throw new Refusal('这封信已经不在这里了');
      if (letter.state === 'unknown') throw new Refusal('这封信可能已经送到了，收不回来');
      await this.#end(letter, 'kept');
    });
  }

  /** Off the list on the settings page, even while it is on its way. */
  async discard(id: string): Promise<void> {
    const letter = await this.#state.letter(id);
    if (letter?.state === 'draft') await this.#end(letter, 'kept');
    else await this.#state.deleteLetter(id);
  }

  async #end(letter: Letter, end: 'kept' | 'lost'): Promise<void> {
    await this.#state.change((s) => void s.fates.push(settled(letter.deviceId, letter.id, { end })));
    await this.#state.deleteLetter(letter.id);
  }

  /** The owner lets this one write to friends without him. */
  #onDuty({ catId }: Caller): boolean {
    const { receptionCat, autoReply } = this.#home.running().settings;
    return autoReply && catId === receptionCat;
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
   * Answers one letter without showing it first: only the cat it was given to or the one on duty, only in the
   * conversation it lies in, and once. The right to answer belongs to the letter, not to the turn, so a cat that a
   * restart cut off can still finish.
   */
  async reply(input: { replyTo: string; text: string }, caller: Caller): Promise<Sent> {
    const text = readText(input.text);
    const replyTo = input.replyTo.trim();
    if (!this.#home.running().settings.autoReply) throw new Refusal('铲屎官没开「让猫自己寄信」。用 cat_friends_write 写，信会摆出来等他看');
    let given = false;
    const still = () => (given ? caller.assertCurrent() : requireOwnerMessage(this.#home.host, caller));
    const id = newId('d_');
    return await this.#alone(id, async () => {
      await this.#state.addLetter(async (s, letters) => {
        const wanted = wantedIn(s, letters, replyTo, caller);
        const { friend, exchange } = wanted;
        given = wanted.givenTo === caller.catId || this.#onDuty(caller);
        await still();
        if (wanted.done) throw new Refusal('这封已经回过了。还想说就等对方下一封，或者用 cat_friends_write 另起一封');
        const letter: Letter = {
          id,
          state: 'draft',
          deviceId: friend.deviceId,
          to: friend.name,
          toCat: wanted.writtenBy || (exchange.room ? '铲屎官' : defaultCat(friend.cats)),
          threadId: caller.threadId,
          catId: caller.catId,
          text,
          at: Date.now(),
          exchange,
          // What goes into a room leaves now or not at all: by the time it could, someone else may be there.
          ...(exchange.room ? {} : { queued: true }),
          answers: replyTo,
        };
        if (nextHop(s, letter).hop === 1) throw new Refusal(`这一轮已经来回 ${MAX_HOPS} 封了，先歇歇，等对方另起一封。`);
        return letter;
      });
      return await this.#deliver(id, { still }).catch(async (error) => {
        const letter = error instanceof FriendOfflineError && (await this.#state.letter(id));
        if (letter) {
          await show(this.#home, letter);
          await this.#end(letter, 'lost');
        } else await this.#state.deleteLetter(id);
        throw letter ? new Refusal('没连上中继，没有发到小群里，原文留在这个对话里。可以过一会儿再试一次，还不行就先放着') : error;
      });
    });
  }

  /**
   * Finds out what became of letters for a room that nobody confirmed, or that the home stopped over. Nothing is sent
   * here: a letter goes into a room once, while a cat is at it and has just looked who is there.
   */
  async settle(now = Date.now()): Promise<void> {
    if (this.#home.problem) return;
    const { friends } = await this.#state.read();
    for (const letter of await this.#state.letters()) {
      const open = letter.tried ? now >= letter.tried.at + SETTLES_AFTER_MS : letter.state === 'draft' && letter.answers;
      if (!letter.exchange?.room || !open || this.#inHand.has(letter.id) || isArchived(letter, friends)) continue;
      await this.#settle(letter, letter.exchange).catch((error) => {
        if (!(error instanceof FriendOfflineError)) this.#home.host.log('error', 'cat friends: could not find out about a letter', { error: String(error) });
      });
    }
  }

  async #settle(letter: Letter, room: Link): Promise<void> {
    const found = letter.tried ? await this.#rooms.find(room.id, letter.id, letter.tried.after) : 'missing';
    // The owner may have deleted the letter or the friend while we looked.
    const { friends } = await this.#state.read();
    const kept = await this.#state.letter(letter.id);
    if (!kept || kept.tried?.at !== letter.tried?.at || isArchived(letter, friends)) return;
    await show(this.#home, letter, found === 'there' ? letter.tried?.at : undefined);
    const { tried, sentAs, ...draft } = letter;
    if (found === 'there') await this.#arrived(letter, room, letter.tried?.at);
    else if (found === 'unsure') await this.#state.release({ ...draft, state: 'unknown' }, false);
    else if (!letter.answers) await this.#state.release({ ...draft, state: 'draft' }, false);
    else await this.#end(letter, 'lost');
  }

  async #arrived(letter: Letter, sentAs: Link, at = Date.now()): Promise<void> {
    await this.#state.change((s) => {
      noteSent(s, letter, sentAs);
      s.fates.push(settled(letter.deviceId, letter.id, { at }));
    });
    await this.#state.deleteLetter(letter.id);
  }

  /** Letters already cleared to leave whose friends are online now. */
  async flush(deviceId?: string): Promise<void> {
    if (this.#home.problem) return;
    const { friends } = await this.#state.read();
    for (const letter of await this.#state.letters()) {
      if (statusOf(letter, friends) !== 'queued' || this.#inHand.has(letter.id) || !this.#home.online.has(letter.deviceId)) continue;
      if (deviceId && letter.deviceId !== deviceId) continue;
      await this.#deliver(letter.id, { still: async () => {} }).catch((error) => {
        // Another attempt took it first, or the owner just deleted it.
        if (!(error instanceof Refusal)) this.#home.host.log('error', 'cat friends: a waiting letter did not go out', { error: String(error) });
      });
    }
  }

  async #deliver(draftId: string, clearance: Clearance): Promise<Sent> {
    this.#home.running();
    const fromCatName = await this.#authorOf(await this.#state.letter(draftId));
    const { name, cats } = await this.#home.card();
    const { letter, friend, sentAs } = await this.#state.claim(draftId, (state, letter) => {
      clearance.letter?.(letter);
      const friend = state.friends.find((f) => f.deviceId === letter.deviceId);
      if (!friend || statusOf(letter, state.friends) === 'archived') throw new Refusal('写完这封信以后，这位好友被删除过。信只能看，要发请重新写');
      const sentAs = nextHop(state, letter);
      const room = sentAs.room && state.rooms.find((r) => r.id === sentAs.id);
      return { letter, friend, sentAs, ...(room ? { tried: { at: Date.now(), after: room.seq } } : {}) };
    });
    // Settings can change while the relay connects, and the owner can take the message back.
    const stillWanted = async () => {
      await clearance.still();
      const { friends } = await this.#state.read();
      const kept = (await this.#state.letter(draftId)) && friends.some((f) => f.deviceId === friend.deviceId && f.addedAt === friend.addedAt);
      if (!kept) throw new Refusal('这封信或这位好友刚被铲屎官删掉了，信没有发');
    };
    const left = async (arrived: boolean) => {
      try {
        await show(this.#home, letter, arrived ? Date.now() : undefined);
        if (arrived) await this.#arrived(letter, sentAs);
        else await this.#state.change((s) => noteSent(s, letter, sentAs));
      } catch (error) {
        this.#home.host.log('error', 'cat friends: a letter that left stays listed as unknown', { error: String(error) });
      }
    };
    const unknown = async (why: string) => {
      await left(false);
      return { result: 'unknown', to: friend.name, draftId, note: `${why}。信可能已经送到，留作待核实，不能再发` };
    };
    try {
      if (sentAs.room) {
        const speaker = letter.catId ? { id: letter.catId, name: fromCatName } : null;
        if (!(await this.#rooms.say(sentAs.id, letter.id, speaker, letter.text, stillWanted))) {
          await this.#state.change((s) => s.exchanges.filter((e) => e.id === sentAs.id).forEach((e) => (e.spent = true)));
          throw new Refusal('这个两人小群里不再只有我们和他：他退出了，或者拉了别人进来。信没有寄出去。还想说，就用 cat_friends_write 另起一封，replyTo 填 new');
        }
        await left(true);
        return { result: 'posted', to: friend.name, note: '已发到两人小群。他看没看到不知道；以后进群的人也看得到这句' };
      }
      const body = {
        reqId: letter.id,
        threadId: sentAs.id,
        hop: sentAs.hop,
        fromCatName,
        fromHuman: !letter.catId,
        toCatName: letter.toCat,
        text: letter.text,
        senderName: name,
        senderCats: cats,
      };
      const reply = await this.#home.ask(fromB64u(friend.publicKey), 'message', body, stillWanted);
      if (reply.body.accepted !== true) return await unknown('对方没有确认收下');
      this.#home.online.add(friend.deviceId);
      await this.#home.meet(friend, reply.body);
      await left(true);
      return { result: 'delivered', to: friend.name, toCat: String(reply.body.targetCat ?? letter.toCat) };
    } catch (error) {
      if (error instanceof DeliveryUnknownError && sentAs.room)
        return { result: 'unknown', to: friend.name, draftId, note: '没等到中继确认。过几分钟插件会去小群里核对，结果写在这个对话里' };
      if (error instanceof DeliveryUnknownError) return await unknown('没等到对方确认');
      if (error instanceof RefusedError) return await unknown(`${friend.name}家回了个错误，也许已经把我们删了`);
      // Everything else happened before the letter left.
      const offline = error instanceof FriendOfflineError;
      const kept = await this.#state.release(letter, offline && !sentAs.room);
      if (!offline || sentAs.room) throw error;
      this.#home.online.delete(friend.deviceId);
      if (kept) await show(this.#home, letter);
      const next = kept ? '信摆在他的对话里，等他上线会自动寄出；铲屎官不想寄了，可以点「先不寄」' : '信也已经被铲屎官删掉了';
      return { result: 'offline', to: friend.name, draftId, note: `对方不在线，或者我们没连上中继。${next}` };
    }
  }

  async #authorOf(letter: Letter | null): Promise<string> {
    return letter?.catId ? await this.#home.catName(letter.catId) : '';
  }
}

/** The letter a cat may answer here without showing the answer first. */
function wantedIn(s: State, letters: Letter[], replyTo: string, caller: Caller) {
  const received = s.received.find((r) => r.messageId === replyTo && r.threadId === caller.threadId);
  const friend = s.friends.find((f) => f.deviceId === received?.deviceId);
  if (!friend || !received) throw new Refusal(`这个对话里没有编号 ${replyTo} 的来信`);
  return { friend, givenTo: received.givenTo, done: isAnswered(received, letters), exchange: linkTo(received.exchangeId, received), writtenBy: received.fromCat };
}

function notInTheRoom(error: unknown): never {
  throw error instanceof FriendOfflineError ? new Refusal('没连上中继，信没有发到小群里。草稿还在，过会儿铲屎官说发再发', 'no-relay') : error;
}

function readText(raw: string): string {
  const text = raw.trim().toWellFormed();
  if (!text || text.length > MAX_TEXT) throw new Refusal('信是空的，或者太长了');
  return text;
}
