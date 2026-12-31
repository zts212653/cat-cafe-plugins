import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { existingConversation } from './conversation.ts';
import { treatOf } from './calls.ts';
import type { CatFriends } from './friends.ts';
import { defaultCat } from './faces.ts';
import type { Home } from './home.ts';
import type { PageRequest } from './host.ts';
import { type HandedIn, readHandedIn, Unsure } from './handed.ts';
import { friendIdOf, readFriendId } from './ids.ts';
import { cut } from './names.ts';
import { commentsOn, lookAround, type Plaza } from './plaza.ts';
import { Refusal } from './refusal.ts';
import { conversations, elsewhere } from './view.ts';
import { langOf } from './words.ts';

const MAX_NOTE = 200;

const answer = (contentType: string, body: unknown) => ({ status: 200, headers: { 'content-type': contentType }, body });
const json = (body: unknown) => answer('application/json; charset=utf-8', body);
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** It is taken, and leaves by itself: the file is large, or we are not at the relay. */
const isUnderWay = (result: unknown): boolean => ['leaving', 'offline'].includes((result as { result?: string } | null)?.result ?? '');

/** What a window knows when it opens. */
export type Shown =
  | { page: 'add'; problem: string | null; home: string; friendId: string | null }
  | { page: 'friend'; id: string; name: string; cat: string; online: boolean; friendId: string; note: string; unasked: boolean }
  | { page: 'group'; id: string; name: string; cat: string; left: number | null; daily?: number; asks: { id: string; who: string; text: string }[]; homes: { name: string; cats: string[] }[] }
  | Plaza
  | { page: 'gone'; group?: true };

/**
 * The windows of this plugin, adding a friend, a friend's card, a group's and the plaza, and what the owner can press in them
 * and under a letter. No cat is involved, and nothing here asks for his word: he is the one pressing.
 */
export class Page {
  readonly #friends: CatFriends;
  readonly #home: Home;

  constructor(friends: CatFriends, home: Home) {
    this.#friends = friends;
    this.#home = home;
  }

