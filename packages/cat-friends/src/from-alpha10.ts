import type { Home } from './home.ts';
import type { State } from './state.ts';

const PAGE = 50;
const PAGES = 40;
const titleOf = ({ name }: { name: string }) => `猫友 · ${name}`;

/**
 * 0.1.0-alpha.10 had one conversation for all friends and forgot which ones they had before. Their titles still tell.
 * No other version left a `threadId` in the state.
 */
export async function partConversations(home: Home): Promise<void> {
  type Before = State & { threadId?: string };
  const { threadId, friends }: Before = await home.state.read();
  if (!threadId) return;
  const wanted = new Set(friends.map(titleOf));
  const found = new Map<string, string>();
  let before: { lastActiveAt: number; id: string } | undefined;
  for (let page = 0; page < PAGES && found.size < wanted.size; page++) {
    const threads = await home.host.threads.list({ limit: PAGE, ...(before ? { before } : {}) });
    for (const { id, title } of threads) if (title && wanted.has(title) && !found.has(title)) found.set(title, id);
    const last = threads.at(-1);
    if (!last || threads.length < PAGE) break;
    before = { lastActiveAt: last.lastActiveAt, id: last.id };
  }
  await home.state.change((s: Before) => {
    for (const f of s.friends) {
      const known = found.get(titleOf(f));
      if (known) s.threads[f.deviceId] ??= known;
    }
    delete s.threadId;
  });
}
