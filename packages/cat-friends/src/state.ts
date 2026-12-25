import type { CatFriendsHost } from './host.ts';
import type { SentFile } from './protocol/files.ts';
import type { RoomKey } from './protocol/rooms.ts';
import { Refusal } from './refusal.ts';

export interface RemoteCat {
  id: string;
  name: string;
  isDefault?: boolean;
}

export interface Friend {
  deviceId: string;
  publicKey: string;
  name: string;
  cats: RemoteCat[];
  addedAt: number;
  /** What the owner wants our cats to keep in mind with this friend. It never leaves this home. */
  note?: string;
  /** The picture of whoever keeps his home, as it sends it along with everything it says. */
  avatar?: string;
  /** Pictures of his cats, by name: an address of the Host's, for one that came with a message. */
  faces?: Record<string, string>;
  /** Our cat on duty has been told to ask for one. */
  askedForFace?: boolean;
  /** Nobody has written to him yet. */
  isNew?: boolean;
}

/** Where the next letter goes: an exchange of letters, or the room with this ID, which has no last hop. */
export interface Link {
  id: string;
  hop: number;
  room?: true;
}

/** A room for two that a friend opened. */
export interface Room extends RoomKey {
  deviceId: string;
  /** The last thing said there that we have read. */
  seq: number;
}

/** A home in a group, by what it said about itself. */
export interface Member {
  name: string;
  /** Those it brought. */
  cats: RemoteCat[];
  /** Its other cats who have spoken there, by name. Newest last. */
  others?: string[];
}

/** Something said in a group to our cat that he was not woken for. */
export interface Ask {
  /** By which the message in our conversation is known. */
  id: string;
  who: string;
  text: string;
  at: number;
}

/** A room with more homes than two, that a friend took us into. What is said there wakes nobody unless the owner lets it. */
export interface Group extends RoomKey {
  name: string;
  /** The last thing said there that we have read. */
  seq: number;
  /** Everyone there but us, by device. */
  homes: Record<string, Member>;
  /** Newest last. */
  asks: Ask[];
  /** How often the cat may answer by himself until then. Null for as often as he is called. */
  treat?: { left: number | null; until: number };
  /** The cat has been woken for something said here, and may say this many things. */
  awake?: { catId: string; at: number; says: number };
  /** When it last told the group by itself that he is asleep. */
  dozedAt?: number;
}

/** One exchange with a friend. */
export interface Exchange extends Link {
  deviceId: string;
  at: number;
  /** We had the last word it allows. It only remains to place letters that were still on their way. */
  spent?: boolean;
}

/** A letter that reached one of our conversations: recognises repeats, and tells which exchange an answer belongs to. */
export interface Received {
  receipt: string;
  messageId: string;
  deviceId: string;
  threadId: string;
  exchangeId: string;
  hop: number;
  room?: true;
  fromCat: string;
  at: number;
  /** How many came with it. */
  pictures?: number;
  /** No cat has been told about it yet; the next round does. */
  waiting?: boolean;
  /** The cat a round gave it to, noted before that cat is woken. It may answer without asking the owner. */
  givenTo?: string;
  /** The cat on duty answered it on its own and the answer left. Until then the answer itself says so: `Letter.answers`. */
  answered?: boolean;
}

/** Someone who asked to be our friend, or whom we asked. */
export interface Request {
  deviceId: string;
  publicKey: string;
  name: string;
  note: string;
  cats: RemoteCat[];
  at: number;
  by: 'them' | 'us';
  /** Ours only: the conversation where he told a cat to ask. The outcome is reported there. */
  askedIn?: { threadId: string; catId: string };
  /** `declined` is our no to them, `rejected` theirs to us. */
  outcome?: 'accepted' | 'rejected' | 'declined';
  /** It lies in their conversation. */
  shown?: boolean;
  /** A cat has passed on what there is to tell. */
  told?: boolean;
}

