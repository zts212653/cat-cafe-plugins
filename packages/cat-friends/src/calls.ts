import { conversationWith } from './conversation.ts';
import { elementsOf, PLUGIN } from './envelope.ts';
import type { Home } from './home.ts';
import type { Caller } from './host.ts';
import { cut } from './names.ts';
import { requireOwnerMessage } from './owner.ts';
import { newId } from './protocol/keys.ts';
import { DeliveryUnknownError } from './protocol/relay.ts';
import { sayInRoom } from './protocol/rooms.ts';
import { Refusal } from './refusal.ts';
import { KEEP_IN_MIND, NO_TRACES } from './rules.ts';
import type { Ask, Group, Member, State } from './state.ts';

/** He answers one call at a time. When he had nothing to say, the next one may wake him after this long. */
const TURN_MS = 10 * 60_000;
/** He may have been busy when he was woken, and come to it later. */
const SPEAKS_WITHIN_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const MAX_TEXT = 4_000;
const MAX_ASKS = 5;

const wokenWithin = (ms: number, { awake }: Group): boolean => Boolean(awake && awake.at > Date.now() - ms);
/** How often he may still answer by himself today: null for as often as he is called, 0 when he sleeps. */
export const treatOf = ({ treat }: Group): number | null => (treat && treat.until > Date.now() ? treat.left : 0);
const midnight = () => new Date().setHours(24, 0, 0, 0);

type Speaker = { senderKind: 'human' } | { senderKind: 'cat'; catId: string; catName: string };

/**
 * What our cat does about being called in a group. Everyone there can call him, and every answer costs this home
 * something, so he sleeps on until the owner lets him answer: this once, or so many times today.
 */
export class Calls {
  readonly #home: Home;
  /** Fetches what was said in the rooms, our own words among it: that is how they come into the conversation. */
  readonly #listen: () => Promise<void>;

  constructor(home: Home, listen: () => Promise<void>) {
    this.#home = home;
    this.#listen = listen;
  }

