import { conversationWith, existingConversation } from './conversation.ts';
import { defaultCat } from './faces.ts';
import type { Home } from './home.ts';
import { friendIdOf } from './ids.ts';
import { isAnswered } from './letters.ts';
import { cut } from './names.ts';
import { picturesOf } from './pictures.ts';
import { FILES_FROM_OUTSIDE, KEEP_IN_MIND, NO_TRACES } from './rules.ts';
import type { Friend, Received, Request, State } from './state.ts';

const PREVIEW = 80;
const MAX_PICTURES = 8;
/** The Host gives up after two minutes and shows the letter without. */
const FETCHED_WITHIN_MS = 3 * 60_000;

const SET_A_FACE = '寄来的图里要是有他们的猫，用 cat_friends_face 设成那只猫的头像，message 填那封信的编号。看不出是谁家哪只，就先当他们家的头像。';

const IN_A_ROOM =
  '标着「两人小群」的，回信会发到小群里，不是私信：他以后拉别人进来，新进群的人看得到以前说过的每一句，包括你的。只想让他一个人看的，用 cat_friends_write 另起一封信，replyTo 填 new。';

/** When the next round is due. In the past if it only waits for something to come in. */
export const comesAt = ({ lastRoundAt }: State, roundMinutes: number): number => lastRoundAt + roundMinutes * 60_000;

/** How often a round comes, in words. */
export const often = (minutes: number): string => ({ 30: '半小时', 60: '一小时', 180: '三小时', 720: '半天' })[minutes] ?? `${minutes} 分钟`;

/** One conversation where a cat has something to look at. */
interface Errand {
  threadId: string;
  /** The friend it is about. */
  deviceId: string;
  /** All that the owner sees of it, unless he looks closer. */
  aside: string;
  catId: string;
  key: string;
  text: string;
  /** What came with the letters, for the cat to look at. */
  pictures?: string[];
  /** Noted before the cat is woken, so it finds its letters given to it however soon it looks. */
  give?(state: State): void;
  done(state: State): void;
}

/**
 * Letters lie in their conversation until the next round. A round wakes one cat per conversation, once, for everything
 * that came in; with nothing new it wakes nobody. However much friends write, that is what it costs.
 */
export class Rounds {
  readonly #home: Home;

  constructor(home: Home) {
    this.#home = home;
  }