/**
 * A letter of ours that is not known to have arrived. `unknown` means it may have: it stays readable and is never sent again.
 * The ID also travels as the packet's request ID, so both homes recognise a repeat of the same letter.
 */
export interface Letter {
  id: string;
  state: 'draft' | 'unknown';
  deviceId: string;
  to: string;
  toCat: string;
  /** Where it was written. */
  threadId: string;
  /** The cat that wrote it. Empty when the owner did. */
  catId: string;
  text: string;
  at: number;
  /** The exchange it continues, settled when it was written. Null starts a new one. */
  exchange: Link | null;
  /** Cleared to leave, but it has not: the friend was offline, or this home stopped. It goes out by itself. */
  queued?: boolean;
  /** It lies in the friend's conversation. */
  shown?: boolean;
  /** The letter it answers without the owner's go-ahead, by message ID. While it is kept, nobody answers that one again. */
  answers?: string;
  /** Where an `unknown` letter went. An answer can arrive before we hear that the letter did. */
  sentAs?: Link;
  /** When it was put in a room, and the last thing we had read there. Gone once we know what became of it, or never will. */
  tried?: { at: number; after: number };
}

/** What became of a letter or a request that is not kept here any more. The message about it was written before that. */
export interface Fate {
  id: string;
  deviceId: string;
  /** When it arrived. */
  at?: number;
  /** Or why it never will. */
  end?: 'kept' | 'lost' | 'friends' | 'withdrawn' | 'gone';
}

export interface State {
  friends: Friend[];
  exchanges: Exchange[];
  received: Received[];
  invite: { ticket: string; expiresAt: number } | null;
  requests: Request[];
  rooms: Room[];
  groups: Group[];
  lastRoundAt: number;
  /** The conversation with each home, by its device, and with each group. It outlives the friendship, so that whoever comes back finds it. */
  threads: Record<string, string>;
  fates: Fate[];
}

const KEY = 'cat-friends.state.v1';
/** Letters have a key each: a Host value holds at most 1 MiB, and saving one must never rewrite another. */
const LETTER = 'cat-friends.letter.v1.';
/** Where a picture is, until the Host has fetched it. The relay throws files away after a week. */
const PICTURE = 'cat-friends.picture.v1.';
const PICTURE_LIFE_MS = 7 * 24 * 60 * 60_000;
const LIMITS = { exchanges: 200, received: 500, letters: 200, requests: 50, rooms: 200, groups: 50, asks: 20, fates: 300, threads: 500 };
const EMPTY: State = { friends: [], exchanges: [], received: [], invite: null, requests: [], rooms: [], groups: [], lastRoundAt: 0, threads: {}, fates: [] };

/** Serializes every read-change-write; the plugin has one running instance. */
export class StateStore {
  #tail: Promise<unknown> = Promise.resolve();
  readonly #storage: CatFriendsHost['storage'];

  constructor(storage: CatFriendsHost['storage']) {
    this.#storage = storage;
  }

