import { readFile } from 'node:fs/promises';
import type { AirFile } from './air/shapes.ts';
import { existingConversation } from './conversation.ts';
import { defaultCat } from './faces.ts';
import type { Home } from './home.ts';
import type { Caller, Element } from './host.ts';
import { digest } from './ids.ts';
import { clean, findFriend } from './names.ts';
import { Refusal } from './refusal.ts';

const PIECE_BYTES = 512 * 1024;
const IS_PICTURE = /\.(png|jpe?g|webp|gif)$/i;
/** What a picture starts with, whatever its name says. */
const PICTURE_HEAD = /^(\x89PNG|\xff\xd8\xff|GIF8|RIFF[^]{4}WEBP)/;

/** What came with a letter: pictures we can fetch, and the names of all the rest. */
export interface Enclosed {
  pictures: AirFile[];
  others: string[];
}

export function readEnclosed(files: AirFile[] = []): Enclosed {
  const named = files.map(({ name, path, url }) => ({ name: clean(name, 80) || '没有名字', ...(path ? { path } : {}), ...(url ? { url } : {}) }));
  const isPicture = (file: AirFile) => Boolean(file.path || file.url) && IS_PICTURE.test(file.name);
  return { pictures: named.filter(isPicture), others: named.filter((file) => !isPicture(file)).map((file) => file.name) };
}

/** What we have no way to is at least named. */
export const withOthers = (text: string, others: string[]): string =>
  [text, others.length ? `（还寄来 ${others.length} 个文件，这边打不开：${others.join('、')}）` : ''].filter(Boolean).join('\n\n');

/** Leaves each picture for the Host to fetch, which keeps its own copy and shows it with the letter. */
export async function hangUp(home: Home, receipt: string, pictures: AirFile[]): Promise<Element[]> {
  const elements: Element[] = [];
  for (const [index, file] of pictures.entries()) {
    const reference = `pmr_cat-friends_${digest(`${receipt}\0${index}`)}`;
    await home.state.keepPicture(reference, file);
    elements.push({ elementId: `picture-${index + 1}`, kind: 'media_ref', payload: { type: 'image', reference, sourceId: 'pictures', fileName: file.name } });
  }
  return elements;
}

/** The Host comes for a picture that `hangUp` promised it. */
export async function* fetchPicture(home: Home, reference: string): AsyncGenerator<Uint8Array> {
  const file = await home.state.picture(reference);
  if (!file) throw new Error('no such picture');
  const bytes = file.path ? await readFile(file.path) : await home.running().air.file(file.url ?? '');
  if (!PICTURE_HEAD.test(bytes.subarray(0, 12).toString('latin1'))) throw new Error('not a picture');
  for (let at = 0; at < bytes.length; at += PIECE_BYTES) yield bytes.subarray(at, at + PIECE_BYTES);
}

const OURS_TO_KEEP = /^(hmr:hmr_|\/uploads\/)/;

/** All pictures shown in a message: those said with it, and those a cat put into it. */
async function shownIn(home: Home, messageId: string): Promise<string[]> {
  const message = await home.host.messaging.get(messageId);
  const said = (message?.contentBlocks ?? []).filter(({ type }) => type === 'image');
  const put = (message?.extra?.rich?.blocks ?? []).flatMap(({ kind, items = [] }) => (kind === 'media_gallery' ? items : []));
  return [...said, ...put].flatMap(({ url }) => (url ? [url] : []));
}

/** Pictures the Host has with a message by now, and keeps. */
export const picturesOf = async (home: Home, messageId: string): Promise<string[]> => (await shownIn(home, messageId)).filter((url) => OURS_TO_KEEP.test(url));

/** One of their pictures becomes the face of one of their cats. */
export async function setFace(home: Home, input: { friend: string; cat?: string; message: string; picture?: number }, caller: Caller) {
  const { friends, received } = await home.state.read();
  const friend = findFriend(friends, input.friend);
  const known = defaultCat(friend.cats);
  const cat = input.cat?.trim() || known;
  const theirs = [...friend.cats.map((c) => c.name), ...received.filter((r) => r.deviceId === friend.deviceId).map((r) => r.fromCat)];
  if (cat !== known && !theirs.includes(cat)) throw new Refusal(`${friend.name}家没有叫「${cat}」的猫来过信`);
  const message = await home.host.messaging.get(input.message.trim());
  // One that our owner shows a cat is as good as one that came with a letter.
  if (!message || ![caller.threadId, await existingConversation(home, friend.deviceId)].includes(message.threadId)) throw new Refusal(`这里和${friend.name}的对话里都没有编号 ${input.message} 的消息`);
  const pictures = await shownIn(home, input.message.trim());
  const picture = pictures[(input.picture ?? 1) - 1];
  if (!picture) throw new Refusal(pictures.length ? `那条消息里只有 ${pictures.length} 张图` : '那条消息里没有图');
  if (!OURS_TO_KEEP.test(picture)) throw new Refusal('那张图只是个链接，没有存进猫咖。先用 cat_cafe_publish_image 发到这个对话里，再拿那条消息的编号来设');
  await caller.assertCurrent();
  await home.state.change((s) => s.friends.filter((f) => f.deviceId === friend.deviceId).forEach((f) => (f.faces = { ...f.faces, [cat]: picture })));
  return { result: 'set', friend: friend.name, cat, note: cat === known ? '侧栏、对话标题和信封上都换成这张了' : `${cat}来信时，信封上用这张` };
}
