import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DeviceRecord } from '../pairing/devices.js';
import type { RawResponse } from '../upstream/http.js';
import type { HomeRouteGuards } from './home-routes.js';
import { homePathSegment, sendHomeSource } from './home-source.js';
import { HttpError, readJson, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

const EFFORT = /^[a-z]{1,30}$/;
const MAX_MEMBER_EFFORTS = 50;

/**
 * Validates optional `memberEfforts` (`{ [catId]: level }`) for `POST /v1/conversations`.
 * Returns `undefined` when omitted, null, or empty; throws 400 on malformed entries.
 */
export function optionalMemberEfforts(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'bad_request', 'memberEfforts must be an object mapping cat ids to effort levels');
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_MEMBER_EFFORTS) {
    throw new HttpError(400, 'bad_request', `memberEfforts must have at most ${MAX_MEMBER_EFFORTS} entries`);
  }
  if (entries.length === 0) return undefined;
  const out: Record<string, string> = {};
  for (const [catId, level] of entries) {
    if (!catId || catId.trim() !== catId || catId.length > 200 || /[\r\n\0]/.test(catId)) {
      throw new HttpError(400, 'bad_request', 'memberEfforts keys must be valid cat ids');
    }
    if (typeof level !== 'string' || !EFFORT.test(level)) {
      throw new HttpError(400, 'bad_request', 'memberEfforts values must be valid effort levels');
    }
    out[catId] = level;
  }
  return out;
}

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
