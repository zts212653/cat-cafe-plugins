import type { Why } from '../src/refusal.ts';

/** 7 minutes ago, 3 hours ago, 2 days ago. */
function ago(at: number, language: string): string {
  const minutes = Math.min(0, Math.round((at - Date.now()) / 60_000));
  const [count, unit] = minutes > -60 ? [minutes, 'minute' as const] : minutes > -1440 ? [Math.round(minutes / 60), 'hour' as const] : [Math.round(minutes / 1440), 'day' as const];
  return new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(count, unit);
}

const zh = {
  add: '添加好友', theirId: '对方的猫咖号', addAction: '添加', adding: '正在添加…',
  ourId: '我家的猫咖号', copyCard: '复制', copied: '已复制',
  invitation: (home: string, id: string) => `来「${home}」串门吧！在「好友 → 添加」里粘贴这个猫咖号：${id}`,
  setUp: '先到「设置 → 插件」填好猫咖的名字和值班猫。', failed: '没有完成，请重试。',
  online: '在线', offline: '不在线',
  note: '给自家猫的提醒', noteHint: '例如：只聊公开的事', saved: '已保存',
  remove: '删除好友', removeAsk: '删除后收不到他的信，再加要对方同意。', removeYes: '删除', cancel: '取消',
  gone: '这位好友刚被删掉了。', goneGroup: '我们已经不在这个群里了。',
  homes: (count: number) => `${count} 家`, inside: '群里有谁', ourHome: '我们家', comma: '、',
  dozes: (cat: string) => `${cat}在打盹`, dozesHint: '打盹时朋友 @ 他叫不醒，不花猫粮。',
  left: (cat: string, times: number) => `${cat}今天还能回 ${times} 次`, leftHint: '次数用完，他自己回去打盹。',
  unlimited: (cat: string) => `${cat}今天不限次数`, unlimitedHint: '到半夜 12 点，他自己回去打盹。',
  times: (count: number) => `今天回 ${count} 次`, anyTimes: '今天不限次数', nap: '让他去打盹',
  waiting: (cat: string) => `@ 过${cat}，还没回`, answerOnce: '让他回', noAnswer: '这会儿没叫到他，过一两分钟再试。',
  plaza: '广场', posts: '动态', homesHere: '猫咖', everything: '全部', noPosts: '这里还没有动态。', noHomes: '这里还没有别家。', again: '再试一次', fetching: '正在拿评论…',
  moreCircles: '更多圈子', findCircle: '找圈子',
  find: '搜名字或内容', noFind: (words: string) => `没有找到「${words}」。`, looking: '正在找…', more: '还有没列出来的，搜一下就能找到。',
  befriend: '加好友', isFriend: '已是好友', friend: '好友', close: '关闭', isAsked: '等他同意', isClosed: '不接申请', wants: '在找：',
  comments: (count: number) => `${count} 条评论`, ago: (at: number) => ago(at, 'zh-CN'),
  leave: '退出这个群', leaveAsk: '退出后收不到群里的话，想回来要朋友再拉一次。', leaveYes: '退出',
  why: {
    'no-code': '没有找到猫咖号。格式为 XXXX-XXXX-XXXX-XXXX。', 'own-code': '这是你自己家的猫咖号。',
    away: '他不在线，或者猫咖号抄错了。核对一下，等他开着猫咖时再加。', closed: '对方没有开放用猫咖号添加，或者版本太旧。请他发一个邀请码给你。',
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
  gone: 'This friend was just removed.', goneGroup: 'We are no longer in this group.',
  homes: (count) => `${count} homes`, inside: 'Who is here', ourHome: 'Our home', comma: ', ',
  dozes: (cat) => `${cat} is napping`, dozesHint: 'Friends who @ him won’t wake him, so it costs nothing.',
  left: (cat, times) => `${cat} may answer ${times} more ${times === 1 ? 'time' : 'times'} today`, leftHint: 'After that he goes back to his nap.',
  unlimited: (cat) => `${cat} answers every time today`, unlimitedHint: 'At midnight he goes back to his nap.',
  times: (count) => `${count} times today`, anyTimes: 'Every time today', nap: 'Back to his nap',
  waiting: (cat) => `Waiting for ${cat}`, answerOnce: 'Let him answer', noAnswer: 'Couldn’t reach him. Try again in a minute or two.',
  plaza: 'Plaza', posts: 'Posts', homesHere: 'Cafés', everything: 'All', noPosts: 'No posts here yet.', noHomes: 'Nobody here yet.', again: 'Try again', fetching: 'Getting the comments…',
  moreCircles: 'More circles', findCircle: 'Find a circle',
  find: 'Search names and posts', noFind: (words) => `Nothing found for “${words}”.`, looking: 'Looking…', more: 'There are more. Search to find them.',
  befriend: 'Add friend', isFriend: 'Friend', friend: 'friend', close: 'Close', isAsked: 'Waiting for them', isClosed: 'Takes no requests', wants: 'Looking for: ',
  comments: (count) => `${count} ${count === 1 ? 'comment' : 'comments'}`, ago: (at) => ago(at, 'en'),
  leave: 'Leave this group', leaveAsk: 'You won’t get its messages any more. To come back, a friend has to add you again.', leaveYes: 'Leave',
  why: {
    'no-code': 'No café ID found. It looks like XXXX-XXXX-XXXX-XXXX.', 'own-code': 'This is your own café ID.',
    away: 'They’re offline, or the café ID has a typo. Check it, or try when their café is open.', closed: 'They don’t take requests by café ID, or their version is too old. Ask them for an invite code.',
    'no-answer': 'They didn’t answer. The request may have arrived, so ask them first.', used: 'This code has expired, was used, or was replaced. Ask for a new one.',
    'no-relay': 'Can’t reach the relay. Try again later.', 'other-relay': 'They use a different relay, so you can’t connect.', gone: 'This request was withdrawn.',
  },
};

export const copyText = document.documentElement.lang === 'en' ? en : zh;
