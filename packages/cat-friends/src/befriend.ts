import { AirError } from './air/program.ts';
import type { AirRequest } from './air/shapes.ts';
import { requestId, settled } from './envelope.ts';
import type { Caller } from './host.ts';
import type { Home } from './home.ts';
import { friendIdOf, readFriendId } from './ids.ts';
import { clean } from './names.ts';
import { requireOwnerMessage } from './owner.ts';
import { Refusal } from './refusal.ts';
import type { Request } from './state.ts';

type Gate = () => Promise<unknown>;

/** Becoming friends by 猫咖号, with the other side's consent. The program behind this plugin asks and answers for us. */
export class Befriend {
  readonly #home: Home;
  readonly #listen: () => Promise<void>;

  constructor(home: Home, listen: () => Promise<void>) {
    this.#home = home;
    this.#listen = listen;
  }

  /** Without `caller` the owner did it himself, on the page. `calledThere` is what the home goes by where he found it. */
  async add(text: string, note: string | undefined, caller?: Caller, calledThere = '') {
    const owner: Gate = async () => caller && (await requireOwnerMessage(this.#home.host, caller));
    await owner();
    const { air, deviceId: ours } = this.#home.running();
    const deviceId = readFriendId(text);
    if (deviceId === ours) throw new Refusal('这是自己家的猫咖号', 'own-code');
    if (!deviceId) throw new Refusal('没找到猫咖号。猫咖号长这样：XXXX-XXXX-XXXX-XXXX', 'no-code');
    const theirs = (await this.#home.state.read()).requests.find((r) => r.deviceId === deviceId && r.by === 'them' && !r.outcome);
    if (theirs) return await this.settle(deviceId, true, owner);
    // A request of ours that they turned down makes room for the next one.
    await this.#home.state.change((s) => void (s.requests = s.requests.filter((r) => r.deviceId !== deviceId || !r.outcome)));
    const asked = await air.post<{ status: 'accepted' | 'pending' | 'queued'; request?: AirRequest }>('/friends/add', { code: friendIdOf(deviceId), note: clean(note, 120) }).catch((error) => {
      if (!(error instanceof AirError)) throw error;
      // Their "no" usually comes as they wrote it, with the same status as any other.
      if (error.status === 403 || error.message.includes('接收好友申请')) throw new Refusal('对方现在不收好友申请', 'closed');
      if (error.status === 400) throw new Refusal(`没有加上：${error.message}`);
      throw new Refusal(`没等到对方的回应，申请可能没有发出去（${error.message}）。过会儿再试`, 'no-answer');
    });
    await this.#listen();
    if (asked.status === 'accepted') return await this.#added(deviceId);
    const name = await this.#home.state.change((s) => {
      const request = s.requests.find((r) => r.deviceId === deviceId && r.by === 'us');
      if (request && calledThere && request.name === friendIdOf(deviceId)) request.name = clean(calledThere, 48);
      if (request && caller) request.askedIn = { threadId: caller.threadId, catId: caller.catId };
      return request?.name ?? friendIdOf(deviceId);
    });
    const waits = this.#home.connected ? '中继没见过这个猫咖号：可能抄错了，也可能他还没连上来过。等他连上来，申请会自动递过去' : '现在没连上中继，申请先留在家里，连上了会自动递过去';
    const came = { delivered: '申请送到了，等对方同意', mailbox: '对方现在不在线，申请留在中继上，他一周内上线就会收到', local: waits }[asked.request?.delivery ?? 'local'];
    return { requested: name, friendId: friendIdOf(deviceId), next: `${came}。侧栏「好友」里已经有「${name}」的对话` };
  }

  /** The owner says yes or no to someone who asked. */
  async settle(who: string, accept: boolean, owner: Gate) {
    await owner();
    const { air } = this.#home.running();
    const { requests } = await this.#home.state.read();
    const wanted = readFriendId(who) ?? who.trim();
    const matches = requests.filter((r) => r.by === 'them' && !r.outcome && (r.deviceId === wanted || r.name === wanted));
    const [request] = matches;
    if (!request) throw new Refusal(`没有「${who}」的好友申请，可能对方已经撤回了`, 'gone');
    if (matches.length > 1) throw new Refusal(`有 ${matches.length} 份申请都叫「${who}」，改填猫咖号：${matches.map((r) => friendIdOf(r.deviceId)).join('；')}`);
    const { deviceId, name } = request;
    if (!accept) {
      await this.#home.state.change((s) => s.requests.filter((r) => isSame(r, request)).forEach((r) => (r.outcome = 'declined')));
      await air.post(`/friends/requests/${deviceId}/reject`).catch(() => {});
      return { rejected: name };
    }
    await air.post(`/friends/requests/${deviceId}/accept`).catch(async (error) => {
      if (!(error instanceof AirError)) throw error;
      await this.#listen();
      if (error.status === 404 || error.status === 409) throw new Refusal(`${name}已经撤回了申请`, 'gone');
      throw new Refusal(`${name}家没有回应，还没加上。过会儿再试`, 'no-answer');
    });
    await this.#listen();
    return await this.#added(deviceId);
  }

  /** The owner takes back a request of ours. */
  async withdraw(deviceId: string): Promise<void> {
    const request = (await this.#home.state.read()).requests.find((r) => r.deviceId === deviceId && r.by === 'us' && !r.outcome);
    if (!request) return;
    await this.#home.running().air.delete(`/friends/requests/${deviceId}`);
    await this.#home.state.change((s) => {
      s.requests = s.requests.filter((r) => !isSame(r, request));
      s.fates.push(settled(deviceId, requestId(request), { end: 'withdrawn' }));
    });
  }

  async #added(deviceId: string) {
    const friend = (await this.#home.state.read()).friends.find((f) => f.deviceId === deviceId);
    return { added: friend?.name ?? friendIdOf(deviceId), cats: friend?.cats.map((c) => c.name) ?? [], friendId: friendIdOf(deviceId) };
  }
}

const isSame = (a: Request, b: Request) => a.deviceId === b.deviceId && a.by === b.by && a.at === b.at;
