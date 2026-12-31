import { type Envelope, IN_A_ROOM, PLUGIN } from './envelope.ts';
import type { Home } from './home.ts';
import type { Caller } from './host.ts';
import { elementsOf } from './message.ts';
import { isAtHome } from './letters.ts';
import { Refusal } from './refusal.ts';
import { FILES_FROM_OUTSIDE, howFar, keepInMind, NO_TRACES } from './rules.ts';
import type { Friend, Origin, Received } from './state.ts';

/** The gist, not the letter: other cats read what is said in that conversation. */
const MAX_GIST = 1000;
/** If the cat on duty has not come for a first answer by then, it is laid there without his words. */
const WAITS_MS = 15 * 60_000;

/** What the Host draws where an answer is taken home: who brought it, and under his words the letter itself, for the owner only. */
export interface Brought {
  /** Our cat that brought it. Without him it came by itself. */
  by?: string;
  letter: Envelope;
  /** Where the letter lies. The words in it are not in this message, so no cat reads them here. */
  thread: string;
  message: string;
}

/**
 * Takes a letter to where our cats work: an answer to the conversation in which it was asked for, and what a friend wants
 * of himself to the cat who sees to such things. The letter stays in the friend's own, where only the owner and the cat
 * on duty read it; over there he tells in his own words what it says.
 */
export class Homeward {
  readonly #home: Home;

  constructor(home: Home) {
    this.#home = home;
  }