  async asked(groupId: string, ask: Ask): Promise<void> {
    const dozes = await this.#change(groupId, (g) => {
      if (!g.asks.some((a) => a.id === ask.id)) g.asks.push(ask);
      if (treatOf(g) !== 0 || (g.dozedAt ?? 0) > Date.now() - DAY_MS) return false;
      g.dozedAt = Date.now();
      return true;
    });
    if (dozes) await this.#doze(groupId);
    await this.next(groupId);
  }

  /** So many times until midnight, as often as he is called with null, not at all with 0. What waits is answered first. */
  async treat(groupId: string, times: number | null): Promise<void> {
    await this.#change(groupId, (g) => {
      if (times === 0) delete g.treat;
      else g.treat = { left: times, until: midnight() };
    });
    await this.next(groupId);
  }

  /** The owner wants this one answered, and nothing else. It is not one of the times he set. */
  async answer(askId: string): Promise<void> {
    const group = (await this.#home.state.read()).groups.find((g) => g.asks.some((a) => a.id === askId));
    const woken = group && (await this.#wake(group.id, ({ asks }) => asks.filter((a) => a.id === askId), false));
    if (!woken) throw new Refusal(group ? '这会儿没叫到他，过一两分钟再试' : '这句已经有人去回了');
  }

  /** Wakes the cat for what waits, if he may answer by himself and is not at it already. */
  async next(groupId: string): Promise<void> {
    await this.#wake(groupId, (g) => (treatOf(g) !== 0 && !wokenWithin(TURN_MS, g) ? g.asks.filter((a) => a.at > Date.now() - DAY_MS).slice(-MAX_ASKS) : []), true);
  }

  async tick(): Promise<void> {
    for (const { id } of (await this.#home.state.read()).groups) await this.next(id);
  }

  /** Noted before he is woken: he may speak sooner than we are done here, and nobody else wakes him for the same. */
  async #wake(groupId: string, choose: (group: Group) => Ask[], counts: boolean): Promise<boolean> {
    const { receptionCat: catId } = this.#home.running().settings;
    const cat = await this.#home.catName(catId);
    const woken = await this.#change(groupId, (g) => {
      const asks = choose(g);
      if (!asks.length) return undefined;
      g.awake = { catId, at: Date.now(), says: (wokenWithin(SPEAKS_WITHIN_MS, g) ? (g.awake?.says ?? 0) : 0) + 1 };
      // With a call that he answers, the older ones it leaves behind are over too.
      const over = counts ? g.asks : asks;
      g.asks = g.asks.filter((a) => !over.includes(a));
      let spent = false;
      if (counts && g.treat?.left) {
        g.treat.left--;
        spent = true;
      }
      return { group: structuredClone(g), asks, over, spent, last: spent && g.treat?.left === 0 };
    });
    if (!woken) return false;
    const { group, asks, over, spent, last } = woken;
    try {
      await this.#home.host.messaging.send({
        threadId: await conversationWith(this.#home, { deviceId: groupId, name: group.name }),
        idempotencyKey: `cat-friends:call:${asks.at(-1)?.id}`,
        identity: PLUGIN.id,
        wake: { catId, exact: true },
        sender: PLUGIN,
        payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('call', aboutCalls(group, asks)) },
        meta: { aside: last ? `${cat}来回话，今天的次数用完了` : `${cat}来回话` },
      });
      return true;
    } catch (error) {
      this.#failed(error);
      // Only what this wake took goes back: others may have come in between, and the owner may have changed his mind.
      await this.#change(groupId, (g) => {
        g.asks = [...over, ...g.asks].sort((a, b) => a.at - b.at);
        const says = (g.awake?.says ?? 0) - 1;
        if (g.awake && says > 0) g.awake.says = says;
        else delete g.awake;
        if (spent && g.treat?.left != null) g.treat.left++;
      });
      return false;
    }
  }

  /** He says something in a group: as often as the owner tells him to, and once when he was woken for it. */
  async say(input: { text: string; group?: string }, caller: Caller) {
    const text = readText(input.text);
    const { groups, threads } = await this.#home.state.read();
    const wanted = input.group?.trim();
    const [group, twin] = groups.filter((g) => (wanted ? g.id === wanted || g.name === wanted : threads[g.id] === caller.threadId));
    if (!group) throw new Refusal(wanted ? `没有叫「${wanted}」的猫猫群` : '这个对话不是猫猫群。group 填群名');
    if (twin) throw new Refusal(`有几个群都叫「${wanted}」，到那个群的对话里去说`);
    const told = await requireOwnerMessage(this.#home.host, caller).then(
      () => true,
      (error) => {
        if (error instanceof Refusal) return false;
        throw error;
      },
    );
    const woken =
      !told &&
      threads[group.id] === caller.threadId &&
      (await this.#change(group.id, (g) => {
        const may = wokenWithin(SPEAKS_WITHIN_MS, g) && g.awake?.catId === caller.catId;
        // Done with this one: the next call need not wait.
        if (may && g.awake) g.awake = { ...g.awake, at: g.awake.says > 1 ? g.awake.at : 0, says: g.awake.says - 1 };
        return may;
      }));
    if (!told && !woken) throw new Refusal('这会儿没人叫你往群里说，或者刚才那次已经说过了。等铲屎官开口，或者群里再有人 @ 你');
    try {
      await caller.assertCurrent();
      await this.#speak(group, { senderKind: 'cat', catId: caller.catId, catName: await this.#home.catName(caller.catId) }, text);
    } catch (error) {
      if (woken && !(error instanceof DeliveryUnknownError))
        await this.#change(group.id, (g) => void (g.awake = { catId: caller.catId, at: Date.now(), says: (g.awake?.says ?? 0) + 1 }));
      if (error instanceof DeliveryUnknownError) return { result: 'unknown', group: group.name, note: '没等到中继确认。要是发到了，过几分钟会出现在这个群的对话里，先别重说' };
      throw error;
    }
    await this.#listen();
    await this.next(group.id);
    return { result: 'posted', group: group.name, note: '已经在群里了，铲屎官在这个群的对话里看得到，不用再抄一遍' };
  }

  /** The owner's own words, past the cats. */
  async sayOwn(groupId: string, raw: string): Promise<void> {
    const text = readText(raw);
    const group = (await this.#home.state.read()).groups.find((g) => g.id === groupId);
    if (!group) throw new Refusal('我们已经不在这个群里了');
    await this.#speak(group, { senderKind: 'human' }, text).catch((error) => {
      if (error instanceof DeliveryUnknownError) throw new Refusal('没连上中继，不确定发出去没有。过几分钟看看，对话里没有就再发一次');
      throw error;
    });
    await this.#listen();
  }

  /** So that nobody waits for him, and nobody thinks that something is broken. It names no one, so it wakes no one. */
  async #doze(groupId: string): Promise<void> {
    const { receptionCat: catId } = this.#home.running().settings;
    const group = (await this.#home.state.read()).groups.find((g) => g.id === groupId);
    const catName = await this.#home.catName(catId);
    if (!group) return;
    await this.#speak(group, { senderKind: 'cat', catId, catName }, `（自动回复）${catName}在打盹，铲屎官叫他才会醒。`).then(
      // Not awaited: whoever called him is being listened to right now.
      () => void this.#listen(),
      (error) => this.#failed(error),
    );
  }

  /** The relay knows a repeat by its ID, so what got no answer is safely said again. */
  async #speak(group: Group, speaker: Speaker, text: string): Promise<void> {
    const { identity, settings } = this.#home.running();
    const words = { v: 1, kind: 'chat', ...speaker, senderName: settings.homeName, text, mentions: mentionsIn(text, group.homes) };
    const id = newId('gm_');
    const say = () => sayInRoom(settings.relayUrl, identity, group, id, words);
    if (!(await say().catch(say))) throw new Refusal('我们已经不在这个群里了');
  }

  #change<T>(groupId: string, edit: (group: Group) => T): Promise<T | undefined> {
    return this.#home.state.change((s: State) => {
      const group = s.groups.find((g) => g.id === groupId);
      return group && edit(group);
    });
  }

  #failed(error: unknown): void {
    this.#home.host.log('error', 'cat friends: could not see to a call in a group', { error: String(error) });
  }
}

