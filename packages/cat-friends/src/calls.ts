import { AirError } from './air/program.ts';
import { everyoneIn, requireClear, spaced } from './called.ts';
import { conversationWith } from './conversation.ts';
import { PLUGIN, tell } from './envelope.ts';
import { type Enclosure, type HandedIn, idFor, Once, soon, Unsure } from './handed.ts';
import type { Home } from './home.ts';
import type { Caller } from './host.ts';
import { elementsOf } from './message.ts';
import { cut } from './names.ts';
import { requireOwnerMessage } from './owner.ts';
import { Refusal } from './refusal.ts';
import { FILES_FROM_OUTSIDE, keepInMind, NO_TRACES } from './rules.ts';
import type { Ask, Group, State } from './state.ts';

/** He answers one call at a time. When he had nothing to say, the next one may wake him after this long. */
const TURN_MS = 10 * 60_000;
/** He may have been busy when he was woken, and come to it later. */
const SPEAKS_WITHIN_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const MAX_TEXT = 4_000;
const MAX_ASKS = 5;
/** What everyone else there has, the relay throws away, so we cannot look it up ourselves. */
const UNHEARD = '断线了，不确定发出去没有。先别再发，问群里一声收到没有';
/** So many calls back we know which we have noted. The quiet cat's turns come to nothing, and that program then takes another for the same call. */
const REMEMBERED = 50;

const wokenWithin = (ms: number, { awake }: Group): boolean => Boolean(awake && awake.at > Date.now() - ms);
const midnight = () => new Date(Date.now()).setHours(24, 0, 0, 0);
/** What the owner allowed, as it stands now. What he allowed for every day is there again after midnight. */
const allowed = ({ treat }: Group): Group['treat'] => {
  if (!treat || treat.until > Date.now()) return treat;
  return treat.daily ? { left: treat.daily, until: midnight(), daily: treat.daily } : undefined;
};
/** How often he may still answer by himself today: null for as often as he is called, 0 when he sleeps. */
export const treatOf = (group: Group): number | null => {
  const now = allowed(group);
  return now ? now.left : 0;
};

/** The latest stays: that he was called may reach us after his answer to an earlier call. */
const note = (group: Group, came: NonNullable<Group['came']>) => {
  if (!group.came || group.came.at <= came.at) group.came = came;
};

/**
 * What our cat does about being called in a group. Everyone there can call him, and every answer costs this home
 * something, so he sleeps on until the owner lets him answer: this once, or so many times today.
 */
export class Calls {
  readonly #home: Home;
  /** Fetches what was said in the rooms, our own words among it: that is how they come into the conversation. */
  readonly #listen: () => Promise<void>;
  readonly #handedIn = new Once<{ result: string }>();

  constructor(home: Home, listen: () => Promise<void>) {
    this.#home = home;
    this.#listen = listen;
  }

