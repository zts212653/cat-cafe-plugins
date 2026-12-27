import assert from 'node:assert/strict';
import { readFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { createPersonalChromePluginModule } from '../packages/personal-chrome-companion/src/plugin-entrypoint.ts';
import { authorizePersonalChromeConversation, readPersonalChromeConversationAuthorizations } from '../packages/personal-chrome-companion/native-host/conversation-binding.mjs';
import { createWeixinMpPluginModule } from '../packages/weixin-mp/src/plugin-entrypoint.ts';

const manifest = async name => parse(await readFile(new URL(`../packages/${name}/plugin.yaml`, import.meta.url), 'utf8'));
function host(values = {}, secrets = {}) {
  const stored = new Map();
  return { pluginInstanceId: 'isolated-settings-instance', config: { get: async key => values[key] },
    secrets: { get: async key => secrets[key] }, log() {}, storage: {
      get: async key => stored.get(key), set: async (key, value) => { stored.set(key, { value, revision: 1 }); return { revision: 1 }; },
      list: async () => Object.fromEntries(stored), delete: async key => ({ deleted: stored.delete(key) }),
      compareAndSet: async () => { throw Error('unexpected CAS'); },
    } };
}

test('Official Account test reuses its check_status handler without activating limb methods', async () => {
  let invalidated = 0, checked = 0;
  const entry = createWeixinMpPluginModule({ createTokenManager: () => ({ getAccessToken: async () => 'token', invalidateAccessToken: async () => { invalidated++; }, isTokenExpiredError: () => false }),
    createHandlers: () => ({ 'weixin-mp:check_status': async (_input, context) => { checked++; assert.equal(context.pluginConfig.WEIXIN_MP_APP_ID, 'app'); return { success: true, data: { status: 'connected' } }; } }) });
  const settings = await entry.create(await manifest('weixin-mp')).settings(host({ appId: 'app' }, { appSecret: 'secret' }));
  assert.deepEqual(Object.keys(settings.actions), ['weixin-mp:test_connection']);
  assert.equal((await settings.actions['weixin-mp:test_connection']({ input: {} })).ok, true);
  await settings.dispose?.(); assert.equal(checked, 1); assert.equal(invalidated, 1);
});


test('Chrome loaded settings read and revoke the same authorization file without registering runtime', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loaded-chrome-settings-'));
  try {
    const entry = createPersonalChromePluginModule(), declaration = await manifest('personal-chrome-companion');
    await assert.rejects(entry.create(declaration).settings({ log() {} }), /dataPath/);
    const settings = await entry.create(declaration).settings({ dataPath: directory, log() {} });
    assert.deepEqual(await readdir(directory), [], 'settings construction cannot install helpers, copy extension assets or register a runtime');
    assert.equal((await settings.actions['personal-chrome-host.test']({ input: {} })).ok, false);
    const file = join(directory, 'conversation-binding.json');
    await authorizePersonalChromeConversation(file, { conversationId: 'conversation-1', chatUrl: 'https://chatgpt.com/c/conversation-1',
      authorizedAt: '2026-10-15T00:00:00.000Z', updatedAt: '2026-10-15T00:00:00.000Z' });
    const listed = await settings.actions['personal-chrome-host.authorizations.list']({ input: {} });
    assert.match(JSON.stringify(listed), /conversation-1/);
    await settings.actions['personal-chrome-host.authorizations.revoke']({ input: { conversationId: 'conversation-1' } });
    assert.deepEqual((await readPersonalChromeConversationAuthorizations(file)).conversations, []);
    assert.equal(Object.keys(settings.actions).some(key => /append-message|assistant-returns/.test(key)), false);
    await settings.dispose();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('unconfigured Official Account test retains the original not_configured result without token I/O', async () => {
  const entry = createWeixinMpPluginModule({ createTokenManager: () => ({ getAccessToken: async () => { throw Error('unconfigured test must not fetch'); }, invalidateAccessToken() {}, isTokenExpiredError: () => false }) });
  const settings = await entry.create(await manifest('weixin-mp')).settings(host());
  const result = await settings.actions['weixin-mp:test_connection']({ input: {} });
  assert.equal(result.ok, false); assert.equal(result.details.status, 'not_configured');
  await settings.dispose?.();
});
