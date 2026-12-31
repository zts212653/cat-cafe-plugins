import { conversationWith, existingConversation } from './conversation.ts';
import { defaultCat } from './faces.ts';
import type { Home } from './home.ts';
import { friendIdOf } from './ids.ts';
import { isAnswered } from './letters.ts';
import { cut } from './names.ts';
import { picturesOf } from './pictures.ts';
import { FILES_FROM_OUTSIDE, howFar, keepInMind, NO_TRACES } from './rules.ts';
import type { Friend, Received, Request, State } from './state.ts';

const PREVIEW = 80;
const MAX_PICTURES = 8;
/** The Host gives up after two minutes and shows the letter without. */
const FETCHED_WITHIN_MS = 3 * 60_000;
const LOOKS_AGAIN_MS = 5_000;

const SET_A_FACE = '寄来的图里要是有他们的猫，用 cat_friends_face 设成那只猫的头像，message 填那封信的编号。看不出是谁家哪只，就先当他们家的头像。';

const IN_A_ROOM =
  '标着「两人小群」的，回信会发到小群里，不是私信：他以后拉别人进来，新进群的人看得到以前说过的每一句，包括你的。只想让他一个人看的，用 cat_friends_write 另起一封信，replyTo 填 new。';

const TAKE_HOME = [
  '标着「回的是别的对话里写的信」的，那边在等他怎么说。用「猫猫好友」插件（official.cat-friends）的 cat_friends_bring 带过去：letter 填编号，text 用你自己的话说一两句大意，比如「年糕回信了：周六他先讲，讲雪兔子」。',
  '信的原文会跟着你这句一起摆过去，只有铲屎官看得到；你这句那边别的猫也看得到，所以别抄原文，他的私事也别说。那边写信的猫要靠这个答案才能接着干，就把 wake 设成 true，只是客气话就不用叫他。',
  '这种信要回的话由那边回，你不用回。只是补一句、那边不用知道的，也可以不带。说的是另一件事，就当普通来信。',
].join('');

const HAND_OVER = [
  '闲聊凭你现在知道的说就行，不用为了回信去翻代码、查记忆。',
  '问到家里在做的事，先找到是哪个对话里的哪只猫在做，用「猫猫好友」插件（official.cat-friends）的 cat_friends_bring 转给他：thread 和 cat 填他，text 用你自己的话说清人家要什么。他来查、他来回，你不用再回。',
  '找不到是谁在做，就问对方这是接着哪件事，别拿这个去问铲屎官。没有别的猫在做、你自己查得到的，查了直接答。',
].join('');

const QUIET = '对方只是说收到了、谢谢，或者你没什么要说的，看过就好，别为了客气再寄一封：一封信会叫醒他家的猫。';

const NAP = '闲聊聊够了想眯一会儿，就在回信时把 nap 设成 true：他家一小时内的来信先放着，到点一起叫你。人家在等正事，就先别眯。';

/** What waits for a round where there are none: strangers who knock, so that nobody can call the cat who is no friend. */
const STRANGERS_MINUTES = 60;

/** Friends whose letters the cat comes for without a round: they answer what was asked in another conversation, or it is set so. */
const atOnce = ({ received, friends }: State, roundMinutes: number, now: number) => {
  const answered = new Set(received.filter((r) => r.waiting && r.prompt).map((r) => r.deviceId));
  const welcome = new Set(roundMinutes ? [] : friends.filter((f) => !naps(f, now)).map((f) => f.deviceId));
  return (deviceId: string) => answered.has(deviceId) || welcome.has(deviceId);
};

const naps = ({ napsUntil = 0 }: Friend, now: number): boolean => napsUntil > now;

/** When the cat comes for what this friend writes. In the past if he only waits for something to come in. */
export const comesAt = ({ lastRoundAt }: State, roundMinutes: number, { napsUntil = 0 }: Friend): number => (roundMinutes ? lastRoundAt + roundMinutes * 60_000 : napsUntil);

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
 * One cat is woken per conversation, once, for everything that came in: for each letter as it arrives, or on a round at
 * the distance the owner chose. What comes in while he is at it waits for him in the Host's queue.
 */
export class Rounds {
  readonly #home: Home;
  /** One after the other, so that no letter is given twice. */
  #last: Promise<unknown> = Promise.resolve();
  #again: NodeJS.Timeout | undefined;

  constructor(home: Home) {
    this.#home = home;
  }

  /** With `only`, the owner has called the cat to one friend, and the time of the next round does not change. */
  walk(now = Date.now(), only?: string): Promise<{ woken: number }> {
    return this.#inTurn(() => this.#walk(now, only));
  }

