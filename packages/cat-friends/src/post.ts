import { goAhead } from './air/go-ahead.ts';
import { AirError } from './air/program.ts';
import type { AirGroup, AirTopic } from './air/shapes.ts';
import { callable, calledIn, callsOwner, opening, spaced } from './called.ts';
import { settled, show, tell } from './envelope.ts';
import { defaultCat } from './faces.ts';
import { type Enclosure, type HandedIn, idFor, Once, soon, Unsure } from './handed.ts';
import type { Caller } from './host.ts';
import type { Home } from './home.ts';
import { newId } from './ids.ts';
import { chooseExchange, isAnswered, isAtHome, linkTo, noteSent, statusOf } from './letters.ts';
import { findFriend, readCats, sameName } from './names.ts';
import { requireOwnerMessage } from './owner.ts';
import { Refusal } from './refusal.ts';
import { often } from './rounds.ts';
import type { Friend, Letter, Link, State, StateStore } from './state.ts';

const MAX_TEXT = 20_000;
/** How long the cat on duty lets a friend's letters lie when he has had enough of talking. */
const NAP_MS = 60 * 60_000;

/** What became of a letter, for the cat that sent it. `leaving` while it is still on its way out. */
type Sent = { result: string; to: string; toCat?: string; draftId?: string; note?: string };

interface Clearance {
  /** Runs when the letter is taken up and again right before it leaves; throws if it may not go. */
  still(): Promise<unknown>;
  letter?(letter: Letter): void;
}

/** It has certainly not left, and can go later. */
class Away extends Error {}
/** It can never go where it was meant to. */
class RoomGone extends Refusal {}

/** What the owner writes himself goes where he would write it in clowder-ai: into the room he shares with the friend. */
const toRoom = ({ catId, exchange }: Letter): boolean => !catId || Boolean(exchange?.room);

/** Letters that leave this home: what the owner asks for or approves, and what the cat on duty may send by itself. */
export class Post {
  readonly #home: Home;
  readonly #state: StateStore;
  readonly #handedIn = new Once<Sent>();

  constructor(home: Home) {
    this.#home = home;
    this.#state = home.state;
  }

