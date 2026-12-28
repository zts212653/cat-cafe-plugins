import { Refusal } from './refusal.ts';
import type { Friend, RemoteCat } from './state.ts';

/** What a home is called that has not told us its name. */
export const NAMELESS = '一家猫咖';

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

const lower = (text: string) => text.trim().replace(/^[@＠]/, '').toLowerCase();

export const sameName = (one: string, other: string): boolean => lower(one) === lower(other);

interface Found {
  friend: Friend;
  cat?: string;
}

/**
 * The friend meant, by the name of his home or of one of his cats, as in `年糕` or `山上的猫咖/年糕`. A letter cannot be
 * taken back, so a name that more than one home answers to is nobody's until the owner says whose.
 */
export function findFriend(friends: Friend[], query: string): Found {
  const byId = friends.find(({ deviceId }) => deviceId === query.trim());
  if (byId) return { friend: byId };
  const found = friends.flatMap((friend): Found[] => {
    const cat = friend.cats.find(({ name }) => sameName(name, query) || sameName(`${friend.name}/${name}`, query))?.name;
    return cat ? [{ friend, cat }] : sameName(friend.name, query) ? [{ friend }] : [];
  });
  const [one, ...others] = found;
  if (!one) throw new Refusal(`没有叫「${query}」的好友，也没有哪位好友家有这只猫`);
  if (!others.length) return one;
  throw new Refusal(`「${query}」可能是 ${found.length} 家，什么都没做：${found.map((each) => called(each, friends)).join('；')}。问铲屎官是哪一家，把这几家做成选项让他点`);
}

/** Which home that is, and what to put in to mean it and no other. */
function called({ friend, cat }: Found, friends: Friend[]): string {
  const twins = friends.filter(({ name }) => sameName(name, friend.name)).length > 1;
  const whose = `${friend.name}${twins ? `（${new Date(friend.addedAt).toLocaleString('zh-CN')} 加的）` : ''}${cat ? `的${cat}` : ''}`;
  if (cat && !twins) return `${whose}，friend 填「${friend.name}/${cat}」`;
  return `${whose}，friend 填「${friend.deviceId}」${cat ? `、toCat 填「${cat}」` : ''}`;
}
