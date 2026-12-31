import type { Air } from './air/program.ts';
import type { AirAgent, AirPeople } from './air/shapes.ts';
import { openMissing } from './envelope.ts';
import type { CatFriendsHost } from './host.ts';
import { cut } from './names.ts';
import { Refusal } from './refusal.ts';
import { Shelf } from './shelf.ts';
import type { StateStore } from './state.ts';

export interface Settings {
  homeName: string;
  receptionCat: string;
  relayUrl: string;
  /** Strangers who know our ID may ask to become friends. */
  openDoor: boolean;
  /** The cat on duty may answer letters without asking the owner first. */
  autoReply: boolean;
  /** How often the cat on duty comes for the mail. With 0 he comes for each letter as it arrives. */
  roundMinutes: number;
}

/** What the parts of the plugin share: the program behind it, who we are there, and who is online. */
export class Home {
  readonly host: CatFriendsHost;
  readonly state: StateStore;
  readonly air: Air;
  readonly shelf: Shelf;
  readonly online = new Set<string>();
  /** We are at the relay. With nobody to hear from and the door shut, that program does not go there. */
  connected = false;
  /** It tried to and could not. */
  unreachable = false;
  /** By which others know this home. */
  deviceId: string | null = null;
  settings: Settings | null = null;
  problem: string | null = '还没启动';
  /** What a home goes by where our owner found it. A relay from 2.1.2 on does not say, and it may be away. */
  readonly foundAs = new Map<string, string>();
  /** Letters, and what the owner says in a group, that are on their way out right now. */
  readonly leaving = new Set<string>();
  /** Which of our cats has spoken outside under a name, since we started. */
  readonly spokeAs = new Map<string, string>();
  #listing: Promise<unknown> = Promise.resolve();

  constructor(host: CatFriendsHost, state: StateStore, air: Air) {
    this.host = host;
    this.state = state;
    this.air = air;
    this.shelf = new Shelf(host.dataPath);
  }

  running() {
    if (this.problem || !this.settings || !this.deviceId) throw new Refusal(`猫猫好友没在运行：${this.problem}`);
    return { air: this.air, settings: this.settings, deviceId: this.deviceId };
  }

  /** Several cats can share a breed name; friends should see what this one is actually called. */
  async catName(catId: string): Promise<string> {
    const member = await this.host.members?.get(catId);
    return member?.nickname ?? member?.displayName ?? catId;
  }

  /**
   * A cat of ours as that program knows him. It signs letters only with the cats that friends can see, so whoever writes
   * is listed from then on, next to the cat on duty; otherwise nobody could answer him either.
   */
  signedBy(catId: string): Promise<string> {
    const signed = this.#listing.then(async () => {
      const name = cut(await this.catName(catId), 32);
      this.spokeAs.set(name, catId);
      const { agents } = await this.air.get<{ agents: AirAgent[] }>('/agents');
      const ours = agents.filter((a) => a.customName);
      // No two may have the same name there, so ours who share one also share that.
      const id = ours.find((a) => a.displayName === name)?.id ?? catId;
      if (!ours.some((a) => a.id === id)) await this.air.post('/agents', { id, name, displayName: name, adapter: 'ourcat', customName: true, available: true });
      else if (!ours.some((a) => a.displayName === name)) await this.air.patch(`/agents/${id}`, { name, displayName: name });
      const { profile } = await this.air.get<AirPeople>('/friends');
      const seen = (profile.exposedCatIds ?? []).filter((one) => one === id || ours.some((a) => a.id === one));
      if (!seen.includes(id)) await this.air.patch('/friends/profile', { ...(seen.length ? {} : { defaultCatId: id }), exposedCatIds: [...seen, id] });
      return id;
    });
    this.#listing = signed.catch(() => {});
    return signed;
  }

  /** Whatever fails here, the timer tries again. */
  openMissing(): Promise<void> {
    return openMissing(this).catch((error) => this.host.log('error', 'cat friends: somebody has no conversation yet', { error: String(error) }));
  }
}
