import { join } from 'node:path';
import { keepCopy, putBack, tidy } from './air/copies.ts';
import { goAhead } from './air/go-ahead.ts';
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
  /** Starts and stops happen one after the other. A new one calls off whatever is still under way, a rehearsal too. */
  #turning: Promise<void> = Promise.resolve();
  #wanted = new AbortController();
  #opening = 0;
  #following: Promise<void> | undefined;

  constructor(home: Home, rehearsed?: Rehearsed) {
    this.#home = home;
    this.#rehearsed = rehearsed;
  }

  #anew(): AbortSignal {
    this.#wanted.abort();
    this.#wanted = new AbortController();
    return this.#wanted.signal;
  }

  /** Tells later whether nobody started or stopped it since. */
  unchanged(): () => boolean {
    const { signal } = this.#wanted;
    return () => !signal.aborted;
  }

  /** It ended, or could not start. Once it is up, what came in meanwhile is seen to right away. */
  keepGoing(): void {
    const { settings, air } = this.#home;
    if (settings && !air.running && !this.#opening) this.open(settings);
  }

  /** With `next` it moves on to that version, and back if it does not get there with all we `held`. */
  open(settings: Settings, next?: { version: string; held: string }): void {
    const home = this.#home;
    const signal = this.#anew();
    home.problem = '后台程序正在启动。第一次要先下载，等一两分钟';
    this.#opening++;
    this.#turning = this.#turning
      .then(() => this.#start(settings, signal, next))
      .catch(async (error: Error) => {
        await home.air.stop();
        if (signal.aborted) return;
        home.host.log('error', 'cat friends: start failed', { error: String(error), next: next?.version });
        home.problem = error.message;
        if (!next) return;
        await this.#refuse(next.version, error);
        if (!signal.aborted) this.open(settings);
      })
      .finally(() => this.#opening--);
  }

  async #start(settings: Settings, signal: AbortSignal, next?: { version: string; held: string }): Promise<void> {
    const home = this.#home;
    const place = join(home.host.dataPath, 'air');
    const { programs, version: made } = this.#rehearsed ?? { programs: join(place, 'programs'), version: VERSION };
    await home.air.stop();
    const directory = join(place, 'home');
    const noted = (await home.state.read()).air?.version;
    const last = noted ?? made;
    const version = next?.version ?? (isNewer(made, last) ? made : last);
    const program = await programIn(programs, version, signal);
    signal.throwIfAborted();
    const before = await home.state.before();
    if (before) await home.state.begin(await moveIn(home.air, program, directory, join(home.host.dataPath, 'identity.key'), before, settings, (catId) => home.signedBy(catId)));
    await putBack(place, last);
    if (version !== last) await keepCopy(place, last);
    await home.air.start(program, directory, home.shelf.directory);
    if (next && (await this.#held()) !== next.held) throw new Error('猫咖号、好友和群没有都跟过去');
    await this.#introduce(settings);
    signal.throwIfAborted();
    if (version !== noted) await home.state.change((s) => void (s.air = { version, lookedAt: s.air?.lookedAt ?? Date.now() }));
    signal.throwIfAborted();
    home.problem = null;
    home.air.onNews();
    if (version !== last) await tidy(place, [version, last]);
  }

  /** Who we are to others, and those we would miss. */
  async #held(): Promise<string> {
    const { air } = this.#home;
    const [{ deviceId, friends }, { groups }] = await Promise.all([air.get<AirPeople>('/friends'), air.get<{ groups: AirGroup[] }>('/groups')]);
    return [deviceId, ...friends.map((f) => f.deviceId).sort(), ...groups.map((g) => g.id).sort()].join();
  }

  #refuse(version: string, { message }: Error): Promise<void> {
    return this.#home.state.change((s) => {
      if (s.air) s.air.refused = { version, why: message };
    });
  }

  /**
   * Once a day: friends move on to newer versions of that program, so this home has to as well. A new one first goes
   * through all that this plugin does with it, among homes that nobody knows; ours stays as it is until that went well.
   */
  follow(): void {
    const { signal } = this.#wanted;
    this.#following ??= this.#follow(signal)
      .catch((error) => void (signal.aborted || this.#home.host.log('warn', 'cat friends: could not look for a newer version', { error: String(error) })))
      .finally(() => (this.#following = undefined));
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const { state, host, problem, settings, air } = this.#home;
    const ours = (await state.read()).air;
    if (this.#rehearsed || problem || !settings || !ours || ours.lookedAt > Date.now() - DAY_MS) return;
    await state.change((s) => void (s.air = { version: ours.version, lookedAt: Date.now() }));
    const next = await latest(signal);
    if (!isNewer(next, ours.version)) return;
    try {
      await rehearse(join(host.dataPath, 'air/programs'), next, join(host.dataPath, 'air/rehearsal'), signal);
    } catch (error) {
      signal.throwIfAborted();
      host.log('error', 'cat friends: a newer version of clowder-ai does not work here', { next, error: String(error) });
      return await this.#refuse(next, error as Error);
    }
    // If ours went down meanwhile, that is not the fault of the newer one. There is another day.
    const held = air.running && (await this.#held());
    if (held && !signal.aborted) this.open(settings, { version: next, held });
  }

  /** What others learn about this home: its name, the cat on duty, and whoever has written to them. */
  async #introduce({ homeName, receptionCat, relayUrl, openDoor }: Settings): Promise<void> {
    const { air } = this.#home;
    await air.put('/relay/config', { relayUrl, deviceName: homeName });
    await air.patch('/friends/profile', { activated: true, displayName: homeName, acceptRequests: openDoor, lanEnabled: false });
    await air.patch('/friends/profile', { defaultCatId: await this.#home.signedBy(receptionCat) });
    const [{ deviceId, friends }, { groups }] = await Promise.all([air.get<AirPeople>('/friends'), air.get<{ groups: AirGroup[] }>('/groups')]);
    await goAhead(air, friends, groups);
    this.#home.deviceId = deviceId;
  }

  stop(): Promise<void> {
    this.#anew();
    this.#home.online.clear();
    this.#home.settings = null;
    this.#home.problem = '插件没有在运行';
    const following = this.#following;
    this.#turning = this.#turning.then(() => this.#home.air.stop()).then(() => following);
    return this.#turning;
  }
}
