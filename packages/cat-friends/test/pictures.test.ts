import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { openFile } from '../src/protocol/files.ts';
import { textOf } from './fake-home.ts';
import { inAir, png, sealFile } from './friend-files.ts';
import { openRoom } from './friend-room.ts';
import { twoFriends, until } from './two-friends.ts';

test('a sealed file opens whole or not at all', () => {
  for (const size of [1, 64 * 1024 - 1, 64 * 1024, 150_000]) {
    const plain = randomBytes(size);
    const { bytes, ref } = sealFile(plain, 'x');
    const key = { key: ref.fileKey, nonce: ref.nonce };
    assert.ok(openFile(bytes, key).equals(plain), `${size} bytes`);
    assert.throws(() => openFile(bytes.subarray(0, -1), key));
    assert.throws(() => openFile(Buffer.concat([bytes, Buffer.from('x')]), key), /after its end/);
  }
  // Without its last piece a file does not pass for a shorter one.
  const { bytes, ref } = sealFile(randomBytes(64 * 1024), 'x');
  assert.throws(() => openFile(bytes.subarray(0, 4 + 5 + 64 * 1024 + 16), { key: ref.fileKey, nonce: ref.nonce }));
});

test('a picture that comes with a letter lies in it, the cat gets to see it, and it becomes their face', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const air = await inAir(t, relay, theirs, ours);
  const portrait = png(600_000);
  await air.send([air.upload(png(), '窗台.jpg'), air.upload(portrait, '砚砚.PNG'), air.upload(Buffer.from('<html>'), '小游戏.html')], '这是我！');
  const [letter] = ours.letters;
  assert.equal(textOf(letter), '这是我！\n\n（还寄来 1 个文件，这边打不开：小游戏.html）');
  await until(() => ours.messages.has(letter?.messageId ?? ''));
  const shown = ours.messages.get(letter?.messageId ?? '')?.contentBlocks ?? [];
  assert.deepEqual(shown.map((b) => b.type), ['text', 'image', 'image']);
  assert.ok(ours.pictures.get(shown[2]?.url ?? '')?.equals(portrait));

  const [round] = await ours.hourPasses();
  assert.match(textOf(round), /带了 2 张图/);
  assert.match(textOf(round), /cat_friends_face/);
  assert.deepEqual(round?.contentBlocks?.map((b) => b.type), ['text', 'image', 'image']);

  const by = ours.wokenBy(round as never);
  const face = async () => (await ours.page.conversations())[0]?.face ?? '';
  assert.match(await face(), /^data:image\/webp/);
  const set = ours.actions['catFriends.face'];
  const message = letter?.messageId ?? '';
  await assert.rejects(set({ friend: '山上的猫咖', message, picture: 3 }, by), /只有 2 张图/);
  await assert.rejects(set({ friend: '山上的猫咖', message, cat: '谁' }, by), /没有叫「谁」的猫/);
  await assert.rejects(set({ friend: '山上的猫咖', message: 'nowhere' }, by), /没有编号 nowhere/);
  assert.equal((await set({ friend: '山上的猫咖', message, picture: 2 }, by)).result, 'set');
  assert.equal(await face(), shown[2]?.url);
});

test('one that the owner shows a cat will do as well, but not one from a conversation elsewhere', async (t) => {
  const { ours } = await twoFriends(t);
  const photo = { contentBlocks: [{ type: 'image', url: '/uploads/cat.png' }] };
  const caller = ours.says('work', 0, photo);
  const message = caller.originTriggerMessageId ?? '';
  await assert.rejects(ours.actions['catFriends.face']({ friend: '山上的猫咖', message }, ours.says('second')), /没有编号/);
  await ours.actions['catFriends.face']({ friend: '山上的猫咖', message }, caller);
  assert.equal((await ours.page.conversations())[0]?.face, '/uploads/cat.png');
});

test('one that a cat put into the conversation will do; one that is only a file in the workspace is told apart', async (t) => {
  const { ours } = await twoFriends(t);
  const gallery = (...urls: string[]) => ({ contentBlocks: [], extra: { rich: { blocks: [{ kind: 'card' }, { kind: 'media_gallery', items: urls.map((url) => ({ url })) }] } } });
  const set = (message: object) => {
    const caller = ours.says('work', 0, message);
    return ours.actions['catFriends.face']({ friend: '山上的猫咖', message: caller.originTriggerMessageId ?? '' }, caller);
  };
  await assert.rejects(set(gallery('/api/workspace/file/raw?path=cat.png')), /cat_cafe_publish_image/);
  await assert.rejects(set(gallery('https://example.com/cat.png')), /cat_cafe_publish_image/);
  await assert.rejects(set({}), /没有图/);
  assert.equal((await set(gallery('/uploads/member-image-1.jpg'))).result, 'set');
  assert.equal((await ours.page.conversations())[0]?.face, '/uploads/member-image-1.jpg');
});

test('a picture without words is a letter; nobody is called to it before it is there', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const air = await inAir(t, relay, theirs, ours);
  let arrive = () => {};
  ours.faults.fetching = () => new Promise((resolve) => (arrive = resolve));
  await air.send([air.upload(png(), 'a.webp')]);
  assert.equal(ours.letters.length, 1);
  assert.equal((await ours.hourPasses()).length, 0);
  const { deviceId = '' } = (await ours.actions['catFriends.list']({})).friends[0] ?? {};
  assert.match((await ours.page.press('visit', deviceId)).reason ?? '', /没叫到/);
  arrive();
  await until(() => ours.pictures.size === 1 && ours.messages.has(ours.letters[0]?.messageId ?? ''));
  assert.equal((await ours.hourPasses()).length, 1);
  await assert.rejects(air.send([]), /refused/);
});

test('a file that is not what the letter says, or not from him, does not get in; his words do', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const air = await inAir(t, relay, theirs, ours);
  const files = [
    { ...air.upload(png(), 'swapped.png'), sha256: '0'.repeat(64) },
    air.upload(png(), 'not-his.png', '0123456789abcdef'),
    air.upload(Buffer.from('<svg onload="x">'), 'not-a-picture.png'),
    { ...air.upload(png(), 'gone.png'), fileId: 'pf_gone' },
  ];
  await air.send([...files, { ...air.upload(png(), 'in-his-network.png'), transport: 'lan' }, { name: 'broken.png', fileId: '../mine' }], '看图');
  assert.match(textOf(ours.letters[0]), /^看图\n\n（还寄来 2 个文件，这边打不开：in-his-network\.png、broken\.png）$/);
  await until(() => ours.messages.has(ours.letters[0]?.messageId ?? ''));
  assert.equal(ours.pictures.size, 0);
});

test('pictures said in a room for two are fetched from the room', async (t) => {
  const { relay, ours, theirs } = await twoFriends(t);
  const room = await openRoom(relay, theirs, ours);
  const photo = png();
  const { bytes, ref } = sealFile(photo, '合影.png');
  relay.files.set(`/relay/rooms/${room.id}/files/gf_1`, { bytes });
  room.ownerSays('', { files: [{ ...ref, fileId: 'gf_1', mime: 'image/png', isImage: true }] });
  await until(() => ours.pictures.size === 1);
  assert.ok([...ours.pictures.values()][0]?.equals(photo));
});