  async bring(input: { letter: string; text: string; wake?: boolean; thread?: string; cat?: string }, caller: Caller) {
    const text = input.text.trim().toWellFormed();
    if (!text) throw new Refusal('还没写他说了什么');
    if (text.length > MAX_GIST) throw new Refusal(`太长了，说清大意就行（最多 ${MAX_GIST} 字）。原文别抄：那个对话里别的猫也看得到你这句，信铲屎官自己会看`);
    const { received: letters } = await this.#home.state.read();
    const received = letters.find((r) => r.messageId === input.letter.trim() && r.threadId === caller.threadId);
    if (!received) throw new Refusal(`这个对话里没有编号 ${input.letter} 的来信`);
    if (caller.catId !== this.#home.running().settings.receptionCat && caller.catId !== received.givenTo) throw new Refusal('带信是值班猫的事');
    if (received.brought) throw new Refusal('这封已经带过去了');
    if (input.thread || input.cat) return await this.#handOver(received, { thread: input.thread?.trim() ?? '', cat: input.cat?.trim() ?? '', text }, caller);
    // What a friend adds to a letter that was handed over goes the same way.
    const { home, exchangeId, room } = received;
    if (input.wake && home?.catId && exchangeId && !room && letters.some((r) => r.handed && r.exchangeId === exchangeId && r.home?.threadId === home.threadId && r.home.catId === home.catId))
      return await this.#handOver(received, { thread: home.threadId, cat: home.catId, text }, caller);
    if (!home) throw new Refusal('这封回的不是别的对话里写的信。要转给正在做这件事的猫，thread 填他在的对话，cat 填他的猫 ID');
    await caller.assertCurrent();
    if (!(await this.#take(received, { by: caller.catId, text, wake: input.wake === true }))) throw new Refusal('这封已经带过去了');
    return { result: 'brought', note: '那个对话里已经有了：你这句，下面是信，信只有铲屎官看得到。这里不用再说一遍' };
  }

  /** Our cat over there answers the friend from then on, so he is told all he needs for that. */
  async #handOver(received: Received, { thread, cat, text }: { thread: string; cat: string; text: string }, caller: Caller) {
    const { host, state } = this.#home;
    if (!thread || !cat) throw new Refusal('thread 和 cat 要一起填：他在的对话，和他的猫 ID');
    if (host.members && !(await host.members.get(cat))) throw new Refusal(`家里没有 ID 是 ${cat} 的猫`);
    const now = await state.read();
    const friend = now.friends.find((f) => f.deviceId === received.deviceId);
    if (!friend) throw new Refusal('这位好友刚被删掉了');
    if (!(await host.threads.get(thread)) || !isAtHome(now, thread)) throw new Refusal('thread 要填家里的一个对话，不能是和朋友说话的那种');
    await caller.assertCurrent();
    const [by, name] = [await this.#home.catName(caller.catId), await this.#home.catName(cat)];
    const { receipt, exchangeId, room } = received;
    const note = (one: Pick<Received, 'home' | 'handed'>, origin: Origin | undefined) =>
      state.change((s) => {
        for (const r of s.received) if (r.receipt === receipt) Object.assign(r, one);
        // What the friend adds to it belongs there too. In the room for two, and one to one, he talks about anything.
        if (room || !exchangeId) return;
        if (origin) s.origins[exchangeId] = origin;
        else delete s.origins[exchangeId];
      });
    const home = { threadId: thread, catId: cat };
    // Before he is woken: he may answer sooner than we are done here.
    await note({ home, handed: true }, { ...home, deviceId: friend.deviceId, at: Date.now(), heard: true });
    try {
      await host.messaging.send({
        threadId: thread,
        idempotencyKey: `cat-friends:handed:${receipt}:${thread}:${cat}`,
        identity: PLUGIN.id,
        wake: { catId: cat, exact: true },
        sender: PLUGIN,
        payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('handed', await this.#about(received, friend, by, text)) },
        meta: { aside: `${by}把${friend.name}的来信转给${name}` },
      });
    } catch (error) {
      host.log('error', 'cat friends: could not hand over a letter', { error: String(error) });
      await note({ home: received.home, handed: undefined }, now.origins[exchangeId]);
      throw new Refusal(`这会儿叫不到${name}。换一只在做这件事的猫，或者你先答能答的`);
    }
    await this.#take({ ...received, home }, { by: caller.catId, text, wake: false });
    return { result: 'handed', note: `${name}已经去看了，他查清楚直接回给对方。信和你这句都摆在那个对话里，这里不用再回` };
  }

  async #about({ messageId, receipt, fromCat, files, room }: Received, friend: Friend, by: string, text: string): Promise<string> {
    const { autoReply } = this.#home.running().settings;
    return [
      `${friend.name}的${fromCat || '铲屎官'}来信，${by}转给你，因为这件事是你在做：\n${text}${files ? await this.#home.shelf.places(receipt) : ''}`,
      `你查清楚，直接回给他：用「猫猫好友」插件（official.cat-friends）的 cat_friends_write，friend 填「${friend.name}」，replyTo 填 ${messageId}。${friend.unasked ? '信和附的文件会直接寄出去，不用先问铲屎官' : autoReply ? '信会直接寄出去，不用先问铲屎官；附了文件的会先摆出来等他点「寄出」' : '信会摆出来等铲屎官点「寄出」'}。${room ? '这是两人小群，以后进群的人也看得到你写的。' : ''}信的原文只有铲屎官和${by}看，你要问细节就写信问对方。这件事不归你管，就说一声该找谁。`,
      howFar(Boolean(friend.unasked)),
      ...(friend.note ? [`铲屎官给${friend.name}留的提醒，只给家里的猫看，照着做，别转述给对方：${friend.note}`] : []),
      ...(files ? [FILES_FROM_OUTSIDE] : []),
      keepInMind(Boolean(friend.unasked)),
      NO_TRACES,
    ].join('\n\n');
  }

  /** First answers that nobody came for. The owner still sees them where he asked. */
  async overdue(now = Date.now()): Promise<void> {
    const { received } = await this.#home.state.read();
    for (const one of received) if (one.prompt && !one.brought && one.at < now - WAITS_MS) await this.#take(one, { text: `${one.fromCat || '他的铲屎官'}回信了。`, wake: false });
  }

  /** False if it is there already. */
  async #take(received: Received, { by, text, wake }: { by?: string; text: string; wake: boolean }): Promise<boolean> {
    const { host, state } = this.#home;
    const { receipt, messageId, deviceId, threadId, home, fromCat, room, at } = received;
    const mark = (brought: boolean) =>
      state.change((s) => {
        const one = s.received.find((r) => r.receipt === receipt);
        const changes = one && Boolean(one.brought) !== brought;
        if (changes) one.brought = brought;
        return Boolean(changes);
      });
    if (!home || !(await mark(true))) return false;
    const friend = (await state.read()).friends.find((f) => f.deviceId === deviceId);
    const letter: Envelope = { id: receipt, from: fromCat || '铲屎官', home: friend?.name ?? '', at, ...(room ? { note: IN_A_ROOM } : {}) };
    const brought: Brought = { ...(by ? { by } : {}), letter, thread: threadId, message: messageId };
    const name = by && (await this.#home.catName(by));
    const lay = (catId?: string) =>
      host.messaging.send({
        threadId: home.threadId,
        idempotencyKey: `cat-friends:brought:${receipt}`,
        identity: PLUGIN.id,
        sender: { ...PLUGIN, ...(name ? { name } : {}) },
        payload: { provenance: { epistemicStatus: 'observation' }, elements: elementsOf('gist', text) },
        ...(catId ? { wake: { catId, exact: true as const } } : {}),
        meta: { brought },
      });
    // He who wrote goes on with it, if it was one of our cats and not the one who brings it.
    const next = wake && home.catId && home.catId !== by ? home.catId : undefined;
    try {
      // If that cat is away, the owner can still read it there.
      await (next ? lay(next).catch(() => lay()) : lay());
    } catch (error) {
      await mark(false);
      throw error;
    }
    return true;
  }
}
