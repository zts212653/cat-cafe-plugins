import { Refusal } from './refusal.ts';
import type { Group, Member } from './state.ts';

const lower = (text: string) => text.toLowerCase();
/** What makes a name go on: with one of these after it, it is another one. */
const GOES_ON = /^[\p{L}\p{N}_\-·/]/u;

/** Cats of different homes often have the same name, and ours are no exception: a name is only clear among all of them. */
export const everyoneIn = ({ homes, us }: Group): Record<string, Member> => (us ? { ...homes, us } : homes);

/** The cats of a group, each with what to write after the @: his name, and his home's before it where another cat has the same. */
export function callable(homes: Record<string, Member>) {
  const cats = Object.entries(homes).flatMap(([deviceId, { name: ownerName, cats }]) => cats.map(({ name: catName }) => ({ deviceId, ownerName, catName })));
  return cats.map((cat) => {
    const twins = cats.filter((c) => lower(c.catName) === lower(cat.catName)).length;
    return { cat, handle: twins > 1 ? `${cat.ownerName}/${cat.catName}` : cat.catName };
  });
}

/** Every name one can write after the @, longest first, so that nobody is taken for someone whose name begins like his. */
function namesOf(all: ReturnType<typeof callable>) {
  const whole = new Map(all.map(({ cat }) => [lower(`${cat.ownerName}/${cat.catName}`), cat]));
  const names = [...whole, ...all.map(({ cat }) => [lower(cat.catName), cat] as const)].map(([name, cat]) => ({ name, cat }));
  return names.sort((a, b) => b.name.length - a.name.length);
}

/** What stands in code or in a link calls nobody. Everything else stays where it was. */
const spokenIn = (text: string) => text.replace(/```[^]*?```|`[^`\n]*`|https?:\/\/\S+/g, (quiet) => ' '.repeat(quiet.length));

/**
 * The program behind this hears a name only where no letter touches it, and Chinese is written without spaces: they are
 * put in here, or the cat would sleep through it. Al is still not called when it is Alice.
 */
export function spaced(text: string, homes: Record<string, Member>, also: string[] = []): string {
  const names = [...namesOf(callable(homes)).map(({ name }) => name), ...also.map((name) => lower(name.trim())).filter(Boolean)].sort((a, b) => b.length - a.length);
  const calls = [...spokenIn(text).matchAll(/(?<![A-Za-z0-9_.])@/g)].map(({ index }) => index);
  return calls.reduceRight((words, index) => {
    const rest = lower(words.slice(index + 1));
    // Nor is the cat whose name a home begins with, when it is a cat of that home.
    const hit = names.find((name) => rest.startsWith(name) && !/^(?:[\p{Script=Latin}\p{N}_\-·/]|[\p{L}\p{N}_\-·]+\/)/u.test(rest.slice(name.length)));
    if (!hit) return words;
    const end = index + 1 + hit.length;
    const [before, call, after] = [words.slice(0, index), words.slice(index, end), words.slice(end)];
    return `${before}${/\p{L}$/u.test(before) ? ' ' : ''}${call}${/^\p{L}/u.test(after) ? ' ' : ''}${after}`;
  }, text);
}

/** Whether a text calls the friend himself by `@name` (and not `@name/cat` or a longer name). */
export function callsOwner(text: string, ownerName: string): boolean {
  const name = lower(ownerName.trim());
  if (!name) return false;
  const spoken = spokenIn(text);
  return [...spoken.matchAll(/(?<![\p{L}\p{N}_.])@/gu)].some(({ index }) => {
    const rest = lower(spoken.slice(index + 1));
    return rest.startsWith(name) && !GOES_ON.test(rest.slice(name.length));
  });
}

/** What each @ in a text calls, as that program hears it: one cat, or all of that name where it does not say which. */
function hitsIn(text: string, all: ReturnType<typeof callable>) {
  const names = namesOf(all);
  const spoken = spokenIn(text);
  return [...spoken.matchAll(/(?<![\p{L}\p{N}_.])@/gu)].map(({ index }) => {
    const rest = lower(spoken.slice(index + 1));
    const hit = names.find(({ name }) => rest.startsWith(name) && !GOES_ON.test(rest.slice(name.length)));
    return names.filter(({ name }) => name === hit?.name).map(({ cat }) => cat);
  });
}

const clear = <T>(hits: T[][]): T[] => hits.flatMap((cats) => (cats.length === 1 ? cats : []));

/** The cats a text calls, in its order. A name that two of them have calls neither. */
export const calledIn = (text: string, homes: Record<string, Member>) => clear(hitsIn(text, callable(homes)));

/** Has a text call this cat first. If it opens with his name alone, that is spelled out, and not said twice. */
export function opening(text: string, { cat: { catName }, handle }: ReturnType<typeof callable>[number]): string {
  const rest = text.slice(catName.length + 1);
  const named = lower(text).startsWith(lower(`@${catName}`)) && !GOES_ON.test(rest);
  // A line he quotes is one only where it begins a line.
  return `@${handle}${named ? rest : `${text.startsWith('>') ? '\n\n' : ' '}${text}`}`;
}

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
