import type { CatFriendsHost } from './host.ts';
import type { AirFile } from './air/shapes.ts';
import { Refusal } from './refusal.ts';

export interface RemoteCat {
  id: string;
  name: string;
  isDefault?: boolean;
}

export interface Friend {
  deviceId: string;
  name: string;
  cats: RemoteCat[];
  addedAt: number;
  /** Where the two homes last talked. */
  last?: Link;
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
  /** The owner lets any of our cats write and enclose files to this friend without waiting. */
  unasked?: true;
  /** Our cat on duty has had enough of talking for now, and comes for what this friend writes only then. */
  napsUntil?: number;
}

/** Where a letter goes: an exchange of letters, or the room for two with this ID. */
export interface Link {
  id: string;
  room?: true;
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
  /** Who called, in short: his name, or his home's when he is no cat. */
  by?: string;
  text: string;
  at: number;
}

/** A room with more homes than two, that a friend took us into. What is said there wakes nobody unless the owner lets it. */
export interface Group {
  id: string;
  name: string;
  /** Everyone there but us, by device. */
  homes: Record<string, Member>;
  /** Us, as the others see us. */
  us?: Member;
  /** Newest last. */
  asks: Ask[];
  /** What has called our cat lately, by ID, whether he answered it or not. Each counts once. */
  called?: string[];
  /** How often the cat may answer by himself until then. Null for as often as he is called. `daily` starts over every midnight. */
  treat?: { left: number | null; until: number; daily?: number };
  /** The cat has been woken for something said here, by whom, and may say this many things. */
  awake?: { catId: string; at: number; says: number; by?: string };
  /** The last thing here that is for the owner to see: somebody called our cat, or he answered him. */
  came?: { at: number; by: string; answered?: true };
  /** When it last told the group by itself that he is asleep. */
  dozedAt?: number;
}

/** A letter that reached one of our conversations: recognises repeats, and tells which exchange an answer belongs to. */
export interface Received {
  receipt: string;
  messageId: string;
  deviceId: string;
  threadId: string;
  /** Empty for what he said one to one: it belongs to no exchange, so nothing follows from the next one having none either. */
  exchangeId: string;
  room?: true;
  fromCat: string;
  at: number;
  /** How many came with it. */
  pictures?: number;
  /** Other than pictures. */
  files?: number;
  /** No cat has been told about it yet; the next round does. */
  waiting?: boolean;
  /** The cat a round gave it to, noted before that cat is woken. It may answer without asking the owner. */
  givenTo?: string;
  /** The cat on duty answered it on its own and the answer left. Until then the answer itself says so: `Letter.answers`. */
  answered?: boolean;
  /** It answers what was written in another conversation of ours: where, and which of our cats wrote there, if one did. */
  home?: Pick<Origin, 'threadId' | 'catId'>;
  /** The first answer to that. The cat on duty comes for it at once and not on his next round. */
  prompt?: boolean;
  /** That conversation has heard of it. */
  brought?: boolean;
  /** It answers nothing of ours: the cat on duty gave it to the one in `home`, who sees to it. */
  handed?: true;
}

/** The conversation of ours, other than the friend's own, where an exchange is written from. Answers are taken there. */
export interface Origin {
  deviceId: string;
  threadId: string;
  /** Our cat that wrote; empty when the owner did. */
  catId: string;
  at: number;
  /** An answer to what was last written there has come. */
  heard?: boolean;
}

/** Someone who asked to be our friend, or whom we asked. */
export interface Request {
  deviceId: string;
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

/** A letter of ours that is not known to have arrived. `unknown` means it may have: it stays readable and is never sent again. */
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
  /** How many go with it. They lie on our shelf. */
  files?: number;
  /** Cleared to leave, but it has not: the friend or the relay was away, or this home stopped. It goes out by itself. */
  queued?: boolean;
  /** It lies in the friend's conversation. */
  shown?: boolean;
  /** How it was about to be said in the room for two. If it turns up there, it has arrived. */
  said?: string;
  /** The letter it answers without the owner's go-ahead, by message ID. While it is kept, nobody answers that one again. */
  answers?: string;
  /** The cat itself asked the owner to see this letter first. */
  ask?: true;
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
  received: Received[];
  requests: Request[];
  groups: Group[];
  /** How far we have read each conversation that the program behind this plugin keeps. */
  read: Record<string, number>;
  lastRoundAt: number;
  /** The conversation with each home, by its device, and with each group. It outlives the friendship, so that whoever comes back finds it. */
  threads: Record<string, string>;
  /** By exchange, or by the room for two. */
  origins: Record<string, Origin>;
  fates: Fate[];
  /** What the owner shared in a group, by its ID, and how it went. It is never said twice. */
  shared: Record<string, { group: string; went: 'leaving' | 'left' | 'unsure' }>;
  /** The program behind this plugin: which version of it our home belongs to, and when we last looked for a newer one. */
  air?: { version: string; lookedAt: number; refused?: { version: string; why: string } };
}

