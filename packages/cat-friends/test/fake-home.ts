import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { validateMessagingRowInput } from '@clowder-ai/plugin-contract';
import type { Envelope } from '../src/envelope.ts';
import type { Caller, CatFriendsHost, PageRequest } from '../src/host.ts';
import { programIn, VERSION } from '../src/air/release.ts';
import { readFriendId } from '../src/ids.ts';
import { createCatFriendsPlugin } from '../src/index.ts';
import type { Comment, Plaza } from '../src/plaza.ts';
import type { Conversation, Elsewhere } from '../src/view.ts';
import { newPlace, PROGRAMS } from './place.ts';
import { until } from './real-relay.ts';

type Letter = Parameters<CatFriendsHost['messaging']['send']>[0] & { messageId: string };
type Message = NonNullable<Awaited<ReturnType<CatFriendsHost['messaging']['get']>>>;
const OWNER = 'owner';
const MAX_VALUE_BYTES = 1024 * 1024;

type Refused = { result: 'refused'; reason: string };
type Told<A> = { [K in keyof A]: A[K] extends (...args: infer P) => Promise<infer R> ? (...args: P) => Promise<Exclude<R, Refused>> : never };

/** Like the Host, hides the message of anything a tool throws: a cat only learns what the tool returns. */
function asSeenByACat<A extends object>(actions: A): Told<A> {
  const wrap = (action: (...args: unknown[]) => Promise<unknown>) => async (...args: unknown[]) => {
    const answer = await action(...args).catch(() => {
      throw new Error('500 CONTRIBUTION_FAILED');
    });
    if ((answer as Partial<Refused>).result === 'refused') throw new Error((answer as Refused).reason);
    return answer;
  };
  return Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, wrap(action)])) as Told<A>;
}

/** How the Host hands a webhook's request to the action that the manifest names for it. */
const asWebhook = (request: Partial<PageRequest>) => ({ request: { query: {}, headers: {}, ...request } });

