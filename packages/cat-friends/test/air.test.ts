import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { walls } from '../src/air/program.ts';
import { programIn } from '../src/air/release.ts';
import { openHome, textOf } from './fake-home.ts';
import { asOther, openAir } from './friend-air.ts';
import { PROGRAMS, startRelay, until } from './real-relay.ts';
import { placeOf, sees, write } from './two-friends.ts';

const run = promisify(execFile);
const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

/** What `0.1.0-alpha.19` had stored when it was this home, with one friend, one who asks, one group and one room for two. */
async function leftBehind(home: Awaited<ReturnType<typeof openAir>>, read: { note: string }) {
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
      groups: [{ ...group, homes: {}, asks: [], relay: 'x' }],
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
  const [before, friend, third, knocking] = [await openAir(t, relay, '河边的猫咖', ['opus56大名']), await openAir(t, relay, '山上的猫咖', ['年糕']), await openAir(t, relay, '橘座家', ['橘座']), await openAir(t, relay, '桥下的猫咖', ['砚砚'])];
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
  await friend.says(id, '搬家时说的');
  await friend.says(two, '搬家时，就我们俩');

  const ours = await openHome('河边的猫咖', 'opus56', relay.url, {}, left);
  t.after(() => ours.stop());
  for (const [place, title] of [['with-the-friend', '山上的猫咖'], ['in-the-group', '猫猫茶话会']] as const) ours.threads.set(place, { title, createdBy: 'owner' });
  await until(() => ours.letters.length === 2);
  assert.equal(await ours.deviceId(), before.deviceId);
  assert.deepEqual(ours.letters.map((l) => [l.threadId, textOf(l)]).toSorted(), [['in-the-group', '搬家时说的'], ['with-the-friend', '搬家时，就我们俩']].toSorted());
  const { friends, groups, requests } = await ours.actions['catFriends.list']({});
  assert.deepEqual([friends.map((f) => [f.name, f.ownersNote]), groups.map((g) => g.name), requests.map((r) => [r.from, r.name, r.note])], [[['山上的猫咖', '只聊公开的事']], ['猫猫茶话会'], [['them', '桥下的猫咖', '认识一下']]]);
  assert.equal((await ours.page.conversations()).find((c) => c.threadId === 'with-the-friend')?.face, '/uploads/cat.png');
  assert.deepEqual(await ours.hourPasses().then((rounds) => rounds.map((r) => r.threadId)), ['with-the-friend'], 'only the letter is news');

  // It goes on from there, in both directions, and does not move a second time.
  await sees(ours, true);
  assert.equal((await (await write(ours, '山上的猫咖', '搬好啦')).send()).result, 'posted', 'where the two last talked');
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
  const [own, program] = [await realpath(await mkdtemp(join(tmpdir(), 'cat-friends-walls-'))), await realpath(await programIn(PROGRAMS))];
  const inside = (script: string) => run('/usr/bin/sandbox-exec', ['-p', walls(own, program), '/bin/sh', '-c', script], { cwd: own });
  const elsewhere = await realpath(await mkdtemp(join(tmpdir(), 'cat-friends-elsewhere-')));
  await writeFile(join(own, 'mine'), 'mine');
  await inside('read -r line < mine; echo "$line" > copy');
  assert.equal(await readFile(join(own, 'copy'), 'utf8'), 'mine\n');
  const theirs = new URL('../package.json', import.meta.url).pathname;
  if (theirs.startsWith('/Users/')) await assert.rejects(inside(`read -r line < '${theirs}'`), /not permitted/);
  if (homedir().startsWith('/Users/')) assert.equal((await inside(`echo '${homedir()}'/*`)).stdout.trim(), `${homedir()}/*`);
  await assert.rejects(inside(`echo no > '${elsewhere}/file'`), /not permitted/);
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
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,command=']);
  const [pid] = stdout.split('\n').filter((line) => line.includes(`${ours.host.dataPath}/air/home`) && /clowder serve/.test(line) && !/bin\/sh|sandbox-exec/.test(line)).map((line) => Number.parseInt(line, 10));
  assert.ok(pid);
  process.kill(pid, 'SIGKILL');
  await until(async () => /会自己再开/.test((await ours.actions['catFriends.list']({})).problem ?? ''));
  await friend.says(two, '你掉线了');
  await ours.tick(Date.now());
  await until(() => ours.letters.length === 1);
  assert.equal(textOf(ours.letters[0]), '你掉线了');
});
