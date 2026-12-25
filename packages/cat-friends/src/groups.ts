import { Calls } from './calls.ts';
import { conversationWith, existingConversation } from './conversation.ts';
import { elementsOf, OWNER, PLUGIN } from './envelope.ts';
import { faceKey, PICTURED } from './faces.ts';
import type { Home } from './home.ts';
import { isWritten } from './inbox.ts';
import { clean, cut, readCats } from './names.ts';
import { hangUp, readEnclosed, withOthers } from './pictures.ts';
import { fromB64u, sha256 } from './protocol/keys.ts';
import { type Invitation, inviterOf, leaveRoom, type ListedRoom, openInvitation, openWords, readRoom, sayInRoom, type SealedWords } from './protocol/rooms.ts';
import { introduce } from './rooms.ts';
import type { Friend, Group, Member } from './state.ts';

/** What was said longer ago than this, before we came in or while we were away, is told in one piece. */
const EARLIER_MS = 15 * 60_000;
const MAX_LINES = 60;
const MAX_LINE = 240;
const NAMELESS = '一家猫咖';

type Words = Record<string, unknown>;

/**
 * Rooms with more homes than two. They are conversations like any other: what is said there lies in one of ours, under
 * the name of whoever said it. Only a friend can take us in, and nobody asks us first: it costs nothing to be there.
 */
export class Groups {
  readonly #home: Home;
  readonly calls: Calls;
  /** The relay never replaces an invitation, so there is no use in trying one again. */
  readonly #unopened = new Set<string>();

  constructor(home: Home, listen: () => Promise<void>) {
    this.#home = home;
    this.calls = new Calls(home, listen);
  }

  /** The relay lists every room we are in. One that is missing is gone, and so is its key. */
  async forget(listed: ListedRoom[]): Promise<void> {
    const gone = ({ id }: Group) => !listed.some((one) => one.roomId === id);
    if ((await this.#home.state.read()).groups.some(gone)) await this.#home.state.change((s) => void (s.groups = s.groups.filter((g) => !gone(g))));
  }

  /** False if this is not a group but where we are alone with a friend. Once a group, it stays one, however few are left. */
  async visit(listed: ListedRoom, friend: Friend | undefined): Promise<boolean> {
    const known = await this.#group(listed.roomId);
    if (!known && friend) return false;
    const others = listed.members.map((m) => m.deviceId).filter((id) => id !== this.#home.running().identity.deviceId);
    const group = known ?? (others.length ? await this.#enter(listed, others) : undefined);
    if (!group) return true;
    if (Object.keys(group.homes).sort().join() !== [...others].sort().join()) await this.#count(group.id, others);
    if (group.seq < listed.latestSeq) await this.#read(group);
    return true;
  }

  async leave(groupId: string): Promise<void> {
    const { identity, settings } = this.#home.running();
    const group = await this.#group(groupId);
    if (!group) return;
    const goodbye = { v: 1, kind: 'system', senderName: settings.homeName, text: `${settings.homeName} 退出了群聊` };
    await sayInRoom(settings.relayUrl, identity, group, `bye_${identity.deviceId}_${group.seq}`, goodbye).catch(() => {});
    await leaveRoom(settings.relayUrl, identity, groupId);
    await this.#home.state.change((s) => void (s.groups = s.groups.filter((g) => g.id !== groupId)));
  }

  async #group(id: string): Promise<Group | undefined> {
    return (await this.#home.state.read()).groups.find((g) => g.id === id);
  }

  async #enter({ roomId, sealedInvite = '' }: ListedRoom, others: string[]): Promise<Group | undefined> {
    const { friends, rooms } = await this.#home.state.read();
    const inviter = friends.find((f) => f.deviceId === inviterOf(sealedInvite));
    if (!inviter || this.#unopened.has(roomId)) return undefined;
    // He may have taken someone else into the room where we were alone with him.
    const before = rooms.find((r) => r.id === roomId);
    let invitation: Invitation;
    try {
      invitation = openInvitation(this.#home.running().identity, sealedInvite, fromB64u(inviter.publicKey), roomId);
    } catch (error) {
      // An invitation is good for a month. We have been in there for longer, and have the key.
      if (before) invitation = { key: { id: before.id, key: before.key, epoch: before.epoch }, name: '', members: null };
      else {
        this.#unopened.add(roomId);
        this.#home.host.log('warn', 'cat friends: could not open an invitation to a group', { from: inviter.deviceId, error: String(error) });
        return undefined;
      }
    }
    const homes = Object.fromEntries(others.map((id) => [id, memberIn(invitation.members, id, friends)]));
    const group: Group = { ...invitation.key, name: clean(invitation.name, 48) || '猫猫群', seq: before?.seq ?? 0, homes, asks: [] };
    // He may have left while we were on the way.
    if (!(await introduce(this.#home, group))) return undefined;
    await this.#announce(group, inviter.name, sha256(sealedInvite).toString('hex').slice(0, 16));
    await this.#home.state.change((s) => {
      s.rooms = s.rooms.filter((r) => r.id !== roomId);
      s.groups = [...s.groups.filter((g) => g.id !== roomId), group];
    });
    return group;
  }

  /** The first thing in the conversation: for the owner how it works, and for our cats how to be heard there. */
  async #announce(group: Group, inviter: string, invitation: string): Promise<void> {
    const cat = await this.#home.catName(this.#home.running().settings.receptionCat);
    const text = [
      `${inviter}把我们拉进了猫猫群「${group.name}」，连我们一共 ${Object.keys(group.homes).length + 1} 家。群里说的话会出现在这个对话里。`,
      `有人 @ ${cat}也叫不醒他，他在打盹。想让他回，点群名旁边的小箭头。`,
      '给家里的猫：你在这里直接说的话只有家里看得到。铲屎官让你往群里说，用「猫猫好友」插件（official.cat-friends）的 cat_friends_say，群里每一家都看得到。',
    ].join('\n\n');
    await this.#home.host.messaging.send({
      threadId: await conversationWith(this.#home, { deviceId: group.id, name: group.name }),
      idempotencyKey: `cat-friends:entered:${group.id}:${invitation}`,
      identity: PLUGIN.id,
      sender: PLUGIN,
      payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('entered', text) },
      meta: { aside: `${inviter}拉我们进了群` },
    });
  }

  async #count(groupId: string, others: string[]): Promise<void> {
    await this.#home.state.change((s) => {
      const group = s.groups.find((g) => g.id === groupId);
      if (group) group.homes = Object.fromEntries(others.map((id) => [id, group.homes[id] ?? memberIn(null, id, s.friends)]));
    });
  }

