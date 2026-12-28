/**
 * The conversations a plugin keeps with people outside this home, as one line of Home: who came, in a word, and where
 * the line stands. The desktop draws the same line from the same answers (cat-cafe #9184).
 */

import { createHash } from 'node:crypto';
import type { Star } from './protocol.js';

/** The same words in both languages: one Home goes to every phone, and each shows its own. */
export interface TwoTongues {
  readonly zh: string;
  readonly en: string;
}

export interface OutsideConversation {
  readonly conversationId: string;
  /** What the conversation is called: the other home, or the group. */
  readonly title: string;
  /** Who writes from there, or how many homes are in the group. */
  readonly by: TwoTongues | null;
  /** His picture: `GET /v1/faces/:face`. */
  readonly face: string | null;
  readonly at: number;
  /** Why he should look: someone came. */
  readonly waits?: TwoTongues;
}

export interface OutsideLine {
  readonly id: string;
  readonly label: TwoTongues;
  /** The plugin's own mark, one colour, to draw in the text's: `GET /v1/faces/:icon`. Null when it brings none. */
  readonly icon: string | null;
  readonly at: number;
  /** The home row it stands above; null: below them all. */
  readonly before: string | null;
  /** Those someone came to first, then the one with the latest words. Home does not list them a second time. */
  readonly conversations: readonly OutsideConversation[];
}

/** One conversation, as the plugin tells of it. */
interface Told {
  readonly threadId: string;
  readonly by: TwoTongues | null;
  /** The picture itself: a `data:` address, or that of one the host keeps. */
  readonly face: string | null;
  /** It waits for him whether or not he looked. */
  readonly mark?: TwoTongues;
  readonly came?: { readonly at: number; readonly words: TwoTongues };
}

export interface OutsideView {
  readonly id: string;
  readonly label: TwoTongues;
  /** The picture itself, a `data:` address. */
  readonly icon: string | null;
  readonly conversations: readonly Told[];
  /** When he last looked, for those where something came since; 0 where he never did. */
  readonly readAt: ReadonlyMap<string, number>;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const words = (v: unknown, max: number): string | null => (typeof v === 'string' && v ? v.slice(0, max) : null);
const PICTURE = /^(data:image\/(webp|png|jpeg);base64,|hmr:hmr_[A-Za-z0-9_-]{32}$)/;
/** An address of the host's under this folder, with nothing in it that leads elsewhere. */
const under = (folder: string, path: string) => path.startsWith(folder) && new URL(path, 'http://host').pathname === path;

export const SVG = 'image/svg+xml';

export interface OutsideEntry {
  readonly pluginId: string;
  readonly path: string;
  readonly threadsField: string;
  readonly label: TwoTongues;
  /** Where the host keeps the plugin's own mark. */
  readonly icon: string | null;
}

/** The plugins that keep such conversations, in a `GET /api/plugin-ui` body. */
export function outsideEntries(body: unknown): OutsideEntry[] {
  const entries = isObject(body) && Array.isArray(body.entries) ? body.entries : [];
  return entries.flatMap((one: unknown): OutsideEntry[] => {
    if (!isObject(one) || one.place !== 'sidebar.view') return [];
    const [pluginId, path, threadsField, label] = [words(one.pluginId, 200), words(one.resourcePath, 500), words(one.threadsField, 100), words(one.label, 60)];
    if (!pluginId || !path || !threadsField || !label) return [];
    const labels = isObject(one.labels) ? one.labels : {};
    const icon = isObject(one.icon) && one.icon.type === 'svg' ? words(one.icon.src, 500) : null;
    return [{ pluginId, path, threadsField, icon: icon && under('/api/', icon) ? icon : null, label: { zh: words(labels.zh, 60) ?? label, en: words(labels.en, 60) ?? label } }];
  });
}

/** What the plugin answered in Chinese and in English, side by side. Null when it is no list. */
export function toldBy({ threadsField }: OutsideEntry, zh: unknown, en: unknown): Told[] | null {
  const listIn = (body: unknown) => (isObject(body) && Array.isArray(body[threadsField]) ? (body[threadsField] as unknown[]) : null);
  const list = listIn(zh);
  if (!list) return null;
  const inEnglish = new Map((listIn(en) ?? []).filter(isObject).map((one) => [one.threadId, one]));
  return list.flatMap((one): Told[] => {
    const value = typeof one === 'string' ? { threadId: one } : one;
    const threadId = isObject(value) && words(value.threadId, 200);
    if (!isObject(value) || !threadId) return [];
    const other = inEnglish.get(threadId) ?? {};
    const both = (pick: (from: Json) => unknown): TwoTongues | null => {
      const said = words(pick(value), 40);
      return said ? { zh: said, en: words(pick(other), 40) ?? said } : null;
    };
    const mark = value.quiet === true ? null : both((from) => from.mark);
    const came = isObject(value.came) && typeof value.came.at === 'number' ? { at: value.came.at, words: both((from) => (isObject(from.came) ? from.came.words : null)) } : null;
    const face = typeof value.face === 'string' && (PICTURE.test(value.face) || under('/uploads/', value.face)) ? value.face : null;
    return [{ threadId, by: both((from) => from.by), face, ...(mark ? { mark } : {}), ...(came?.words ? { came: { at: came.at, words: came.words } } : {}) }];
  });
}

export const faceId = (face: string): string => createHash('sha256').update(face).digest('hex').slice(0, 32);

/** Something new for him, a cat running, pinned, the rest: the host's own order of Home. */
const tierOf = (star: Star): number => (star.unread || star.waiting ? 0 : star.running > 0 ? 1 : star.homePinned ? 2 : 3);

interface Known {
  readonly title: string | null;
  readonly lastActiveAt: number;
}

export function outsideLines(views: readonly OutsideView[], stars: readonly Star[], threads: ReadonlyMap<string, Known>): OutsideLine[] {
  // One he pinned, or where a cat asks him something, has a row of its own like any other conversation.
  const alone = new Set(stars.filter((star) => star.homePinned || star.waiting).map((star) => star.id));
  const folded = views.map((view) =>
    view.conversations
      .flatMap(({ threadId, by, face, mark, came }): OutsideConversation[] => {
        const thread = threads.get(threadId);
        if (!thread || alone.has(threadId)) return [];
        const readAt = view.readAt.get(threadId);
        const waits = mark ?? (came && readAt !== undefined && came.at > readAt ? came.words : undefined);
        const at = Math.max(thread.lastActiveAt, came?.at ?? 0);
        return [{ conversationId: threadId, title: thread.title ?? by?.zh ?? '', by, face: face && faceId(face), at, ...(waits ? { waits } : {}) }];
      })
      .sort((a, b) => Number(Boolean(b.waits)) - Number(Boolean(a.waits)) || b.at - a.at),
  );
  const inLines = new Set(folded.flat().map((one) => one.conversationId));
  const rows = stars.filter((star) => !star.folded && !inLines.has(star.id));
  return views.flatMap(({ id, label, icon }, i): OutsideLine[] => {
    const conversations = folded[i]!;
    const [first] = conversations;
    if (!first) return [];
    const tier = first.waits ? 0 : 3;
    const next = rows.find((star) => tierOf(star) > tier || (tierOf(star) === tier && Math.max(star.lastActiveAt, star.lastHumanAt ?? 0) < first.at));
    return [{ id, label, icon: icon && faceId(icon), at: first.at, before: next?.id ?? null, conversations }];
  });
}
