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

/** The friend meant, by the name of his home or of one of his cats, as in `年糕` or `山上的猫咖/年糕`. */
export function findFriend(friends: Friend[], query: string): { friend: Friend; cat?: string } {
  const matches = friends.filter((f) => f.deviceId === query.trim() || f.name === query.trim());
  if (matches.length === 1 && matches[0]) return { friend: matches[0] };
  if (!matches.length) {
    const named = friends.flatMap((friend) => friend.cats.filter(({ name }) => [name, `${friend.name}/${name}`].some((one) => lower(one) === lower(query))).map(({ name }) => ({ friend, cat: name })));
    if (named.length === 1 && named[0]) return named[0];
    if (!named.length) throw new Refusal(`没有叫「${query}」的好友，也没有哪位好友家有这只猫`);
    const homes = named.map(({ friend }) => friend.name).join('、');
    throw new Refusal(`有 ${named.length} 家好友都有「${query}」：${homes}。信没有写。问铲屎官是哪一家，把这几家做成选项让他点，再用家名填 friend、用猫名填 toCat`);
  }
  const ids = matches.map((f) => `${f.deviceId}（${new Date(f.addedAt).toLocaleString('zh-CN')} 加的）`);
  throw new Refusal(`有 ${matches.length} 位好友都叫「${query}」，friend 改填设备编号：${ids.join('；')}`);
}
