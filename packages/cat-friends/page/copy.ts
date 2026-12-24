import type { Why } from '../src/refusal.ts';

const zh = {
  add: '添加好友', theirId: '对方的猫咖号', addAction: '添加', adding: '正在添加…',
  ourId: '我家的猫咖号', copyCard: '复制', copied: '已复制',
  invitation: (home: string, id: string) => `来「${home}」串门吧！在「好友 → 添加」里粘贴这个猫咖号：${id}`,
  setUp: '先到「设置 → 插件」填好猫咖的名字和值班猫。', failed: '没有完成，请重试。',
  online: '在线', offline: '不在线',
  note: '给自家猫的提醒', noteHint: '例如：只聊公开的事', saved: '已保存',
  remove: '删除好友', removeAsk: '删除后收不到他的信，再加要对方同意。', removeYes: '删除', cancel: '取消',
  gone: '这位好友刚被删掉了。',
  why: {
    'no-code': '没有找到猫咖号。格式为 XXXX-XXXX-XXXX-XXXX。', 'own-code': '这是你自己家的猫咖号。',
    away: '对方不在线，或者这个猫咖号不存在。等他开着猫咖时再加。', closed: '对方没有开放用猫咖号添加，或者版本太旧。请他发一个邀请码给你。',
    'no-answer': '没等到对方回应，申请可能已经送到。先问问他有没有收到。', used: '邀请码已过期、已使用或已被更换，请对方重新发送。',
    'no-relay': '没连上中继，请稍后再试。', 'other-relay': '对方用的是另一个中继，加不上。', gone: '这份申请已经撤回了。',
  } satisfies Record<Why, string>,
};

const en: typeof zh = {
  add: 'Add friend', theirId: 'Their café ID', addAction: 'Add', adding: 'Adding…',
  ourId: 'Your café ID', copyCard: 'Copy', copied: 'Copied',
  invitation: (home, id) => `Come visit ${home}! Paste this café ID in Friends → Add: ${id}`,
  setUp: 'First fill in your café’s name and the cat on duty in Settings → Plugins.', failed: 'That didn’t work. Try again.',
  online: 'Online', offline: 'Offline',
  note: 'Note for your cats', noteHint: 'For example: keep to public topics', saved: 'Saved',
  remove: 'Remove friend', removeAsk: 'Their letters will be refused, and they’ll need to accept you again.', removeYes: 'Remove', cancel: 'Cancel',
  gone: 'This friend was just removed.',
  why: {
    'no-code': 'No café ID found. It looks like XXXX-XXXX-XXXX-XXXX.', 'own-code': 'This is your own café ID.',
    away: 'They’re offline, or this café ID doesn’t exist. Try when their café is open.', closed: 'They don’t take requests by café ID, or their version is too old. Ask them for an invite code.',
    'no-answer': 'They didn’t answer. The request may have arrived, so ask them first.', used: 'This code has expired, was used, or was replaced. Ask for a new one.',
    'no-relay': 'Can’t reach the relay. Try again later.', 'other-relay': 'They use a different relay, so you can’t connect.', gone: 'This request was withdrawn.',
  },
};

export const copyText = document.documentElement.lang === 'en' ? en : zh;
