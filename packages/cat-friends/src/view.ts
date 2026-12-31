import { callable, everyoneIn } from './called.ts';
import { existingConversation } from './conversation.ts';
import { requestId } from './envelope.ts';
import { defaultCat, faceKey, facesIn, facesOf, groupFace, othersOf } from './faces.ts';
import type { Home } from './home.ts';
import { isAnswered, statusOf } from './letters.ts';
import { sameName } from './names.ts';
import { comesAt } from './rounds.ts';
import { TAKES } from './shelf.ts';
import type { Friend, Letter, Member, Received, Request, State } from './state.ts';
import { wordsIn } from './words.ts';

interface Act {
  label: string;
  path: string;
  body: { act: string; id: string };
  main?: boolean;
}
interface News {
  at?: number;
  note?: string;
  quiet?: boolean;
  acts?: Act[];
}
/** A cat out there he can call in what he writes, by `handle`. `face` says which of `faces` is his. */
interface Call {
  name: string;
  home: string;
  handle: string;
  face: string;
}
/**
 * How he writes to a friend from any other conversation of his: a message that opens with one of these calls goes to
 * that cat, in his own words. The Host adds `text`, without the call, and the `threadId` it was written in.
 */
export interface Elsewhere {
  hint: string;
  path: string;
  calls: (Call & { away?: true; body: { act: string; id: string; cat: string } })[];
  faces: Record<string, string>;
  /** For a cat of ours to whom he speaks of one of them. The Host puts the names before it. */
  forCats: string;
}
const FOR_CATS =
  '他们不在自家名册上，@ 不到。铲屎官要你问他们、告诉他们什么，或者派活给他们，就写信：plugin_call，pluginId official.cat-friends，contributionId write，toolName cat_friends_write，arguments.friend 照填上面的名字，arguments.text 是信。他想先看看再寄，或者信里带了他没让你带的，就加 arguments.ask = true，信会摆在这个对话里，带着「寄出」按钮。上面有好几只、看不出说的是哪只，就做成按钮问铲屎官。只是说起他们，不用写。';
/** One conversation with another home or a group, for the sidebar, the title above it, and the letters in it. */
export interface Conversation {
  threadId: string;
  /** What the home or the group is called, like the conversation. */
  name: string;
  by: string;
  face: string;
  online?: boolean;
  mark?: string;
  quiet?: boolean;
  /** The last thing there that is for the owner to see, in a word. The Host knows whether he has looked since. */
  came?: { at: number; words: string };
  card?: string;
  /** For what he writes himself. `usual` where that is what he types there, unless he calls a cat at home. */
  write?: {
    to: string;
    hint: string;
    path: string;
    body: { act: string; id: string };
    calls?: Call[];
    usual?: true;
    /** What it takes along, in bytes: the Host adds `files`, each a `path` and a `name`, and a `key` by which it knows this one again. */
    files: typeof TAKES;
    /** How many homes get it, in a group. */
    homes?: number;
  };
  faces: Record<string, string>;
  letters: Record<string, News>;
}

type Words = ReturnType<typeof wordsIn>;
const press = (label: string, act: string, id: string, main?: boolean): Act => ({ label, path: 'page/act', body: { act, id }, ...(main ? { main } : {}) });

/** Everything about the conversations with other homes that changes without anything being said in them. */
export async function conversations(home: Home, language: unknown): Promise<Conversation[]> {
  const words = wordsIn(language);
  const state = await home.state.read();
  const letters = await home.state.letters();
  const friends = state.friends.toSorted((a, b) => a.addedAt - b.addedAt);
  const strangers = state.requests.filter((r) => r.shown && !friends.some((f) => f.deviceId === r.deviceId));
  const faces = facesOf([...friends, ...strangers.toSorted((a, b) => a.at - b.at)]);
  const onDuty = home.settings ? await home.catName(home.settings.receptionCat) : '';
  const visit = visitOf(home, state, words, onDuty);

  const all = await Promise.all(
    [...friends, ...strangers].map(async (who): Promise<Conversation[]> => {
      const threadId = await existingConversation(home, who.deviceId);
      if (!threadId) return [];
      const known = defaultCat(who.cats);
      const news: Record<string, News> = {};
      for (const { id, deviceId, at, end } of state.fates) if (deviceId === who.deviceId) news[id] = end ? { note: words.end[end], quiet: end !== 'friends' } : { at };
      const base = { threadId, name: who.name, by: known, face: faces.get(who.deviceId) ?? '', faces: {}, letters: news };
      if ('by' in who) return [{ ...base, ...asking(who, words), letters: { ...news, [requestId(who)]: aboutRequest(who, words) } }];
      for (const letter of letters) if (letter.deviceId === who.deviceId) news[letter.id] = home.leaving.has(letter.id) ? { note: words.leaving } : aboutLetter(letter, state.friends, words);
      const written = state.received.filter((r) => r.deviceId === who.deviceId);
      // What is taken to another conversation of his is seen there.
      const newest = written.findLast((r) => !r.home || !(r.prompt || r.brought));
      const last = written.findLast((r) => r.waiting && !isAnswered(r, letters));
      if (last) news[last.receipt] = visit(who);
      const ownerCall = who.name && !who.cats.some((c) => sameName(c.name, who.name)) ? [{ name: who.name, home: words.owner, handle: who.name, face: words.owner }] : [];
      return [
        {
          ...base,
          face: who.faces?.[known] ?? base.face,
          online: home.online.has(who.deviceId),
          ...(newest ? { came: { at: newest.at, words: words.wrote(newest.fromCat || who.name) } } : {}),
          card: `page/friend?id=${who.deviceId}`,
          write: { to: who.name, hint: words.ownWords(onDuty), path: 'page/act', body: { act: 'write', id: who.deviceId }, calls: [...callsIn({ [who.deviceId]: who }, (_, name) => name), ...ownerCall], files: TAKES },
          faces: othersOf(who, written.map((r) => r.fromCat), words.owner, base.face),
        },
      ];
    }),
  );
  const groups = state.groups.map(async (group): Promise<Conversation[]> => {
    const threadId = await existingConversation(home, group.id);
    if (!threadId) return [];
    return [
      {
        threadId,
        name: group.name,
        by: words.homes(Object.keys(group.homes).length + 1),
        face: groupFace(),
        ...(group.came ? { came: { at: group.came.at, words: group.came.answered ? words.answered(onDuty, group.came.by) : words.called(group.came.by, onDuty) } } : {}),
        card: `page/group?id=${group.id}`,
        write: { to: words.toGroup, hint: words.ownWords(onDuty), path: 'page/act', body: { act: 'say', id: group.id }, calls: callsIn(group.homes, faceKey, everyoneIn(group)), usual: true, files: TAKES, homes: Object.keys(group.homes).length },
        faces: facesIn(group, friends, faces, words.owner),
        letters: Object.fromEntries(group.asks.map(({ id }) => [id, { note: words.dozes(onDuty), acts: [press(words.answerOnce, 'answer', id)] }])),
      },
    ];
  });
  return [...all, ...(await Promise.all(groups))].flat();
}