/** One home: a Host with conversations and an owner who can speak in them. */
export async function openHome(homeName: string, receptionCat: string, relayUrl: string, options: Record<string, string> = {}, before?: { state: object; key: string }) {
  const dataPath = await newPlace();
  await programIn(PROGRAMS, VERSION);
  await mkdir(join(dataPath, 'air'));
  await symlink(PROGRAMS, join(dataPath, 'air/programs'));
  if (before) await writeFile(join(dataPath, 'identity.key'), before.key);
  const stored = new Map<string, unknown>(before ? [['cat-friends.state.v1', before.state]] : []);
  /** Cats the Host cannot reach right now. */
  const away = new Set<string>();
  const threads = new Map<string, { title: string; createdBy: string }>(
    ['work', 'second'].map((id) => [id, { title: '干活的对话', createdBy: OWNER }]),
  );
  const messages = new Map<string, Message>();
  /** Letters from friends, as they lie in the conversations. */
  const letters: Letter[] = [];
  /** What the plugin itself lays in a friend's conversation for the owner to read. */
  const shown: Letter[] = [];
  /** And in one of his other conversations. */
  const elsewhere: Letter[] = [];
  /** Everything that started a cat's turn. */
  const rounds: (Letter & { wake: { catId: string; exact: true } })[] = [];
  /** Most tests are about what lies there until the next round. */
  const config: Record<string, string> = { homeName, receptionCat, relayUrl, roundMinutes: '60', ...options };
  /** Things that go wrong in a real Host at the worst moment. */
  const faults: { afterPlacing?: () => Promise<void>; beforeStoring?: (value: unknown) => void; afterOpening?: () => void; fetching?: () => Promise<void>; waking?: () => Promise<void> } = {};
  let count = 0;
  /** Once a send went through, the Host answers a repeat with the same message, and wakes nobody. After a failure it goes on where it was. */
  const placed = new Map<string, { messageId: string; settled: boolean }>();
  const entry = (key: string) => (stored.has(key) ? { revision: 1, value: structuredClone(stored.get(key)) } : undefined);
  const host: CatFriendsHost = {
    dataPath,
    config: { get: async (key) => config[key] },
    storage: {
      get: async (key) => entry(key),
      list: async () => Object.fromEntries([...stored.keys()].map((key) => [key, entry(key) ?? { revision: 1, value: null }])),
      set: async (key, value) => {
        faults.beforeStoring?.(value);
        if (Buffer.byteLength(JSON.stringify(value)) > MAX_VALUE_BYTES) throw new TypeError('plugin storage value exceeds 1048576 bytes');
        stored.set(key, structuredClone(value));
      },
      delete: async (key) => {
        faults.beforeStoring?.(undefined);
        return { deleted: stored.delete(key) };
      },
    },
    members: { get: async (id) => ({ displayName: '布偶猫', nickname: `${id}大名` }) },
    threads: {
      get: async (id) => {
        const thread = threads.get(id);
        return thread ? { id, ...thread } : null;
      },
      update: async (id, { title }) => {
        const thread = threads.get(id);
        if (thread) thread.title = title;
      },
      create: async ({ title, participants }) => {
        if (participants?.some((id) => away.has(id))) throw new TypeError('preferredCats contains an unknown or unavailable cat');
        const id = `thread-${threads.size}`;
        threads.set(id, { title, createdBy: OWNER });
        faults.afterOpening?.();
        return { id };
      },
    },
    messaging: {
      get: async (id) => messages.get(id) ?? null,
      send: async (input) => {
        if (input.wake) await faults.waking?.();
        if (input.wake && away.has(input.wake.catId)) throw new Error('explicit plugin recipient is unavailable');
        const { idempotencyKey, sourceEventId, payload } = input;
        const checked = validateMessagingRowInput('messaging.send', { address: { kind: 'thread_handle', handle: 'h' }, idempotencyKey, ...(sourceEventId ? { sourceEventId } : {}), payload });
        if (!checked.valid) throw new Error(`the Host does not take it: ${JSON.stringify(checked.errors)}`);
        const before = placed.get(input.idempotencyKey);
        if (before?.settled) return { messageId: before.messageId };
        const messageId = before?.messageId ?? `m${++count}`;
        placed.set(input.idempotencyKey, { messageId, settled: false });
        const { threadId, contentBlocks = [] } = input;
        const refs = input.payload.elements.flatMap((e) => (e.kind === 'media_ref' ? [e.payload.reference] : []));
        const cards = cardsIn(input);
        const publish = (images: { type: 'image'; url: string }[]) =>
          messages.set(messageId, { threadId, userId: OWNER, timestamp: Date.now(), from: { kind: 'plugin' }, contentBlocks: [...contentBlocks, ...images], ...(cards.length ? { extra: { rich: { blocks: cards } } } : {}) });
        if (!refs.length) publish([]);
        else if (!input.sourceEventId) throw new Error('media needs a source event');
        // Accepted at once, and in the conversation when every picture was fetched or could not be.
        else void Promise.all(refs.map(fetchPicture)).then((images) => publish(images.flat()));
        if (input.wake) rounds.push({ ...input, wake: input.wake, messageId });
        else if (!before) (input.sender.id !== 'cat-friends' ? letters : threadId.startsWith('thread-') ? shown : elsewhere).push({ ...input, messageId });
        await faults.afterPlacing?.();
        placed.set(input.idempotencyKey, { messageId, settled: true });
        return { messageId };
      },
    },
    log: () => {},
  };
  /** Pictures the Host has fetched, by the address it shows them under. */
  const pictures = new Map<string, Buffer>();
  const fetchPicture = async (reference: string) => {
    await faults.fetching?.();
    const pieces: Uint8Array[] = [];
    try {
      for await (const piece of running.streams.read(reference)) pieces.push(piece);
    } catch {
      return [];
    }
    const url = `hmr:hmr_${String(pictures.size).padStart(32, '0')}`;
    pictures.set(url, Buffer.concat(pieces));
    return [{ type: 'image' as const, url }];
  };
  const definition = createCatFriendsPlugin().create();
  const running = await definition.start(host);
  let clock = 0;
  /** The program behind it is up, or nobody told it to come up. */
  const ready = () =>
    until(async () => {
      const { problem } = await running.actions['catFriends.list']({});
      if (problem && /没能启动|没有回应/.test(problem)) throw new Error(problem);
      return !/正在启动/.test(problem ?? '');
    });
  await ready();
  const turn = (threadId: string, originTriggerMessageId: string, catId = receptionCat): Caller => ({
    userId: OWNER,
    threadId,
    catId,
    originTriggerMessageId,
    ownerAuthProvenance: 'strict',
    assertCurrent: async () => {},
  });
  const ourId = async () => (await running.actions['catFriends.list']({})).ourFriendId ?? '';
  const home = {
    host,
    letters,
    shown,
    elsewhere,
    rounds,
    config,
    threads,
    messages,
    pictures,
    faults,
    away,
    actions: asSeenByACat(running.actions),
    settings: definition.settings(host).actions,
    /** What the Host asks for to draw the conversations and the small windows, and what the owner presses there. */
    page: {
      html: async (page: 'friend' | 'add' | 'group' | 'plaza', language: string, id = '') =>
        (await running.actions[`catFriends.page.${page}`](asWebhook({ headers: { 'accept-language': language }, query: { id } }))).body as string,
      conversations: async (language = 'zh-CN') =>
        ((await running.actions['catFriends.page.conversations'](asWebhook({ headers: { 'accept-language': language } }))).body as { threads: Conversation[] }).threads,
      elsewhere: async (language = 'zh-CN') =>
        ((await running.actions['catFriends.page.conversations'](asWebhook({ headers: { 'accept-language': language } }))).body as { elsewhere: Elsewhere }).elsewhere,
      /** What he gets when he clicks a card: the bytes, or null if there is no such file. */
      file: async (url: string) => {
        const { pathname, searchParams } = new URL(url, 'http://host');
        if (pathname !== '/api/plugins/official.cat-friends/page/file') throw new Error(`no page at ${pathname}`);
        const { status, body } = await running.actions['catFriends.page.file'](asWebhook({ query: Object.fromEntries(searchParams) }));
        return status === 200 ? await buffer(body as Readable) : null;
      },
      press: async (act: string, id = '', value = '', more = {}) =>
        (await running.actions['catFriends.page.act'](asWebhook({ body: { ...more, act, id, [['write', 'say'].includes(act) ? 'text' : 'value']: value } }))).body as { ok: boolean; result?: { threadId?: string; result?: string; friends?: boolean } & Partial<Plaza> & { comments?: Comment[] }; reason?: string; why?: string },
    },
    stop: () => running.stop(),
    async refresh() {
      await running.configRefresh();
      await ready();
    },
    /** 猫咖号. */
    ourId,
    deviceId: async () => readFriendId(await ourId()) ?? '',
    /** The owner types something; the cat's turn starts from it. */
    says(threadId: string, later = 5, extra: Partial<Message> = {}) {
      const id = `m${++count}`;
      messages.set(id, { threadId, userId: OWNER, timestamp: Date.now() + later, from: { kind: 'user', userId: OWNER }, ...extra });
      return turn(threadId, id);
    },
    /** A turn started by a message from the plugin. */
    wokenBy: (letter: Letter) => turn(letter.threadId, letter.messageId, letter.wake?.catId),
    tick: (now: number) => running.tick(now),
    /** When the next round is due, as this home sees it. */
    now: () => Date.now() + clock + 60 * 60_000,
    /** An hour passes, and the Host's timer runs. */
    async hourPasses() {
      const before = rounds.length;
      clock += 60 * 60_000;
      await running.tick(Date.now() + clock);
      return rounds.slice(before);
    },
    /** The cat on duty has seen to all there is so far, and the test begins with what comes after. */
    async greeted() {
      await home.hourPasses();
      for (const past of [rounds, letters, shown, elsewhere]) past.length = 0;
    },
  };
  return home;
}
export type Home = Awaited<ReturnType<typeof openHome>>;

