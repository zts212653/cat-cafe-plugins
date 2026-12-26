import type { AirGroup, AirMessage } from './air/shapes.ts';
import { Calls } from './calls.ts';
import { conversationWith, existingConversation } from './conversation.ts';
import { elementsOf, OWNER, PLUGIN } from './envelope.ts';
import { faceKey, PICTURED } from './faces.ts';
import type { Home } from './home.ts';
import { isWritten } from './inbox.ts';
import { partsOf } from './listen.ts';
import { clean, cut, NAMELESS, readCats } from './names.ts';
import { hangUp, readEnclosed, withOthers } from './pictures.ts';
import type { Ask, Group, Member } from './state.ts';

/** When more than this was said since we last looked, before we came in or while we were away, the rest is told in one piece. */
const LATEST = 8;
const MAX_LINES = 60;
const MAX_LINE = 240;

type Members = AirGroup['members'];

/**
 * Rooms with more homes than two. They are conversations like any other: what is said there lies in one of ours, under
 * the name of whoever said it. Only a friend can take us in, and nobody asks us first: it costs nothing to be there.
 */
export class Groups {
  readonly #home: Home;
  readonly calls: Calls;

  constructor(home: Home, listen: () => Promise<void>) {
    this.#home = home;
    this.calls = new Calls(home, listen);
  }

  /** One that is missing is gone: we left it, or it was dissolved. */
  async forget(now: AirGroup[]): Promise<void> {
    await this.#home.state.change((s) => void (s.groups = s.groups.filter(({ id }) => now.some((g) => g.id === id))));
  }