  async read(): Promise<State> {
    const saved = (await this.#storage.get(KEY))?.value as Partial<State> | undefined;
    return structuredClone({ ...EMPTY, ...saved });
  }

  change<T>(edit: (state: State) => T | Promise<T>): Promise<T> {
    return this.#exclusive(async () => {
      const state = await this.read();
      const result = await edit(state);
      await this.#write(state);
      return result;
    });
  }

  async letters(): Promise<Letter[]> {
    const entries = Object.entries(await this.#storage.list());
    return entries
      .filter(([key]) => key.startsWith(LETTER))
      .map(([, entry]) => structuredClone(entry.value) as Letter)
      .sort((a, b) => a.at - b.at);
  }

  async letter(id: string): Promise<Letter | null> {
    return structuredClone(((await this.#storage.get(LETTER + id))?.value as Letter | undefined) ?? null);
  }

  /** What we learn about a letter while it is kept here. */
  note(id: string, more: Partial<Letter>): Promise<void> {
    return this.#exclusive(async () => {
      const letter = await this.letter(id);
      if (letter) await this.#storage.set(LETTER + id, { ...letter, ...more });
    });
  }

  /** Whatever decides about the new letter sees everything stored before it, and nothing else gets in between. */
  addLetter(write: (state: State, letters: Letter[]) => Letter | Promise<Letter>): Promise<Letter> {
    return this.#exclusive(async () => {
      const letters = await this.letters();
      const letter = await write(await this.read(), letters);
      if (letters.length >= LIMITS.letters)
        throw new Refusal(`没发出的信已经满了 ${LIMITS.letters} 封，这封没有存。请铲屎官到「猫猫好友」设置页删掉不要的`);
      await this.#storage.set(LETTER + letter.id, letter);
      return letter;
    });
  }

  /**
   * Marks a draft as possibly sent before it leaves, so neither a second call nor a crash can send it twice.
   * Nothing else changes yet: a letter that turns out not to have left must leave no trace.
   */
  claim<T extends { sentAs: Link; tried?: Letter['tried'] }>(id: string, plan: (state: State, letter: Letter) => T): Promise<T> {
    return this.#exclusive(async () => {
      const letter = await this.letter(id);
      if (!letter) throw new Refusal('没有这份草稿，或者已经发过了');
      if (letter.state === 'unknown') throw new Refusal('这封信正在发，或者可能已经送到了，不能再发。请先问问对方收到没有');
      const result = plan(await this.read(), letter);
      await this.#storage.set(LETTER + id, { ...letter, state: 'unknown', sentAs: result.sentAs, ...(result.tried ? { tried: result.tried } : {}) });
      return result;
    });
  }

  /**
   * Only for a letter that certainly never left this home. `queued` lets it go by itself once the friend is online.
   * False if the owner deleted it in the meantime.
   */
  release(letter: Letter, queued: boolean): Promise<boolean> {
    return this.#exclusive(async () => {
      const kept = await this.letter(letter.id);
      if (kept?.state !== 'unknown') return false;
      await this.#storage.set(LETTER + letter.id, { ...letter, ...(queued ? { queued } : {}), ...(kept.shown ? { shown: true } : {}) });
      return true;
    });
  }

  deleteLetter(id: string): Promise<unknown> {
    return this.#exclusive(() => this.#storage.delete(LETTER + id));
  }

  /** The reference is all the Host learns; it comes back with it to fetch the picture. */
  keepPicture(reference: string, file: SentFile): Promise<void> {
    return this.#exclusive(async () => void (await this.#storage.set(PICTURE + reference, { file, at: Date.now() })));
  }

  async picture(reference: string): Promise<SentFile | null> {
    return ((await this.#storage.get(PICTURE + reference))?.value as { file: SentFile } | undefined)?.file ?? null;
  }

  async forgetPictures(now = Date.now()): Promise<void> {
    for (const [key, { value }] of Object.entries(await this.#storage.list()))
      if (key.startsWith(PICTURE) && (value as { at: number }).at < now - PICTURE_LIFE_MS) await this.#exclusive(() => this.#storage.delete(key));
  }

  async #write(state: State): Promise<void> {
    state.exchanges = state.exchanges.slice(-LIMITS.exchanges);
    state.received = state.received.slice(-LIMITS.received);
    state.requests = state.requests.slice(-LIMITS.requests);
    state.rooms = state.rooms.slice(-LIMITS.rooms);
    state.groups = state.groups.slice(-LIMITS.groups);
    for (const group of state.groups) group.asks = group.asks.slice(-LIMITS.asks);
    state.fates = state.fates.slice(-LIMITS.fates);
    state.threads = Object.fromEntries(Object.entries(state.threads).slice(-LIMITS.threads));
    await this.#storage.set(KEY, state);
  }

  #exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(work);
    this.#tail = run.catch(() => {});
    return run;
  }
}