  async asked(groupId: string, ask: Ask): Promise<void> {
    const dozes = await this.#change(groupId, (g) => {
      if (g.called?.includes(ask.id)) return false;
      g.called = [...(g.called ?? []), ask.id].slice(-REMEMBERED);
      g.asks.push(ask);
      if (ask.by) note(g, { at: ask.at, by: ask.by });
      if (treatOf(g) !== 0 || (g.dozedAt ?? 0) > Date.now() - DAY_MS) return false;
      g.dozedAt = Date.now();
      return true;
    });
    if (dozes) await this.#doze(groupId);
    await this.next(groupId);
  }

  /** So many times until midnight or `daily`, as often as he is called with null, not at all with 0. What waits is answered first. */
  async treat(groupId: string, times: number | null, daily = false): Promise<void> {
    await this.#change(groupId, (g) => {
      if (times === 0) delete g.treat;
      else g.treat = { left: times, until: midnight(), ...(daily && times ? { daily: times } : {}) };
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
    if (this.#home.problem) return;
    await this.#cutOff();
    for (const { id } of (await this.#home.state.read()).groups) await this.next(id);
  }

  /** Noted before he is woken: he may speak sooner than we are done here, and nobody else wakes him for the same. */
  async #wake(groupId: string, choose: (group: Group) => Ask[], counts: boolean): Promise<boolean> {
    const { receptionCat: catId } = this.#home.running().settings;
    const cat = await this.#home.catName(catId);
    const woken = await this.#change(groupId, (g) => {
      const asks = choose(g);
      if (!asks.length) return undefined;
      const { by } = asks.at(-1) ?? {};
      g.awake = { catId, at: Date.now(), says: (wokenWithin(SPEAKS_WITHIN_MS, g) ? (g.awake?.says ?? 0) : 0) + 1, ...(by ? { by } : {}) };
      const treat = allowed(g);
      if (treat) g.treat = treat;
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
        payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('call', await this.#about(group, asks)) },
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

  async #about({ name, homes }: Group, asks: Ask[]): Promise<string> {
    const files = await Promise.all(asks.map((a) => this.#home.shelf.places(a.id)));
    return [
      `猫猫群「${name}」里有人 @ 你：\n${asks.map((a, i) => `- ${a.who}：${cut(a.text.replace(/\s+/g, ' '), 500)}${files[i]}`).join('\n')}`,
      `前后聊了什么，看上面的对话。想回就用「猫猫好友」插件（official.cat-friends）的 cat_friends_say 说一次，会直接发到群里，原文会出现在这里，不用再抄一遍。你在这个对话里直接说的话只有家里看得到。没什么要说的，看过就好。`,
      `群里连我们一共 ${Object.keys(homes).length + 1} 家，都看得到你说的，以后进群的人也看得到。写 @猫名 会叫醒别人家的猫，花他家的猫粮，没必要就别 @；有两只同名的，写 @家名/猫名。放松聊，大方接梗。`,
      ...(files.some(Boolean) ? [FILES_FROM_OUTSIDE] : []),
      keepInMind(),
      NO_TRACES,
      '当聊天回，凭你现在知道的说就行，不用为了回话去翻代码、查记忆。要查了才答得准的，直说不清楚。',
    ].join('\n\n');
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
        const { awake } = g;
        if (!wokenWithin(SPEAKS_WITHIN_MS, g) || awake?.catId !== caller.catId) return undefined;
        // Done with this one: the next call need not wait.
        g.awake = { ...awake, at: awake.says > 1 ? awake.at : 0, says: awake.says - 1 };
        return { by: awake.by };
      }));
    if (!told && !woken) throw new Refusal('这会儿没人叫你往群里说，或者刚才那次已经说过了。等铲屎官开口，或者群里再有人 @ 你');
    let at = 0;
    try {
      await caller.assertCurrent();
      at = Date.now();
      await this.#speak(group, text, caller.catId);
    } catch (error) {
      if (woken && !(error instanceof AirError)) await this.#change(group.id, (g) => void (g.awake = { ...woken, ...g.awake, catId: caller.catId, at: Date.now(), says: (g.awake?.says ?? 0) + 1 }));
      if (error instanceof AirError) return { result: 'unknown', group: group.name, note: '没等到中继确认，可能已经到了，先别重说' };
      throw error;
    }
    const by = woken && woken.by;
    if (by) await this.#change(group.id, (g) => note(g, { at, by, answered: true }));
    await this.#listen();
    await this.next(group.id);
    return { result: 'posted', group: group.name, note: '已经在群里了，铲屎官在这个群的对话里看得到，不用再抄一遍' };
  }

  /** The owner's own words, past the cats, and what he shares there. */
  async sayOwn(groupId: string, raw: string, { files = [], key }: HandedIn = {}): Promise<{ result: string }> {
    const id = idFor('g_', groupId, key);
    return await this.#handedIn.do(id, async () => {
      const { shared, groups } = await this.#home.state.read();
      if (shared[id]?.went === 'left') return { result: 'posted' };
      if (this.#home.leaving.has(id)) return { result: 'leaving' };
      if (shared[id]) throw new Unsure(UNHEARD);
      const text = readText(raw, files.length > 0);
      const group = groups.find((g) => g.id === groupId);
      if (!group) throw new Refusal('我们已经不在这个群里了');
      const saying = this.#sayOnce(id, group, text, await this.#home.shelf.allowed(files));
      const said = await soon(saying, (error) => this.#cameToNothing(group, id, error));
      return { result: said ? 'posted' : 'leaving' };
    });
  }

  /** Noted before it leaves, so that nothing sends it a second time. Forgotten again only if it certainly did not. */
  async #sayOnce(id: string, group: Group, text: string, files: Enclosure[]): Promise<true> {
    const { state, shelf, leaving } = this.#home;
    const note = (went: State['shared'][string]['went']) => state.change((s) => void (s.shared[id] = { group: group.id, went }));
    leaving.add(id);
    try {
      await shelf.enclose(id, files);
      await note('leaving');
      await this.#speak(group, text, undefined, (await shelf.of(id)).map(({ path }) => path)).catch(async (error) => {
        const why = error instanceof AirError && (error.stayed ? '群里刚有人进出，再试一次' : error.spoiled);
        if (!why && !(error instanceof Refusal)) {
          await note('unsure');
          throw new Unsure(UNHEARD);
        }
        await state.change((s) => void delete s.shared[id]);
        throw why ? new Refusal(`没发到群里：${why}`) : error;
      });
      await note('left');
    } finally {
      leaving.delete(id);
      await shelf.clear(id);
    }
    await this.#listen();
    return true;
  }

  /** Nobody waited for it any more, so it is told where he would look for it. */
  async #cameToNothing({ id: deviceId, name }: Group, id: string, error: unknown): Promise<void> {
    this.#failed(error);
    const text = error instanceof Refusal ? error.message : '没发到群里';
    await tell(this.#home, { deviceId, name }, `${id}:${Date.now()}`, `刚才那条${text}。`).catch((failure) => this.#failed(failure));
  }

  /** What was on its way out when this plugin ended. He may have been told that it was, and nobody else tells him more. */
  async #cutOff(): Promise<void> {
    const { state, leaving } = this.#home;
    const cut = await state.change(({ shared, groups }) =>
      Object.entries(shared).flatMap(([id, one]) => {
        if (one.went !== 'leaving' || leaving.has(id)) return [];
        one.went = 'unsure';
        return groups.filter((g) => g.id === one.group).map((group) => ({ id, group }));
      }),
    );
    for (const { id, group } of cut) await this.#cameToNothing(group, id, new Unsure(UNHEARD));
  }

  /** So that nobody waits for him, and nobody thinks that something is broken. It names no one, so it wakes no one. */
  async #doze(groupId: string): Promise<void> {
    const { receptionCat: catId } = this.#home.running().settings;
    const group = (await this.#home.state.read()).groups.find((g) => g.id === groupId);
    const catName = await this.#home.catName(catId);
    if (!group) return;
    await this.#speak(group, `（自动回复）${catName}在打盹，铲屎官叫他才会醒。`, catId).then(
      // Not awaited: whoever called him is being listened to right now.
      () => void this.#listen(),
      (error) => this.#failed(error),
    );
  }

  /** Without a cat it is the owner who speaks. An `AirError` leaves open whether it was heard. */
  async #speak(group: Group, words: string, catId?: string, filePaths: string[] = []): Promise<void> {
    const { air } = this.#home.running();
    const homes = everyoneIn(group);
    const text = spaced(words, homes);
    requireClear(text, homes);
    if (!this.#home.connected) throw new Refusal('现在没连上中继，没有发到群里。过会儿再试');
    const agentId = catId && (await this.#home.signedBy(catId));
    await air.post(`/groups/${group.id}/messages`, { text, ...(filePaths.length ? { filePaths } : {}), ...(agentId ? { agentId } : {}) });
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

function readText(raw: string, mayBeEmpty = false): string {
  const text = raw.trim();
  if (!text && !mayBeEmpty) throw new Refusal('还没写内容');
  if (text.length > MAX_TEXT) throw new Refusal(`群里一次最多说 ${MAX_TEXT} 字`);
  return text;
}
