import type { Home } from './home.ts';
import type { Request } from './state.ts';

/** Someone who knows our ID can ask. So many of them get a conversation at once; the others wait their turn. */
const AT_THE_DOOR = 5;

/**
 * The Host refuses to open a conversation with a cat that is away. A letter must still get in, and waits for it.
 * Only that refusal comes before anything is created; after any other error a second try could open a twin.
 */
async function open({ host, settings }: Home, title: string): Promise<string> {
  const { id } = await host.threads.create({ title, participants: settings ? [settings.receptionCat] : [] }).catch((error: Error) => {
    if (!error.message.includes('unknown or unavailable cat')) throw error;
    return host.threads.create({ title });
  });
  return id;
}

/** Where the two homes talk, if the owner has not deleted it. */
export async function existingConversation({ host, state }: Home, deviceId: string): Promise<string | undefined> {
  const id = (await state.read()).threads[deviceId];
  return id && (await host.threads.get(id)) ? id : undefined;
}

/**
 * The conversation with another home, from its first request on, with the cat on duty in it. All letters between the two
 * lie there, whichever cat wrote them and wherever, so that the owner has one place to look. Opened anew if it is gone.
 */
export async function conversationWith(home: Home, { deviceId, name }: { deviceId: string; name: string }): Promise<string> {
  const current = await existingConversation(home, deviceId);
  if (current) return current;
  return await home.state.change(async (s) => {
    const known = s.threads[deviceId];
    if (known && (await home.host.threads.get(known))) return known;
    delete s.threads[deviceId];
    return (s.threads[deviceId] = await open(home, name));
  });
}

/** Requests that still wait for a conversation, as many as may have one now. */
export function nextAtTheDoor(requests: Request[]): Request[] {
  const asking = requests.filter((r) => !r.outcome);
  const theirs = asking.filter((r) => r.by === 'them');
  return [...asking.filter((r) => r.by === 'us'), ...theirs.slice(0, AT_THE_DOOR)].filter((r) => !r.shown);
}