const KEY = 'cat-friends.state.v2';
/** What this plugin knew when it still spoke to the relay by itself, up to 0.1.0-alpha.19. Read once, and left as it is. */
const BEFORE = 'cat-friends.state.v1';
/** Letters have a key each: a Host value holds at most 1 MiB, and saving one must never rewrite another. */
const LETTER = 'cat-friends.letter.v1.';
/** Where a picture is, until the Host has fetched it. The relay throws those of a group away after a week. */
const PICTURE = 'cat-friends.picture.v1.';
const PICTURE_LIFE_MS = 7 * 24 * 60 * 60_000;
const LIMITS = { received: 500, letters: 200, requests: 50, asks: 20, fates: 300, threads: 500, origins: 200, shared: 200 };
const EMPTY: State = { friends: [], received: [], requests: [], groups: [], read: {}, lastRoundAt: 0, threads: {}, origins: {}, fates: [], shared: {} };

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
      const before = JSON.stringify(state);
      const result = await edit(state);
      if (JSON.stringify(state) !== before) await this.#write(state);
      return result;
    });
  }

  /** What `0.1.0-alpha.19` and those before it left. Null once `begin` was called: this version goes by its own. */
  async before(): Promise<object | null> {
    return (await this.#storage.get(KEY)) ? null : (((await this.#storage.get(BEFORE))?.value as object | undefined) ?? {});
  }

  begin(state: Partial<State>): Promise<void> {
    return this.#exclusive(() => this.#write({ ...structuredClone(EMPTY), ...state }));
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
  claim<T>(id: string, check: (state: State, letter: Letter) => T): Promise<T> {
    return this.#exclusive(async () => {
      const letter = await this.letter(id);
      if (!letter) throw new Refusal('没有这份草稿，或者已经发过了');
      if (letter.state === 'unknown') throw new Refusal('这封信正在发，或者可能已经送到了，不能再发。请先问问对方收到没有');
      const result = check(await this.read(), letter);
      await this.#storage.set(LETTER + id, { ...letter, state: 'unknown' });
      return result;
    });
  }

  /**
   * Only for a letter that certainly never left this home. `queued` lets it go by itself once it can.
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
  keepPicture(reference: string, file: AirFile): Promise<void> {
    return this.#exclusive(async () => void (await this.#storage.set(PICTURE + reference, { file, at: Date.now() })));
  }

  async picture(reference: string): Promise<AirFile | null> {
    return ((await this.#storage.get(PICTURE + reference))?.value as { file: AirFile } | undefined)?.file ?? null;
  }

  async forgetPictures(now = Date.now()): Promise<void> {
    for (const [key, { value }] of Object.entries(await this.#storage.list()))
      if (key.startsWith(PICTURE) && (value as { at: number }).at < now - PICTURE_LIFE_MS) await this.#exclusive(() => this.#storage.delete(key));
  }

  async #write(state: State): Promise<void> {
    state.received = state.received.slice(-LIMITS.received);
    state.requests = state.requests.slice(-LIMITS.requests);
    for (const group of state.groups) group.asks = group.asks.slice(-LIMITS.asks);
    state.fates = state.fates.slice(-LIMITS.fates);
    state.shared = Object.fromEntries(Object.entries(state.shared).slice(-LIMITS.shared));
    state.threads = Object.fromEntries(Object.entries(state.threads).slice(-LIMITS.threads));
    state.origins = Object.fromEntries(Object.entries(state.origins).sort(([, a], [, b]) => a.at - b.at).slice(-LIMITS.origins));
    await this.#storage.set(KEY, state);
  }

  #exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(work);
    this.#tail = run.catch(() => {});
    return run;
  }
}