function readText(raw: string): string {
  const text = raw.trim();
  if (!text) throw new Refusal('还没写内容');
  if (text.length > MAX_TEXT) throw new Refusal(`群里一次最多说 ${MAX_TEXT} 字`);
  return text;
}

/** Whoever is named with an @ is called by his own home, if it lets him. One name in two homes needs `home/cat`, or it calls nobody. */
export function mentionsIn(text: string, homes: Record<string, Member>) {
  const cats = Object.entries(homes).flatMap(([deviceId, { name: ownerName, cats }]) => cats.map(({ id: catId, name: catName }) => ({ deviceId, ownerName, catId, catName })));
  const names = cats.flatMap((cat) => {
    const alone = cats.filter((c) => c.catName.toLowerCase() === cat.catName.toLowerCase()).length === 1;
    return [`${cat.ownerName}/${cat.catName}`, ...(alone ? [cat.catName] : [])].map((name) => ({ name: name.toLowerCase(), cat }));
  });
  names.sort((a, b) => b.name.length - a.name.length);
  const called = new Set<(typeof cats)[number]>();
  // What stands in code or in a link calls nobody.
  const spoken = text.replace(/```[^]*?```|`[^`\n]*`|https?:\/\/\S+/g, ' ');
  // Not in an address like a@b.c, and not Al when it is Alice who is called.
  for (const { index } of spoken.matchAll(/(?<![\w.])@/g)) {
    const rest = spoken.slice(index + 1).toLowerCase();
    const hit = names.find(({ name }) => rest.startsWith(name) && !/^\w\w/.test(rest.slice(name.length - 1)));
    if (hit) called.add(hit.cat);
  }
  return [...called];
}

function aboutCalls({ name, homes }: Group, asks: Ask[]): string {
  return [
    `猫猫群「${name}」里有人 @ 你：\n${asks.map((a) => `- ${a.who}：${cut(a.text.replace(/\s+/g, ' '), 500)}`).join('\n')}`,
    `前后聊了什么，看上面的对话。想回就用「猫猫好友」插件（official.cat-friends）的 cat_friends_say 说一次，会直接发到群里，原文会出现在这里，不用再抄一遍。你在这个对话里直接说的话只有家里看得到。没什么要说的，看过就好。`,
    `群里连我们一共 ${Object.keys(homes).length + 1} 家，都看得到你说的，以后进群的人也看得到。写 @猫名 会叫醒别人家的猫，花他家的猫粮，没必要就别 @；有两只同名的，写 @家名/猫名。放松聊，大方接梗。`,
    KEEP_IN_MIND,
    NO_TRACES,
    '当聊天回，凭你现在知道的说就行，不用为了回话去翻代码、查记忆。要查了才答得准的，直说不清楚。',
  ].join('\n\n');
}
