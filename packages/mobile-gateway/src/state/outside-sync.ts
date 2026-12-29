import { HOME_DATA_DEBOUNCE_MS } from '../constants.js';
import { outsideEntries, SVG, toldBy, type OutsideEntry, type OutsideView } from '../model/outside.js';
import { query, type UpstreamClient } from '../upstream/http.js';
import { KeyedDebounce, type Logger } from './schedule.js';
import type { GatewayStore } from './store.js';

export interface OutsideSyncOptions {
  readonly upstream: UpstreamClient;
  readonly store: GatewayStore;
  readonly log: Logger;
  readonly changed: () => void;
}

/**
 * Asks the plugins that keep conversations with people outside who came. Read at backfill, every minute, and about half
 * a second after something moved in one of those conversations. A plugin that does not answer leaves its last line.
 */
export class OutsideSync {
  readonly #o: OutsideSyncOptions;
  readonly #soon: KeyedDebounce;
  #failing = false;

  constructor(options: OutsideSyncOptions) {
    this.#o = options;
    this.#soon = new KeyedDebounce(HOME_DATA_DEBOUNCE_MS, () => this.refresh(), options.log);
  }

  soon(): void {
    this.#soon.trigger('outside');
  }

  /** Something moved in this conversation. */
  moved(threadId: string): void {
    if (this.#o.store.outside.some((view) => view.conversations.some((one) => one.threadId === threadId))) this.soon();
  }

  /** Never throws. */
  async refresh(): Promise<void> {
    const { upstream, store, log, changed } = this.#o;
    try {
      const before = new Map(store.outside.map((view) => [view.id, view]));
      const entries = outsideEntries(await upstream.json<unknown>('GET', '/api/plugin-ui'));
      const views = await Promise.all(entries.map((entry) => this.#view(entry).catch(() => null).then((view) => view ?? before.get(entry.pluginId))));
      store.outside = views.filter((view): view is OutsideView => view !== undefined);
      this.#failing = false;
      changed();
    } catch (error) {
      if (!this.#failing) log('info', 'mobile gateway: who came from outside is not known; home keeps what it knew', { error: String(error) });
      this.#failing = true;
    }
  }

  async #view(entry: OutsideEntry): Promise<OutsideView | null> {
    const { upstream } = this.#o;
    const path = `/api/plugins/${encodeURIComponent(entry.pluginId)}/${entry.path.replace(/^\//, '')}`;
    const ask = (language: string) => upstream.json<unknown>('GET', path, undefined, { 'accept-language': language });
    const conversations = toldBy(entry, ...(await Promise.all([ask('zh-CN'), ask('en')])));
    if (!conversations) return null;
    const ids = conversations.filter((one) => one.came && !one.mark).map((one) => one.threadId);
    return { id: entry.pluginId, label: entry.label, icon: await this.#icon(entry), conversations, readAt: ids.length ? await this.#readAt(ids) : new Map() };
  }

  async #icon({ icon }: OutsideEntry): Promise<string | null> {
    if (!icon) return null;
    const { cookie } = await this.#o.upstream.session();
    const { status, body } = await this.#o.upstream.raw('GET', icon, { headers: { accept: SVG, cookie } });
    return status === 200 ? `data:${SVG};base64,${body.toString('base64')}` : null;
  }

  /** The host gives `readAt` only where something came since he last looked. */
  async #readAt(ids: readonly string[]): Promise<Map<string, number>> {
    const body = await this.#o.upstream.json<{ threads?: Array<{ id?: unknown; readAt?: unknown }> }>('GET', `/api/threads${query({ view: 'sidebar', ids: ids.join(',') })}`);
    return new Map((body.threads ?? []).flatMap(({ id, readAt }) => (typeof id === 'string' && typeof readAt === 'number' ? [[id, readAt] as const] : [])));
  }

  stop(): void {
    this.#soon.stop();
  }
}
