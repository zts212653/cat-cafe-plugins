import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DeviceRecord } from '../pairing/devices.js';
import type { RawResponse } from '../upstream/http.js';
import type { HomeRouteGuards } from './home-routes.js';
import { homePathSegment, sendHomeSource } from './home-source.js';
import { HttpError, readJson, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

const EFFORT = /^[a-z]{1,30}$/;

/** How hard each cat thinks in one conversation: the host's own list, and a change to one cat. */
export function createEffortRoutes(s: RouteServices, guards: HomeRouteGuards) {
  const path = (threadId: string) => `/api/threads/${homePathSegment(threadId)}/members`;

  /** The host's answer passes as it is; no answer is said as such. */
  const ask = (call: () => Promise<RawResponse>) => call().catch((error) => { throw upstreamFailure(error); });

  /** `GET /v1/conversations/:id/efforts` → `GET /api/threads/:id/members/effort`. */
  async function list(threadId: string, res: ServerResponse): Promise<void> {
    sendHomeSource(res, await ask(() => s.upstream.forward('GET', `${path(threadId)}/effort`)));
  }

  /** `PATCH /v1/conversations/:id/efforts/:catId` `{"effort": "<level>" | null}`; `null` is back to the cat's own. */
  async function set(threadId: string, catId: string, device: DeviceRecord, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const target = `${path(threadId)}/${homePathSegment(catId)}/effort`;
    const body = await readJson(req, 1024);
    const { effort } = body;
    if (Object.keys(body).length !== 1 || !(effort === null || (typeof effort === 'string' && EFFORT.test(effort)))) {
      throw new HttpError(400, 'bad_request', 'effort must be a level or null');
    }
    guards.requireNotRevoked(device);
    await guards.requireConversation(threadId);
    guards.requireNotRevoked(device);
    sendHomeSource(res, await ask(() => s.upstream.forward('PATCH', target, { body: { effort }, headers: { origin: new URL(s.webBase).origin } })));
  }

  return { list, set };
}