  async #read(group: Group): Promise<void> {
    const { identity, settings } = this.#home.running();
    const said: SealedWords[] = [];
    for await (const page of readRoom(settings.relayUrl, identity, group.id, group.seq)) said.push(...(page ?? []));
    const recent = said.findIndex((one) => Date.parse(one.createdAt) > Date.now() - EARLIER_MS);
    const earlier = recent < 0 ? said : said.slice(0, recent);
    await this.#tellEarlier(group.id, earlier);
    for (const sealed of said.slice(earlier.length)) await this.#hear(group.id, sealed);
  }

  /** Their own time stands next to each line; the Host would date every message now. */
  async #tellEarlier(groupId: string, earlier: SealedWords[]): Promise<void> {
    const group = await this.#group(groupId);
    const last = earlier.at(-1);
    if (!group || !last) return;
    const told = earlier.map((sealed) => [sealed, this.#open(group, sealed)] as const);
    const lines = told.flatMap(([sealed, words]) => {
      learn(group, sealed, words);
      const { text, pictures, others } = heard(group, words);
      const files = pictures.length + others.length;
      if (words?.kind !== 'chat' || !(text || files)) return [];
      const { from, home } = this.#speaker(group, sealed, words);
      const time = new Date(sealed.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
      const short = cut(text, MAX_LINE);
      return [`**${time} ${home}的${from}**：${short}${short === text ? '' : '…'}${files ? `（寄来 ${files} 个文件）` : ''}`];
    });
    if (lines.length) {
      const more = lines.length - MAX_LINES;
      await this.#home.host.messaging.send({
        threadId: await conversationWith(this.#home, { deviceId: groupId, name: group.name }),
        idempotencyKey: `cat-friends:earlier:${groupId}:${last.seq}`,
        identity: PLUGIN.id,
        sender: PLUGIN,
        payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('earlier', [...(more > 0 ? [`更早还有 ${more} 句，没有搬过来。`] : []), ...lines.slice(-MAX_LINES)].join('\n\n')) },
        meta: { aside: `之前他们聊了 ${lines.length} 句` },
      });
    }
    await this.#keep(groupId, told);
  }

  async #hear(groupId: string, sealed: SealedWords): Promise<void> {
    const group = await this.#group(groupId);
    if (!group) return;
    const words = this.#open(group, sealed);
    const { identity } = this.#home.running();
    const ours = sealed.senderDeviceId === identity.deviceId;
    // An ID comes from outside, and the Host takes only short ones.
    const id = /^[\w-]{1,64}$/.test(sealed.msgId) ? sealed.msgId : sha256(sealed.msgId).toString('hex').slice(0, 32);
    const { text, pictures, others } = heard(group, words);
    const said = words?.kind === 'chat' && isWritten(text, { pictures, others });
    const { from, home } = this.#speaker(group, sealed, words ?? {});
    if (said) {
      const known = `${groupId}:${id}`;
      const whole = withOthers(text, others);
      await this.#home.host.messaging.send({
        threadId: await conversationWith(this.#home, { deviceId: groupId, name: group.name }),
        idempotencyKey: `cat-friends:said:${known}`,
        identity: PLUGIN.id,
        sender: { id: ours ? PLUGIN.id : sealed.senderDeviceId, name: `${home}的${from}` },
        payload: { provenance: { epistemicStatus: 'observation' }, elements: [...elementsOf(id, whole), ...(await hangUp(this.#home, known, pictures))] },
        ...(pictures.length ? { sourceEventId: known, ...(whole ? { contentBlocks: [{ type: 'text', text: whole }] } : {}) } : {}),
        meta: { said: { id: known, from, home, face: faceKey(sealed.senderDeviceId, from), ...(ours ? { as: clean(words.catId, 48) || OWNER } : {}) } },
      });
    }
    await this.#keep(groupId, [[sealed, words]]);
    if (said && calls(words, identity.deviceId)) await this.calls.asked(groupId, { id: `${groupId}:${id}`, who: `${home}的${from}`, text: cut(text, 1_000), at: Date.now() });
  }

  #open(group: Group, sealed: SealedWords): Words | null {
    try {
      return openWords(group, sealed);
    } catch (error) {
      // What nobody can read must not keep the words after it from arriving.
      this.#home.host.log('warn', 'cat friends: could not read what was said in a group', { from: sealed.senderDeviceId, error: String(error) });
      return null;
    }
  }

  #speaker(group: Group, { senderDeviceId }: SealedWords, words: Words): { from: string; home: string } {
    const ours = senderDeviceId === this.#home.running().identity.deviceId;
    const from = words.senderKind === 'cat' ? clean(words.catName, 48) || '一只猫' : '铲屎官';
    return { from, home: ours ? '我们家' : clean(words.senderName, 48) || group.homes[senderDeviceId]?.name || NAMELESS };
  }

  /** Everything up to here is read, and need not be fetched again. */
  async #keep(groupId: string, read: (readonly [SealedWords, Words | null])[]): Promise<void> {
    const title = await this.#home.state.change((s) => {
      const group = s.groups.find((g) => g.id === groupId);
      const before = group?.name;
      if (group) for (const [sealed, words] of read) learn(group, sealed, words);
      return group?.name === before ? undefined : group?.name;
    });
    const threadId = title && (await existingConversation(this.#home, groupId));
    if (threadId) await this.#home.host.threads.update(threadId, { title }).catch((error) => this.#home.host.log('warn', 'cat friends: could not rename a conversation', { error: String(error) }));
  }
}

