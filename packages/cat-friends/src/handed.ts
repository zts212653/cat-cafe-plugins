import { digest, newId } from './ids.ts';
import { Refusal } from './refusal.ts';

/** A file to send, and what it is called where it arrives. */
export interface Enclosure {
  path: string;
  name: string;
}

/** What the Host hands in when the owner shares something: it has put the files where we find them, and gave this a `key`. */
export interface HandedIn {
  files?: (string | Enclosure)[];
  /** If the Host never heard how it went, it hands in the same once more, and it must not leave twice. */
  key?: string;
}

export function readHandedIn({ files, key }: Record<string, unknown>): HandedIn {
  const all = Array.isArray(files) ? (files as Partial<Enclosure>[]) : [];
  return { files: all.map((file) => ({ path: String(file?.path ?? ''), name: String(file?.name ?? '') })), ...(typeof key === 'string' && key ? { key } : {}) };
}

/** The same every time for the same `key`, also after a restart. */
export const idFor = (prefix: string, to: string, key?: string): string => (key ? prefix + digest(`${to}\n${key}`).slice(0, 24) : newId(prefix));

/** Nobody knows whether it left, so it must not be sent again. */
export class Unsure extends Refusal {}

/** What is handed in twice at once is done once, and both hear how it went. */
export class Once<T> {
  readonly #now = new Map<string, Promise<T>>();

  do(id: string, work: () => Promise<T>): Promise<T> {
    const now = this.#now.get(id) ?? work().finally(() => this.#now.delete(id));
    this.#now.set(id, now);
    return now;
  }
}

/** So long he watches a button. A large file takes longer, and goes on without him. */
export const patience = { ms: 20_000 };

/** Null if it takes too long. `later` is told if it then goes wrong, as nobody waits for it any more. */
export async function soon<T>(work: Promise<T>, later: (error: unknown) => unknown): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const enough = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, patience.ms, null);
  });
  const first = await Promise.race([work, enough]).finally(() => clearTimeout(timer));
  if (first === null) void work.catch(later);
  return first;
}
