import { drawnFor, pictureOf } from './faces.ts';
import type { Home } from './home.ts';
import { clean, cut } from './names.ts';
import { cards, circles, FULL, listOf, posts, remarks } from './protocol/community.ts';

export interface PlazaPost {
  id: string;
  home: string;
  by: string;
  circle: string;
  title: string;
  text: string;
  at: number;
  comments: number;
}
/** A home by the card it shows on the plaza. */
export interface PlazaHome {
  id: string;
  name: string;
  bio: string;
  now: string;
  wants: string;
  circles: string[];
  at: number;
  is: 'stranger' | 'asked' | 'friend' | 'us';
  /** It takes requests from here. */
  open: boolean;
}
export interface Plaza {
  page: 'plaza';
  /** The liveliest first. */
  circles: { id: string; name: string; homes: number }[];
  posts: PlazaPost[];
  homes: PlazaHome[];
  /** Which cat each home is drawn as, and what the cats look like. */
  faces: Record<string, string>;
  pictures: Record<string, string>;
  /** The relay kept some back. */
  more?: true;
  unreachable?: true;
}
export interface Comment {
  by: string;
  text: string;
  at: number;
}

const NOTHING: Plaza = { page: 'plaza', circles: [], posts: [], homes: [], faces: {}, pictures: {}, unreachable: true };

/** What people wrote keeps its lines. */
const prose = (value: unknown, max: number) => cut(String(value ?? '').replace(/[^\P{Cc}\n]/gu, '').trim(), max);
const when = (value: unknown) => Date.parse(String(value)) || 0;
const count = (value: unknown) => Math.max(0, Math.trunc(Number(value))) || 0;
/** Of a home or a post. It ends up in addresses and in the page. */
const isId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,80}$/.test(value);

/** The posts and cards of one circle, or with these words in them. Empty for all. */
export async function lookAround({ state, settings, identity, host }: Home, circle = '', words = ''): Promise<Plaza> {
  if (!settings) return NOTHING;
  const url = settings.relayUrl;
  const found = await Promise.all([circles(url), posts(url, circle, words), cards(url, circle, words)]).catch((error: Error) => {
    host.log('warn', 'cat friends: could not look around the plaza', { error: String(error) });
    return null;
  });
  if (!found) return NOTHING;
  const [allCircles, allPosts, allCards] = found;
  const { friends, requests } = await state.read();
  const standing = (id: string, gate: unknown): Pick<PlazaHome, 'id' | 'is' | 'open'> => {
    const is = id === identity?.deviceId ? 'us' : friends.some((f) => f.deviceId === id) ? 'friend' : requests.some((r) => r.deviceId === id && r.by === 'us' && !r.outcome) ? 'asked' : 'stranger';
    return { id, is, open: gate !== 'closed' };
  };
  const homes = new Map<string, PlazaHome>();
  for (const c of allCards) {
    if (isId(c.deviceId)) homes.set(c.deviceId, { ...standing(c.deviceId, c.gateMode), name: clean(c.displayName, 48), bio: prose(c.bio, 140), now: prose(c.nowText, 280), wants: prose(c.lookingFor, 160), circles: listOf(c.circles).map(String), at: when(c.updatedAt) });
  }
  const shownPosts: PlazaPost[] = [];
  for (const { id, deviceId, authorGate, ...p } of allPosts) {
    if (!isId(id) || !isId(deviceId)) continue;
    const post = { id, home: deviceId, by: clean(p.authorName, 48), circle: String(p.circleId), title: clean(p.title, 120), text: prose(p.body, 1500), at: when(p.createdAt), comments: count(p.commentsCount) };
    shownPosts.push(post);
    // Whoever posts has a card too, though not always among those we were given.
    if (authorGate && !homes.has(deviceId)) homes.set(deviceId, { ...standing(deviceId, authorGate), name: post.by, bio: '', now: '', wants: '', circles: [post.circle], at: post.at });
  }
  // Those we know look as they do in the sidebar. How the others look must not depend on who came last.
  const known = [...friends.toSorted((a, b) => a.addedAt - b.addedAt), ...requests.toSorted((a, b) => a.at - b.at)].map((one) => one.deviceId);
  const here = new Set([...homes.keys(), ...shownPosts.map((p) => p.home)]);
  const faces = Object.fromEntries([...drawnFor([...new Set([...known, ...[...here].toSorted()])])].filter(([id]) => here.has(id)));
  return {
    page: 'plaza',
    circles: allCircles
      .toSorted((a, b) => count(b.active7d) - count(a.active7d) || count(b.members) - count(a.members))
      .map((c) => ({ id: String(c.id), name: clean(c.name, 40), homes: count(c.members) })),
    posts: shownPosts,
    homes: [...homes.values()],
    faces,
    pictures: Object.fromEntries([...new Set(Object.values(faces))].map((cat) => [cat, pictureOf(cat)])),
    ...(allPosts.length >= FULL || allCards.length >= FULL ? { more: true } : {}),
  };
}

export async function commentsOn({ settings }: Home, post: string): Promise<Comment[]> {
  const said = settings && isId(post) ? await remarks(settings.relayUrl, post) : [];
  return said.map((one) => ({ by: clean(one.authorName, 48), text: prose(one.body, 600), at: when(one.createdAt) }));
}
