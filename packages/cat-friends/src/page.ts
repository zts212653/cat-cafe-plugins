import { readFile } from 'node:fs/promises';
import { existingConversation } from './conversation.ts';
import type { CatFriends } from './friends.ts';
import { defaultCat } from './faces.ts';
import type { Home } from './home.ts';
import type { PageRequest } from './host.ts';
import { cut } from './names.ts';
import { friendIdOf, readFriendId } from './protocol/card.ts';
import { Refusal } from './refusal.ts';
import { conversations } from './view.ts';
import { langOf } from './words.ts';

const MAX_NOTE = 200;

const answer = (contentType: string, body: unknown) => ({ status: 200, headers: { 'content-type': contentType }, body });
const json = (body: unknown) => answer('application/json; charset=utf-8', body);
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** What a window knows when it opens. */
export type Shown =
  | { page: 'add'; problem: string | null; home: string; friendId: string | null }
  | { page: 'friend'; id: string; name: string; cat: string; online: boolean; friendId: string; note: string }
  | { page: 'gone' };

/**
 * The two small windows of this plugin, adding a friend and a friend's card, and what the owner can press in them and
 * under a letter. No cat is involved, and nothing here asks for his word: he is the one pressing.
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
    const { deviceId: id, name, note = '' } = friend;
    return await this.#html(request, { page: 'friend', id, name, cat: defaultCat(friend.cats), online: this.#home.online.has(id), friendId: friendIdOf(id), note });
  }

  async conversations({ headers }: PageRequest) {
    return json({ threads: await conversations(this.#home, headers?.['accept-language']) });
  }

  async act({ body }: PageRequest) {
    const { act, id = '', value = '', text = '' } = (body ?? {}) as Record<string, string | undefined>;
    const { befriend, post } = this.#friends;
    const free = async () => {};
    const does: Record<string, () => Promise<unknown>> = {
      add: () => this.#add(value),
      again: () => this.#add(friendIdOf(id)),
      accept: () => befriend.settle(id, true, free),
      reject: () => befriend.settle(id, false, free),
      withdraw: () => befriend.withdraw(id),
      remove: () => this.#friends.remove(id),
      note: () => this.#note(id, cut(value.replace(/\s+/g, ' ').trim(), MAX_NOTE)),
      send: () => post.sendNow(id),
      keep: () => post.drop(id),
      write: () => this.#write(id, text),
      visit: () => this.#friends.visit(id),
    };
    const work = act && Object.hasOwn(does, act) ? does[act] : undefined;
    if (!work) return { ...json({ ok: false, reason: 'unknown act' }), status: 400 };
    try {
      return json({ ok: true, result: (await work()) ?? null });
    } catch (error) {
      if (error instanceof Refusal) return json({ ok: false, reason: error.message, why: error.why });
      this.#home.host.log('error', 'cat friends: the page could not do something', { act, error: String(error) });
      return json({ ok: false, reason: '' });
    }
  }

  /** Whether they said yes at once or have yet to, there is a conversation with them now. */
  async #add(code: string): Promise<{ threadId: string | undefined }> {
    const done = await this.#friends.befriend.add(code, undefined);
    const deviceId = 'friendId' in done && readFriendId(done.friendId);
    return { threadId: deviceId ? await existingConversation(this.#home, deviceId) : undefined };
  }

  async #write(deviceId: string, words: string): Promise<unknown> {
    return await this.#friends.post.writeOwn(deviceId, words, (await existingConversation(this.#home, deviceId)) ?? '');
  }

  #note(deviceId: string, note: string): Promise<void> {
    return this.#home.state.change((s) => {
      for (const f of s.friends) if (f.deviceId === deviceId) f.note = note;
    });
  }
}
