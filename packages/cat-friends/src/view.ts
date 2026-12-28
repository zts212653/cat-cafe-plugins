import { callable, everyoneIn } from './called.ts';
import { existingConversation } from './conversation.ts';
import { requestId } from './envelope.ts';
import { defaultCat, faceKey, facesIn, facesOf, groupFace, othersOf } from './faces.ts';
import type { Home } from './home.ts';
import { isAnswered, statusOf } from './letters.ts';
import { comesAt } from './rounds.ts';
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
/** One conversation with another home or a group, for the sidebar, the title above it, and the letters in it. */
export interface Conversation {
  threadId: string;
  by: string;
  face: string;
  online?: boolean;
  mark?: string;
  quiet?: boolean;
  /** The last thing there that is for the owner to see, in a word. The Host knows whether he has looked since. */
  came?: { at: number; words: string };
  card?: string;
  /** For what he writes himself. `usual` where that is what he types there, unless he calls a cat at home. */
  write?: { to: string; hint: string; path: string; body: { act: string; id: string }; calls?: Call[]; usual?: true };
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
      const base = { threadId, by: known, face: faces.get(who.deviceId) ?? '', faces: {}, letters: news };
      if ('by' in who) return [{ ...base, ...asking(who, words), letters: { ...news, [requestId(who)]: aboutRequest(who, words) } }];
      for (const letter of letters) if (letter.deviceId === who.deviceId) news[letter.id] = aboutLetter(letter, state.friends, words);
      const written = state.received.filter((r) => r.deviceId === who.deviceId);
      const newest = written.at(-1);
      const last = written.findLast((r) => r.waiting && !isAnswered(r, letters));
      if (last) news[last.receipt] = visit(who);
      return [
        {
          ...base,
          face: who.faces?.[known] ?? base.face,
          online: home.online.has(who.deviceId),
          ...(newest ? { came: { at: newest.at, words: words.wrote(newest.fromCat || who.name) } } : {}),
          card: `page/friend?id=${who.deviceId}`,
          write: { to: who.name, hint: words.ownWords(onDuty), path: 'page/act', body: { act: 'write', id: who.deviceId }, calls: callsIn({ [who.deviceId]: who }, (_, name) => name) },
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
        by: words.homes(Object.keys(group.homes).length + 1),
        face: groupFace(),
        ...(group.came ? { came: { at: group.came.at, words: group.came.answered ? words.answered(onDuty, group.came.by) : words.called(group.came.by, onDuty) } } : {}),
        card: `page/group?id=${group.id}`,
        write: { to: words.toGroup, hint: words.ownWords(onDuty), path: 'page/act', body: { act: 'say', id: group.id }, calls: callsIn(group.homes, faceKey, everyoneIn(group)), usual: true },
        faces: facesIn(group, friends, faces, words.owner),
        letters: Object.fromEntries(group.asks.map(({ id }) => [id, { note: words.dozes(onDuty), acts: [press(words.answerOnce, 'answer', id)] }])),
      },
    ];
  });
  return [...all, ...(await Promise.all(groups))].flat();
}

const callsIn = (homes: Record<string, Member>, face: typeof faceKey, among = homes): Call[] =>
  callable(among).filter(({ cat }) => cat.deviceId in homes).map(({ cat, handle }) => ({ name: cat.catName, home: cat.ownerName, handle, face: face(cat.deviceId, cat.catName) }));

/** One line for all that wait, under the last of them. */
function visitOf({ settings }: Home, state: State, words: Words, cat: string): (friend: Friend) => News {
  if (!settings) return () => ({});
  const at = comesAt(state, settings.roundMinutes);
  const time = at > Date.now() ? new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  return ({ deviceId }) => ({ note: words.visit(cat, time), acts: [press(words.visitNow, 'visit', deviceId)] });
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
    case 'draft':
      return { note: words.draft, acts: [press(words.send, 'send', letter.id, true), press(words.drop, 'keep', letter.id)] };
    case 'queued':
      return { note: words.queued(letter.to), acts: [press(words.hold, 'keep', letter.id)] };
    case 'unknown':
      return { note: words.unknown };
    case 'archived':
      return { note: words.archived, quiet: true };
  }
}
