import { constants, copyFile, mkdir, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, sep } from 'node:path';
import type { Enclosure } from './handed.ts';
import { digest } from './ids.ts';
import { clean, cut } from './names.ts';
import { Refusal } from './refusal.ts';

/** What that program takes with one letter. */
const MOST = 8;
const MB = 2 ** 20;
const EACH_MB = 20;
const ALL_MB = 60;
export const TAKES = { count: MOST, each: EACH_MB * MB, total: ALL_MB * MB };
/** Settings, accounts, keys, and what cats said and thought while they worked: on a Mac and on Linux all of it lies in directories like these. */
const HIDDEN = /\/\.|^(?:\/System\/Volumes\/Data)?\/Users\/[^/]+\/Library\//;
const PLACE = /^[0-9a-f]{32}\/[1-9]\d*$/;

/** A file of a letter, in our own copy. */
export interface Kept {
  /** By which its page finds it. */
  at: string;
  name: string;
  path: string;
  size: number;
}

/** A name from anywhere, as one a file can have here. It goes on saying what kind of file it is, however long it was. */
export function fileName(raw: string): string {
  const name = clean(raw.replace(/[/\\:]/g, '_'), 1_000).replace(/^\.+/, '') || '没有名字';
  const [kind = ''] = /\.[^.\s]{1,10}$/.exec(name) ?? [];
  return name.length > 80 ? cut(name, 80 - kind.length) + kind : name;
}

/**
 * The files that came with letters or went out with them. Each lies in a directory of its own under the name it has, so
 * the owner can open it, a cat can read it, and what leaves is what was there when the letter was written.
 */
export class Shelf {
  readonly directory: string;
  readonly #ours: string;

  constructor(dataPath: string) {
    this.#ours = dataPath;
    this.directory = join(dataPath, 'files');
  }

  /** What is to be enclosed, or why it may not. What a friend sent may go on to another, wherever this home lies. */
  async allowed(wanted: (string | Enclosure)[] = []): Promise<Enclosure[]> {
    if (wanted.length > MOST) throw new Refusal(`一封信最多带 ${MOST} 个文件`);
    const [ours = '', shelf = ''] = await Promise.all([this.#ours, this.directory].map((d) => realpath(d).catch(() => d)));
    const isPrivate = (path: string) => (path.startsWith(ours + sep) ? !path.startsWith(shelf + sep) : HIDDEN.test(path));
    let all = 0;
    const real = await Promise.all(
      wanted.map(async (one) => {
        const { path, name: called } = typeof one === 'string' ? { path: one, name: '' } : one;
        const name = called || basename(path);
        if (!isAbsolute(path)) throw new Refusal(`「${name}」要写完整路径`);
        const itself = await realpath(path).catch(() => '');
        const about = itself && (await stat(itself).catch(() => null));
        if (!about || !about.isFile()) throw new Refusal(`没有这个文件：${called || path}`);
        if (isPrivate(itself)) throw new Refusal(`「${name}」在隐藏目录里，那里放的多半是配置、账号和会话记录，插件不寄`);
        if (!about.size) throw new Refusal(`「${name}」是空的`);
        if (about.size > EACH_MB * MB) throw new Refusal(`「${name}」超过 ${EACH_MB} MB，寄不了`);
        all += about.size;
        return { path: itself, name: called || basename(itself) };
      }),
    );
    if (all > ALL_MB * MB) throw new Refusal(`这些文件加起来超过 ${ALL_MB} MB，分几封寄`);
    return real;
  }

  /** `from` is where it lies, or what is in it. */
  async put(letterId: string, index: number, name: string, from: string | Uint8Array): Promise<void> {
    const place = join(this.#of(letterId), String(index + 1));
    await mkdir(place, { recursive: true, mode: 0o700 });
    const path = join(place, fileName(name));
    await (typeof from === 'string' ? copyFile(from, path, constants.COPYFILE_FICLONE) : writeFile(path, from));
  }

  /** Copies them all, or none. */
  async enclose(letterId: string, files: Enclosure[]): Promise<void> {
    try {
      for (const [index, { path, name }] of files.entries()) await this.put(letterId, index, name, path);
    } catch (error) {
      await this.clear(letterId);
      throw error;
    }
  }

  /** In the order they were enclosed. */
  async of(letterId: string): Promise<Kept[]> {
    const place = this.#of(letterId);
    const numbers = (await readdir(place).catch(() => [])).sort((a, b) => Number(a) - Number(b));
    return (await Promise.all(numbers.map((n) => this.find(`${basename(place)}/${n}`)))).filter((kept) => kept !== null);
  }

  async find(at: string): Promise<Kept | null> {
    if (!PLACE.test(at)) return null;
    const place = join(this.directory, at);
    const [name] = await readdir(place).catch(() => []);
    if (!name) return null;
    const path = join(place, name);
    return { at, name, path, size: (await stat(path)).size };
  }

  /** Where a cat finds them, below the line that tells of the letter. */
  async places(letterId: string): Promise<string> {
    return (await this.of(letterId)).map(({ name, path }) => `\n  - ${name}：${path}`).join('');
  }

  async clear(letterId: string): Promise<void> {
    await rm(this.#of(letterId), { recursive: true, force: true });
  }

  #of(letterId: string): string {
    return join(this.directory, digest(letterId).slice(0, 32));
  }
}
