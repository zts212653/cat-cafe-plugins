import type { Friend, RemoteCat } from './state.ts';

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' });

/** At most `max` code units, never half a character: the Host rejects a whole page over one broken emoji. */
export function cut(text: string, max: number): string {
  let end = 0;
  for (const { index, segment } of graphemes.segment(text)) {
    if (index + segment.length > max) break;
    end = index + segment.length;
  }
  return text.slice(0, end).toWellFormed();
}

/** Names come from another home and end up in titles and prompts: one line, no markup. */
export function clean(value: unknown, max: number): string {
  const text = String(value ?? '').replace(/[\p{Cc}\p{Cf}<>`*[\]]/gu, '');
  return cut(text.trim(), max);
}

export function readCats(value: unknown): RemoteCat[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 50)
    .map((c) => ({ id: clean(c?.id, 48), name: clean(c?.name, 32), isDefault: c?.isDefault === true }))
    .filter((c) => c.name);
}

export function findFriend(friends: Friend[], query: string): Friend {
  const matches = friends.filter((f) => f.deviceId === query.trim() || f.name === query.trim());
  if (matches.length === 1 && matches[0]) return matches[0];
  throw new Error(matches.length ? '有同名好友，请用设备编号' : `没有叫「${query}」的好友`);
}
