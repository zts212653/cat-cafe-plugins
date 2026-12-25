import assert from 'node:assert/strict';
import test from 'node:test';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { call } from './https-client.ts';
import { boot, state } from './integration-world.ts';

// All ids and names below are synthetic demo fixtures for the public repository.

async function world(todoRoute: NonNullable<ReturnType<typeof state>['todoRoute']>) {
  const s = state();
  s.todoRoute = todoRoute;
  const g = await boot(s);
  const { code } = await new DeviceRegistry(g.storage).createPairCode();
  const paired = await call(g.port, 'POST', '/v1/pair', { body: { code, deviceName: 'Example Phone', platform: 'ios' } });
  const key = paired.body.deviceKey as string;
  return { g, ask: (method: string, path: string, body?: unknown) => call(g.port, method, path, { key, ...(body ? { body } : {}) }) };
}

test('account usage and a trend come from the host as they are', async () => {
  const usage = { v: 1, now: 1, families: [{ id: 'agy', left: 80, low: false, accounts: [{ id: 'agy-demo', name: 'AGY 1' }] }] };
  const { g, ask } = await world(({ method, path, query }) => {
    if (method !== 'GET') return undefined;
    if (path === '/api/accounts/usage') return { status: 200, body: { ...usage, asked: query.get('language') } };
    if (path === '/api/accounts/agy-demo/usage-trend') return { status: 200, body: { v: 1, range: query.get('range'), lines: [] } };
    return undefined;
  });
  try {
    const read = await ask('GET', '/v1/accounts/usage?language=en');
    assert.equal(read.status, 200);
    assert.deepEqual(read.body, { ...usage, asked: 'en' });
    const trend = await ask('GET', '/v1/accounts/agy-demo/trend?range=7d&language=zh');
    assert.deepEqual(trend.body, { v: 1, range: '7d', lines: [] });

    const calls = g.upstream.todoCalls.length;
    for (const path of ['/v1/accounts/usage', '/v1/accounts/usage?language=fr', '/v1/accounts/agy-demo/trend?range=year&language=en', '/v1/accounts/..%2Fcodex/trend?range=7d&language=en'])
      assert.equal((await ask('GET', path)).status, 400, path);
    assert.equal((await call(g.port, 'GET', '/v1/accounts/usage?language=en')).status, 401);
    // The accounts with their sign-ins are not for the phone, nor is anything that adds or changes one.
    for (const [method, path] of [['GET', '/v1/accounts'], ['PATCH', '/v1/accounts/agy-demo'], ['DELETE', '/v1/accounts/agy-demo'], ['POST', '/v1/accounts/agy-demo/codex/login']] as const)
      assert.equal((await ask(method, path)).status, 404, path);
    assert.equal(g.upstream.todoCalls.length, calls, 'refused requests never reach the host');
  } finally {
    await g.close();
  }
});

test('a refresh tells the phone it is done, not what the provider said about the account', async () => {
  const { g, ask } = await world(({ method, path }) => {
    if (method !== 'POST') return undefined;
    if (path === '/api/accounts/codex-demo/codex/quota') return { status: 200, body: { status: 'ok', owner: { email: 'demo@example.com' } } };
    if (path === '/api/accounts/agy-demo/agy/quota') return { status: 409, body: { error: 'agy_quota_credential_changed' } };
    return undefined;
  });
  try {
    const done = await ask('POST', '/v1/accounts/codex-demo/codex/refresh', {});
    assert.deepEqual([done.status, done.body], [200, {}]);
    const refused = await ask('POST', '/v1/accounts/agy-demo/agy/refresh', {});
    assert.deepEqual([refused.status, refused.body], [409, { error: 'agy_quota_credential_changed' }]);
    assert.equal((await ask('POST', '/v1/accounts/agy-demo/other/refresh', {})).status, 404);
  } finally {
    await g.close();
  }
});

test('a switch is previewed and then confirmed, always for the whole family', async () => {
  const preview = { previewToken: 'a'.repeat(64), targets: [{ catId: 'demo', name: 'Demo', previousAccountRef: 'agy-demo' }], exceptions: [] };
  const { g, ask } = await world(({ method, path, body }) => {
    if (method !== 'POST') return undefined;
    if (path === '/api/accounts/agy-next/agy/binding/preview') return { status: 200, body: preview };
    if (path === '/api/accounts/agy-next/agy/binding/commit')
      return body.previewToken === preview.previewToken
        ? { status: 200, body: { ...preview, selection: { members: [{ id: 'demo', accountRef: 'agy-next' }] } } }
        : { status: 409, body: { error: 'Binding preview changed; please review it again' } };
    return undefined;
  });
  try {
    const seen = await ask('POST', '/v1/accounts/agy-next/agy/switch/preview', { includeOverrides: false, scope: 'cat', catId: 'demo' });
    assert.deepEqual([seen.status, seen.body], [200, preview]);
    const sent = g.upstream.todoCalls.at(-1);
    assert.deepEqual(sent?.body, { scope: 'local', includeOverrides: false });
    assert.ok(sent?.csrf && sent.origin, 'a write carries the owner’s CSRF token and origin');
    const moved = await ask('POST', '/v1/accounts/agy-next/agy/switch/commit', { includeOverrides: true, previewToken: preview.previewToken });
    assert.deepEqual([moved.status, moved.body], [200, {}]);
    assert.deepEqual(g.upstream.todoCalls.at(-1)?.body, { scope: 'local', includeOverrides: true, previewToken: preview.previewToken });
    const stale = await ask('POST', '/v1/accounts/agy-next/agy/switch/commit', { includeOverrides: false, previewToken: 'b'.repeat(64) });
    assert.equal(stale.status, 409);

    const calls = g.upstream.todoCalls.length;
    assert.equal((await ask('POST', '/v1/accounts/agy-next/agy/switch/commit', { includeOverrides: false })).status, 400);
    assert.equal((await ask('POST', '/v1/accounts/agy-next/agy/switch/preview', {})).status, 400);
    assert.equal((await ask('POST', '/v1/accounts/kimi/kimi/switch/preview', { includeOverrides: false })).status, 404);
    assert.equal((await ask('GET', '/v1/accounts/agy-next/agy/switch/preview')).status, 405);
    assert.equal(g.upstream.todoCalls.length, calls, 'refused requests never reach the host');
  } finally {
    await g.close();
  }
});
