import { readFileSync } from 'node:fs';
import type { Friend, Group, RemoteCat } from './state.ts';

/** Drawn for this plugin, so that nobody starts out as a grey circle. Friends' own pictures come with their letters. */
const DRAWN = ['orange', 'tuxedo', 'calico', 'black', 'white', 'british', 'lihua', 'tortie', 'cream', 'golden', 'abyssinian', 'bengal'];
const loaded = new Map<string, string>();
const nameAt = (index: number): string => DRAWN[index % DRAWN.length] ?? 'orange';
const drawn = (index: number): string => pictureOf(nameAt(index));
export function pictureOf(name: string): string {
  const face = loaded.get(name) ?? `data:image/webp;base64,${readFileSync(new URL(`../assets/faces/${name}.webp`, import.meta.url), 'base64')}`;
  loaded.set(name, face);
  return face;
}

/** Two of them, for a conversation with several homes. */
export const groupFace = (): string => pictureOf('group');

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
export const facesOf = (homes: { deviceId: string }[]): Map<string, string> => new Map([...drawnFor(homes.map((h) => h.deviceId))].map(([id, cat]) => [id, pictureOf(cat)]));

/** The same by the names of the drawn cats. */
export function drawnFor(homes: string[]): Map<string, string> {
  const taken = new Set<number>();
  return new Map(
    homes.map((deviceId) => {
      let index = hash(deviceId) % DRAWN.length;
      for (let i = 0; i < DRAWN.length && taken.has(index); i++) index = (index + 1) % DRAWN.length;
      taken.add(index);
      return [deviceId, nameAt(index)];
    }),
  );
}

/** So many of the cats a home lists come with a picture, and so many of those it does not. */
export const PICTURED = 8;
/** By which the pictures of those who speak in a group are told apart: two homes can have a cat of the same name. */
export const faceKey = (deviceId: string, name: string): string => `${deviceId}/${name}`;

/** Whoever may speak in a group. A friend and his cats look there as they do everywhere else. */
export function facesIn(group: Group, friends: Friend[], known: Map<string, string>, owner: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(group.homes).flatMap(([deviceId, { cats, others = [] }]) => {
      const friend = friends.find((f) => f.deviceId === deviceId);
      const face = (name: string) => friend?.faces?.[name] ?? (name === defaultCat(friend?.cats ?? []) ? known.get(deviceId) : undefined) ?? drawn(hash(deviceId + name));
      const names = [...cats.slice(0, PICTURED).map((c) => c.name), ...others];
      return [...names.map((name) => [faceKey(deviceId, name), face(name)]), ...(friend?.avatar ? [[faceKey(deviceId, owner), friend.avatar]] : [])];
    }),
  );
}

/**
 * The cats of a friend's home, those of them who have written without being listed, and whoever keeps it. `face` is that
 * of the one it is known by. Two of them look the same only where there are more than drawings.
 */
export function othersOf(friend: Friend, writers: string[], owner: string, face: string): Record<string, string> {
  const listed = friend.cats.slice(0, PICTURED).map((c) => c.name);
  const cats = [...listed, ...[...new Set(writers)].filter((name) => name && !listed.includes(name)).slice(-8)];
  const taken = new Set([face]);
  const own = (name: string) => {
    const from = hash(friend.deviceId + name);
    const free = DRAWN.map((_, i) => drawn(from + i)).find((picture) => !taken.has(picture)) ?? drawn(from);
    taken.add(free);
    return free;
  };
  const known = defaultCat(friend.cats);
  return Object.fromEntries([
    ...cats.map((name) => [name, friend.faces?.[name] ?? (name === known ? face : own(name))]),
    ...(friend.avatar ? [[owner, friend.avatar]] : []),
  ]);
}