/** His friends' cats, for the @ in every other conversation. */
export async function elsewhere(home: Home, language: unknown): Promise<Elsewhere> {
  const words = wordsIn(language);
  const friends = (await home.state.read()).friends.toSorted((a, b) => a.addedAt - b.addedAt);
  const known = facesOf(friends);
  const homes = Object.fromEntries(friends.map((f) => [f.deviceId, f]));
  const faces = friends.flatMap((f) => {
    const cats = Object.entries(othersOf(f, [], words.owner, f.faces?.[defaultCat(f.cats)] ?? known.get(f.deviceId) ?? ''));
    return cats.map(([name, face]) => [faceKey(f.deviceId, name), face] as const);
  });
  const calls = callable(homes).map(({ cat: { deviceId, ownerName, catName }, handle }) => ({
    name: catName,
    home: ownerName,
    handle,
    face: faceKey(deviceId, catName),
    ...(home.online.has(deviceId) ? {} : { away: true as const }),
    body: { act: 'write', id: deviceId, cat: catName },
  }));
  return { hint: words.straight, path: 'page/act', calls, faces: Object.fromEntries(faces), forCats: FOR_CATS };
}

const callsIn = (homes: Record<string, Member>, face: typeof faceKey, among = homes): Call[] =>
  callable(among).filter(({ cat }) => cat.deviceId in homes).map(({ cat, handle }) => ({ name: cat.catName, home: cat.ownerName, handle, face: face(cat.deviceId, cat.catName) }));

/** One line for all that wait, under the last of them. */
function visitOf({ settings }: Home, state: State, words: Words, cat: string): (friend: Friend) => News {
  if (!settings) return () => ({});
  return (friend) => {
    const at = comesAt(state, settings.roundMinutes, friend);
    const time = at > Date.now() ? new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    return { note: (settings.roundMinutes ? words.visit : words.naps)(cat, time), acts: [press(words.visitNow, 'visit', friend.deviceId)] };
  };
}

function asking({ by, outcome, name, cats }: Request, words: Words): Pick<Conversation, 'mark' | 'quiet'> {
  if (outcome === 'declined') return { mark: words.declined, quiet: true };
  if (outcome === 'rejected') return { mark: words.rejected, quiet: true };
  return by === 'them' ? { mark: words.wantsIn(defaultCat(cats) || name) } : { mark: words.waiting, quiet: true };
}

function aboutRequest({ by, outcome, deviceId }: Request, words: Words): News {
  if (outcome === 'declined') return { note: words.declined, acts: [press(words.again, 'again', deviceId)] };
  if (outcome === 'rejected') return { note: words.rejected, quiet: true };
  if (by === 'us') return { note: words.waiting, acts: [press(words.withdraw, 'withdraw', deviceId)] };
  return { acts: [press(words.accept, 'accept', deviceId, true), press(words.decline, 'reject', deviceId)] };
}

function aboutLetter(letter: Letter, friends: Friend[], words: Words): News {
  switch (statusOf(letter, friends)) {
    case 'draft': {
      const friend = friends.find((f) => f.deviceId === letter.deviceId);
      return {
        note: words.draft,
        acts: [
          press(words.send, 'send', letter.id, true),
          ...(letter.catId && !letter.ask && !friend?.unasked ? [press(words.sendUnasked, 'sendUnasked', letter.id)] : []),
          press(words.drop, 'keep', letter.id),
        ],
      };
    }
    case 'queued':
      return { note: words.queued(letter.to), acts: [press(words.hold, 'keep', letter.id)] };
    case 'unknown':
      return { note: words.unknown };
    case 'archived':
      return { note: words.archived, quiet: true };
  }
}
