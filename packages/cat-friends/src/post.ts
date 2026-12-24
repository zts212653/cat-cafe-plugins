import type { Caller } from './host.ts';
import { friendConversation } from './conversation.ts';
import type { Home } from './home.ts';
import { chooseExchange, isAnswered, isArchived, isForOthers, latestExchange, linkTo, MAX_HOPS, nextHop, noteSent, statusOf } from './letters.ts';
import type { Mailbox } from './mail.ts';
import { findFriend } from './names.ts';
import { requireOwnerMessage } from './owner.ts';
import { fromB64u, newId } from './protocol/keys.ts';
import { DeliveryUnknownError, FriendOfflineError, RefusedError } from './protocol/relay.ts';
import { Refusal } from './refusal.ts';
import type { Rooms } from './rooms.ts';
import { showLetter } from './shown.ts';
import type { Friend, Letter, Link, State, StateStore } from './state.ts';

const MAX_TEXT = 20_000;

/** What became of a letter, for the cat or the page that sent it. */
type Sent = { result: string; to: string; toCat?: string; draftId?: string; note?: string };

interface Clearance {
  /** Runs when the letter is taken up and again right before it leaves; throws if it may not go. */
  still(): Promise<unknown>;
  letter?(letter: Letter): void;
  /** The owner has not read it: the conversation shows it to him. */
  unseen?(): boolean;
}

/** The relay may still be putting words in a room after we stopped waiting for its answer. */
const SETTLES_AFTER_MS = 60_000;

/** The plugin cannot weigh a letter; the cat can. */
const SEND_OR_ASK =
  '铲屎官这一轮开口让写的，或者只是件小事，直接调 cat_friends_send，不用再问一遍，原文插件会贴给他看。要对方家的猫干大活、替铲屎官答应事情、说到他的安排或家里没公开的事，或者拿不准，先把原文给他看，他说发再发';

const defaultCat = (friend: Friend): string => (friend.cats.find((c) => c.isDefault) ?? friend.cats[0])?.name ?? '';

/** Letters that leave this home: drafts the owner approves, his own words, and what the cat on duty may send by itself. */
export class Post {
  readonly #home: Home;
  readonly #state: StateStore;
  readonly #rooms: Rooms;
  readonly #mail: Mailbox;
  /** Letters a cat is sending right now, which the timer must leave alone. */
  readonly #inHand = new Set<string>();

  constructor(home: Home, rooms: Rooms, mail: Mailbox) {
    this.#home = home;
    this.#rooms = rooms;
    this.#mail = mail;
    this.#state = home.state;
  }

  async draft(input: { friend: string; toCat?: string; text: string; replyTo?: string }, caller: Caller) {
    const text = readText(input.text);
    const state = await this.#state.read();
    const friend = findFriend(state.friends, input.friend);
    const { receptionCat, autoReply } = this.#home.running().settings;
    const threadId = isForOthers(state, friend, caller.threadId) ? await friendConversation(this.#home.host, this.#state, friend, receptionCat) : caller.threadId;
    const { exchange, writtenBy } = chooseExchange(state, friend, threadId, caller, input.replyTo?.trim());
    const wanted = input.toCat?.trim();
    const cat = friend.cats.find((c) => c.name === wanted) ?? friend.cats.find((c) => c.isDefault) ?? friend.cats[0];
    if (wanted && wanted !== writtenBy && wanted !== cat?.name) throw new Refusal(`${friend.name}家没有公开叫「${wanted}」的猫`);
    const letter: Letter = {
      id: newId('d_'),
      state: 'draft',
      deviceId: friend.deviceId,
      to: friend.name,
      toCat: wanted || writtenBy || cat?.name || '',
      threadId,
      ...(threadId === caller.threadId ? {} : { writtenIn: caller.threadId }),
      catId: caller.catId,
      text,
      at: Date.now(),
      exchange,
    };
    await this.#state.addLetter(() => letter);
    return { draftId: letter.id, to: letter.to, toCat: letter.toCat, text, sent: false, next: autoReply ? SEND_OR_ASK : '把原文给铲屎官看，等铲屎官说发再调 cat_friends_send' };
  }

  /**
   * In a turn the owner started, any cat: he asked for the letter, and need not say so twice. The cat on duty also by
   * itself. With `autoReply` off, only what the owner has read.
   */
  async send(draftId: string, caller: Caller) {
    const { autoReply } = this.#home.running().settings;
    const owner = () => requireOwnerMessage(this.#home.host, caller);
    const said = await owner().catch((error) => {
      if (error instanceof Refusal && this.#onDuty(caller)) return null;
      throw error;
    });
    let unseen = false;
    return await this.#alone(draftId, () =>
      this.#deliver(draftId, {
        still: said ? owner : () => caller.assertCurrent(),
        letter(letter) {
          if ((letter.writtenIn ?? letter.threadId) !== caller.threadId) throw new Refusal('草稿是在另一个对话里写的，要在那里发');
          unseen = !said || said.timestamp <= letter.at;
          if (unseen && !autoReply) throw new Refusal('铲屎官还没看过这份草稿。先给铲屎官看原文，等铲屎官回话');
        },
        unseen: () => unseen,
      }),
    ).catch(notInTheRoom);
  }

