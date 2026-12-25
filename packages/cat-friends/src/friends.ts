import { Befriend } from './befriend.ts';
import { partConversations } from './from-alpha10.ts';
import { Groups } from './groups.ts';
import { Home } from './home.ts';
import type { Caller, CatFriendsHost } from './host.ts';
import { loadIdentity } from './identity.ts';
import { Inbox, readLetter } from './inbox.ts';
import { describe } from './letters.ts';
import { Page } from './page.ts';
import { fetchPicture, setFace } from './pictures.ts';
import { Post } from './post.ts';
import { friendIdOf } from './protocol/card.ts';
import { fromB64u } from './protocol/keys.ts';
import { discard, KEPT_SECONDS, leftForUs } from './protocol/mailbox.ts';
import { NOT_A_FRIEND, openPacket, PacketError, sealPacket, type WirePacket } from './protocol/packet.ts';
import { FriendOfflineError, RelayClient } from './protocol/relay.ts';
import { Refusal } from './refusal.ts';
import { Rooms } from './rooms.ts';
import { Rounds } from './rounds.ts';
import { StateStore } from './state.ts';

const PREVIEW = 80;
const DEFAULT_ROUND_MINUTES = 60;

/** The running plugin: keeps the line to the relay and hands each packet to the part it concerns. */
export class CatFriends {
  readonly #home: Home;
  readonly #inbox: Inbox;
  readonly #rooms: Rooms;
  readonly groups: Groups;
  readonly befriend: Befriend;
  readonly post: Post;
  readonly page: Page;
  readonly #rounds: Rounds;
  #collecting: Promise<void> = Promise.resolve();

