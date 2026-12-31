import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Air } from '../src/air/program.ts';
import { Shelf } from '../src/shelf.ts';
import { cardsIn, envelopeOf, footOf, readIn, textOf } from './fake-home.ts';
import { asOther, type FriendAir, openAir, openGroup, png } from './friend-air.ts';
import { sees, twoFriends, twoStrangers, until } from './two-friends.ts';

const THEM = '桥下的猫咖';
const plainly = (text: string) => Buffer.from(text);
const PAGE = Buffer.from('<!doctype html><h1>小游戏</h1>');
const { put } = Shelf.prototype;
type Test = Parameters<typeof twoStrangers>[0] & Parameters<typeof openAir>[0];

/** Our home, and a friend who has clowder-ai itself. */
async function withAir(t: Test) {
  const { relay, ours } = await twoStrangers(t);
  const air = await openAir(t, relay, THEM, ['砚砚']);
  const us = await asOther(ours);
  await air.befriend(us);
  await ours.greeted();
  return { relay, ours, air, us: us.deviceId };
}

/** Where a cat of ours works. */
async function desk(t: Test, files: Record<string, Buffer>) {
  const place = await mkdtemp(join(tmpdir(), 'cat-friends-desk-'));
  t.after(() => rm(place, { recursive: true, force: true }));
  const paths = Object.keys(files).map((name) => join(place, name));
  await Promise.all(Object.values(files).map((bytes, i) => writeFile(paths[i] ?? '', bytes)));
  return { place, paths };
}

/** What came with a letter of ours, as the friend's home has it. */
const reached = async (air: FriendAir, from: string, text: string) => {
  const letter = (await air.read('friend', from)).find((m) => m.content.includes(text));
  return letter && (await Promise.all((letter.attachments ?? []).map(async ({ name, path = '' }) => [name, await readFile(path)] as const)));
};

/** The places a cat is told of, by the name of the file. */
const placesIn = (text: string) => Object.fromEntries([...text.matchAll(/^ {2}- (.+?)：(\/.+)$/gm)].map(([, name = '', path = '']) => [name, path]));

test('files that come with a letter lie in it, open as they were sent, and the cat finds them', async (t) => {
  const { ours, air, us } = await withAir(t);
  const plan = Buffer.concat([Buffer.from('PK'), Buffer.alloc(3_000_000, 7)]);
  await air.writes(us, '给你看我做的', { files: { '小游戏.html': PAGE, '计划.docx': plan, '窗台.png': png() } });
  await until(() => ours.messages.has(ours.letters[0]?.messageId ?? ''));
  const [letter] = ours.letters;
  assert.equal(readIn(letter), '给你看我做的');
  const cards = cardsIn(letter);
  assert.deepEqual(cards.map((c) => [c.kind, c.fileName, c.fileSize]), [['file', '小游戏.html', PAGE.length], ['file', '计划.docx', plan.length]]);
  assert.ok((await ours.page.file(cards[0]?.url ?? ''))?.equals(PAGE));
  assert.ok((await ours.page.file(cards[1]?.url ?? ''))?.equals(plan));
  assert.equal(ours.pictures.size, 1);
  for (const url of ['at=nowhere/1', 'at=../../air/home/1', `${cards[0]?.url.split('?')[1]}/..`]) assert.equal(await ours.page.file(`/api/plugins/official.cat-friends/page/file?${url}`), null);

  const [round] = await ours.hourPasses();
  assert.match(textOf(round), /带了 1 张图，带了 2 个文件/);
  const places = placesIn(textOf(round));
  assert.ok((await readFile(places['计划.docx'] ?? '')).equals(plan));
  const [friend] = (await ours.actions['catFriends.list']({})).friends;
  assert.deepEqual(friend?.files?.map((f) => [f.name, f.path]), Object.entries(places));
});

