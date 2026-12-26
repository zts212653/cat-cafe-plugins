import { constants } from 'node:fs';
import { cp, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Before a newer version takes over a home, that home is copied, under the version it still belongs to. So a copy of
 * the version we run means that the change to another was never finished, and that what lies in its place is not ours to use.
 */
const copyOf = (air: string, version: string) => join(air, `home-${version}`);

export async function keepCopy(air: string, version: string): Promise<void> {
  const half = join(air, 'half-home');
  await rm(half, { recursive: true, force: true });
  await cp(join(air, 'home'), half, { recursive: true, mode: constants.COPYFILE_FICLONE });
  await rename(half, copyOf(air, version));
}

/** Undoes a change to another version, if one was begun. */
export async function putBack(air: string, version: string): Promise<void> {
  const copy = copyOf(air, version);
  if (!(await stat(copy).catch(() => null))) return;
  await rm(join(air, 'home'), { recursive: true, force: true });
  await rename(copy, join(air, 'home'));
}

/** Of the older versions only the last one stays, with the copy of the home that it left. */
export async function tidy(air: string, [now, before]: [string, string]): Promise<void> {
  for (const name of await readdir(air)) if (name.startsWith('home-') && name !== `home-${before}`) await rm(join(air, name), { recursive: true, force: true });
  for (const name of await readdir(join(air, 'programs'))) if (name !== now && name !== before) await rm(join(air, 'programs', name), { recursive: true, force: true });
}
