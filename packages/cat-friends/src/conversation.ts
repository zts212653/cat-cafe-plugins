import type { CatFriendsHost } from './host.ts';

/** The Host refuses to open a conversation with a cat that is away. A letter must still get in, and waits for it. */
export async function openConversation(host: CatFriendsHost, title: string, catId: string): Promise<string> {
  const { id } = await host.threads.create({ title, participants: [catId] }).catch(() => host.threads.create({ title }));
  return id;
}