  /** False if this is where we are alone with somebody. Once a group, it stays one, however few are left. */
  async isOne({ id, createdAt, members, ...now }: AirGroup, others: Members): Promise<boolean> {
    const known = (await this.#home.state.read()).groups.find((g) => g.id === id);
    if (!known && others.length < 2) return false;
    const { air, settings, deviceId } = this.#home.running();
    // Nobody there wakes a cat of ours over there. What calls him is for `Calls` to weigh.
    const cat = await this.#home.signedBy(settings.receptionCat);
    if (now.wakePolicy !== 'confirm' || now.myCatIds.join() !== cat) await air.patch(`/groups/${id}`, { wakePolicy: 'confirm', myCatIds: [cat] });
    const name = clean(now.name, 48) || '猫猫群';
    if (!known) await this.#announce(id, name, others.length + 1, createdAt);
    await this.#home.state.change((s) => {
      const group: Group = s.groups.find((g) => g.id === id) ?? { id, name, homes: {}, asks: [] };
      const homes = others.map((m): [string, Member] => {
        const { others: more } = group.homes[m.deviceId] ?? {};
        const friendly = s.friends.find((f) => f.deviceId === m.deviceId);
        const cats = readCats(m.cats);
        return [m.deviceId, { name: clean(m.displayName, 48) || friendly?.name || NAMELESS, cats: cats.length ? cats : (friendly?.cats ?? []), ...(more ? { others: more } : {}) }];
      });
      const us = members.find((m) => m.deviceId === deviceId);
      Object.assign(group, { name, homes: Object.fromEntries(homes) }, us && { us: { name: us.displayName, cats: readCats(us.cats) } });
      if (!s.groups.includes(group)) s.groups.push(group);
    });
    const threadId = known && known.name !== name && (await existingConversation(this.#home, id));
    if (threadId) await this.#home.host.threads.update(threadId, { title: name }).catch((error) => this.#home.host.log('warn', 'cat friends: could not rename a conversation', { error: String(error) }));
    return true;
  }

  async leave(groupId: string): Promise<void> {
    await this.#home.running().air.post(`/groups/${groupId}/leave`);
    await this.#home.state.change((s) => void (s.groups = s.groups.filter((g) => g.id !== groupId)));
  }

  /** The first thing in the conversation: for the owner how it works, and for our cats how to be heard there. */
  async #announce(id: string, name: string, homes: number, since: string): Promise<void> {
    const cat = await this.#home.catName(this.#home.running().settings.receptionCat);
    const text = [
      `朋友把我们拉进了猫猫群「${name}」，连我们一共 ${homes} 家。群里说的话会出现在这个对话里。`,
      `有人 @ ${cat}也叫不醒他，他在打盹。想让他回，点群名旁边的小箭头。`,
      '给家里的猫：你在这里直接说的话只有家里看得到。铲屎官让你往群里说，用「猫猫好友」插件（official.cat-friends）的 cat_friends_say，群里每一家都看得到。',
    ].join('\n\n');
    await this.#home.host.messaging.send({
      threadId: await conversationWith(this.#home, { deviceId: id, name }),
      idempotencyKey: `cat-friends:entered:${id}:${since}`,
      identity: PLUGIN.id,
      sender: PLUGIN,
      payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('entered', text) },
      meta: { aside: '朋友拉我们进了群' },
    });
  }

  /** Lays what was said into our conversation. `done` notes that everything up to there is read. */
  async read({ id }: AirGroup, said: AirMessage[], done: (seq: number) => Promise<void>): Promise<void> {
    const words = said.filter((one) => this.#wordsOf(one));
    const early = words.length > LATEST ? (words.at(-LATEST)?.seq ?? 0) : 0;
    const earlier = said.filter((one) => one.seq < early);
    if (earlier.length) {
      await this.#tellEarlier(id, earlier);
      await done(earlier.at(-1)?.seq ?? 0);
    }
    for (const one of said.slice(earlier.length)) {
      await this.#hear(id, one);
      await done(one.seq);
    }
  }

  /** Null if it is not something said, but a note of the program itself, or about who came and went. */
  #wordsOf({ senderType, content, attachments, eventMeta }: AirMessage) {
    const { deviceId } = this.#home.running();
    const { kind, owner, cat, dev } = partsOf(eventMeta?.title);
    const ours = senderType === 'user' || dev === deviceId;
    const text = content.toWellFormed().trim();
    const enclosed = readEnclosed(attachments);
    if (!(senderType === 'user' || senderType === 'event') || !isWritten(text, enclosed)) return null;
    const from = kind === 'cat' ? clean(cat, 48) || '一只猫' : '铲屎官';
    return { text, ...enclosed, ours, byCat: kind === 'cat', from, home: ours ? '我们家' : clean(owner, 48) || NAMELESS, deviceId: ours ? deviceId : (dev ?? '') };
  }

  async #tellEarlier(groupId: string, earlier: AirMessage[]): Promise<void> {
    const group = (await this.#home.state.read()).groups.find((g) => g.id === groupId);
    const last = earlier.at(-1);
    if (!group || !last) return;
    const lines = earlier.flatMap((one) => {
      const words = this.#wordsOf(one);
      if (!words) return [];
      const files = words.pictures.length + words.others.length;
      const short = cut(words.text, MAX_LINE);
      return [`**${words.home}的${words.from}**：${short}${short === words.text ? '' : '…'}${files ? `（寄来 ${files} 个文件）` : ''}`];
    });
    const more = lines.length - MAX_LINES;
    await this.#home.host.messaging.send({
      threadId: await conversationWith(this.#home, { deviceId: groupId, name: group.name }),
      idempotencyKey: `cat-friends:earlier:${last.id}`,
      identity: PLUGIN.id,
      sender: PLUGIN,
      payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('earlier', [...(more > 0 ? [`更早还有 ${more} 句，没有搬过来。`] : []), ...lines.slice(-MAX_LINES)].join('\n\n')) },
      meta: { aside: `之前他们聊了 ${lines.length} 句` },
    });
  }

  async #hear(groupId: string, one: AirMessage): Promise<void> {
    const group = (await this.#home.state.read()).groups.find((g) => g.id === groupId);
    if (!group) return;
    const words = this.#wordsOf(one);
    if (!words) {
      // Right after what called our cat comes a note of that program, about nothing else. Or, if we had not told it yet to
      // leave him alone, the turn of the quiet cat in his place.
      const isCall = one.senderType === 'agent' || (one.senderType === 'system' && !one.eventMeta);
      if (!isCall || !group.heard) return;
      await this.calls.asked(groupId, group.heard);
      return await this.#remember(groupId, undefined);
    }
    const { text, pictures, others, ours, byCat, from, home, deviceId } = words;
    const whole = withOthers(text, others);
    await this.#home.host.messaging.send({
      threadId: await conversationWith(this.#home, { deviceId: groupId, name: group.name }),
      idempotencyKey: `cat-friends:said:${one.id}`,
      identity: PLUGIN.id,
      sender: { id: ours ? PLUGIN.id : deviceId, name: `${home}的${from}` },
      payload: { provenance: { epistemicStatus: 'observation' }, elements: [...elementsOf(one.id, whole), ...(await hangUp(this.#home, one.id, pictures))] },
      ...(pictures.length ? { sourceEventId: one.id, ...(whole ? { contentBlocks: [{ type: 'text', text: whole }] } : {}) } : {}),
      meta: { said: { id: one.id, from, home, face: faceKey(deviceId, from), ...(ours ? { as: byCat ? (this.#home.spokeAs.get(from) ?? OWNER) : OWNER } : {}) } },
    });
    // Our owner can name his cat there, and that program takes it for a call. It is not one of theirs.
    if (ours) return await this.#remember(groupId, undefined);
    await this.#remember(groupId, { id: one.id, who: `${home}的${from}`, text: cut(text, 1_000), at: Date.now() });
    await this.#home.state.change((s) => {
      const there = s.groups.find((g) => g.id === groupId)?.homes[deviceId];
      if (there && byCat && !there.cats.slice(0, PICTURED).some((c) => c.name === from)) there.others = [...(there.others ?? []).filter((name) => name !== from), from].slice(-PICTURED);
    });
  }

  /** The last thing that somebody else said, as long as it is not known to have called our cat. */
  #remember(groupId: string, heard: Ask | undefined): Promise<void> {
    return this.#home.state.change((s) => {
      const group = s.groups.find((g) => g.id === groupId);
      if (!group) return;
      if (heard) group.heard = heard;
      else delete group.heard;
    });
  }
}
