import assert from 'node:assert/strict';
import test from 'node:test';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { call } from './https-client.ts';
import { boot, state } from './integration-world.ts';

// All IDs and kinds below are synthetic demo fixtures for the public repository.

async function pairKey(g: Awaited<ReturnType<typeof boot>>): Promise<string> {
  const { code } = await new DeviceRegistry(g.storage).createPairCode();
  const res = await call(g.port, 'POST', '/v1/pair', { body: { code, deviceName: 'Example Phone', platform: 'ios' } });
  assert.equal(res.status, 200);
  return res.body.deviceKey;
}

test('approval decisions go to the address the host catalog gives each kind, and nowhere else (F342 AC-A2)', async () => {
  const s = state();
  let manifest: { id: string; decisionEndpointBase: string | null }[] = [
    { id: 'thread-handover', decisionEndpointBase: '/api/thread-handover' },
    { id: 'F321', decisionEndpointBase: '/api/event-memory-corrections' },
    { id: 'F306', decisionEndpointBase: null },
    { id: 'example-escape', decisionEndpointBase: '/api/../admin' },
  ];
  let pendingReads = 0;
  s.todoRoute = ({ method, path, body }) => {
    if (method === 'GET' && path === '/api/approval-hub/pending') {
      pendingReads += 1;
      return { status: 200, body: { items: [], count: 0, manifest } };
    }
    if (method === 'GET' && path === '/api/thread-handover/example-handover') {
      return { status: 200, body: { proposal: { proposalId: 'example-handover', status: 'pending' } } };
    }
    if (method === 'POST' && path.startsWith('/api/')) return { status: 200, body: { path, body } };
    return undefined;
  };
  const g = await boot(s);
  try {
    const key = await pairKey(g);

    // Before the phone has read the manifest, the gateway reads it from the host itself.
    const approve = await call(g.port, 'POST', '/v1/approvals/thread-handover/example-handover/approve', {
      key,
      body: { includeTaskIds: ['example-task'] },
    });
    assert.equal(approve.status, 200);
    assert.deepEqual(approve.body, {
      path: '/api/thread-handover/example-handover/approve',
      body: { includeTaskIds: ['example-task'] },
    });
    assert.ok(g.upstream.todoCalls.at(-1)!.origin);
    assert.ok(g.upstream.todoCalls.at(-1)!.csrf);
    assert.equal(pendingReads, 1);

    // The manifest's answer goes back untouched and says this gateway takes decisions by it.
    const pending = await call(g.port, 'GET', '/v1/approval-hub/pending', { key });
    assert.equal(pending.status, 200);
    assert.equal(pending.headers['x-decision-routes'], 'manifest');
    assert.deepEqual(pending.body.manifest, manifest);

    const read = await call(g.port, 'GET', '/v1/approvals/thread-handover/example-handover', { key });
    assert.equal(read.status, 200);
    assert.equal(read.body.proposal.status, 'pending');
    const reject = await call(g.port, 'POST', '/v1/approvals/F321/example-correction/reject', { key, body: {} });
    assert.deepEqual(reject.body, { path: '/api/event-memory-corrections/example-correction/reject', body: {} });
    assert.equal(pendingReads, 2);

    // No address, an address that is not the catalog's shape, or a kind it does not list: never forwarded.
    for (const kind of ['F306', 'example-escape', 'example-unlisted']) {
      assert.equal((await call(g.port, 'POST', `/v1/approvals/${kind}/example-id/approve`, { key, body: {} })).status, 404);
    }
    assert.equal((await call(g.port, 'POST', '/v1/approvals/a.b/example-id/approve', { key, body: {} })).status, 400);
    // Dot segments never reach a kind's address: the gateway's URL parsing removes them, so no route matches.
    assert.equal((await call(g.port, 'GET', '/v1/approvals/F321/%2e%2e', { key })).status, 404);
    assert.equal((await call(g.port, 'GET', '/v1/approvals/F321/example%2Fid', { key })).status, 400);
    assert.equal((await call(g.port, 'GET', '/v1/approvals/F321/example-id/approve', { key })).status, 405);
    assert.equal((await call(g.port, 'POST', '/v1/approvals/F321/example-id', { key, body: {} })).status, 405);
    assert.equal((await call(g.port, 'POST', '/v1/approvals/F321/example-id/restore', { key, body: {} })).status, 404);
    assert.equal((await call(g.port, 'POST', '/v1/approvals/F321/example-id/approve', { body: {} })).status, 401);

    // A kind the host's catalog dropped is no longer reachable once the manifest is read again.
    manifest = manifest.filter((entry) => entry.id !== 'F321');
    assert.equal((await call(g.port, 'GET', '/v1/approval-hub/pending', { key })).status, 200);
    assert.equal((await call(g.port, 'POST', '/v1/approvals/F321/example-correction/reject', { key, body: {} })).status, 404);
  } finally {
    await g.close();
  }
});

