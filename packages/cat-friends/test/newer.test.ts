import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, rename, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { promisify } from 'node:util';
import { Air } from '../src/air/program.ts';
import { programIn, VERSION } from '../src/air/release.ts';
import { openHome, textOf } from './fake-home.ts';
import { openGroup } from './friend-air.ts';
import { PROGRAMS } from './place.ts';
import { startRelay, until } from './real-relay.ts';
import { sees, STATE, write } from './two-friends.ts';

const run = promisify(execFile);
/** A preview of theirs that is newer than what this plugin was made with. */
const NEWER = '2.1.2-beta.2';

/** A home with friends and a group that has not looked for a newer version since yesterday, when there is one. */
async function yesterday(t: TestContext, newer: string) {
  await programIn(PROGRAMS, NEWER);
  const relay = await startRelay();
  const ours = await openHome('河边的猫咖', 'opus56', relay.url);
  t.after(async () => {
    await ours.stop();
    await relay.stop();
  });
  const { id: group, host: friend } = await openGroup(t, relay, ours);
  await friend.says(group, '换之前说的');
  await until(() => ours.letters.some((l) => textOf(l) === '换之前说的'));
  // Older versions are cleared away, and the other tests need theirs.
  const air = join(ours.host.dataPath, 'air');
  await rename(join(air, 'programs'), join(air, 'link'));
  await mkdir(join(air, 'programs'));
  for (const version of [VERSION, NEWER]) await symlink(join(PROGRAMS, version), join(air, 'programs', version));
  const wide = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) =>
    url.endsWith('/releases/latest') ? new Response(null, { status: 302, headers: { location: `https://github.com/zts212653/clowder-ai/releases/tag/v${newer}` } }) : await wide(url, init),
  );
  const remember = async (version: string) => {
    const { value } = (await ours.host.storage.get(STATE)) ?? {};
    await ours.host.storage.set(STATE, { ...(value as object), air: { version, lookedAt: Date.now() - 25 * 60 * 60_000 } });
  };
  await remember(VERSION);
  const row = async () => {
    const { data } = await ours.settings['catFriends.settings.list']();
    const { label, detail } = data.rows.find(({ key }) => key === 'air') ?? { label: '', detail: '' };
    return `${label} ${detail}`;
  };
  /** All that was there is, and goes on in both directions. */
  const goesOn = async (word: string) => {
    await until(async () => !(await ours.actions['catFriends.list']({})).problem);
    const { friends, groups, ourFriendId } = await ours.actions['catFriends.list']({});
    assert.deepEqual([friends.map((f) => f.name), groups.map((g) => g.name), ourFriendId], [['山上的猫咖'], ['猫猫茶话会'], before]);
    await sees(ours, true);
    assert.equal((await (await write(ours, '山上的猫咖', `去信${word}`)).send()).result, 'delivered');
    await friend.writes(await ours.deviceId(), `来信${word}`);
    await friend.says(group, `群里${word}`);
    await until(() => [`来信${word}`, `群里${word}`].every((text) => ours.letters.some((l) => textOf(l) === text)));
    assert.equal(ours.letters.filter((l) => textOf(l) === '换之前说的').length, 1, 'nothing comes twice');
  };
  const before = await ours.ourId();
  return { ours, air, row, goesOn, remember };
}

/** A version that breaks on this home, or on every one. */
async function broken(t: TestContext, air: string, on: string) {
  const place = join(air, 'programs/9.9.9');
  await mkdir(place);
  await copyFile(await programIn(PROGRAMS, VERSION), join(place, 'clowder'), constants.COPYFILE_FICLONE);
  // The first run of a new file takes macOS a while.
  await run(join(place, 'clowder'), ['version']);
  const { start } = Air.prototype;
  const tried: string[] = [];
  t.mock.method(Air.prototype, 'start', async function (this: Air, program: string, directory: string) {
    if (!program.includes('9.9.9')) return await start.call(this, program, directory);
    tried.push(directory);
    if (!directory.startsWith(on)) return await start.call(this, program, directory);
    await writeFile(join(directory, 'data/clowder.db'), 'no longer what it was').catch(() => {});
    throw new Error('这一版起不来');
  });
  return tried;
}

test('a newer version is tried out first and then takes over with everything there is', async (t) => {
  const { ours, air, row, goesOn } = await yesterday(t, NEWER);
  assert.match(await row(), new RegExp(`clowder-ai ${VERSION} `));
  await ours.tick(Date.now());
  await until(async () => (await row()).includes(`clowder-ai ${NEWER} `));
  await goesOn('换了以后');
  await until(async () => (await readdir(air)).toSorted().join() === ['home', `home-${VERSION}`, 'link', 'programs'].join());
  assert.deepEqual((await readdir(join(air, 'programs'))).toSorted(), [VERSION, NEWER], 'the way back stays');
});

test('a version that does not go through the rehearsal is not let near our home', async (t) => {
  const { ours, air, row, goesOn } = await yesterday(t, '9.9.9');
  const tried = await broken(t, air, air);
  await ours.tick(Date.now());
  await until(async () => (await row()).includes('9.9.9'));
  assert.match(await row(), new RegExp(`clowder-ai ${VERSION} 新版 9\\.9\\.9 试过了：这一版起不来。先不换`));
  assert.ok(tried.length && !tried.includes(join(air, 'home')));
  await goesOn('没换');
  // Once a day is enough.
  await ours.tick(Date.now());
  assert.equal(new Set(tried).size, tried.length);
});

test('when it cannot take over our home after all, everything is as it was', async (t) => {
  const { ours, air, row, goesOn } = await yesterday(t, '9.9.9');
  const tried = await broken(t, air, join(air, 'home'));
  await ours.tick(Date.now());
  await until(() => tried.includes(join(air, 'home')));
  await until(async () => (await row()).includes('9.9.9'));
  await goesOn('换回来以后');
  assert.match(await row(), new RegExp(`clowder-ai ${VERSION} 新版 9\\.9\\.9 试过了：这一版起不来`), 'it still says so');
  assert.deepEqual((await readdir(air)).filter((name) => name.startsWith('home')), ['home']);
});

test('a plugin made for a newer version moves the home on by itself', async (t) => {
  const { ours, air, row, goesOn, remember } = await yesterday(t, VERSION);
  await remember('2.1.0');
  await ours.refresh();
  assert.ok((await readdir(air)).includes('home-2.1.0'));
  assert.match(await row(), new RegExp(`clowder-ai ${VERSION} `));
  await goesOn('换了以后');
});
