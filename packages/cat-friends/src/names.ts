import type { Friend, RemoteCat } from './state.ts';

/** Names come from another home and end up in titles and prompts: one line, no markup. */
export function clean(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\p{Cc}\p{Cf}<>`*[\]]/gu, '')
    .trim()
    .slice(0, max);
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
