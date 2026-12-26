import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textOf } from './fake-home.ts';
import { asOther, openAir, png } from './friend-air.ts';
import { twoFriends, twoStrangers, until } from './two-friends.ts';

const THEM = '桥下的猫咖';

/** Our home, and a friend who has clowder-ai itself, which can send files. */
async function withAir(t: Parameters<typeof twoStrangers>[0] & Parameters<typeof openAir>[0]) {
  const { relay, ours } = await twoStrangers(t);
  const air = await openAir(t, relay, THEM, ['砚砚']);
  const us = await asOther(ours);
  await air.befriend(us);
  await ours.greeted();
  return { ours, air, us: us.deviceId };
}

test('a picture that comes with a letter lies in it, the cat gets to see it, and it becomes their face', async (t) => {
  const { ours, air, us } = await withAir(t);
  const portrait = png(600_000);
  await air.writes(us, '这是我！', { files: { '窗台.jpg': png(), '砚砚.PNG': portrait, '小游戏.html': Buffer.from('<html>') } });
  await until(() => ours.letters.length === 1);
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
  await assert.rejects(set({ friend: THEM, message, picture: 3 }, by), /只有 2 张图/);
  await assert.rejects(set({ friend: THEM, message, cat: '谁' }, by), /没有叫「谁」的猫/);
  await assert.rejects(set({ friend: THEM, message: 'nowhere' }, by), /没有编号 nowhere/);
  assert.equal((await set({ friend: THEM, message, picture: 2 }, by)).result, 'set');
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
  const { ours, air, us } = await withAir(t);
  let arrive = () => {};
  ours.faults.fetching = () => new Promise((resolve) => (arrive = resolve));
  await air.writes(us, '', { files: { 'a.webp': png() } });
  await until(() => ours.letters.length === 1);
  assert.equal((await ours.hourPasses()).length, 0);
  assert.match((await ours.page.press('visit', air.deviceId)).reason ?? '', /没叫到/);
  arrive();
  await until(() => ours.pictures.size === 1 && ours.messages.has(ours.letters[0]?.messageId ?? ''));
  assert.equal((await ours.hourPasses()).length, 1);
});

test('a file that only calls itself a picture does not get in; his words do', async (t) => {
  const { ours, air, us } = await withAir(t);
  await air.writes(us, '看图', { files: { 'not-a-picture.png': Buffer.from('<svg onload="x">') } });
  await until(() => ours.messages.has(ours.letters[0]?.messageId ?? ''));
  assert.deepEqual([textOf(ours.letters[0]), ours.pictures.size], ['看图', 0]);
});

test('pictures said in a room for two are fetched from the room', async (t) => {
  const { ours, air, us } = await withAir(t);
  const { externalKey } = await air.air.post<{ externalKey: string }>(`/friends/${us}/topic`);
  const photo = png(100_000);
  await air.says(externalKey.replace('clowder:group:', ''), '合影', { files: { '合影.png': photo } });
  await until(() => ours.pictures.size === 1);
  assert.ok([...ours.pictures.values()][0]?.equals(photo));
});
