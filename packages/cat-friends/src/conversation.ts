import type { CatFriendsHost } from './host.ts';
import type { Friend, State, StateStore } from './state.ts';

const TITLE = '猫猫好友';

/**
 * The Host refuses to open a conversation with a cat that is away. A letter must still get in, and waits for it.
 * Only that refusal comes before anything is created; after any other error a second try could open a twin.
 */
async function open(host: CatFriendsHost, catId: string): Promise<string> {
  const { id } = await host.threads.create({ title: TITLE, participants: [catId] }).catch((error: Error) => {
    if (!error.message.includes('unknown or unavailable cat')) throw error;
    return host.threads.create({ title: TITLE });
  });
  return id;
}

/** The conversation, if it is still there. */
export async function existing(host: CatFriendsHost, threadId: string | undefined): Promise<string | undefined> {
  return threadId && (await host.threads.get(threadId)) ? threadId : undefined;
}

/**
 * The one conversation about friends, all of them: with one each, the owner would have to go round them, and the cat in
 * one would not know what he said in another. Opened when it is first needed or no longer there.
 */
export async function friendsConversation(host: CatFriendsHost, state: StateStore, catId: string): Promise<string> {
  const current = await existing(host, (await state.read()).threadId);
  return current ?? (await state.change(async (s) => (s.threadId = (await existing(host, s.threadId)) ?? (await open(host, catId)))));
}

/** What 0.1.0-alpha.9 and older kept: a conversation with each friend, one for requests, and what was asked on the page. */
interface Before extends State {
  friends: (Friend & { threadId?: string })[];
  doorThreadId?: string;
  asks?: unknown;
}

/** Of the old conversations, the one last talked in becomes the one for all. */
export async function joinConversations(host: CatFriendsHost, state: StateStore): Promise<void> {
  const { threadId, doorThreadId, friends }: Before = await state.read();
  const old = [doorThreadId, ...friends.map((f) => f.threadId)].filter((id) => id !== undefined);
  if (threadId || !old.length) return;
  const there = (await Promise.all(old.map((id) => host.threads.get(id)))).filter((t) => t !== null);
  const one = there.sort((a, b) => (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0))[0];
  // A name the owner gave it stays.
  if (one?.title?.startsWith('猫友 · ')) await host.threads.update(one.id, { title: TITLE });
  await state.change((s: Before) => {
    if (one) {
      s.threadId = one.id;
      for (const x of [...s.exchanges, ...s.received]) if (old.includes(x.threadId)) x.threadId = one.id;
    }
    for (const f of s.friends) delete f.threadId;
    delete s.doorThreadId;
    delete s.asks;
  });
}