  async #html({ headers }: PageRequest, shown: Shown) {
    const page = await readFile(new URL('../dist/page.html', import.meta.url), 'utf8');
    const data = JSON.stringify(shown).replaceAll('<', '\\u003c');
    return answer('text/html; charset=utf-8', page.replace('<html lang="zh">', `<html lang="${langOf(headers?.['accept-language'])}">`).replace('null/*shown*/', () => data));
  }

  async add(request: PageRequest) {
    const { problem, ourFriendId } = await this.#friends.list();
    return await this.#html(request, { page: 'add', problem, home: this.#home.settings?.homeName ?? '', friendId: ourFriendId });
  }

  async friend(request: PageRequest) {
    const friend = (await this.#home.state.read()).friends.find((f) => f.deviceId === text(request.query?.id));
    if (!friend) return await this.#html(request, { page: 'gone' });
    const { deviceId: id, name, note = '', unasked } = friend;
    return await this.#html(request, { page: 'friend', id, name, cat: defaultCat(friend.cats), online: this.#home.online.has(id), friendId: friendIdOf(id), note, unasked: Boolean(unasked) });
  }

  async group(request: PageRequest) {
    return await this.#html(request, await this.#groupNow(text(request.query?.id)));
  }

  async plaza(request: PageRequest) {
    return await this.#html(request, await lookAround(this.#home));
  }

  /** What he clicked in a letter. Nothing here says what kind of file it is, so that no browser runs it as a page of ours. */
  async file({ query }: PageRequest) {
    const kept = await this.#home.shelf.find(text(query?.at));
    if (!kept) return { ...json({ ok: false, reason: 'no such file' }), status: 404 };
    const { headers, ...rest } = answer(/\.svg$/i.test(kept.name) ? 'image/svg+xml' : 'application/octet-stream', createReadStream(kept.path));
    return { ...rest, headers: { ...headers, 'content-length': String(kept.size), 'x-content-type-options': 'nosniff' } };
  }

  async #groupNow(id: string): Promise<Shown> {
    const group = (await this.#home.state.read()).groups.find((g) => g.id === id);
    if (!group) return { page: 'gone', group: true };
    const cat = this.#home.settings ? await this.#home.catName(this.#home.settings.receptionCat) : '';
    const homes = Object.values(group.homes).map(({ name, cats }) => ({ name, cats: cats.map((c) => c.name) }));
    return { page: 'group', id, name: group.name, cat, left: treatOf(group), ...(group.treat?.daily ? { daily: group.treat.daily } : {}), asks: group.asks.map((a) => ({ id: a.id, who: a.who, text: cut(a.text, 80) })), homes };
  }

  async conversations({ headers }: PageRequest) {
    const language = headers?.['accept-language'];
    return json({ threads: await conversations(this.#home, language), elsewhere: await elsewhere(this.#home, language) });
  }

  async act({ body }: PageRequest) {
    const { act, id = '', value = '', text = '', cat, threadId } = (body ?? {}) as Record<string, string | undefined>;
    const handed = readHandedIn((body ?? {}) as Record<string, unknown>);
    const { befriend, post, groups } = this.#friends;
    const free = async () => {};
    const does: Record<string, () => Promise<unknown>> = {
      add: () => this.#add(value),
      befriend: () => this.#add(friendIdOf(id), value),
      plaza: () => lookAround(this.#home, id, value),
      comments: async () => ({ comments: await commentsOn(this.#home, id) }),
      again: () => this.#add(friendIdOf(id)),
      accept: () => befriend.settle(id, true, free),
      reject: () => befriend.settle(id, false, free),
      withdraw: () => befriend.withdraw(id),
      remove: () => this.#friends.remove(id),
      note: () => this.#note(id, cut(value.replace(/\s+/g, ' ').trim(), MAX_NOTE)),
      unasked: () => this.#unasked(id, value === 'true'),
      send: () => post.sendNow(id),
      sendUnasked: () => post.sendUnasked(id),
      keep: () => post.drop(id),
      write: () => this.#write(id, text, handed, cat, threadId),
      visit: () => this.#friends.visit(id),
      say: () => groups.calls.sayOwn(id, text, handed),
      answer: () => groups.calls.answer(id),
      leave: () => groups.leave(id),
      treat: async () => {
        const { times, daily } = /^(?<times>\d+)(?<daily> daily)?$/.exec(value)?.groups ?? {};
        await groups.calls.treat(id, value === 'all' ? null : Math.min(Number(times ?? 0), 100), Boolean(daily));
        return await this.#groupNow(id);
      },
    };
    const work = act && Object.hasOwn(does, act) ? does[act] : undefined;
    if (!work) return { ...json({ ok: false, reason: 'unknown act' }), status: 400 };
    try {
      const result = (await work()) ?? null;
      return json({ ok: true, result, ...(isUnderWay(result) ? { later: true } : {}) });
    } catch (error) {
      if (error instanceof Refusal) return json({ ok: false, reason: error.message, why: error.why, ...(error instanceof Unsure ? { unsure: true } : {}) });
      this.#home.host.log('error', 'cat friends: the page could not do something', { act, error: String(error) });
      return json({ ok: false, reason: '' });
    }
  }

  /** Whether they said yes at once or have yet to, there is a conversation with them now. */
  async #add(code: string, calledThere?: string): Promise<{ threadId: string | undefined; friends: boolean }> {
    const done = await this.#friends.befriend.add(code, undefined, undefined, calledThere);
    const deviceId = 'friendId' in done && readFriendId(done.friendId);
    return { threadId: deviceId ? await existingConversation(this.#home, deviceId) : undefined, friends: 'added' in done };
  }

  /** Without `threadId` he wrote in the friend's own conversation. */
  async #write(deviceId: string, words: string, handed: HandedIn, cat?: string, threadId?: string): Promise<unknown> {
    const there = threadId && (await this.#home.host.threads.get(threadId))?.id;
    const sent = await this.#friends.post.writeOwn(deviceId, words, there || ((await existingConversation(this.#home, deviceId)) ?? ''), cat, handed);
    // With a key the Host would hand it in again. What he typed himself he looks up in the conversation.
    if (sent.result === 'unknown' && handed.key) throw new Unsure('断线了，不确定寄出去没有。先别再寄，问一声收到没有');
    return sent;
  }

  #note(deviceId: string, note: string): Promise<void> {
    return this.#home.state.change((s) => {
      for (const f of s.friends) if (f.deviceId === deviceId) f.note = note;
    });
  }

  #unasked(deviceId: string, on: boolean): Promise<void> {
    return this.#home.state.change((s) => {
      const friend = s.friends.find((f) => f.deviceId === deviceId);
      if (!friend) throw new Refusal('这位好友刚被删掉了');
      if (on) friend.unasked = true;
      else delete friend.unasked;
    });
  }
}
