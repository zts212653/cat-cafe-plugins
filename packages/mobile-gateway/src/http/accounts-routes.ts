import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DeviceRecord } from '../pairing/devices.js';
import type { RawResponse } from '../upstream/http.js';
import { HttpError, readJson, safeId, sendJson, sendUpstreamRaw } from './io.js';
import type { RouteServices } from './routes.js';

const LANGUAGES = new Set(['zh', 'en']);
const RANGES = new Set(['cycle', '24h', '7d', '30d']);
/** The families the host can read, by the names its own routes use; Kimi's cats have one account and no switch. */
const READS = new Set(['claude', 'codex', 'agy', 'kimi']);
const SWITCHES = new Set(['claude', 'codex', 'agy']);

/**
 * F051: what each account has left, and moving a family's cats to another one, as the web does it. The host works
 * everything out (`GET /api/accounts/usage`), so the phone and the web cannot disagree. The accounts themselves, with
 * their sign-ins and emails (`GET /api/accounts`), are not served here, and nothing here adds or changes one.
 */
export function createAccountsRoutes(s: RouteServices, guards: { readonly requireNotRevoked: (device: DeviceRecord) => void }) {
  async function ask(method: 'GET' | 'POST', path: string, body?: unknown): Promise<RawResponse> {
    try {
      return await s.upstream.forward(method, path, body === undefined ? {} : { body, headers: { origin: new URL(s.webBase).origin } });
    } catch {
      throw new HttpError(503, 'upstream_unavailable', 'Cat Café is not reachable on this Mac right now');
    }
  }

  function pick(url: URL, name: string, allowed: ReadonlySet<string>): string {
    const value = url.searchParams.get(name) ?? '';
    if (!allowed.has(value)) throw new HttpError(400, 'bad_request', `${name} must be one of ${[...allowed].join(', ')}`);
    return `${name}=${value}`;
  }

  /** That it worked, without what the host says about the account and its cats; a refusal keeps its reason. */
  function sendDone(res: ServerResponse, answer: RawResponse): void {
    if (answer.status >= 200 && answer.status < 300) sendJson(res, 200, {});
    else sendUpstreamRaw(res, answer);
  }

  const account = (rawId: string) => `/api/accounts/${encodeURIComponent(safeId(rawId, 'account id', 200))}`;

  /** `GET /v1/accounts/usage?language=`. */
  async function usage(url: URL, res: ServerResponse): Promise<void> {
    sendUpstreamRaw(res, await ask('GET', `/api/accounts/usage?${pick(url, 'language', LANGUAGES)}`));
  }

  /** `GET /v1/accounts/:id/trend?range=&language=`. */
  async function trend(rawId: string, url: URL, res: ServerResponse): Promise<void> {
    const query = `${pick(url, 'range', RANGES)}&${pick(url, 'language', LANGUAGES)}`;
    sendUpstreamRaw(res, await ask('GET', `${account(rawId)}/usage-trend?${query}`));
  }

  /** `POST /v1/accounts/:id/:family/refresh`: reads one account from its provider. What it read is in the next usage. */
  async function refresh(rawId: string, family: string, device: DeviceRecord, res: ServerResponse): Promise<void> {
    if (!READS.has(family)) throw new HttpError(404, 'not_found', 'No such account family');
    guards.requireNotRevoked(device);
    sendDone(res, await ask('POST', `${account(rawId)}/${family}/quota`, {}));
  }

  /**
   * `POST /v1/accounts/:id/:family/switch/preview` `{includeOverrides}` and `…/commit` `{includeOverrides, previewToken}`:
   * the host's two steps for all of a family's cats on this Mac. It refuses (409) a commit whose preview no longer holds.
   */
  async function move(rawId: string, family: string, step: 'preview' | 'commit', device: DeviceRecord, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!SWITCHES.has(family)) throw new HttpError(404, 'not_found', 'No such account family');
    const { includeOverrides, previewToken } = await readJson(req);
    if (typeof includeOverrides !== 'boolean') throw new HttpError(400, 'bad_request', 'includeOverrides must be true or false');
    if (step === 'commit' && typeof previewToken !== 'string') throw new HttpError(400, 'bad_request', 'previewToken is required');
    // The body was read after the key check: a revoke may have landed meanwhile.
    guards.requireNotRevoked(device);
    const answer = await ask('POST', `${account(rawId)}/${family}/binding/${step}`, {
      scope: 'local',
      includeOverrides,
      ...(step === 'commit' ? { previewToken } : {}),
    });
    if (step === 'commit') sendDone(res, answer);
    else sendUpstreamRaw(res, answer);
  }

  return { usage, trend, refresh, move };
}