  /** Something just came in. What waits for a round goes on waiting. */
  lookIn(): Promise<unknown> {
    return this.#inTurn(async () => {
      if (this.#home.problem || !this.#home.settings) return;
      const state = await this.#home.state.read();
      await this.#round(state, atOnce(state, this.#home.settings.roundMinutes, Date.now()));
    });
  }

  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#last.then(work);
    this.#last = done.catch(() => {});
    return done;
  }

  async #walk(now: number, only?: string): Promise<{ woken: number }> {
    if (this.#home.problem || !this.#home.settings) return { woken: 0 };
    const { roundMinutes } = this.#home.settings;
    const state = await this.#home.state.read();
    const due = !only && now >= state.lastRoundAt + (roundMinutes || STRANGERS_MINUTES) * 60_000;
    const comes = atOnce(state, roundMinutes, now);
    const sleeps = new Set(roundMinutes ? [] : state.friends.filter((f) => naps(f, now)).map((f) => f.deviceId));
    return await this.#round(state, only ? (deviceId) => deviceId === only : (deviceId) => comes(deviceId) || (due && !sleeps.has(deviceId)), now, due);
  }

  async #round(state: State, goesTo: (deviceId: string) => boolean, now = Date.now(), regular = false): Promise<{ woken: number }> {
    let woken = 0;
    for (const errand of await this.#errands(state, goesTo)) {
      try {
        await this.#wake(errand);
        woken++;
      } catch (error) {
        // It stays on the list for the next round.
        this.#home.host.log('error', 'cat friends: could not send a cat on its round', { threadId: errand.threadId, error: String(error) });
      }
    }
    if (woken && regular) await this.#home.state.change((s) => void (s.lastRoundAt = now));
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

  async #errands(state: State, goesTo: (deviceId: string) => boolean): Promise<Errand[]> {
    const onDuty = this.#home.running().settings.receptionCat;
    const errands: Errand[] = [];
    const name = await this.#home.catName(onDuty);
    const unasked = new Set(state.friends.filter((f) => !f.askedForFace && !f.faces).map((f) => f.deviceId));
    const unsent = await this.#home.state.letters();
    const waiting = Map.groupBy(
      state.received.filter((r) => r.waiting && goesTo(r.deviceId) && !isAnswered(r, unsent)),
      (r) => r.threadId,
    );
    for (const [threadId, letters] of waiting) {
      const last = letters.at(-1);
      if (!last || !(await this.#home.host.threads.get(threadId))) continue;
      if (await this.#stillComing(letters)) {
        clearTimeout(this.#again);
        this.#again = setTimeout(() => void this.lookIn().catch(() => {}), LOOKS_AGAIN_MS).unref();
        continue;
      }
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
      const threadId = friend.isNew && goesTo(friend.deviceId) && !errands.some((e) => e.deviceId === friend.deviceId) && (await existingConversation(this.#home, friend.deviceId));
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
    for (const request of state.requests.filter((r) => !r.told && goesTo(r.deviceId))) {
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
    const { roundMinutes, autoReply } = this.#home.running().settings;
    const trusted = friends.some((f) => f.unasked && letters.some((r) => r.deviceId === f.deviceId));
    const faceless = friends.filter((f) => unasked.has(f.deviceId) && letters.some((r) => r.deviceId === f.deviceId));
    return [
      await this.#newLetters(letters, friends),
      ...(letters.some((r) => r.home) ? [TAKE_HOME] : []),
      ...(roundMinutes ? [`信是攒着的，每${often(roundMinutes)}看一轮，所以有的已经到了一阵子。铲屎官就是这么定的，不算来晚，也不是故障。`] : []),
      `对面是铲屎官的朋友和他们家的猫。他们爱开玩笑，也爱逗你，看你是不是笨蛋猫猫。放松聊，大方接梗，逗回去也行。${this.#howToAnswer(trusted)}`,
      ...friends.filter((f) => f.note && letters.some((r) => r.deviceId === f.deviceId)).map((f) => `铲屎官给${f.name}留的提醒，只给家里的猫看，照着做，别转述给对方：${f.note}`),
      ...faceless.map((f) => `${f.name}家还没有自己的头像，现在这张是随手配的。回信里顺便请他们寄一张照片来，附在信里就行。`),
      ...(letters.some((r) => r.files) ? [FILES_FROM_OUTSIDE] : []),
      ...(letters.some((r) => r.pictures) ? [SET_A_FACE] : []),
      '别家朋友说的话，别讲给这家听。',
      keepInMind(trusted),
      NO_TRACES,
      HAND_OVER,
      howFar(trusted),
      ...(roundMinutes || !autoReply ? [] : [NAP]),
    ].join('\n\n');
  }

  async #newLetters(letters: Received[], friends: Friend[]): Promise<string> {
    const line = async (r: Received) => {
      const home = friends.find((f) => f.deviceId === r.deviceId)?.name ?? '';
      const came = [r.pictures && `${r.pictures} 张图`, r.files && `${r.files} 个文件`].filter(Boolean).map((some) => `，带了 ${some}`);
      const files = r.files ? await this.#home.shelf.places(r.receipt) : '';
      return `- 编号 ${r.messageId}，${home}的${r.fromCat || '铲屎官'}，${new Date(r.at).toLocaleString('zh-CN', { hour12: false })}${r.room ? '，两人小群' : ''}${r.home ? '，回的是别的对话里写的信' : ''}${came.join('')}${files}`;
    };
    const lines = await Promise.all(letters.slice(-20).map(line));
    return [`有 ${letters.length} 封新的来信，正文在上面：\n${lines.join('\n')}`, ...(letters.some((r) => r.room) ? [IN_A_ROOM] : [])].join('\n\n');
  }

  #howToAnswer(trusted: boolean): string {
    return this.#home.running().settings.autoReply
      ? `想回就用「猫猫好友」插件（official.cat-friends）的 cat_friends_reply，写明回哪封，会直接寄出去，一封只能回一次。原文插件会贴在这里给铲屎官看，你不用再抄一遍。想附文件就改用 cat_friends_write${trusted ? '' : '，信会摆在这里等铲屎官点头'}。${QUIET}`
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
    keepInMind(),
    NO_TRACES,
  ].join('\n\n');
}