export const envelopeOf = (letter: Letter | undefined) => (letter?.meta as { letter?: Envelope } | undefined)?.letter;
/** What the Host shows under a letter now. */
export async function newsOf(home: Home, letter: Letter | undefined) {
  const { threadId, id } = { threadId: letter?.threadId, id: envelopeOf(letter)?.id ?? '' };
  return (await home.page.conversations()).find((c) => c.threadId === threadId)?.letters[id];
}
/** What it says about the letter, and what can be pressed. */
export const footOf = async (home: Home, letter: Letter | undefined) => {
  const news = await newsOf(home, letter);
  return [news?.at ? 'arrived' : news?.note, ...(news?.acts ?? []).map((a) => a.body.act)];
};
/** As the Host shows it: one element under the other. */
export const textOf = (letter: Letter | undefined) => letter?.payload.elements.flatMap((e) => (e.kind === 'text' ? [e.payload.text] : [])).join('\n') ?? '';
/** Cards of files, as the Host draws them under the words. */
export const cardsIn = (letter: Pick<Letter, 'payload'> | undefined) => letter?.payload.elements.flatMap((e) => (e.kind === 'rich_block' ? [e.payload] : [])) ?? [];
/** What he reads: the Host shows `contentBlocks` where there are any, and otherwise all elements, with a note in brackets for each that is not words. */
export const readIn = (letter: Letter | undefined) => {
  const said = letter?.contentBlocks?.flatMap((b) => (b.type === 'text' ? [b.text] : []));
  return said?.join('\n') ?? letter?.payload.elements.map((e) => (e.kind === 'text' ? e.payload.text : `[${e.kind}:${e.elementId}]`)).join('\n') ?? '';
};
