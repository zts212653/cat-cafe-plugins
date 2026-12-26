import { Refusal } from './refusal.ts';
import type { Member } from './state.ts';

const lower = (text: string) => text.toLowerCase();

/** The cats of a group, each with what to write after the @: his name, and his home's before it where another cat has the same. */
export function callable(homes: Record<string, Member>) {
  const cats = Object.entries(homes).flatMap(([deviceId, { name: ownerName, cats }]) => cats.map(({ name: catName }) => ({ deviceId, ownerName, catName })));
  return cats.map((cat) => {
    const twins = cats.filter((c) => lower(c.catName) === lower(cat.catName)).length;
    return { cat, handle: twins > 1 ? `${cat.ownerName}/${cat.catName}` : cat.catName };
  });
}

/** What each @ in a text calls: one cat, or all of that name where it does not say which. */
function hitsIn(text: string, all: ReturnType<typeof callable>) {
  const whole = new Map(all.map(({ cat }) => [lower(`${cat.ownerName}/${cat.catName}`), cat]));
  const names = [...whole, ...all.map(({ cat }) => [lower(cat.catName), cat] as const)].map(([name, cat]) => ({ name, cat }));
  names.sort((a, b) => b.name.length - a.name.length);
  // What stands in code or in a link calls nobody.
  const spoken = text.replace(/```[^]*?```|`[^`\n]*`|https?:\/\/\S+/g, ' ');
  // Not in an address like a@b.c, and not Al when it is Alice who is called.
  return [...spoken.matchAll(/(?<![\w.])@/g)].map(({ index }) => {
    const rest = lower(spoken.slice(index + 1));
    const hit = names.find(({ name }) => rest.startsWith(name) && !/^\w\w/.test(rest.slice(name.length - 1)));
    return names.filter(({ name }) => name === hit?.name).map(({ cat }) => cat);
  });
}

const clear = <T>(hits: T[][]): T[] => hits.flatMap((cats) => (cats.length === 1 ? cats : []));

/** The cats a text calls, in its order. A name that two of them have calls neither. */
export const calledIn = (text: string, homes: Record<string, Member>) => clear(hitsIn(text, callable(homes)));

/** Words that call such a name stay here until it is clear who is meant. */
export function requireClear(text: string, homes: Record<string, Member>): void {
  const all = callable(homes);
  const hits = hitsIn(text, all);
  const called = new Set(clear(hits));
  const unclear = hits.find((cats) => cats.length > 1 && !cats.some((cat) => called.has(cat)));
  if (!unclear) return;
  const handles = all.filter(({ cat }) => unclear.includes(cat)).map(({ handle }) => `@${handle}`);
  throw new Refusal(`群里有 ${unclear.length} 只${unclear[0]?.catName}，写清是哪家的：${handles.join('、')}`);
}
