import { join } from 'node:path';
import { keepCopy, putBack, tidy } from './air/copies.ts';
import { moveIn } from './air/move.ts';
import { isNewer, latest, programIn, VERSION } from './air/release.ts';
import type { AirGroup, AirPeople } from './air/shapes.ts';
import type { Home, Settings } from './home.ts';
import { rehearse } from './rehearsal.ts';

const DAY_MS = 24 * 60 * 60_000;

/** Which version to run, and where it lies, when this is a rehearsal itself. It does not look for another then. */
export interface Rehearsed {
  programs: string;
  version: string;
}

/** Keeps the program behind this plugin running on our home, and moves on when its project does. */
export class Engine {
  readonly #home: Home;
  readonly #rehearsed: Rehearsed | undefined;
  /** Starts and stops happen one after the other. Counting them tells one that was overtaken. */
  #turn = 0;
  #turning: Promise<void> = Promise.resolve();
  #opening = 0;
  #wanted = new AbortController();

  constructor(home: Home, rehearsed?: Rehearsed) {
    this.#home = home;
    this.#rehearsed = rehearsed;
  }

  /** Tells later whether nobody started or stopped it since. */
  unchanged(): () => boolean {
    const turn = this.#turn;
    return () => turn === this.#turn;
  }

  /** It ended, or could not start. Once it is up, what came in meanwhile is seen to right away. */
  keepGoing(): void {
    const { settings, air } = this.#home;
    if (settings && !air.running && !this.#opening) this.open(settings);
  }

  /** With `next` it moves on to that version, and back if it does not get there with all it has. */
  open(settings: Settings, next?: string): void {
    const home = this.#home;
    const place = join(home.host.dataPath, 'air');
    const { programs, version: made } = this.#rehearsed ?? { programs: join(place, 'programs'), version: VERSION };
    const turn = ++this.#turn;
    const { signal } = (this.#wanted = new AbortController());
    home.problem = '后台程序正在启动。第一次要先下载，等一两分钟';
    this.#opening++;
    this.#turning = this.#turning
      .then(async () => {
        const held = next && (await this.#held());
        await home.air.stop();
        const directory = join(place, 'home');
        const last = (await home.state.read()).air?.version ?? made;
        const version = next ?? (isNewer(made, last) ? made : last);
        const program = await programIn(programs, version, signal);
        if (turn !== this.#turn) return;
        const before = await home.state.before();
        if (before) await home.state.begin({ ...(await moveIn(home.air, program, directory, join(home.host.dataPath, 'identity.key'), before, settings, (catId) => home.signedBy(catId))), air: { version, lookedAt: Date.now() } });
        await putBack(place, last);
        if (version !== last) await keepCopy(place, last);
        await home.air.start(program, directory);
        await this.#introduce(settings);
        if (next && (await this.#held()) !== held) throw new Error('猫咖号、好友和群没有都跟过去');
        if (turn !== this.#turn) return;
        if (version !== last) await home.state.change((s) => void (s.air = { version, lookedAt: s.air?.lookedAt ?? 0 }));
        home.problem = null;
        home.air.onNews();
        if (version !== last) await tidy(place, [version, last]);
      })
      .catch(async (error: Error) => {
        home.host.log('error', 'cat friends: start failed', { error: String(error), next });
        await home.air.stop();
        if (turn !== this.#turn) return;
        home.problem = error.message;
        if (!next) return;
        await this.#refuse(next, error);
        this.open(settings);
      })
      .finally(() => this.#opening--);
  }

  /** Who we are to others, and those we would miss. */
  async #held(): Promise<string> {
    const { air } = this.#home;
    const [{ deviceId, friends }, { groups }] = await Promise.all([air.get<AirPeople>('/friends'), air.get<{ groups: AirGroup[] }>('/groups')]);
    return [deviceId, ...friends.map((f) => f.deviceId).sort(), ...groups.map((g) => g.id).sort()].join();
  }

  #refuse(version: string, { message }: Error): Promise<void> {
    return this.#home.state.change((s) => void (s.air = { version: VERSION, lookedAt: 0, ...s.air, refused: { version, why: message } }));
  }

  /**
   * Once a day: friends move on to newer versions of that program, so this home has to as well. A new one first goes
   * through all that this plugin does with it, among homes that nobody knows; ours stays as it is until that went well.
   */
  async follow(): Promise<void> {
    const { state, host, problem } = this.#home;
    const { version, lookedAt } = (await state.read()).air ?? { version: VERSION, lookedAt: 0 };
    if (this.#rehearsed || problem || lookedAt > Date.now() - DAY_MS) return;
    await state.change((s) => void (s.air = { version, lookedAt: Date.now() }));
    const next = await latest();
    if (!isNewer(next, version)) return;
    try {
      await rehearse(join(host.dataPath, 'air/programs'), next, join(host.dataPath, 'air/rehearsal'));
    } catch (error) {
      host.log('error', 'cat friends: a newer version of clowder-ai does not work here', { next, error: String(error) });
      return await this.#refuse(next, error as Error);
    }
    if (this.#home.settings) this.open(this.#home.settings, next);
  }

  /** What others learn about this home: its name, the cat on duty, and whoever has written to them. */
  async #introduce({ homeName, receptionCat, relayUrl, openDoor }: Settings): Promise<void> {
    const { air } = this.#home;
    await air.put('/relay/config', { relayUrl, deviceName: homeName });
    await air.patch('/friends/profile', { activated: true, displayName: homeName, acceptRequests: openDoor, lanEnabled: false });
    await air.patch('/friends/profile', { defaultCatId: await this.#home.signedBy(receptionCat) });
    this.#home.deviceId = (await air.get<AirPeople>('/friends')).deviceId;
  }

  stop(): Promise<void> {
    this.#turn++;
    this.#wanted.abort();
    this.#home.online.clear();
    this.#home.settings = null;
    this.#home.problem = '插件没有在运行';
    this.#turning = this.#turning.then(() => this.#home.air.stop());
    return this.#turning;
  }
}
