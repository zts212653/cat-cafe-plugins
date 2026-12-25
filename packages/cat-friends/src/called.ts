import { Refusal } from './refusal.ts';
import type { Member } from './state.ts';

const lower = (text: string) => text.toLowerCase();

/** The cats of a group, each with what to write after the @: his name, and his home's before it where another cat has the same. */
export function callable(homes: Record<string, Member>) {
  const cats = Object.entries(homes).flatMap(([deviceId, { name: ownerName, cats }]) => cats.map(({ id: catId, name: catName }) => ({ deviceId, ownerName, catId, catName })));
  return cats.map((cat) => {
    const twins = cats.filter((c) => lower(c.catName) === lower(cat.catName)).length;
    return { cat, handle: twins > 1 ? `${cat.ownerName}/${cat.catName}` : cat.catName };
  });
}

/**
 * Whoever is named with an @ is called by his own home, if it lets him. A name that two of them have calls neither, so
 * those words stay here until it is clear who is meant.
 */
export function mentionsIn(text: string, homes: Record<string, Member>) {
  const all = callable(homes);
  const whole = new Map(all.map(({ cat }) => [lower(`${cat.ownerName}/${cat.catName}`), cat]));
  const names = [...whole, ...all.map(({ cat }) => [lower(cat.catName), cat] as const)].map(([name, cat]) => ({ name, cat }));
  names.sort((a, b) => b.name.length - a.name.length);
  // What stands in code or in a link calls nobody.
  const spoken = text.replace(/```[^]*?```|`[^`\n]*`|https?:\/\/\S+/g, ' ');
  // Not in an address like a@b.c, and not Al when it is Alice who is called.
  const hits = [...spoken.matchAll(/(?<![\w.])@/g)].map(({ index }) => {
    const rest = lower(spoken.slice(index + 1));
    const hit = names.find(({ name }) => rest.startsWith(name) && !/^\w\w/.test(rest.slice(name.length - 1)));
    return names.filter(({ name }) => name === hit?.name).map(({ cat }) => cat);
  });
  const called = new Set(hits.flatMap((cats) => (cats.length === 1 ? cats : [])));
  const unclear = hits.find((cats) => cats.length > 1 && !cats.some((cat) => called.has(cat)));
  if (unclear) {
    const handles = all.filter(({ cat }) => unclear.includes(cat)).map(({ handle }) => `@${handle}`);
    throw new Refusal(`群里有 ${unclear.length} 只${unclear[0]?.catName}，写清是哪家的：${handles.join('、')}`);
  }
  return [...called];
}
