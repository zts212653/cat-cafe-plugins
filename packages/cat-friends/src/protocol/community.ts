/** What the relay shows to anyone about the homes that want to be found. Read without a signature: whoever looks does not say which home he is. */
export interface Circle {
  id: string;
  name: string;
  active7d?: number;
  members?: number;
}
export interface Post {
  id: string;
  circleId: string;
  deviceId: string;
  authorName: string;
  /** Missing when he has taken down his card. */
  authorGate?: string;
  title: string;
  body: string;
  commentsCount: number;
  createdAt: string;
}
export interface Card {
  deviceId: string;
  displayName: string;
  bio: string;
  nowText: string;
  lookingFor: string;
  circles: string[] | null;
  gateMode: string;
  updatedAt: string;
}
export interface Remark {
  authorName: string;
  body: string;
  createdAt: string;
}

/** The most the relay gives at once. There are no further pages. */
export const FULL = 100;

async function read<T>(url: string, what: string, called: string, query: Record<string, string> = {}): Promise<T[]> {
  const target = new URL(`${url}/relay/community/${what}`);
  for (const [name, value] of Object.entries(query)) if (value) target.searchParams.set(name, value);
  const response = await fetch(target, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`relay does not show it (${response.status})`);
  return ((await response.json()) as Record<string, T[] | null>)[called] ?? [];
}

export const circles = (url: string) => read<Circle>(url, 'circles', 'circles');
/** Of one circle, or with these words in them; the liveliest posts, the newest cards. */
export const posts = (url: string, circle: string, q: string) => read<Post>(url, 'feed', 'posts', { circle, q, limit: String(FULL) });
export const cards = (url: string, circle: string, q: string) => read<Card>(url, 'members', 'members', { circle, q, limit: String(FULL) });
export const remarks = (url: string, post: string) => read<Remark>(url, `posts/${post}/comments`, 'comments');