  /**
   * A new letter. It leaves at once when the owner asked for it in this turn, when the cat on duty writes by itself, when
   * a cat answers the very letter that was handed over to it, or when this friend is marked `unasked` (for any of our cats, regardless of
   * `autoReply`). Whatever the cat wants him to see first (`ask`), and with `autoReply` off and `unasked` off everything
   * but his own words, waits until he presses a button or says so. So does every file he did not ask for, except
   * with `unasked`: a friend can talk a cat into enclosing one, and nobody gets it back.
   */
  async write(input: { friend: string; toCat?: string; text: string; files?: string[]; replyTo?: string; ownersWords?: boolean; ask?: boolean }, caller: Caller) {
    const text = readText(input.text);
    const files = await this.#home.shelf.allowed(input.files);
    const state = await this.#state.read();
    const { friend, cat: named } = findFriend(state.friends, input.friend);
    const { autoReply } = this.#home.running().settings;
    const said = await this.#ownerIn(caller);
    if (input.ownersWords && !said?.some(({ content }) => content?.includes(text)))
      throw new Refusal('ownersWords 是替铲屎官原样捎话，text 要和他这一轮说的那一段一字不差。改过的就用你自己的名义写，别填 ownersWords');
    const { exchange, writtenBy } = chooseExchange(state, friend, caller, input.replyTo?.trim());
    const wanted = input.toCat?.trim() || named;
    const cat = wanted && friend.cats.find(({ name }) => sameName(name, wanted))?.name;
    if (wanted && !cat && wanted !== writtenBy) throw new Refusal(`${friend.name}家没有公开叫「${wanted}」的猫`);
    const letter = await this.#keep(
      friend,
      {
        toCat: cat || wanted || writtenBy || defaultCat(friend.cats),
        catId: input.ownersWords ? '' : caller.catId,
        text,
        exchange: input.ownersWords ? null : exchange,
        threadId: caller.threadId,
        ...(input.ask ? { ask: true as const } : {}),
      },
      files,
    );
    const answers = input.replyTo && state.received.find((r) => r.messageId === input.replyTo?.trim() && r.deviceId === friend.deviceId);
    const entrusted = autoReply && answers && answers.handed && answers.home?.threadId === caller.threadId && answers.home.catId === caller.catId;
    const usual = said ? autoReply || (input.ownersWords && !files.length) : (this.#onDuty(caller) || entrusted) && !files.length;
    const mayLeave = usual || friend.unasked;
    if (input.ask || !mayLeave) {
      await show(this.#home, letter);
      const here = isAtHome(state, caller.threadId) ? '这个对话里，也在' : '';
      return { result: 'waiting', draftId: letter.id, to: friend.name, note: `信摆在${here}「${friend.name}」的对话里，还没寄。铲屎官点「寄出」就走；他要是说发，调 cat_friends_send。跟他说一声有封信等他看` };
    }
    const still = async () => {
      if (said) await requireOwnerMessage(this.#home.host, caller);
      else await caller.assertCurrent();
      if (!usual && !(await this.#state.read()).friends.some((f) => f.deviceId === friend.deviceId && f.unasked))
        throw new Refusal('铲屎官刚关掉了给这位好友免问直接寄，信没有发');
    };
    const note = await this.#whoSeesTheAnswer(letter);
    const sent = await this.#alone(letter.id, () => this.#deliver(letter.id, { still }));
    return sent.result === 'delivered' && note ? { ...sent, note } : sent;
  }

  /** An answer wakes the cat on duty, and not the one that wrote. Where that one asked, he is told what it says. */
  async #whoSeesTheAnswer({ catId, to, threadId }: Letter): Promise<string> {
    const { receptionCat, roundMinutes } = this.#home.running().settings;
    if (!catId) return '';
    const cat = await this.#home.catName(receptionCat);
    if (!isAtHome(await this.#state.read(), threadId)) return catId === receptionCat ? '' : `对方回了信不会来叫你：信放在「${to}」的对话里，${roundMinutes ? `${cat}每${often(roundMinutes)}看一轮。铲屎官等着要，可以在那封信下面点「现在叫他」` : `${cat}会去看`}`;
    return `铲屎官在这个对话里看得到这封信，不用再抄一遍。对方一回，${cat}就把信带到这里，说一两句大意；原文铲屎官在这里看得到，你看不到，也别自己去「${to}」的对话里看，朋友的信只给铲屎官和${cat}看。你要接着做的话他会叫你，不用等着`;
  }

  async #keep(friend: Friend, words: Pick<Letter, 'toCat' | 'catId' | 'text' | 'exchange' | 'threadId' | 'ask'>, files: Enclosure[] = [], id = newId('d_')): Promise<Letter> {
    return await this.#withFiles(id, files, (more) => this.#state.addLetter(() => ({ id, state: 'draft', deviceId: friend.deviceId, to: friend.name, at: Date.now(), ...words, ...more })));
  }

  /** Copied before the letter is kept, so it never lies there without them. */
  async #withFiles<T>(id: string, files: Enclosure[], keep: (more: Pick<Letter, 'files'>) => Promise<T>): Promise<T> {
    await this.#home.shelf.enclose(id, files);
    try {
      return await keep(files.length ? { files: files.length } : {});
    } catch (error) {
      await this.#home.shelf.clear(id);
      throw error;
    }
  }

  /** What the owner said in this turn, or null if he said nothing. */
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
          if ((letter.ask || letter.files || !autoReply) && (!said || said[0].timestamp <= letter.at)) throw new Refusal('铲屎官还没看过这封信。它摆在这位好友的对话里，等铲屎官回话');
        },
      }),
    );
  }

  /** He pressed "send" under it himself. If it takes long he is not kept waiting: it lies in the conversation, and says there how it goes. */
  async sendNow(id: string): Promise<Sent> {
    const sending = this.#alone(id, () => this.#deliver(id, { still: async () => {} }));
    const failed = (error: unknown) => this.#home.host.log('warn', 'cat friends: a letter did not leave after all', { error: String(error) });
    const sent = await soon(sending, (error) => {
      failed(error);
      return this.#tellWhy(id, error).catch(failed);
    });
    if (sent) return sent;
    const letter = await this.#state.letter(id);
    if (letter) await show(this.#home, toRoom(letter) ? { ...letter, exchange: linkTo('', true) } : letter);
    return { result: 'leaving', to: letter?.to ?? '' };
  }

  /** It lies there with its buttons again, and nobody waited to hear why. */
  async #tellWhy(id: string, error: unknown): Promise<void> {
    const letter = await this.#state.letter(id);
    const friend = letter && (await this.#state.read()).friends.find((f) => f.deviceId === letter.deviceId);
    if (friend && error instanceof Refusal) await tell(this.#home, friend, `${id}:${Date.now()}`, `刚才那封${error.message}。`);
  }

  /** He pressed "send, and don't ask again" under it: remember first, then send (even if it ends up queued). */
  async sendUnasked(id: string): Promise<Sent> {
    return await this.#alone(id, async () => {
      const letter = await this.#state.letter(id);
      if (!letter) throw new Refusal('没有这份草稿，或者已经发过了');
      if (letter.state === 'unknown') throw new Refusal('这封信正在发，或者可能已经送到了，不能再发。请先问问对方收到没有');
      await this.#state.change((s) => {
        const friend = s.friends.find((f) => f.deviceId === letter.deviceId);
        if (!friend || statusOf(letter, s.friends) === 'archived') throw new Refusal('写完这封信以后，这位好友被删除过。信只能看，要发请重新写');
        friend.unasked = true;
      });
      return await this.#deliver(id, { still: async () => {} });
    });
  }

  /** He told a cat in conversation to let letters and files go to this friend without asking, or to ask again. */
  async setUnasked(input: { friend: string; on: boolean }, caller: Caller) {
    await requireOwnerMessage(this.#home.host, caller);
    if (typeof input.on !== 'boolean') throw new Refusal('on 要填 true 或 false');
    const name = await this.#state.change((s) => {
      const { friend } = findFriend(s.friends, input.friend);
      if (input.on) friend.unasked = true;
      else delete friend.unasked;
      return friend.name;
    });
    return {
      result: input.on ? 'on' : 'off',
      friend: name,
      unasked: input.on,
      note: input.on
        ? `以后家里哪只猫给「${name}」寄信、带文件都会直接走，他家来信要的也是。标了 ask 的信还是会先给铲屎官看`
        : `已关掉：以后按家里的默认设置来，也可以在「${name}」的名片里再改`,
    };
  }

  /**
   * What he wrote to a friend himself, past the cats. It is for `cat`, or the one he calls in it, or else whoever wrote
   * last. What he shares is for the friend: he picked a person, and wakes no cat unless he calls one.
   */
  async writeOwn(deviceId: string, raw: string, threadId: string, cat?: string, { files, key }: HandedIn = {}): Promise<Sent> {
    const id = idFor('d_', deviceId, key);
    return await this.#handedIn.do(id, async () => (key && (await this.#since(id))) || (await this.#writeOwn(id, deviceId, raw, threadId, cat, files)));
  }

  /** How it went with one that is handed in again. Null if it is new, or came to nothing. */
  async #since(id: string): Promise<Sent | null> {
    const letter = await this.#state.letter(id);
    if (!letter) {
      const fate = (await this.#state.read()).fates.findLast((f) => f.id === id);
      if (fate?.end === 'kept') throw new Refusal('这封你在对话里点过「不寄」了。想寄就重新转一次');
      return fate?.at ? { result: 'posted', to: '' } : null;
    }
    const { to } = letter;
    if (this.#home.leaving.has(id)) return { result: 'leaving', to };
    if (letter.state === 'unknown') return { result: 'unknown', to };
    return letter.queued ? { result: 'offline', to } : await this.sendNow(id);
  }

  async #writeOwn(id: string, deviceId: string, raw: string, threadId: string, cat?: string, enclosed?: HandedIn['files']): Promise<Sent> {
    const files = await this.#home.shelf.allowed(enclosed);
    const state = await this.#state.read();
    const friend = state.friends.find((f) => f.deviceId === deviceId);
    if (!friend) throw new Refusal('这位好友刚被删掉了');
    const writtenBy = state.received.findLast((r) => r.deviceId === deviceId)?.fromCat;
    const theirs = { [deviceId]: friend };
    const text = spaced(readText(raw, files.length > 0), theirs, [friend.name]);
    const [called] = calledIn(text, theirs);
    const toCat =
      friend.cats.find((c) => c.name === cat)?.name ??
      called?.catName ??
      (files.length || callsOwner(text, friend.name) ? '' : (writtenBy ?? defaultCat(friend.cats)));
    await this.#keep(friend, { toCat, catId: '', text, exchange: null, threadId }, files, id);
    return await this.sendNow(id);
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
    if (this.#home.leaving.has(id)) throw new Refusal('这封信正在发');
    this.#home.leaving.add(id);
    try {
      return await work();
    } finally {
      this.#home.leaving.delete(id);
    }
  }

  /**
   * Answers one letter without showing it first: only the cat it was given to or the one on duty, only in the
   * conversation it lies in, and once. The right to answer belongs to the letter, not to the turn, so a cat that a
   * restart cut off can still finish.
   */
  async reply(input: { replyTo: string; text: string; files?: string[]; nap?: boolean }, caller: Caller): Promise<Sent> {
    const text = readText(input.text);
    const files = await this.#home.shelf.allowed(input.files);
    const replyTo = input.replyTo.trim();
    if (!this.#home.running().settings.autoReply) throw new Refusal('铲屎官没开「让猫自己寄信」。用 cat_friends_write 写，信会摆出来等他看');
    if (files.length && !(await this.#ownerIn(caller))) {
      const { friend } = receivedIn(await this.#state.read(), replyTo, caller);
      const then = friend.unasked ? '信和文件会直接寄走，收不回来：和一起做的活无关的、拿不准的，填 ask 先给铲屎官看' : '信会摆出来等铲屎官点「寄出」';
      throw new Refusal(`铲屎官没开口，这里不能带文件。用 cat_friends_write 写，replyTo 填这封，${then}`);
    }
    let given = false;
    const still = () => (given && !files.length ? caller.assertCurrent() : requireOwnerMessage(this.#home.host, caller));
    const id = newId('d_');
    return await this.#alone(id, async () => {
      await this.#withFiles(id, files, (more) => this.#state.addLetter(async (s, letters) => {
        const wanted = wantedIn(s, letters, replyTo, caller);
        const { friend, exchange } = wanted;
        given = wanted.givenTo === caller.catId || this.#onDuty(caller);
        await still();
        if (wanted.done) throw new Refusal('这封已经回过了。还想说就等对方下一封，或者用 cat_friends_write 另起一封');
        return {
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
          queued: true,
          answers: replyTo,
          ...more,
        };
      }));
      const sent = await this.#deliver(id, { still }).catch(async (error) => {
        await this.#state.deleteLetter(id);
        throw error;
      });
      if (!input.nap || this.#home.running().settings.roundMinutes) return sent;
      const { friend } = receivedIn(await this.#state.read(), replyTo, caller);
      await this.#state.change((s) => s.friends.filter((f) => f.deviceId === friend.deviceId).forEach((f) => (f.napsUntil = Date.now() + NAP_MS)));
      return { ...sent, note: [sent.note, `去眯吧：${sent.to}家一小时内再来信，先放着，到点一起叫你。你问他们的事有了回音，或者铲屎官叫你，还是会来叫`].filter(Boolean).join('。') };
    });
  }

  async #arrived(letter: Letter, last: Link | null, at = Date.now()): Promise<void> {
    await this.#state.change((s) => {
      noteSent(s, letter, last);
      s.fates.push(settled(letter.deviceId, letter.id, { at }));
    });
    await this.#state.deleteLetter(letter.id);
  }

  /** Something of ours turned up in the room we share with a friend: if nobody had confirmed it, it is now. Without words it is known by its files. */
  async foundInRoom({ deviceId }: Friend, words: string, files: string[]): Promise<void> {
    const same = (await this.#state.letters()).filter((l) => l.state === 'unknown' && l.deviceId === deviceId && !this.#home.leaving.has(l.id) && l.said === words);
    for (const letter of same) {
      const its = words ? [] : (await this.#home.shelf.of(letter.id)).map(({ name }) => name);
      if (words || its.sort().join('/') === files.toSorted().join('/')) return await this.#arrived(letter, null);
    }
  }

  /** Letters already cleared to leave that can go now. */
  async flush(deviceId?: string): Promise<void> {
    if (this.#home.problem) return;
    const { friends } = await this.#state.read();
    for (const letter of await this.#state.letters()) {
      const reachable = toRoom(letter) ? this.#home.connected : this.#home.online.has(letter.deviceId);
      if (statusOf(letter, friends) !== 'queued' || this.#home.leaving.has(letter.id) || !reachable) continue;
      await this.#alone(letter.id, () => this.#deliver(letter.id, { still: async () => {} })).catch((error) => {
        // Another attempt took it first, or the owner just deleted it.
        if (!(error instanceof Refusal)) this.#home.host.log('error', 'cat friends: a waiting letter did not go out', { error: String(error) });
      });
    }
  }

  async #deliver(draftId: string, clearance: Clearance): Promise<Sent> {
    this.#home.running();
    const { letter, friend } = await this.#state.claim(draftId, (state, letter) => {
      clearance.letter?.(letter);
      const friend = state.friends.find((f) => f.deviceId === letter.deviceId);
      if (!friend || statusOf(letter, state.friends) === 'archived') throw new Refusal('写完这封信以后，这位好友被删除过。信只能看，要发请重新写');
      return { letter, friend };
    });
    let leaving = false;
    // Settings can change while we get ready, and the owner can take the message back.
    const stillWanted = async () => {
      await clearance.still();
      const { friends } = await this.#state.read();
      const kept = (await this.#state.letter(draftId)) && friends.some((f) => f.deviceId === friend.deviceId && f.addedAt === friend.addedAt);
      if (!kept) throw new Refusal('这封信或这位好友刚被铲屎官删掉了，信没有发');
      leaving = true;
    };
    try {
      const { last, toCat } = await (toRoom(letter) ? this.#putInRoom(letter, friend, stillWanted) : this.#hand(letter, stillWanted));
      try {
        await show(this.#home, { ...letter, exchange: last }, Date.now());
        await this.#arrived(letter, last);
      } catch (error) {
        this.#home.host.log('error', 'cat friends: a letter that left stays listed as unknown', { error: String(error) });
      }
      if (last.room) return { result: 'posted', to: friend.name, note: '已放进和他的两人小群。他不在线也留着，看没看到不知道；以后进群的人也看得到这句' };
      return { result: 'delivered', to: friend.name, toCat };
    } catch (error) {
      if (error instanceof AirError && leaving) {
        await show(this.#home, letter);
        await this.#state.change((s) => noteSent(s, letter, letter.exchange));
        return { result: 'unknown', to: friend.name, draftId, note: `没等到对方确认（${error.message}）。信可能已经送到，留作待核实，不能再发` };
      }
      if (error instanceof RoomGone) {
        await show(this.#home, letter);
        await this.#end(letter, 'lost');
        throw error;
      }
      // Everything else happened before the letter left.
      const away = error instanceof Away || error instanceof AirError;
      const kept = await this.#state.release(letter, away);
      // What he shared lies there with its buttons, so that he can also try again where he looks for it.
      if (!away && kept && !letter.catId && letter.files) await show(this.#home, letter);
      if (!away) throw error;
      if (!toRoom(letter)) this.#home.online.delete(friend.deviceId);
      if (kept) await show(this.#home, letter);
      const next = kept ? '信摆在他的对话里，能寄了会自动寄出；铲屎官不想寄了，可以点「先不寄」' : '信也已经被铲屎官删掉了';
      return { result: 'offline', to: friend.name, draftId, note: `对方不在线，或者我们没连上中继。${next}` };
    }
  }

  /** From one of our cats to one of theirs. An `AirError` leaves open whether it arrived. */
  async #hand(letter: Letter, admit: () => Promise<unknown>): Promise<{ last: Link; toCat: string }> {
    const { air } = this.#home.running();
    const agentId = await this.#home.signedBy(letter.catId);
    const files = await this.#along(letter);
    await admit();
    const body = { friend: letter.deviceId, cat: letter.toCat, text: letter.text, agentId, ...files, ...(letter.exchange ? { threadId: letter.exchange.id } : {}) };
    const { threadId, targetCat } = await air.post<{ threadId: string; targetCat?: string }>('/friends/send', body).catch((error) => {
      if (error instanceof AirError && error.stayed) throw new Away();
      if (error instanceof AirError && error.status === 404) throw new Refusal('这位好友刚被删掉了，信没有发');
      throw error;
    });
    return { last: linkTo(threadId), toCat: targetCat || letter.toCat };
  }

  /**
   * Into the room we share with a friend. What the owner writes himself calls the cat it is meant for, as nobody else
   * wakes him there, unless it already does so in his own words. Whoever else is in the room would read it too, so we look first who is.
   */
  async #putInRoom(letter: Letter, friend: Friend, admit: () => Promise<unknown>): Promise<{ last: Link; toCat: string }> {
    const { air, deviceId } = this.#home.running();
    if (!this.#home.connected) throw new Away();
    // This also has that program ask the relay who is in our rooms now. What it knows by itself may be old.
    const current = await this.#roomWith(friend);
    const id = (letter.catId && letter.exchange?.id) || current;
    const room = (await air.get<{ groups: AirGroup[] }>('/groups')).groups.find((g) => g.id === id);
    const others = (room?.members ?? []).filter((m) => m.deviceId !== deviceId);
    if (!room || others.length !== 1 || others[0]?.deviceId !== friend.deviceId) {
      await this.#state.change((s) => s.friends.filter((f) => f.last?.id === id).forEach((f) => delete f.last));
      throw new RoomGone('这个两人小群里不再只有我们和他：他退出了，或者拉了别人进来。信没有寄出去' + (letter.catId ? '。还想说，就用 cat_friends_write 另起一封，replyTo 填 new' : ''));
    }
    await goAhead(air, [], [room]);
    const homes = Object.fromEntries(room.members.map((m) => [m.deviceId, { name: m.displayName, cats: readCats(m.cats) }]));
    const isFor = (cat: { deviceId: string; catName: string }) => cat.deviceId === friend.deviceId && cat.catName === letter.toCat;
    const called = !letter.toCat || letter.catId || calledIn(letter.text, homes).some(isFor) ? undefined : callable(homes).find(({ cat }) => isFor(cat));
    const agentId = letter.catId && (await this.#home.signedBy(letter.catId));
    const text = called ? opening(letter.text, called) : letter.text;
    const files = await this.#along(letter);
    await this.#state.note(letter.id, { said: text });
    await admit();
    await air.post(`/groups/${id}/messages`, { text, ...files, ...(agentId ? { agentId } : {}) }).catch((error) => {
      if (!(error instanceof AirError)) throw error;
      if (error.stayed) throw new Away();
      throw error.spoiled ? new Refusal(`没寄出去：${error.spoiled}`) : error;
    });
    return { last: linkTo(id, true), toCat: letter.toCat };
  }

  async #along({ id, files = 0 }: Letter): Promise<{ filePaths?: string[] }> {
    if (!files) return {};
    const kept = await this.#home.shelf.of(id);
    if (kept.length !== files) throw new Refusal('这封信带的文件不见了，信没有寄。重新写一封');
    return { filePaths: kept.map(({ path }) => path) };
  }

  /** Opened the first time it is needed. */
  async #roomWith({ deviceId }: Friend): Promise<string> {
    const { externalKey = '' } = await this.#home.running().air.post<AirTopic>(`/friends/${deviceId}/topic`).catch(() => {
      throw new Away();
    });
    return externalKey.replace(/^clowder:group:/, '');
  }
}

/** A letter that lies in this conversation, and who sent it. */
function receivedIn({ received, friends }: State, messageId: string, { threadId }: Caller) {
  const letter = received.find((r) => r.messageId === messageId && r.threadId === threadId);
  const friend = friends.find((f) => f.deviceId === letter?.deviceId);
  if (!friend || !letter) throw new Refusal(`这个对话里没有编号 ${messageId} 的来信`);
  return { received: letter, friend };
}

/** The letter a cat may answer here without showing the answer first. */
function wantedIn(s: State, letters: Letter[], replyTo: string, caller: Caller) {
  const { received, friend } = receivedIn(s, replyTo, caller);
  return { friend, givenTo: received.givenTo, done: isAnswered(received, letters), exchange: linkTo(received.exchangeId, received.room), writtenBy: received.fromCat };
}

function readText(raw: string, mayBeEmpty = false): string {
  const text = raw.trim().toWellFormed();
  if (!(text || mayBeEmpty) || text.length > MAX_TEXT) throw new Refusal('信是空的，或者太长了');
  return text;
}