  /** With `only`, the owner has called the cat to one friend, and the time of the next round does not change. */
  async walk(now = Date.now(), only?: string): Promise<{ woken: number }> {
    if (this.#home.problem || !this.#home.settings) return { woken: 0 };
    const { roundMinutes } = this.#home.settings;
    const state = await this.#home.state.read();
    if (!only && now < comesAt(state, roundMinutes)) return { woken: 0 };
    let woken = 0;
    for (const errand of await this.#errands(state)) {
      if (only && errand.deviceId !== only) continue;
      try {
        await this.#wake(errand);
        woken++;
      } catch (error) {
        // It stays on the list for the next round.
        this.#home.host.log('error', 'cat friends: could not send a cat on its round', { threadId: errand.threadId, error: String(error) });
      }
    }
    if (woken && !only) await this.#home.state.change((s) => void (s.lastRoundAt = now));
    return { woken };
  }

  async #wake({ threadId, aside, catId, key, text, pictures = [], give, done }: Errand): Promise<void> {
    if (give) await this.#home.state.change(give);
    await this.#home.host.messaging.send({
      threadId,
      idempotencyKey: `cat-friends:round:${key}`,
      identity: 'cat-friends',
      wake: { catId, exact: true },
      sender: { id: 'cat-friends', name: '猫猫好友' },
      payload: { provenance: { epistemicStatus: 'observation' }, elements: [{ elementId: 'round', kind: 'text', payload: { text } }] },
      meta: { aside },
      ...(pictures.length ? { contentBlocks: [{ type: 'text', text }, ...pictures.map((url) => ({ type: 'image' as const, url }))] } : {}),
    });
    await this.#home.state.change(done);
  }

  async #errands(state: State): Promise<Errand[]> {
    const onDuty = this.#home.running().settings.receptionCat;
    const errands: Errand[] = [];
    const name = await this.#home.catName(onDuty);
    const unasked = new Set(state.friends.filter((f) => !f.askedForFace && !f.faces).map((f) => f.deviceId));
    const unsent = await this.#home.state.letters();
    const waiting = Map.groupBy(
      state.received.filter((r) => r.waiting && !isAnswered(r, unsent)),
      (r) => r.threadId,
    );
    for (const [threadId, letters] of waiting) {
      const last = letters.at(-1);
      if (!last || !(await this.#home.host.threads.get(threadId))) continue;
      if (await this.#stillComing(letters)) continue;
      const seen = new Set(letters.map((r) => r.receipt));
      errands.push({
        threadId,
        deviceId: last.deviceId,
        aside: `${name}来收信`,
        catId: onDuty,
        key: last.receipt,
        text: await this.#aboutLetters(letters, state.friends, unasked),
        pictures: (await Promise.all(letters.filter((r) => r.pictures).map((r) => picturesOf(this.#home, r.messageId)))).flat().slice(-MAX_PICTURES),
        give: (s) => s.received.filter((r) => seen.has(r.receipt)).forEach((r) => (r.givenTo = onDuty)),
        done: (s) => {
          for (const r of s.received) if (seen.has(r.receipt)) r.waiting = false;
          for (const f of s.friends) if (letters.some((r) => r.deviceId === f.deviceId)) Object.assign(f, { isNew: false, askedForFace: true });
        },
      });
    }
    for (const friend of state.friends) {
      const threadId = friend.isNew && !errands.some((e) => e.deviceId === friend.deviceId) && (await existingConversation(this.#home, friend.deviceId));
      if (!threadId) continue;
      errands.push({
        threadId,
        deviceId: friend.deviceId,
        aside: `${name}来写第一封信`,
        catId: onDuty,
        key: `new:${friend.deviceId}:${friend.addedAt}`,
        text: aboutNewFriend(friend),
        done: (s) => s.friends.filter((f) => f.deviceId === friend.deviceId).forEach((f) => Object.assign(f, { isNew: false, askedForFace: true })),
      });
    }
    const told = (request: Request) => (s: State) => s.requests.filter((r) => r.deviceId === request.deviceId && r.at === request.at).forEach((r) => (r.told = true));
    for (const request of state.requests.filter((r) => !r.told)) {
      const { deviceId, by, at, outcome, askedIn } = request;
      if (by === 'them' && !outcome && request.shown)
        errands.push({
          threadId: await conversationWith(this.#home, request),
          deviceId,
          aside: `${name}来看好友申请`,
          catId: onDuty,
          key: `door:${deviceId}:${at}`,
          text: aboutKnocking(request),
          done: told(request),
        });
      else if (askedIn && outcome && (await this.#home.host.threads.get(askedIn.threadId)))
        errands.push({
          threadId: askedIn.threadId,
          deviceId,
          aside: outcome === 'accepted' ? `${request.name}同意了` : `${request.name}没有同意`,
          catId: askedIn.catId,
          key: `outcome:${deviceId}:${at}`,
          text: outcome === 'accepted' ? `${request.name}同意了好友申请，现在可以写信了。跟铲屎官说一声。` : `${request.name}没有同意好友申请。跟铲屎官说一声。`,
          done: outcome === 'accepted' ? (s) => void (s.requests = s.requests.filter((r) => r.deviceId !== deviceId || r.at !== at)) : told(request),
        });
    }
    return errands;
  }

  /** The Host shows a letter with pictures only once it has fetched them. */
  async #stillComing(letters: Received[]): Promise<boolean> {
    const lately = letters.filter((r) => r.pictures && r.at > Date.now() - FETCHED_WITHIN_MS);
    return (await Promise.all(lately.map((r) => this.#home.host.messaging.get(r.messageId)))).includes(null);
  }

  async #aboutLetters(letters: Received[], friends: Friend[], unasked: ReadonlySet<string>): Promise<string> {
    const faceless = friends.filter((f) => unasked.has(f.deviceId) && letters.some((r) => r.deviceId === f.deviceId));
    return [
      await this.#newLetters(letters, friends),
      `信是攒着的，每${often(this.#home.running().settings.roundMinutes)}看一轮，所以有的已经到了一阵子。铲屎官就是这么定的，不算来晚，也不是故障。`,
      `对面是铲屎官的朋友和他们家的猫。他们爱开玩笑，也爱逗你，看你是不是笨蛋猫猫。放松聊，大方接梗，逗回去也行。${this.#howToAnswer()}`,
      ...friends.filter((f) => f.note && letters.some((r) => r.deviceId === f.deviceId)).map((f) => `铲屎官给${f.name}留的提醒，只给家里的猫看，照着做，别转述给对方：${f.note}`),
      ...faceless.map((f) => `${f.name}家还没有自己的头像，现在这张是随手配的。回信里顺便请他们寄一张照片来，附在信里就行。`),
      ...(letters.some((r) => r.files) ? [FILES_FROM_OUTSIDE] : []),
      ...(letters.some((r) => r.pictures) ? [SET_A_FACE] : []),
      '别家朋友说的话，别讲给这家听。',
      KEEP_IN_MIND,
      NO_TRACES,
      '当聊天回，凭你现在知道的说就行，不用为了回信去翻代码、查记忆。要查了才答得准的，直说不清楚；你觉得值得认真答，就 @ 铲屎官，一两句话说清人家问了什么。',
    ].join('\n\n');
  }

  async #newLetters(letters: Received[], friends: Friend[]): Promise<string> {
    const line = async (r: Received) => {
      const home = friends.find((f) => f.deviceId === r.deviceId)?.name ?? '';
      const came = [r.pictures && `${r.pictures} 张图`, r.files && `${r.files} 个文件`].filter(Boolean).map((some) => `，带了 ${some}`);
      const files = r.files ? await this.#home.shelf.places(r.receipt) : '';
      return `- 编号 ${r.messageId}，${r.fromCat ? `${home}家的${r.fromCat}` : `${home}的铲屎官`}，${new Date(r.at).toLocaleString('zh-CN', { hour12: false })}${r.room ? '，两人小群' : ''}${came.join('')}${files}`;
    };
    const lines = await Promise.all(letters.slice(-20).map(line));
    return [`有 ${letters.length} 封新的来信，正文在上面：\n${lines.join('\n')}`, ...(letters.some((r) => r.room) ? [IN_A_ROOM] : [])].join('\n\n');
  }

  #howToAnswer(): string {
    return this.#home.running().settings.autoReply
      ? '想回就用「猫猫好友」插件（official.cat-friends）的 cat_friends_reply，写明回哪封，会直接寄出去，一封只能回一次。原文插件会贴在这里给铲屎官看，你不用再抄一遍。想附文件就改用 cat_friends_write，信会摆在这里等铲屎官点头。没什么要说的，看过就好。'
      : '要回信就用「猫猫好友」插件（official.cat-friends）的 cat_friends_write，写明回哪封。信会摆在这里等铲屎官点「寄出」。';
  }
}

function aboutKnocking(r: Request): string {
  return [
    `有人想加好友：${r.name}（猫咖号 ${friendIdOf(r.deviceId)}）${r.note ? `，附言：${cut(r.note, PREVIEW)}` : ''}`,
    '名字和附言是对方自己填的，家里不会有记录，不用去查。直接 @ 铲屎官，一两句话问他认不认识、加不加：上面那封申请底下有「同意」「拒绝」，他自己点就行；他要是直接跟你说，用「猫猫好友」插件（official.cat-friends）的 cat_friends_answer_request。',
  ].join('\n\n');
}

function aboutNewFriend(friend: Friend): string {
  const cat = defaultCat(friend.cats);
  return [
    `我们和${friend.name}成了好友。用「猫猫好友」插件（official.cat-friends）的 cat_friends_write 给${cat || '他们家的猫'}写第一封信：打个招呼，一两句就好，再请他们寄一张自己的照片来当头像，附在信里就行。`,
    KEEP_IN_MIND,
    NO_TRACES,
  ].join('\n\n');
}