test('a letter can be nothing but a file, and two may have the same name', async (t) => {
  const { ours, air, us } = await withAir(t);
  const { externalKey } = await air.air.post<{ externalKey: string }>(`/friends/${us}/topic`);
  await air.writes(us, '', { files: { 'a.md': PAGE } });
  await air.says(externalKey.replace('clowder:group:', ''), '', { files: { 'a.md': plainly('二') } });
  await until(() => ours.letters.length === 2);
  assert.deepEqual(ours.letters.map(readIn), Array(2).fill('（没写字，只有文件）'));
  const both = await Promise.all(ours.letters.map((l) => ours.page.file(cardsIn(l)[0]?.url ?? '')));
  assert.deepEqual(both.map(String).sort(), [String(PAGE), '二'].sort());
});

test('one that cannot be fetched is named, and the rest of the letter is there', async (t) => {
  const { ours, air, us } = await withAir(t);
  const { externalKey } = await air.air.post<{ externalKey: string }>(`/friends/${us}/topic`);
  t.mock.method(Air.prototype, 'file', () => Promise.reject(new Error('gone')));
  await air.says(externalKey.replace('clowder:group:', ''), '看这个', { files: { [`${'很长'.repeat(41)}.html`]: PAGE } });
  await until(() => ours.letters.length === 1);
  assert.match(readIn(ours.letters[0]), /^看这个\n\n（还寄来 1 个文件，没取下来：(很长)+很?\.html）$/);
  assert.equal(cardsIn(ours.letters[0]).length, 0);
});

test('what the owner has a cat send leaves at once with its files, and he sees what went along', async (t) => {
  const { ours, air, us } = await withAir(t);
  const photo = png(200_000);
  const { paths } = await desk(t, { '稿子 v2.html': PAGE, '合影.png': photo });
  const { result } = await ours.actions['catFriends.write']({ friend: THEM, text: '稿子在这儿', files: paths }, ours.says('work'));
  assert.equal(result, 'delivered');
  const came = await reached(air, us, '稿子在这儿');
  assert.deepEqual(came?.map(([name]) => name), ['稿子 v2.html', '合影.png']);
  assert.ok(came?.[0]?.[1].equals(PAGE) && came[1]?.[1].equals(photo));
  const [copy] = ours.shown;
  assert.deepEqual([readIn(copy), cardsIn(copy).map((c) => c.fileName)], ['稿子在这儿', ['稿子 v2.html']]);
  assert.ok((await ours.page.file(cardsIn(copy)[0]?.url ?? ''))?.equals(PAGE));
  // Once for each conversation the letter lies in.
  await until(() => ours.pictures.size === 2);

  // The same in an answer, when it is he who wants it.
  await air.writes(us, '收到，那份表呢');
  await until(() => ours.letters.length === 1);
  const { threadId = '', messageId: replyTo = '' } = ours.letters[0] ?? {};
  assert.equal((await ours.actions['catFriends.reply']({ replyTo, text: '表来了', files: paths.slice(0, 1) }, ours.says(threadId))).result, 'delivered');
  assert.equal((await reached(air, us, '表来了'))?.length, 1);
});

test('a cat does not send files by himself: they wait for the owner, and go as they were when he wrote', async (t) => {
  const { ours, air, us } = await withAir(t);
  const { paths } = await desk(t, { '报告.md': plainly('第一版') });
  await air.writes(us, '把报告发我呗');
  await until(() => ours.letters.length === 1);
  const [round] = await ours.hourPasses();
  const by = ours.wokenBy(round ?? assert.fail());
  const replyTo = ours.letters[0]?.messageId ?? '';
  await assert.rejects(ours.actions['catFriends.reply']({ replyTo, text: '给', files: paths }, by), /cat_friends_write/);
  const { result, draftId = '' } = await ours.actions['catFriends.write']({ friend: THEM, replyTo, text: '给', files: paths }, by);
  assert.equal(result, 'waiting');
  await assert.rejects(ours.actions['catFriends.send']({ draftId }, by), /铲屎官/);
  const [waits] = ours.shown;
  assert.deepEqual([await footOf(ours, waits), cardsIn(waits).map((c) => c.fileName)], [['还没寄', 'send', 'sendUnasked', 'keep'], ['报告.md']]);
  await writeFile(paths[0] ?? '', '后来改过');
  assert.equal((await ours.page.press('send', envelopeOf(waits)?.id)).result?.result, 'delivered');
  assert.equal(String((await reached(air, us, '给'))?.[0]?.[1]), '第一版');
  assert.equal(ours.shown.length, 1);
});

