import { CatFriends } from './friends.ts';
import type { Caller, CatFriendsHost } from './host.ts';
import type { LetterStatus } from './letters.ts';

const LIST_POLL_MS = 5 * 60_000;
const STATUS: Record<LetterStatus, string> = { draft: '草稿，等主人说发', unknown: '待核实，可能已经送到', archived: '好友删除过，只能看' };

function requireCaller(caller: Caller | undefined): Caller {
  if (!caller?.userId || typeof caller.assertCurrent !== 'function') throw new Error('要由猫在对话里调用');
  return caller;
}

async function rows(friends: CatFriends) {
  const { problem, friends: list, fingerprint, drafts } = await friends.list();
  const unsent = (deviceId: string) => drafts.filter((d) => d.deviceId === deviceId && d.state === 'draft').length;
  return {
    render: 'rows',
    data: {
      rows: [
        { key: 'home', label: problem ? '没连上' : '已就绪', detail: problem ?? `我家的指纹 ${fingerprint}` },
        ...list.map((f) => ({
          key: f.deviceId,
          label: f.name,
          detail: `${f.online ? '在线' : '不在线'} · ${f.cats.join('、') || '没有公开的猫'} · 指纹 ${f.fingerprint}`,
          actions: [
            {
              action: 'remove',
              input: { deviceId: f.deviceId },
              confirm: `删除好友「${f.name}」？对方的信会被拒收，要重新交换邀请码才能加回来。${unsent(f.deviceId)} 封没发出的信会留着，但只能看，不能再发。`,
            },
          ],
        })),
        ...drafts.map((d) => ({
          key: d.draftId,
          label: `给${d.to}的信`,
          detail: `${STATUS[d.state]} · ${d.text}`,
          actions: [{ action: 'discard', input: { draftId: d.draftId }, confirm: '删掉这封信？删了就找不回来了。' }],
        })),
      ],
      pollUntil: Date.now() + LIST_POLL_MS,
    },
  };
}

export function createCatFriendsPlugin() {
  return {
    create() {
      let running: CatFriends | null = null;
      return {
        settings(host: CatFriendsHost) {
          const friends = () => running ?? new CatFriends(host);
          return {
            actions: {
              'catFriends.settings.list': () => rows(friends()),
              'catFriends.settings.remove': async (params: { input?: { deviceId?: unknown } } | null) => {
                const deviceId = params?.input?.deviceId;
                if (typeof deviceId !== 'string') throw new Error('缺少好友');
                await friends().remove(deviceId);
                return rows(friends());
              },
              'catFriends.settings.discard': async (params: { input?: { draftId?: unknown } } | null) => {
                const draftId = params?.input?.draftId;
                if (typeof draftId !== 'string') throw new Error('缺少要删的信');
                await friends().discard(draftId);
                return rows(friends());
              },
            },
          };
        },
        async start(host: CatFriendsHost) {
          const friends = new CatFriends(host);
          running = friends;
          const begin = () =>
            friends.start().catch((error: Error) => {
              friends.problem = error.message;
              host.log('error', 'cat friends: start failed', { error: String(error) });
            });
          await begin();
          return {
            actions: {
              'catFriends.list': (input: { draftId?: string } | null) => friends.list(input?.draftId),
              'catFriends.add': (input: { invite: string }, caller?: Caller) => friends.add(input.invite, requireCaller(caller)),
              'catFriends.invite': (_input: unknown, caller?: Caller) => friends.invite(requireCaller(caller)),
              'catFriends.draft': (input: { friend: string; toCat?: string; text: string; replyTo?: string }, caller?: Caller) =>
                friends.draft(input, requireCaller(caller)),
              'catFriends.send': (input: { draftId: string }, caller?: Caller) => friends.send(input.draftId, requireCaller(caller)),
            },
            configRefresh: begin,
            async stop() {
              friends.stop();
              if (running === friends) running = null;
            },
          };
        },
      };
    },
  };
}

export default createCatFriendsPlugin();