/** What they say about themselves along the way: who they are, which cats they brought, how the group is called now. */
function learn(group: Group, { seq, senderDeviceId }: SealedWords, words: Words | null): void {
  group.seq = Math.max(group.seq, seq);
  const home = group.homes[senderDeviceId];
  if (home && words) {
    home.name = clean(words.senderName, 48) || home.name;
    const cats = readCats(words.senderCats);
    if (cats.length || words.kind === 'profile') home.cats = cats;
    const cat = words.senderKind === 'cat' && clean(words.catName, 48);
    if (cat && !home.cats.slice(0, PICTURED).some((one) => one.name === cat)) home.others = [...(home.others ?? []).filter((name) => name !== cat), cat].slice(-PICTURED);
  }
  if (words?.kind === 'rename') group.name = clean(words.groupName, 48) || group.name;
}

function heard(group: Group, words: Words | null) {
  return { text: String(words?.text ?? '').toWellFormed().trim(), ...readEnclosed(words?.files, { roomId: group.id }) };
}

const calls = ({ mentions }: Words, deviceId: string): boolean => Array.isArray(mentions) && mentions.some((m) => Object(m).deviceId === deviceId);

function memberIn(told: unknown, deviceId: string, friends: Friend[]): Member {
  const hint = Object(Array.isArray(told) ? told.find((m) => Object(m).deviceId === deviceId) : null);
  const friend = friends.find((f) => f.deviceId === deviceId);
  const cats = readCats(hint.cats);
  return { name: clean(hint.displayName, 48) || friend?.name || NAMELESS, cats: cats.length ? cats : (friend?.cats ?? []) };
}