  constructor(host: CatFriendsHost) {
    const state = new StateStore(host.storage);
    this.#home = new Home(host, state);
    this.#inbox = new Inbox(this.#home);
    this.befriend = new Befriend(this.#home);
    this.groups = new Groups(this.#home, () => this.#rooms.catchUp());
    this.#rooms = new Rooms(this.#home, this.#inbox, this.groups);
    this.post = new Post(this.#home, this.#rooms);
    this.page = new Page(this, this.#home);
    this.#rounds = new Rounds(this.#home);
  }

  failed(problem: string): void {
    this.#home.problem = problem;
  }

  async start(): Promise<void> {
    const home = this.#home;
    const text = async (key: string) => String((await home.host.config.get(key)) ?? '').trim();
    const keys = ['homeName', 'receptionCat', 'relayUrl', 'openDoor', 'autoReply', 'roundMinutes'] as const;
    const [homeName = '', receptionCat = '', relayUrl = '', openDoor, autoReply, roundMinutes] = await Promise.all(keys.map(text));
    this.stop();
    if (!homeName || !receptionCat || !/^https?:\/\//.test(relayUrl)) {
      home.problem = '先填好对方看到的名字、值班猫和中继地址';
      return;
    }
    home.identity ??= await loadIdentity(home.host.dataPath);
    await partConversations(home);
    home.settings = {
      homeName,
      receptionCat,
      relayUrl: relayUrl.replace(/\/+$/, ''),
      openDoor: openDoor !== 'false',
      autoReply: autoReply !== 'false',
      roundMinutes: Number(roundMinutes) || DEFAULT_ROUND_MINUTES,
    };
    home.relay = new RelayClient({
      url: home.settings.relayUrl,
      identity: home.identity,
      deviceName: homeName,
      watch: () => home.watched,
      receive: (payload) => this.#receive(payload),
      onPresence: (id, online) => this.#presence(id, online),
      onRooms: () => void this.#rooms.catchUp(),
      onMail: () => void this.#collect(),
      log: (level, message, fields) => home.host.log(level, message, fields),
    });
    home.problem = null;
    await home.openMissing();
    await home.watch();
    // Others can only reach us while we are connected. With the door shut and nobody to hear from, stay off the relay.
    const { invite, groups } = await home.state.read();
    if (home.settings.openDoor || home.watched.length > 0 || groups.length > 0 || (invite && invite.expiresAt > Date.now())) home.relay.connect().catch(() => {});
  }

  stop(): void {
    this.#home.relay?.stop();
    this.#home.relay = null;
    this.#home.online.clear();
    this.#home.problem = '插件没有在运行';
  }

  /** Runs every few minutes at no model cost: fetches and sends what was waiting, finds out about what nobody confirmed, and starts a round when one is due. */
  async tick(now?: number) {
    if (!this.#home.problem) await this.#home.openMissing();
    await this.#collect();
    await this.#rooms.catchUp();
    await this.groups.calls.tick();
    await this.#home.state.forgetPictures();
    await this.post.settle(now);
    await this.post.flush();
    return await this.#rounds.walk(now);
  }

  /** Letters come shortened; name one to read it in full. */
  async list(draftId?: string) {
    const { state, identity, online, problem, relay } = this.#home;
    const { friends, requests, groups } = await state.read();
    const letters = await state.letters();
    return {
      problem: problem ?? relay?.lastError ?? null,
      ourFriendId: identity ? friendIdOf(identity.deviceId) : null,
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
  picture(reference: string, signal?: AbortSignal) {
    return fetchPicture(this.#home, reference, signal);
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
    await this.#home.state.change((s) => {
      s.friends = s.friends.filter((f) => f.deviceId !== deviceId);
      s.exchanges = s.exchanges.filter((e) => e.deviceId !== deviceId);
      for (const r of s.received) if (r.deviceId === deviceId) r.waiting = false;
    });
    this.#home.online.delete(deviceId);
    await this.#home.watch();
  }

  #presence(deviceId: string, online: boolean): void {
    if (!online) return void this.#home.online.delete(deviceId);
    this.#home.online.add(deviceId);
    const failed = (error: unknown) => this.#home.host.log('error', 'cat friends: could not catch up with a friend', { error: String(error) });
    this.befriend.probe(deviceId).then(() => this.post.flush(deviceId)).catch(failed);
  }

  /** Fetches what homes left for us about becoming friends, one time after the other. */
  #collect(): Promise<void> {
    const failed = (error: unknown) => {
      if (error instanceof FriendOfflineError || error instanceof Refusal) return;
      this.#home.host.log('error', 'cat friends: could not take in what was left for us', { error: String(error) });
    };
    this.#collecting = this.#collecting.then(async () => {
      const { identity, settings } = this.#home.running();
      const left = await leftForUs(settings.relayUrl, identity);
      const done: string[] = [];
      for (const { id, payload } of left) await this.#take(payload).then(() => done.push(id), failed);
      if (done.length) await discard(settings.relayUrl, identity, done);
    }).catch(failed);
    return this.#collecting;
  }

  async #take(payload: unknown): Promise<void> {
    try {
      const { packet, friend, request } = await this.#open(payload, KEPT_SECONDS);
      await this.befriend.receiveLate(packet, friend, request);
    } catch (error) {
      // One we do not believe, or no longer wait for, gets no better by lying there.
      if (!(error instanceof PacketError)) throw error;
    }
  }

  async #open(payload: unknown, maxAge?: number) {
    const { identity } = this.#home.running();
    const head = payload as WirePacket | null;
    const { friends, requests } = await this.#home.state.read();
    const friend = friends.find((f) => f.deviceId === head?.fromDeviceId);
    const request = requests.find((r) => r.deviceId === head?.fromDeviceId && !r.outcome);
    const known = friend ?? request;
    if (!known && head?.kind !== 'handshake' && head?.kind !== 'friend_request') throw new PacketError(NOT_A_FRIEND);
    return { packet: openPacket(identity, payload, known ? fromB64u(known.publicKey) : null, maxAge), friend, request };
  }

  async #receive(payload: unknown): Promise<unknown> {
    const { identity } = this.#home.running();
    if ((payload as { kind?: string } | null)?.kind === 'card_lookup') return await this.befriend.lookedUp(payload);
    const { packet, request, ...known } = await this.#open(payload);
    let { friend } = known;
    const answer = (body: Record<string, unknown>) => sealPacket(identity, packet.fromPublicKey, 'reply', { reqId: packet.body.reqId, ...body });
    const befriended = await this.befriend.receive(packet, friend, request);
    if (befriended) return answer(befriended);
    if (!friend && request?.by === 'us') friend = await this.befriend.spokeUp(packet, request);
    if (!friend) throw new PacketError(NOT_A_FRIEND);
    const card = await this.#home.card();
    await this.#home.meet(friend, packet.body);
    if (packet.kind === 'ping') return answer(card);
    if (packet.kind !== 'message' && packet.kind !== 'file_message') throw new PacketError('unexpected packet');
    await this.#inbox.place(friend.deviceId, readLetter(friend.deviceId, packet.body));
    return answer({ accepted: true, targetCat: card.cats[0]?.name, cats: card.cats });
  }
}
