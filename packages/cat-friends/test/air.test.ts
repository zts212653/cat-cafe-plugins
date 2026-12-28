import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, readFile, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { walls } from '../src/air/program.ts';
import { programIn, VERSION } from '../src/air/release.ts';
import type { AirGroup } from '../src/air/shapes.ts';
import { type Home, openHome, textOf } from './fake-home.ts';
import { asOther, openAir } from './friend-air.ts';
import { newPlace, PROGRAMS } from './place.ts';
import { startRelay, until } from './real-relay.ts';
import { placeOf, sees, write } from './two-friends.ts';

const run = promisify(execFile);
const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

interface Known {
  name: string;
  cats: string[];
}
/** What the window of a group shows. */
const shownIn = async (home: Home, id: string) => JSON.parse(/const shown=(.*?);/.exec(await home.page.html('group', 'zh-CN', id))?.[1] ?? 'null');

/** What `0.1.0-alpha.19` had stored when it was this home, with one friend, one who asks, one group and one room for two. */
async function leftBehind(home: Awaited<ReturnType<typeof openAir>>, read: { note: string }) {
  const { groups } = await home.air.get<{ groups: AirGroup[] }>('/groups');
  await home.air.stop();
  const data = join(home.directory, 'data');
  const [{ identityD }, { friends, incomingRequests }] = [await json(join(data, 'relay.json')), await json(join(data, 'friends.json'))];
  const store = new DatabaseSync(join(data, 'clowder.db')) as unknown as { prepare(sql: string): { all(): Record<string, string & number>[] }; close(): void };
  const rooms = store.prepare('SELECT id, name, room_key_b64 AS key, epoch, last_synced_seq AS seq FROM cat_groups').all();
  store.close();
  const person = (p: { deviceId: string; name: string; signPub: string; cats: object[] }) => ({ deviceId: p.deviceId, name: p.name, publicKey: p.signPub, cats: p.cats });
  const friend = friends[0];
  const [group, two] = [rooms.find((r) => r.name === '猫猫茶话会'), rooms.find((r) => r.name !== '猫猫茶话会')];
  return {
    key: `${identityD}\n`,
    state: {
      friends: [{ ...person(friend), addedAt: Date.parse(friend.addedAt), note: read.note, faces: { 年糕: '/uploads/cat.png' } }],
      requests: incomingRequests.map((r: Parameters<typeof person>[0] & { requestedAt: string }) => ({ ...person(r), note: '认识一下', at: Date.parse(r.requestedAt) + 123, by: 'them', shown: true, told: true })),
      groups: [{ ...group, homes: Object.fromEntries((groups.find((g) => g.id === group?.id)?.members ?? []).filter((m) => m.deviceId !== home.deviceId).map((m) => [m.deviceId, { name: m.displayName, cats: m.cats.map(({ id, name }) => ({ id, name, isDefault: false })) }])), asks: [], relay: 'x' }],
      rooms: [{ id: two?.id, key: two?.key, epoch: two?.epoch, seq: two?.seq, deviceId: friend.deviceId }],
      exchanges: [{ id: 'th_old', deviceId: friend.deviceId, hop: 3 }],
      threads: { [friend.deviceId]: 'with-the-friend', [group?.id ?? '']: 'in-the-group' },
      received: [],
      fates: [],
      lastRoundAt: Date.now(),
      invite: null,
    },
  };
}