test('what he said or wrote about something else does not let a file leave', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { paths } = await desk(t, { '报告.md': PAGE });
  const input = { friend: '山上的猫咖', text: '周六见', files: paths };

  // He asked to see it first, and the cat sends it in the same breath.
  const now = ours.says('work', 0);
  const { draftId = '' } = await ours.actions['catFriends.write']({ ...input, ask: true }, now);
  await assert.rejects(ours.actions['catFriends.send']({ draftId }, now), /还没看过/);
  assert.equal((await ours.actions['catFriends.send']({ draftId }, ours.says('work'))).result, 'delivered');
  await until(() => theirs.letters.length === 1);

  // He takes back what he said while the answer is on its way out.
  await theirs.actions['catFriends.write']({ friend: '河边的猫咖', text: '报告呢' }, theirs.says('work'));
  await until(() => ours.letters.length === 1);
  const { threadId = '', messageId: replyTo = '' } = ours.letters[0] ?? {};
  const [round] = await ours.hourPasses();
  assert.ok(round);
  const said = ours.says(threadId);
  t.mock.method(Shelf.prototype, 'put', async function (this: Shelf, ...input: Parameters<Shelf['put']>) {
    ours.messages.delete(said.originTriggerMessageId ?? '');
    return await put.apply(this, input);
  });
  await assert.rejects(ours.actions['catFriends.reply']({ replyTo, text: '给', files: paths }, said), /亲自开口/);
  assert.equal(theirs.letters.length, 1);
});

test('with letters by themselves switched off, his own words go and a file with them does not', async (t) => {
  const { ours: theirs, theirs: ours } = await twoFriends(t, { autoReply: 'false' });
  const { paths } = await desk(t, { '报告.md': PAGE });
  const said = ours.says('work', 0, { content: '跟他说周六见' });
  const { result, draftId } = await ours.actions['catFriends.write']({ friend: '河边的猫咖', text: '周六见', files: paths, ownersWords: true }, said);
  assert.deepEqual([result, theirs.letters.length], ['waiting', 0]);
  await ours.page.press('send', draftId);
  await until(() => theirs.letters.length === 1);
  assert.deepEqual(cardsIn(theirs.letters[0]).map((c) => c.fileName), ['报告.md']);
});

test('what a friend sent can go on to another, and nothing else that this plugin keeps', async (t) => {
  const { ours, air, us } = await withAir(t);
  await air.writes(us, '给你', { files: { '小游戏.html': PAGE } });
  await until(() => ours.letters.length === 1);
  const [friend] = (await ours.actions['catFriends.list']({})).friends;
  const write = (path = '') => ours.actions['catFriends.write']({ friend: THEM, text: '还你', files: [path] }, ours.says('work'));
  const own = join(ours.host.dataPath, 'account.json');
  await writeFile(own, 'x');
  await assert.rejects(write(own), /会话记录/);
  assert.equal((await write(friend?.files?.[0]?.path)).result, 'delivered');
  // As a rule all of this lies in a hidden directory itself.
  const shelf = new Shelf(join(ours.host.dataPath, '.home'));
  await shelf.put('d_1', 0, '表.csv', PAGE);
  const [{ path = '' } = {}] = await shelf.of('d_1');
  assert.deepEqual(await shelf.allowed([path]), [await realpath(path)]);
});

