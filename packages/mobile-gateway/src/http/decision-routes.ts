import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DeviceRecord } from '../pairing/devices.js';
import type { RawResponse } from '../upstream/http.js';
import { HttpError, safeId, sendUpstreamRaw } from './io.js';

/**
 * On the manifest's answer: this gateway sends a decision wherever the host's catalog says (`/v1/approvals/...`). The phone
 * decides a kind by its way only when it sees this; an older gateway leaves it off and those kinds stay read-only.
 */
export const DECISION_ROUTES_HEADER = 'x-decision-routes';

/** A decision address as the host's catalog writes one. Nothing else is ever forwarded to. */
const DECISION_BASE = /^\/api\/[a-z0-9-]+$/;

const PRODUCER_ID = /^[A-Za-z0-9-]{1,64}$/;

export interface DecisionRouteDeps {
  /** A read of the host; throws an `HttpError` when the host cannot be reached. */
  readonly read: (upstreamPath: string) => Promise<RawResponse>;
  readonly forwardGet: (upstreamPath: string, res: ServerResponse) => Promise<void>;
  readonly forwardPost: (upstreamPath: string, device: DeviceRecord, req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

/**
 * F342 AC-A2: decisions on any kind the host's catalog lists, sent to the address the catalog gives it
 * (`decisionEndpointBase`). Still an explicit allowlist: the addresses come from the host's own manifest, never from the
 * phone, and only a read of one item and its approve or reject go through.
 */
export function createDecisionRoutes(deps: DecisionRouteDeps) {
  /** Each kind's decision address, from the last manifest the host answered with. */
  const bases = new Map<string, string>();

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
    bases.clear();
    for (const entry of manifest as { id?: unknown; decisionEndpointBase?: unknown }[]) {
      const id = entry?.id,
        base = entry?.decisionEndpointBase;
      if (typeof id === 'string' && typeof base === 'string' && DECISION_BASE.test(base)) bases.set(id, base);
    }
  }

  /** `GET /v1/approval-hub/pending` → `GET /api/approval-hub/pending`, the manifest kept for the routes below. */
  async function pending(res: ServerResponse): Promise<void> {
    const upstreamRes = await deps.read('/api/approval-hub/pending');
    remember(upstreamRes);
    sendUpstreamRaw(res, upstreamRes, { headers: { [DECISION_ROUTES_HEADER]: 'manifest' } });
  }

  async function address(rawProducer: string, rawId: string): Promise<string> {
    if (!PRODUCER_ID.test(rawProducer)) throw new HttpError(400, 'bad_request', 'Invalid approval kind');
    const id = safeId(rawId, 'proposal id');
    if (!bases.has(rawProducer)) remember(await deps.read('/api/approval-hub/pending'));
    const base = bases.get(rawProducer);
    if (!base) throw new HttpError(404, 'not_found', 'The host has no decision address for this kind of approval');
    return `${base}/${encodeURIComponent(id)}`;
  }

  /** `GET /v1/approvals/:kind/:id` → `GET {decisionEndpointBase}/:id`. */
  async function read(producer: string, rawId: string, res: ServerResponse): Promise<void> {
    return deps.forwardGet(await address(producer, rawId), res);
  }

  /** `POST /v1/approvals/:kind/:id/(approve|reject)` → `POST {decisionEndpointBase}/:id/(approve|reject)`. */
  async function decide(
    producer: string,
    rawId: string,
    verb: 'approve' | 'reject',
    device: DeviceRecord,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    return deps.forwardPost(`${await address(producer, rawId)}/${verb}`, device, req, res);
  }

  return { pending, read, decide };
}
