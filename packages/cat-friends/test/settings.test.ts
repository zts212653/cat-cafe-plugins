import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { validateOperationRowsResult } from '@clowder-ai/plugin-contract';
import { parse } from 'yaml';
import type { Home } from './fake-home.ts';
import { Air } from '../src/air/program.ts';
import type { AirPeople } from '../src/air/shapes.ts';
import { twoFriends, until, write } from './two-friends.ts';

const manifest = parse(await readFile(new URL('../plugin.yaml', import.meta.url), 'utf8'));
type Method = keyof Home['settings'];

/** Calls a settings action and holds its answer to the validator the Host uses: one bad cell blanks the whole page. */
async function page(home: Home, method: Method, input?: Record<string, string>) {
  const operation = manifest.configuration.find((field: { actions?: { action: { method: string } }[] }) =>
    field.actions?.some((a) => a.action.method === method),
  );
  const { data } = await home.settings[method]({ input });
  const checked = validateOperationRowsResult(operation, data);
  assert.ok(checked.valid, JSON.stringify(checked).slice(0, 400));
  return data.rows as { key: string; label: string; detail: string; actions?: { action: string; input: Record<string, string> }[] }[];
}

test('a full letter box can still be opened and emptied, letter by letter', async (t) => {
  const { ours } = await twoFriends(t);
  for (let i = 0; i < 200; i++) await write(ours, '山上的猫咖', `${'喵'.repeat(79)}🐱第 ${i} 封，后面还有字`);
  const full = await page(ours, 'catFriends.settings.letters');
  assert.equal(full.length, 200);
  await page(ours, 'catFriends.settings.list');
  const [first] = full;
  const left = await page(ours, 'catFriends.settings.discard', first?.actions?.[0]?.input);
  assert.deepEqual([left.length, left.some((row) => row.key === first?.key)], [199, false]);
  await write(ours, '山上的猫咖', '腾出来的位置');
  const friend = (await page(ours, 'catFriends.settings.list')).find((row) => row.actions?.length);
  await page(ours, 'catFriends.settings.remove', friend?.actions?.[0]?.input);
  assert.match((await page(ours, 'catFriends.settings.letters'))[0]?.detail ?? '', /只能看/);
});

test('names and errors from outside cannot blank the settings page', async (t) => {
  const { relay, ours } = await twoFriends(t);
  const cats = Array.from({ length: 50 }, (_, i) => ({ id: `${i}`, name: `${'长'.repeat(31)}🐱` }));
  const { get } = Air.prototype;
  t.mock.method(Air.prototype, 'get', async function (this: Air, path: string) {
    const told = (await get.call(this, path)) as AirPeople;
    return path === '/friends' ? { ...told, friends: told.friends.map((f) => ({ ...f, cats })) } : told;
  });
  await ours.tick(Date.now());
  assert.ok((await ours.actions['catFriends.list']({})).friends[0]?.cats[0]?.startsWith('长长长'));
  await page(ours, 'catFriends.settings.list');
  await write(ours, '山上的猫咖', '半个表情\ud83d'.padEnd(90, '。'));
  await page(ours, 'catFriends.settings.letters');
  await relay.stop();
  await until(async () => (await ours.actions['catFriends.list']({})).problem !== null);
  await page(ours, 'catFriends.settings.list');
});

test('a letter the owner deletes before it leaves does not leave', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const early = await write(ours, '山上的猫咖', '别发了');
  let checks = 0;
  const assertCurrent = async () => {
    if (++checks === 3) await page(ours, 'catFriends.settings.discard', { draftId: early.draft.draftId });
  };
  await assert.rejects(early.send({ ...ours.says('work'), assertCurrent }), /删掉了/);
  await theirs.hourPasses();
  assert.deepEqual([theirs.letters.length, await page(ours, 'catFriends.settings.letters')], [0, []]);
});