test('the home that this plugin used to be itself moves into the program: same ID, same friends, same rooms, nothing twice', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.stop());
  const [before, friend, third, knocking] = [await openAir(t, relay, '河边的猫咖', ['opus56大名'], 'opus56'), await openAir(t, relay, '山上的猫咖', ['年糕']), await openAir(t, relay, '橘座家', ['橘座']), await openAir(t, relay, '桥下的猫咖', ['砚砚'])];
  await friend.befriend(before);
  await friend.befriend(third);
  const { id } = await friend.air.post<{ id: string }>('/groups', { name: '猫猫茶话会', myCatIds: Object.values(friend.ids), friendDeviceIds: [before.deviceId, third.deviceId] });
  const two = (await friend.air.post<{ externalKey: string }>(`/friends/${before.deviceId}/topic`)).externalKey.replace('clowder:group:', '');
  await friend.says(id, '搬家前说的');
  await friend.says(two, '搬家前，就我们俩');
  await until(async () => (await before.heardFrom(two, friend.deviceId)).length === 1 && (await before.heardFrom(id, friend.deviceId)).length === 1);
  await knocking.air.post('/friends/add', { code: before.deviceId, note: '认识一下' });
  await until(async () => (await before.people()).incomingRequests.length === 1);
  const left = await leftBehind(before, { note: '只聊公开的事' });
  await friend.says(id, '@opus56大名 搬家时说的');
  await friend.says(two, '搬家时，就我们俩');

  const ours = await openHome('河边的猫咖', 'opus56', relay.url, {}, left);
  t.after(() => ours.stop());
  for (const [place, title] of [['with-the-friend', '山上的猫咖'], ['in-the-group', '猫猫茶话会']] as const) ours.threads.set(place, { title, createdBy: 'owner' });
  await until(() => ours.letters.length === 2);
  assert.equal(await ours.deviceId(), before.deviceId);
  assert.deepEqual(ours.letters.map((l) => [l.threadId, textOf(l)]).toSorted(), [['in-the-group', '@opus56大名 搬家时说的'], ['with-the-friend', '搬家时，就我们俩']].toSorted());
  // He was called while nobody was here, by the name and the ID they know him by. And we still know everyone there.
  await until(async () => (await shownIn(ours, id)).asks?.length === 1);
  assert.deepEqual((await shownIn(ours, id)).homes.toSorted((a: Known, b: Known) => (a.name < b.name ? -1 : 1)), [{ name: '山上的猫咖', cats: ['年糕'] }, { name: '橘座家', cats: ['橘座'] }]);
  const { friends, groups, requests } = await ours.actions['catFriends.list']({});
  assert.deepEqual([friends.map((f) => [f.name, f.ownersNote]), groups.map((g) => g.name), requests.map((r) => [r.from, r.name, r.note])], [[['山上的猫咖', '只聊公开的事']], ['猫猫茶话会'], [['them', '桥下的猫咖', '认识一下']]]);
  assert.equal((await ours.page.conversations()).find((c) => c.threadId === 'with-the-friend')?.face, '/uploads/cat.png');
  assert.deepEqual(await ours.hourPasses().then((rounds) => rounds.map((r) => r.threadId)), ['with-the-friend'], 'only the letter is news');

  // It goes on from there, in both directions, and does not move a second time.
  await sees(ours, true);
  assert.equal((await (await write(ours, '山上的猫咖', '搬好啦', 'with-the-friend')).send(ours.says('with-the-friend'))).result, 'posted', 'where the two last talked');
  await ours.page.press('write', friend.deviceId, '我也来说一句');
  // Over there it is noted when somebody calls their cat, even a home they are not friends with.
  await third.air.patch(`/groups/${id}`, { wakePolicy: 'confirm' });
  await ours.page.press('say', id, '@橘座 我们搬好了');
  await until(async () => (await friend.heardFrom(two, before.deviceId)).length === 2 && (await friend.heardFrom(id, before.deviceId)).length === 2);
  assert.deepEqual((await friend.heardFrom(two, before.deviceId)).at(-1), ['铲屎官', '@年糕 我也来说一句']);
  await until(async () => (await third.calledBy(id)).includes('@橘座 我们搬好了'));
  assert.equal((await ours.actions['catFriends.write']({ friend: '山上的猫咖', text: '还有句悄悄话', replyTo: 'new' }, ours.says('work'))).result, 'delivered');
  await friend.writes(before.deviceId, '新家好吗');
  await until(() => ours.letters.length === 3);
  await ours.page.press('accept', knocking.deviceId);
  await until(async () => (await knocking.people()).friends.length === 1);
  await ours.refresh();
  await ours.hourPasses();
  assert.deepEqual([(await ours.actions['catFriends.list']({})).friends.length, ours.letters.length, await placeOf(ours, '山上的猫咖')], [2, 3, 'with-the-friend']);
  // For the way back.
  assert.deepEqual([(await ours.host.storage.get('cat-friends.state.v1'))?.value, await readFile(join(ours.host.dataPath, 'identity.key'), 'utf8')], [left.state, left.key]);
});

test('that program sees nothing of the home it runs in, starts nothing, and writes nowhere else', { skip: process.platform !== 'darwin' }, async () => {
  const [own, program] = [await realpath(await newPlace()), await realpath(await programIn(PROGRAMS, VERSION))];
  const [elsewhere, shelf] = [await realpath(await newPlace()), await realpath(await newPlace())];
  const inside = (script: string) => run('/usr/bin/sandbox-exec', ['-p', walls(own, program, shelf), '/bin/sh', '-c', script], { cwd: own });
  await writeFile(join(own, 'mine'), 'mine');
  await inside('read -r line < mine; echo "$line" * > copy');
  assert.equal(await readFile(join(own, 'copy'), 'utf8'), 'mine mine\n');
  const theirs = new URL('../package.json', import.meta.url).pathname;
  if (theirs.startsWith('/Users/')) await assert.rejects(inside(`read -r line < '${theirs}'`), /not permitted/);
  if (homedir().startsWith('/Users/')) assert.equal((await inside(`echo '${homedir()}'/*`)).stdout.trim(), `${homedir()}/*`);
  await assert.rejects(inside(`echo no > '${elsewhere}/file'`), /not permitted/);
  await writeFile(join(shelf, 'letter'), 'to send\n');
  assert.equal((await inside(`read -r line < '${shelf}/letter'; echo "$line"`)).stdout, 'to send\n');
  await assert.rejects(inside(`echo no > '${shelf}/letter'`), /not permitted/);
  await assert.rejects(access(join(elsewhere, 'file')));
  for (const other of ['/usr/bin/true', '/usr/bin/security', process.execPath]) await assert.rejects(inside(`'${other}'`), /not permitted/);
  await inside(`'${program}' version`);
});

test('when it ends by itself it is started again, and what came in meanwhile is there', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.stop());
  const ours = await openHome('河边的猫咖', 'opus56', relay.url);
  t.after(() => ours.stop());
  const friend = await openAir(t, relay, '山上的猫咖', ['年糕']);
  await friend.befriend(await asOther(ours));
  const two = (await friend.air.post<{ externalKey: string }>(`/friends/${await ours.deviceId()}/topic`)).externalKey.replace('clowder:group:', '');
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,command='], { maxBuffer: 2 ** 26 });
  const [pid] = stdout.split('\n').filter((line) => line.includes(`${ours.host.dataPath}/air/home`) && /clowder serve/.test(line) && !/bin\/sh|sandbox-exec/.test(line)).map((line) => Number.parseInt(line, 10));
  assert.ok(pid);
  process.kill(pid, 'SIGKILL');
  await until(async () => /会自己再开/.test((await ours.actions['catFriends.list']({})).problem ?? ''));
  await friend.says(two, '你掉线了');
  await ours.tick(Date.now());
  await until(() => ours.letters.length === 1);
  assert.equal(textOf(ours.letters[0]), '你掉线了');
});
