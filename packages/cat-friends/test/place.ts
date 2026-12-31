import { rmSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Below the owner's home, like the real thing: on a Mac the walls treat that differently from the temporary directory. */
const PLACE = join(import.meta.dirname, '../node_modules/.cache/cat-friends');

/** Every test runs the program that people run. It is fetched once for all of them. */
export const PROGRAMS = join(PLACE, 'programs');

const places: string[] = [];
process.once('exit', () => places.forEach((place) => rmSync(place, { recursive: true, force: true })));

/** A directory that is gone once the tests of this file are over. */
export async function newPlace(): Promise<string> {
  await mkdir(PLACE, { recursive: true });
  const place = await mkdtemp(join(PLACE, 'home-'));
  places.push(place);
  return place;
}

/** Where somebody of our home works, with files in it. */
export async function desk(t: { after(fn: () => unknown): void }, files: Record<string, Buffer>) {
  const place = await mkdtemp(join(tmpdir(), 'cat-friends-desk-'));
  t.after(() => rm(place, { recursive: true, force: true }));
  const paths = Object.keys(files).map((name) => join(place, name));
  await Promise.all(Object.values(files).map((bytes, i) => writeFile(paths[i] ?? '', bytes)));
  return { place, paths };
}
