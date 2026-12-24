import { readFileSync } from 'node:fs';
import type { Friend, RemoteCat } from './state.ts';

/** Drawn for this plugin, so that nobody starts out as a grey circle. Friends' own pictures come with their letters. */
const DRAWN = ['orange', 'tuxedo', 'calico', 'black', 'white', 'british', 'lihua', 'tortie', 'cream', 'golden', 'abyssinian', 'bengal'];
const loaded = new Map<string, string>();
function drawn(index: number): string {
  const name = DRAWN[index % DRAWN.length] ?? 'orange';
  const face = loaded.get(name) ?? `data:image/webp;base64,${readFileSync(new URL(`../assets/faces/${name}.webp`, import.meta.url), 'base64')}`;
  loaded.set(name, face);
  return face;
}

const hash = (text: string) => [...text].reduce((sum, c) => (sum * 31 + (c.codePointAt(0) ?? 0)) >>> 0, 7);

/** An owner's picture as clowder-ai-air sends it. Other values name pictures only that program has. */
const MAX_AVATAR = 48 * 1024;
export const readAvatar = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= MAX_AVATAR && /^data:image\/(webp|png|jpeg);base64,[\w+/]+=*$/.test(value) ? value : undefined;

export const defaultCat = (cats: RemoteCat[]): string => (cats.find((c) => c.isDefault) ?? cats[0])?.name ?? '';

/**
 * The cat each home is known by gets a face no other home has, as long as there are enough. The first to come chooses
 * first, so nobody's face changes when someone new arrives.
 */
export function facesOf(homes: { deviceId: string; cats: RemoteCat[] }[]): Map<string, string> {
  const taken = new Set<number>();
  return new Map(
    homes.map(({ deviceId }) => {
      let index = hash(deviceId) % DRAWN.length;
      for (let i = 0; i < DRAWN.length && taken.has(index); i++) index = (index + 1) % DRAWN.length;
      taken.add(index);
      return [deviceId, drawn(index)];
    }),
  );
}

/** The others in a friend's home who have written, and whoever keeps it. */
export function othersOf(friend: Friend, writers: string[], owner: string): Record<string, string> {
  const known = defaultCat(friend.cats);
  const cats = [...new Set(writers)].filter((name) => name && name !== known).slice(-8);
  return Object.fromEntries([
    ...cats.map((name) => [name, friend.faces?.[name] ?? drawn(hash(friend.deviceId + name))]),
    ...(friend.avatar ? [[owner, friend.avatar]] : []),
  ]);
}