test('an origin card is read and answered at its producer route, and a clash is resolved where it is decided (F342 AC-A2)', async () => {
  const s = state();
  const manifest = [
    {
      id: 'F306',
      decisionEndpointBase: null,
      decision: { input: 'origin-card', surfaces: ['chat', 'mailbox', 'phone'] },
      decisionReceipt: { mode: 'shared-origin-thread', routePrefix: '/api/runtime-interactions' },
    },
    {
      id: 'F260',
      decisionEndpointBase: '/api/entity-proposals',
      decision: { input: 'verdict', conflict: 'resolve-on-card', surfaces: ['chat', 'mailbox', 'phone', 'cat-tool'] },
      decisionReceipt: { mode: 'shared-origin-thread' },
    },
    {
      id: 'F321',
      decisionEndpointBase: '/api/event-memory-corrections',
      decision: { input: 'verdict', surfaces: ['chat', 'mailbox', 'phone', 'cat-tool'] },
      decisionReceipt: { mode: 'shared-origin-thread' },
    },
    {
      id: 'example-escape',
      decisionEndpointBase: null,
      decision: { input: 'origin-card', surfaces: ['chat'] },
      decisionReceipt: { mode: 'shared-origin-thread', routePrefix: '/api/../admin' },
    },
  ];
  s.todoRoute = ({ method, path, body }) => {
    if (method === 'GET' && path === '/api/approval-hub/pending') return { status: 200, body: { items: [], count: 0, manifest } };
    if (method === 'GET' && path === '/api/runtime-interactions/example-interaction') {
      return { status: 200, body: { interaction: { status: 'pending', revision: 2 } } };
    }
    if (method === 'POST' && path.startsWith('/api/')) return { status: 200, body: { path, body } };
    return undefined;
  };
  const g = await boot(s);
  try {
    const key = await pairKey(g);
    const pending = await call(g.port, 'GET', '/v1/approval-hub/pending', { key });
    assert.equal(pending.headers['x-decision-routes'], 'manifest');
    assert.equal(pending.headers['x-decision-verbs'], 'respond resolve');

    const read = await call(g.port, 'GET', '/v1/approvals/F306/example-interaction', { key });
    assert.equal(read.status, 200);
    assert.equal(read.body.interaction.revision, 2);
    const answer = { cardRef: { threadId: 't', messageId: 'm', blockId: 'b' }, expectedRevision: 2, response: { kind: 'decision', decisionId: 'accept' } };
    const respond = await call(g.port, 'POST', '/v1/approvals/F306/example-interaction/respond', { key, body: answer });
    assert.equal(respond.status, 200);
    assert.deepEqual(respond.body, { path: '/api/runtime-interactions/example-interaction/respond', body: answer });
    // An origin card takes only an answer: no approve, reject or resolve at its producer route.
    for (const verb of ['approve', 'reject', 'resolve']) {
      assert.equal((await call(g.port, 'POST', `/v1/approvals/F306/example-interaction/${verb}`, { key, body: {} })).status, 404, verb);
    }

    const resolution = { action: 'polysemy', fingerprint: 'example-fingerprint' };
    const resolve = await call(g.port, 'POST', '/v1/approvals/F260/example-entity/resolve', { key, body: resolution });
    assert.deepEqual(resolve.body, { path: '/api/entity-proposals/example-entity/resolve', body: resolution });
    const reject = await call(g.port, 'POST', '/v1/approvals/F260/example-entity/reject', { key, body: {} });
    assert.deepEqual(reject.body, { path: '/api/entity-proposals/example-entity/reject', body: {} });
    // A kind without a clash rule is never resolved, and no other kind is answered as an origin card.
    assert.equal((await call(g.port, 'POST', '/v1/approvals/F321/example-id/resolve', { key, body: resolution })).status, 404);
    assert.equal((await call(g.port, 'POST', '/v1/approvals/F321/example-id/respond', { key, body: answer })).status, 404);
    // An origin card whose route is not the catalog's shape is never forwarded.
    assert.equal((await call(g.port, 'GET', '/v1/approvals/example-escape/example-id', { key })).status, 404);
    assert.equal((await call(g.port, 'POST', '/v1/approvals/F306/example-interaction/delete', { key, body: {} })).status, 404);
  } finally {
    await g.close();
  }
});
