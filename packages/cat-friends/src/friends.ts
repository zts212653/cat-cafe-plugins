import { join } from 'node:path';
import { moveIn } from './air/move.ts';
import { Air } from './air/program.ts';
import { programIn, VERSION } from './air/release.ts';
import type { AirPeople } from './air/shapes.ts';
import { Befriend } from './befriend.ts';
import { Groups } from './groups.ts';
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
const DEFAULT_ROUND_MINUTES = 60;
/** News comes in bursts, most of all when this home was away for long. */
const SETTLES_MS = 100;

/** The running plugin: keeps the program that talks to other homes going, and hands what comes from it to the part it concerns. */
export class CatFriends {
  readonly #home: Home;
  readonly #listener: Listener;
  readonly groups: Groups;
  readonly befriend: Befriend;
  readonly post: Post;
  readonly page: Page;
  readonly #rounds: Rounds;
  /** Starts and stops happen one after the other. Counting them tells one that was overtaken. */
  #turn = 0;
  #turning: Promise<void> = Promise.resolve();
  #opening = 0;
  #wanted = new AbortController();
  #news: NodeJS.Timeout | undefined;

  constructor(host: CatFriendsHost) {
    const air = new Air((level, message, fields) => host.log(level, message, fields));
    this.#home = new Home(host, new StateStore(host.storage), air);
    const listen = () => this.#listener.catchUp();
    this.befriend = new Befriend(this.#home, listen);
    this.groups = new Groups(this.#home, listen);
    this.post = new Post(this.#home);
    this.#listener = new Listener(this.#home, new Inbox(this.#home), this.groups, (friend, words) => this.post.foundInRoom(friend, words));
    this.page = new Page(this, this.#home);
    this.#rounds = new Rounds(this.#home);
    air.onNews = () => {
      clearTimeout(this.#news);
      this.#news = setTimeout(() => void listen().then(() => this.post.flush()).catch((error) => host.log('error', 'cat friends: could not see to the news', { error: String(error) })), SETTLES_MS);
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
    const turn = this.#turn;
    const text = async (key: string) => String((await host.config.get(key)) ?? '').trim();
    const keys = ['homeName', 'receptionCat', 'relayUrl', 'openDoor', 'autoReply', 'roundMinutes'] as const;
    const [homeName = '', receptionCat = '', relayUrl = '', openDoor, autoReply, roundMinutes] = await Promise.all(keys.map(text));
    if (turn !== this.#turn) return;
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
      roundMinutes: Number(roundMinutes) || DEFAULT_ROUND_MINUTES,
    };
    this.#home.settings = settings;
    this.#open(settings);
  }

  #open(settings: Settings): void {
    const home = this.#home;
    const turn = ++this.#turn;
    const { signal } = (this.#wanted = new AbortController());
    home.problem = '后台程序正在启动。第一次要先下载，等一两分钟';
    this.#opening++;
    this.#turning = this.#turning
      .then(async () => {
        const program = await programIn(join(home.host.dataPath, 'air/programs'), VERSION, signal);
        if (turn !== this.#turn) return;
        const directory = join(home.host.dataPath, 'air/home');
        const before = await home.state.before();
        if (before) await home.state.begin(await moveIn(home.air, program, directory, join(home.host.dataPath, 'identity.key'), before, settings, (catId) => home.signedBy(catId)));
        await home.air.start(program, directory);
        await this.#introduce(settings);
        if (turn !== this.#turn) return;
        home.problem = null;
        home.air.onNews();
      })
      .catch((error: Error) => {
        home.host.log('error', 'cat friends: start failed', { error: String(error) });
        if (turn === this.#turn) home.problem = error.message;
        return home.air.stop();
      })
      .finally(() => this.#opening--);
  }

  /** What others learn about this home: its name, the cat on duty, and whoever has written to them. */
  async #introduce({ homeName, receptionCat, relayUrl, openDoor }: Settings): Promise<void> {
    const { air } = this.#home;
    await air.put('/relay/config', { relayUrl, deviceName: homeName });
    await air.patch('/friends/profile', { activated: true, displayName: homeName, acceptRequests: openDoor, lanEnabled: false });
    await air.patch('/friends/profile', { defaultCatId: await this.#home.signedBy(receptionCat) });
    this.#home.deviceId = (await air.get<AirPeople>('/friends')).deviceId;
  }

  stop(): Promise<void> {
    this.#turn++;
    this.#wanted.abort();
    clearTimeout(this.#news);
    this.#home.online.clear();
    this.#home.settings = null;
    this.#home.problem = '插件没有在运行';
    this.#turning = this.#turning.then(() => this.#home.air.stop());
    return this.#turning;
  }

  /** Runs every few minutes at no model cost: takes over and sends what was waiting, and starts a round when one is due. */
  async tick(now?: number) {
    const { settings, air } = this.#home;
    // It ended, or could not start. Once it is up, what came in meanwhile is seen to right away.
    if (settings && !air.running && !this.#opening) this.#open(settings);
    await this.#listener.catchUp();
    await this.groups.calls.tick();
    await this.#home.state.forgetPictures();
    await this.post.flush();
    return await this.#rounds.walk(now);
  }

  /** Letters come shortened; name one to read it in full. */
  async list(draftId?: string) {
    const { state, deviceId, online, problem, unreachable } = this.#home;
    const { friends, requests, groups } = await state.read();
    const letters = await state.letters();
    return {
      problem: problem ?? (unreachable ? '还没连上中继' : null),
      ourFriendId: deviceId ? friendIdOf(deviceId) : null,
      friends: friends.map((f) => ({
        name: f.name,
        deviceId: f.deviceId,
        friendId: friendIdOf(f.deviceId),
        online: online.has(f.deviceId),
        cats: f.cats.map((c) => c.name),
        /** From the owner, for our cats only. */
        ...(f.note ? { ownersNote: f.note } : {}),
        addedAt: f.addedAt,
      })),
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
    const { woken } = await this.#rounds.walk(Date.now(), deviceId);
    if (!woken) throw new Refusal('这会儿没叫到他，过一两分钟再试');
  }

  async remove(deviceId: string): Promise<void> {
    await this.#home.running().air.delete(`/friends/${deviceId}`);
    await this.#listener.catchUp();
  }
}