  /** The owner lets this one write to friends without him. */
  #onDuty({ catId }: Caller): boolean {
    const { receptionCat, autoReply } = this.#home.running().settings;
    return autoReply && catId === receptionCat;
  }

  /** The owner read the draft on the page and pressed the button there. */
  async sendFromPage(draftId: string) {
    return await this.#alone(draftId, () => this.#deliver(draftId, { still: async () => {} })).catch(notInTheRoom);
  }

  /** The owner's own words, written on the page. They leave at once, to where the two homes last talked. */
  async write(deviceId: string, raw: string): Promise<{ id: string; result: string }> {
    const text = readText(raw);
    const { settings } = this.#home.running();
    const friend = (await this.#state.read()).friends.find((f) => f.deviceId === deviceId);
    if (!friend) throw new Refusal('这位好友刚被删掉了');
    const threadId = await friendConversation(this.#home.host, this.#state, friend, settings.receptionCat);
    const id = newId('d_');
    return await this.#alone(id, async () => {
      await this.#state.addLetter((s) => ({
        id, state: 'draft', deviceId, to: friend.name, toCat: '', threadId, catId: '', text, at: Date.now(), exchange: latestExchange(s, deviceId).exchange,
      }));
      return { ...(await this.#deliver(id, { still: async () => {} })), id };
    }).catch(async (error) => {
      // It has not left, and he still has the words in front of him.
      await this.#state.deleteLetter(id);
      // He meant the friend, not the room: it goes as a letter instead.
      if (error instanceof Refusal && error.why === 'not-alone') return await this.write(deviceId, raw);
      return notInTheRoom(error);
    });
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
   * Answers one letter, or does what the owner asked for on the page, without showing it first: only the cat it was
   * given to or the one on duty, only in the conversation it lies in, and once. The right to answer belongs to the letter, not to the
   * turn, so a cat that a restart cut off can still finish.
   */
  async reply(input: { replyTo: string; text: string }, caller: Caller): Promise<Sent> {
    const text = readText(input.text);
    const replyTo = input.replyTo.trim();
    if (!this.#home.running().settings.autoReply) throw new Refusal('铲屎官没开「让猫自己寄信」。用 cat_friends_draft 存草稿，给铲屎官看');
    let given = false;
    let asked = false;
    const still = () => (given ? caller.assertCurrent() : requireOwnerMessage(this.#home.host, caller));
    const id = newId('d_');
    return await this.#alone(id, async () => {
      await this.#state.addLetter(async (s, letters) => {
        const wanted = wantedIn(s, letters, replyTo, caller);
        const { friend, exchange } = wanted;
        asked = wanted.asked;
        given = wanted.givenTo === caller.catId || (!wanted.asked && this.#onDuty(caller));
        await still();
        if (wanted.done) throw new Refusal('这封已经回过了。还想说就等对方下一封，或者用 cat_friends_draft 另起一封');
        const letter: Letter = {
          id,
          state: 'draft',
          deviceId: friend.deviceId,
          to: friend.name,
          toCat: wanted.writtenBy || (exchange?.room && '铲屎官') || defaultCat(friend),
          threadId: caller.threadId,
          catId: caller.catId,
          text,
          at: Date.now(),
          exchange,
          // What goes into a room leaves now or not at all: by the time it could, someone else may be there.
          ...(exchange?.room ? {} : { queued: true }),
          answers: replyTo,
        };
        if (!wanted.asked && nextHop(s, letter).hop === 1) throw new Refusal(`这一轮已经来回 ${MAX_HOPS} 封了，先歇歇，等对方另起一封。`);
        return letter;
      });
      return await this.#deliver(id, { still }).catch(async (error) => {
        const letter = error instanceof FriendOfflineError && (await this.#state.letter(id));
        if (letter) await showLetter(this.#home, letter, await this.#home.catName(letter.catId), 'missing');
        await this.#state.deleteLetter(id);
        // As with his own words: he asked for the friend, not for the room.
        if (asked && error instanceof Refusal && error.why === 'not-alone') return await this.reply(input, caller);
        throw letter ? new Refusal('没连上中继，没有发到小群里，原文已经写在这个对话里。可以过一会儿再试一次，还不行就先放着') : error;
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
    const author = await this.#authorOf(letter);
    if (found === 'there') {
      await this.#state.change((s) => noteSent(s, letter, room));
      await this.#keep(letter, author, letter.tried?.at);
    }
    await showLetter(this.#home, letter, author, found === 'there' ? 'posted' : found);
    const { tried, sentAs, ...draft } = letter;
    if (found === 'unsure') await this.#state.release({ ...draft, state: 'unknown' }, false);
    else if (found === 'missing' && !letter.answers) await this.#state.release({ ...draft, state: 'draft' }, false);
    else await this.#state.deleteLetter(letter.id);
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
      if (!friend || statusOf(letter, state.friends) === 'archived') throw new Refusal('写完这封信以后，这位好友被删除过。信只能看，要发请重新起草');
      const sentAs = nextHop(state, letter);
      const room = sentAs.room && state.rooms.find((r) => r.id === sentAs.id);
      return { letter, friend, sentAs, ...(room ? { tried: { at: Date.now(), after: room.seq } } : {}) };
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
        .then(() => (arrived ? this.#keep(letter, fromCatName) : undefined))
        .then(() => (letter.answers || !letter.catId || clearance.unseen?.() ? showLetter(this.#home, letter, fromCatName, !arrived ? 'unknown' : sentAs.room ? 'posted' : 'arrived') : undefined))
        .then(() => (arrived ? this.#state.deleteLetter(draftId) : undefined))
        .catch((error) => this.#home.host.log('error', 'cat friends: a letter that left stays listed as unknown', { error: String(error) }));
    const unknown = async (why: string) => {
      await left(false);
      return { result: 'unknown', to: friend.name, draftId, note: `${why}。信可能已经送到，留作待核实，不能再发` };
    };
    try {
      if (sentAs.room) {
        const speaker = letter.catId ? { id: letter.catId, name: fromCatName } : null;
        if (!(await this.#rooms.say(sentAs.id, letter.id, speaker, letter.text, stillWanted))) {
          await this.#state.change((s) => s.exchanges.filter((e) => e.id === sentAs.id).forEach((e) => (e.spent = true)));
          throw new Refusal('这个两人小群里不再只有我们和他：他退出了，或者拉了别人进来。信没有寄出去。还想说，就用 cat_friends_draft 另起一封，replyTo 填 new', 'not-alone');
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
      const next = kept ? '信留着，等他上线会自动寄出；不想寄了，请铲屎官在设置页删掉' : '信也已经被铲屎官在设置页删掉了';
      return { result: 'offline', to: friend.name, draftId, note: `对方不在线，或者我们没连上中继。${next}` };
    }
  }

  async #authorOf(letter: Letter | null): Promise<string> {
    return letter?.catId ? await this.#home.catName(letter.catId) : '';
  }

  #keep({ id, deviceId, toCat, catId, text, exchange }: Letter, from: string, at = Date.now()): Promise<void> {
    return this.#mail
      .keep(deviceId, { id, mine: true, from, to: toCat, ...(catId ? { catId } : {}), text, at, ...(exchange?.room ? { room: true } : {}) })
      .catch((error) => this.#home.host.log('error', 'cat friends: a letter is missing from the page', { error: String(error) }));
  }
}

/** What a cat may answer here without showing it first: a friend's letter, or what the owner asked it to write. */
function wantedIn(s: State, letters: Letter[], replyTo: string, caller: Caller) {
  const here = (x: { threadId: string }) => x.threadId === caller.threadId;
  const ask = s.asks.find((a) => a.id === replyTo && here(a));
  const received = s.received.find((r) => r.messageId === replyTo && here(r));
  const friend = s.friends.find((f) => f.deviceId === (ask ?? received)?.deviceId);
  if (friend && ask) return { friend, asked: true, givenTo: ask.catId, done: ask.done || letters.some((l) => l.answers === ask.id), ...latestExchange(s, friend.deviceId) };
  if (friend && received)
    return { friend, asked: false, givenTo: received.givenTo, done: isAnswered(received, letters), exchange: linkTo(received.exchangeId, received), writtenBy: received.fromCat };
  throw new Refusal(`这个对话里没有编号 ${replyTo} 的来信`);
}

function notInTheRoom(error: unknown): never {
  throw error instanceof FriendOfflineError ? new Refusal('没连上中继，信没有发到小群里。草稿还在，过会儿铲屎官说发再发', 'no-relay') : error;
}

function readText(raw: string): string {
  const text = raw.trim().toWellFormed();
  if (!text || text.length > MAX_TEXT) throw new Refusal('信是空的，或者太长了');
  return text;
}
