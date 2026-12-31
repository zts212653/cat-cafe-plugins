import { Air } from './air/program.ts';
import { VERSION } from './air/release.ts';
import { Befriend } from './befriend.ts';
import { Engine, type Rehearsed } from './engine.ts';
import { Groups } from './groups.ts';
import { Homeward } from './homeward.ts';
import { Home, type Settings } from './home.ts';
import type { Caller, CatFriendsHost } from './host.ts';
import { friendIdOf } from './ids.ts';
import { Inbox } from './inbox.ts';
import { describe } from './letters.ts';
import { Listener } from './listen.ts';
import { Page } from './page.ts';
import { fetchPicture, setFace } from './pictures.ts';
import { Post } from './post.ts';
import { Refusal } from './refusal.ts';
import { Rounds } from './rounds.ts';
import { StateStore } from './state.ts';

const PREVIEW = 80;
const LETTERS_WITH_FILES = 5;
/** News comes in bursts, most of all when this home was away for long. */
const SETTLES_MS = 100;

/** The running plugin: keeps the program that talks to other homes going, and hands what comes from it to the part it concerns. */
export class CatFriends {
  readonly #home: Home;
  readonly #listener: Listener;
  readonly groups: Groups;
  readonly befriend: Befriend;
  readonly post: Post;
  readonly homeward: Homeward;
  readonly page: Page;
  readonly #rounds: Rounds;
  readonly #engine: Engine;
  #news: NodeJS.Timeout | undefined;

  constructor(host: CatFriendsHost, rehearsed?: Rehearsed) {
    const air = new Air((level, message, fields) => host.log(level, message, fields));
    this.#home = new Home(host, new StateStore(host.storage), air);
    const listen = () => this.#listener.catchUp();
    this.befriend = new Befriend(this.#home, listen);
    this.groups = new Groups(this.#home, listen);
    this.post = new Post(this.#home);
    this.homeward = new Homeward(this.#home);
    this.#listener = new Listener(this.#home, new Inbox(this.#home), this.groups, (friend, words, files) => this.post.foundInRoom(friend, words, files));
    this.page = new Page(this, this.#home);
    this.#rounds = new Rounds(this.#home);
    this.#engine = new Engine(this.#home, rehearsed);
    air.onNews = () => {
      clearTimeout(this.#news);
      this.#news = setTimeout(() => void listen().then(() => this.post.flush()).then(() => this.#rounds.lookIn()).catch((error) => host.log('error', 'cat friends: could not see to the news', { error: String(error) })), SETTLES_MS);
    };
    air.onEnd = () => {
      this.#home.problem = '后台程序停了，几分钟内会自己再开';
    };
  }

  failed(problem: string): void {
    this.#home.problem = problem;
  }

  /** Returns before all is ready: the program is fetched the first time, and that takes as long as it takes. */
  async start(): Promise<void> {
    const { host } = this.#home;
    void this.stop();
    const still = this.#engine.unchanged();
    const text = async (key: string) => String((await host.config.get(key)) ?? '').trim();
    const keys = ['homeName', 'receptionCat', 'relayUrl', 'openDoor', 'autoReply', 'roundMinutes'] as const;
    const [homeName = '', receptionCat = '', relayUrl = '', openDoor, autoReply, roundMinutes] = await Promise.all(keys.map(text));
    if (!still()) return;
    if (!homeName || !receptionCat || !/^https?:\/\//.test(relayUrl)) {
      this.#home.problem = '先填好对方看到的名字、值班猫和中继地址';
      return;
    }
    const settings: Settings = {
      homeName,
      receptionCat,
      relayUrl: relayUrl.replace(/\/+$/, ''),
      openDoor: openDoor !== 'false',
      autoReply: autoReply !== 'false',
      roundMinutes: Number(roundMinutes) || 0,
    };
    this.#home.settings = settings;
    this.#engine.open(settings);
  }

  stop(): Promise<void> {
    clearTimeout(this.#news);
    return this.#engine.stop();
  }

  /** The version of that program that runs here, and one that was tried and does not go with this plugin. */
  async version() {
    const { version, refused } = (await this.#home.state.read()).air ?? { version: VERSION };
    return { version, refused };
  }

  /** Runs every few minutes at no model cost: takes over and sends what was waiting, and starts a round when one is due. */
  async tick(now?: number) {
    this.#engine.keepGoing();
    await this.#listener.catchUp();
    await this.groups.calls.tick();
    await this.#home.state.forgetPictures();
    await this.post.flush();
    // It takes a while, and the timer has other things to see to.
    this.#engine.follow();
    const walked = await this.#rounds.walk(now);
    await this.homeward.overdue(now);
    return walked;
  }

  /** Letters come shortened; name one to read it in full. */
  async list(draftId?: string) {
    const { state, shelf, deviceId, online, problem, unreachable } = this.#home;
    const { friends, requests, groups, received } = await state.read();
    /** What a friend sent last, for whoever is asked about it in another conversation. */
    const filesFrom = async (friend: string) => {
      const letters = received.filter((r) => r.deviceId === friend && r.files).slice(-LETTERS_WITH_FILES);
      const files = await Promise.all(letters.map(async ({ receipt, at }) => (await shelf.of(receipt)).map(({ name, path }) => ({ name, path, at }))));
      return files.length ? { files: files.flat() } : {};
    };
    const letters = await state.letters();
    return {
      problem: problem ?? (unreachable ? '还没连上中继' : null),
      ourFriendId: deviceId ? friendIdOf(deviceId) : null,
      friends: await Promise.all(friends.map(async (f) => ({
        name: f.name,
        deviceId: f.deviceId,
        friendId: friendIdOf(f.deviceId),
        online: online.has(f.deviceId),
        cats: f.cats.map((c) => c.name),
        /** From the owner, for our cats only. */
        ...(f.note ? { ownersNote: f.note } : {}),
        ...(f.unasked ? { unasked: true as const } : {}),
        ...(await filesFrom(f.deviceId)),
        addedAt: f.addedAt,
      }))),
      /** Group chats we are in. Whatever is said there is read by every home in it. */
      groups: groups.map((g) => ({ name: g.name, id: g.id, homes: Object.values(g.homes).map((h) => h.name) })),
      requests: requests
        .filter((r) => !r.outcome)
        .map((r) => ({ from: r.by, name: r.name, deviceId: r.deviceId, friendId: friendIdOf(r.deviceId), note: r.note, at: r.at })),
      drafts: draftId ? letters.filter((l) => l.id === draftId).map((l) => describe(l, friends)) : letters.map((l) => describe(l, friends, PREVIEW)),
    };
  }

  /** The Host comes for a picture that lies in a letter. */
  picture(reference: string) {
    return fetchPicture(this.#home, reference);
  }

  setFace(input: Parameters<typeof setFace>[1], caller: Caller) {
    return setFace(this.#home, input, caller);
  }

  /** A cat comes for the letters of this friend now, not when it is time. */
  async visit(deviceId: string): Promise<void> {
    await this.#home.state.change((s) => s.friends.filter((f) => f.deviceId === deviceId).forEach((f) => delete f.napsUntil));
    const { woken } = await this.#rounds.walk(Date.now(), deviceId);
    if (!woken) throw new Refusal('这会儿没叫到他，过一两分钟再试');
  }

  async remove(deviceId: string): Promise<void> {
    await this.#home.running().air.delete(`/friends/${deviceId}`);
    await this.#listener.catchUp();
  }
}
