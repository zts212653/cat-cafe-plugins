import type { AirFile } from './air/shapes.ts';
import type { Home } from './home.ts';
import type { CatFriendsHost, Element } from './host.ts';
import { hangUp, isPicture, looksLikePicture } from './pictures.ts';
import { fileName, type Kept } from './shelf.ts';

const MAX_ELEMENT_BYTES = 64 * 1024;
const NO_WORDS = '（没写字，只有文件）';

/** The Host takes 64 KiB per element and shows one under the other, so a long text is best parted where a line ends. */
export function elementsOf(called: string, text: string) {
  // The pictures of a message are called picture-1 and so on, and an ID from outside may look like that.
  const id = called.startsWith('picture-') ? `words-${called}` : called;
  const elements = [];
  for (let rest = text; rest; ) {
    let end = rest.length;
    while (Buffer.byteLength(JSON.stringify({ text: rest.slice(0, end) })) > MAX_ELEMENT_BYTES) end = Math.floor(end * 0.9);
    const line = end < rest.length ? rest.lastIndexOf('\n', end) : -1;
    if (line > 0) end = line;
    else if (end < rest.length && (rest.codePointAt(end - 1) ?? 0) > 0xffff) end--;
    elements.push({ elementId: elements.length ? `${id}.${elements.length}` : id, kind: 'text' as const, payload: { text: rest.slice(0, end) } });
    rest = rest.slice(line > 0 ? end + 1 : end);
  }
  return elements;
}

/** What came with something said to us: pictures, which the Host shows, and all other files. */
export interface Enclosed {
  pictures: AirFile[];
  others: AirFile[];
}

export function readEnclosed(files: AirFile[] = []): Enclosed {
  const named = files.map((file) => ({ ...file, name: fileName(file.name) }));
  const shown = (file: AirFile) => Boolean(file.path || file.url) && isPicture(file.name);
  return { pictures: named.filter(shown), others: named.filter((file) => !shown(file)) };
}

/** Our own copies: the relay throws those of a room away after a week. Tells the names of what we could not get. */
async function takeIn({ shelf, air, host }: Home, id: string, files: AirFile[]): Promise<string[]> {
  const lost: string[] = [];
  for (const [index, { name, path, url = '' }] of files.entries()) {
    try {
      await shelf.put(id, index, name, path ?? (await air.file(url)));
    } catch (error) {
      host.log('warn', 'cat friends: a file that came in could not be kept', { error: String(error) });
      lost.push(name);
    }
  }
  return lost;
}

/** The card of a file: he opens it with a click, like one from his own cats. */
const card = ({ at, name, size }: Kept, index: number): Element => ({
  // All that a cat sees of a card later on is what it is called.
  elementId: `附件 ${index + 1} ${name}`,
  kind: 'rich_block',
  payload: { id: `file-${index + 1}`, kind: 'file', v: 1, url: `/api/plugins/official.cat-friends/page/file?at=${at}`, fileName: name, fileSize: size },
});

type Parts = Pick<Parameters<CatFriendsHost['messaging']['send']>[0], 'payload' | 'sourceEventId' | 'contentBlocks'>;

/** Without `contentBlocks` the Host would write, under the words, that there is something it cannot put in words. */
async function laidOut(home: Home, id: string, text: string, pictures: AirFile[], files: Kept[]): Promise<Parts> {
  const shown = text || (pictures.length ? '' : NO_WORDS);
  return {
    payload: { provenance: { epistemicStatus: 'observation' }, elements: [...elementsOf(id, text), ...(await hangUp(home, id, pictures)), ...files.map(card)] },
    ...(pictures.length ? { sourceEventId: id } : {}),
    ...((pictures.length || files.length) && shown ? { contentBlocks: [{ type: 'text', text: shown }] } : {}),
  };
}

/** Something said to us, with whatever came with it. */
export async function asItCame(home: Home, id: string, text: string, { pictures, others }: Enclosed): Promise<Parts> {
  const lost = await takeIn(home, id, others);
  const words = [text, lost.length ? `（还寄来 ${lost.length} 个文件，没取下来：${lost.join('、')}）` : ''].filter(Boolean).join('\n\n');
  return await laidOut(home, id, words, pictures, await home.shelf.of(id));
}

/** A letter of ours, with what goes along. */
export async function asWeWrote(home: Home, id: string, text: string): Promise<Parts> {
  const all = await home.shelf.of(id);
  const seen = await Promise.all(all.map(looksLikePicture));
  return await laidOut(home, id, text, all.filter((_, i) => seen[i]), all.filter((_, i) => !seen[i]));
}
