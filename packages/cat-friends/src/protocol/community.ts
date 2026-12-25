/**
 * What the relay shows to anyone about the homes that want to be found. Read without a signature: whoever looks does not
 * say which home he is. Homes write it and the relay passes it on, so no field is known to be what it should be.
 */
type Told<Field extends string> = Partial<Record<Field, unknown>>;
export type Circle = Told<'id' | 'name' | 'active7d' | 'members'>;
/** `authorGate` is missing when he has taken down his card. */
export type Post = Told<'id' | 'circleId' | 'deviceId' | 'authorName' | 'authorGate' | 'title' | 'body' | 'commentsCount' | 'createdAt'>;
export type Card = Told<'deviceId' | 'displayName' | 'bio' | 'nowText' | 'lookingFor' | 'circles' | 'gateMode' | 'updatedAt'>;
export type Remark = Told<'authorName' | 'body' | 'createdAt'>;

/** The most the relay gives at once. There are no further pages. */
export const FULL = 100;

export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

async function read<T>(url: string, what: string, called: string, query: Record<string, string> = {}): Promise<T[]> {
  const target = new URL(`${url}/relay/community/${what}`);
  for (const [name, value] of Object.entries(query)) if (value) target.searchParams.set(name, value);
  const response = await fetch(target, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`relay does not show it (${response.status})`);
  return listOf(((await response.json()) as Record<string, unknown> | null)?.[called]).filter((one) => one && typeof one === 'object') as T[];
}

export const circles = (url: string) => read<Circle>(url, 'circles', 'circles');
/** Of one circle, or with these words in them; the liveliest posts, the newest cards. */
export const posts = (url: string, circle: string, q: string) => read<Post>(url, 'feed', 'posts', { circle, q, limit: String(FULL) });
export const cards = (url: string, circle: string, q: string) => read<Card>(url, 'members', 'members', { circle, q, limit: String(FULL) });
export const remarks = (url: string, post: string) => read<Remark>(url, `posts/${post}/comments`, 'comments');
