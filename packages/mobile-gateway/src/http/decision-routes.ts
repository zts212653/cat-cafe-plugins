import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DeviceRecord } from '../pairing/devices.js';
import type { RawResponse } from '../upstream/http.js';
import { HttpError, safeId, sendUpstreamRaw } from './io.js';

/**
 * On the manifest's answer: this gateway sends a decision wherever the host's catalog says (`/v1/approvals/...`). The phone
 * decides a kind by its way only when it sees this; an older gateway leaves it off and those kinds stay read-only.
 */
export const DECISION_ROUTES_HEADER = 'x-decision-routes';

/**
 * Also on the manifest's answer: the decisions past approve and reject this gateway forwards. `respond` answers an origin
 * card (`origin-card`, F306) and `resolve` settles a clash (`conflict: 'resolve-on-card'`, F260). The phone answers those
 * only when it sees them here; an older gateway leaves this off and they stay read-only.
 */
export const DECISION_VERBS_HEADER = 'x-decision-verbs';
const EXTRA_VERBS = 'respond resolve';

export type DecisionVerb = 'approve' | 'reject' | 'respond' | 'resolve';

/** A decision address as the host's catalog writes one. Nothing else is ever forwarded to. */
const DECISION_BASE = /^\/api\/[a-z0-9-]+$/;

const PRODUCER_ID = /^[A-Za-z0-9-]{1,64}$/;

export interface DecisionRouteDeps {
  /** A read of the host; throws an `HttpError` when the host cannot be reached. */
  readonly read: (upstreamPath: string) => Promise<RawResponse>;
  readonly forwardGet: (upstreamPath: string, res: ServerResponse) => Promise<void>;
  readonly forwardPost: (upstreamPath: string, device: DeviceRecord, req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

interface ManifestEntry {
  id?: unknown;
  decisionEndpointBase?: unknown;
  decision?: { input?: unknown; conflict?: unknown } | null;
  decisionReceipt?: { routePrefix?: unknown } | null;
}

interface KindRoute {
  readonly base: string;
  readonly verbs: ReadonlySet<DecisionVerb>;
}

/**
 * Where a kind's decisions go and which are taken there. An origin card is read and answered at its producer's route
 * (`decisionReceipt.routePrefix`) and takes only an answer; every other kind is approved or rejected at its decision
 * address, and settles a clash there too when its rule resolves one on its card.
 */
function kindRoute(entry: ManifestEntry): KindRoute | null {
  const originCard = entry.decision?.input === 'origin-card';
  const base = originCard ? entry.decisionReceipt?.routePrefix : entry.decisionEndpointBase;
  if (typeof base !== 'string' || !DECISION_BASE.test(base)) return null;
  if (originCard) return { base, verbs: new Set(['respond']) };
  const resolves = entry.decision?.conflict === 'resolve-on-card';
  return { base, verbs: new Set<DecisionVerb>(resolves ? ['approve', 'reject', 'resolve'] : ['approve', 'reject']) };
}

/**
 * F342 AC-A2: decisions on any kind the host's catalog lists, sent to the address the catalog gives it
 * (`decisionEndpointBase`, or an origin card's `decisionReceipt.routePrefix`). Still an explicit allowlist: the addresses
 * come from the host's own manifest, never from the phone, and only a read of one item and the decisions its kind takes
 * go through.
 */
export function createDecisionRoutes(deps: DecisionRouteDeps) {
  /** Each kind's decision address and the decisions taken there, from the last manifest the host answered with. */
  const routes = new Map<string, KindRoute>();

  function remember(upstreamRes: RawResponse): void {
    if (upstreamRes.status !== 200) return;
    let manifest: unknown;
    try {
      manifest = (JSON.parse(upstreamRes.body.toString('utf8')) as { manifest?: unknown } | null)?.manifest;
    } catch {
      return;
    }
    if (!Array.isArray(manifest)) return;
    // The host's current catalog replaces the last one: a kind it dropped is no longer reachable.
    routes.clear();
    for (const entry of manifest as (ManifestEntry | null)[]) {
      const route = entry ? kindRoute(entry) : null;
      if (typeof entry?.id === 'string' && route) routes.set(entry.id, route);
    }
  }

  /** `GET /v1/approval-hub/pending` → `GET /api/approval-hub/pending`, the manifest kept for the routes below. */
  async function pending(res: ServerResponse): Promise<void> {
    const upstreamRes = await deps.read('/api/approval-hub/pending');
    remember(upstreamRes);
    sendUpstreamRaw(res, upstreamRes, {
      headers: { [DECISION_ROUTES_HEADER]: 'manifest', [DECISION_VERBS_HEADER]: EXTRA_VERBS },
    });
  }

  async function address(rawProducer: string, rawId: string, verb?: DecisionVerb): Promise<string> {
    if (!PRODUCER_ID.test(rawProducer)) throw new HttpError(400, 'bad_request', 'Invalid approval kind');
    const id = safeId(rawId, 'proposal id');
    if (!routes.has(rawProducer)) remember(await deps.read('/api/approval-hub/pending'));
    const route = routes.get(rawProducer);
    if (!route) throw new HttpError(404, 'not_found', 'The host has no decision address for this kind of approval');
    if (verb && !route.verbs.has(verb)) {
      throw new HttpError(404, 'not_found', 'The host takes no such decision for this kind of approval');
    }
    return `${route.base}/${encodeURIComponent(id)}`;
  }

  /** `GET /v1/approvals/:kind/:id` → `GET {address}/:id`. */
  async function read(producer: string, rawId: string, res: ServerResponse): Promise<void> {
    return deps.forwardGet(await address(producer, rawId), res);
  }

  /** `POST /v1/approvals/:kind/:id/:verb` → `POST {address}/:id/:verb`, for a decision the kind takes. */
  async function decide(
    producer: string,
    rawId: string,
    verb: DecisionVerb,
    device: DeviceRecord,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    return deps.forwardPost(`${await address(producer, rawId, verb)}/${verb}`, device, req, res);
  }

  return { pending, read, decide };
}