test('what must not leave, or cannot, is turned down before anything is written', async (t) => {
  const { ours } = await withAir(t);
  const { place, paths } = await desk(t, { '一.md': PAGE, '大.zip': PAGE, '空.txt': plainly(''), ...Object.fromEntries(Array.from({ length: 3 }, (_, i) => [`片子${i}.mov`, PAGE])) });
  const [one = '', big = '', empty = '', ...films] = paths;
  await truncate(big, 20 * 2 ** 20 + 1);
  for (const film of films) await truncate(film, 20 * 2 ** 20);
  await mkdir(join(place, '.claude'));
  await writeFile(join(place, '.claude/session.jsonl'), 'x');
  await writeFile(join(place, '.env'), 'x');
  await symlink(join(place, '.env'), join(place, '说明.txt'));
  const refused = (files: string[], why: RegExp) => assert.rejects(ours.actions['catFriends.write']({ friend: THEM, text: '给', files }, ours.says('work')), why);
  await refused([join(place, '.claude/session.jsonl')], /隐藏/);
  await refused([one, join(place, '.env')], /隐藏/);
  await refused([join(place, '说明.txt')], /隐藏/);
  // The other way into the same disk.
  if (process.platform === 'darwin') await refused([join('/System/Volumes/Data', userInfo().homedir, 'Library/Preferences/com.apple.finder.plist')], /隐藏/);
  await refused(['一.md'], /完整路径/);
  await refused([join(place, '没有.md')], /没有这个文件/);
  await refused([place], /没有这个文件/);
  await refused([empty], /空的/);
  await refused([big], /20 MB/);
  await refused([...films, one], /60 MB/);
  await refused(Array(9).fill(one), /8 个/);
  assert.deepEqual([(await ours.actions['catFriends.list']({})).drafts, ours.shown], [[], []]);
});

test('a letter that waits for the friend keeps its files, and they go with it', async (t) => {
  const { ours, theirs } = await twoFriends(t);
  const { place, paths } = await desk(t, { '画.svg': plainly('<svg/>') });
  await theirs.stop();
  await sees(ours, false);
  assert.equal((await ours.actions['catFriends.write']({ friend: '山上的猫咖', text: '等你上线', files: paths }, ours.says('work'))).result, 'offline');
  assert.deepEqual(cardsIn(ours.shown[0]).map((c) => c.fileName), ['画.svg']);
  await rm(place, { recursive: true });
  await theirs.refresh();
  await until(() => theirs.letters.length === 1);
  assert.equal(String(await theirs.page.file(cardsIn(theirs.letters[0])[0]?.url ?? '')), '<svg/>');
});

test('an answer in the room for two takes its files there', async (t) => {
  const { ours, air, us } = await withAir(t);
  const { externalKey } = await air.air.post<{ externalKey: string }>(`/friends/${us}/topic`);
  const room = externalKey.replace('clowder:group:', '');
  const { paths } = await desk(t, { '表.csv': plainly('a,b') });
  await air.says(room, '表给我一份');
  await until(() => ours.letters.length === 1);
  const { threadId = '', messageId: replyTo = '' } = ours.letters[0] ?? {};
  assert.equal((await ours.actions['catFriends.reply']({ replyTo, text: '在这儿', files: paths }, ours.says(threadId))).result, 'posted');
  await until(async () => (await air.read('group', room)).some((m) => m.content.includes('在这儿')));
  assert.deepEqual((await air.read('group', room)).find((m) => m.content.includes('在这儿'))?.attachments?.map((a) => a.name), ['表.csv']);
});

test('a file in a group can be opened too, and the cat who is called with it finds it', async (t) => {
  const { relay, ours } = await twoStrangers(t);
  const { id, ju } = await openGroup(t, relay, ours);
  await until(async () => (await ours.actions['catFriends.list']({})).groups.length === 1);
  await ju.says(id, '@opus56大名 帮我看看这个', { files: { '日程.md': plainly('周六') } });
  await until(() => ours.letters.length === 1);
  const [said] = ours.letters;
  assert.equal(String(await ours.page.file(cardsIn(said)[0]?.url ?? '')), '周六');
  await until(async () => (await ours.page.conversations()).some((c) => Object.values(c.letters).some((l) => l.acts?.[0]?.body.act === 'answer')));
  assert.equal((await ours.page.press('answer', (said?.meta as { said: { id: string } }).said.id)).ok, true);
  assert.equal(String(await readFile(placesIn(textOf(ours.rounds.at(-1)))['日程.md'] ?? '')), '周六');
});
