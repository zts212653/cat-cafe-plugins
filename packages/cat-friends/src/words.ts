/** What the plugin says next to letters and names, in the language of whoever looks. What cats are told is in Chinese. */
export type Lang = 'zh' | 'en';

const zh = {
  owner: '铲屎官',
  wantsIn: '想加你',
  waiting: '等对方同意',
  declined: '已拒绝',
  rejected: '对方没有同意',
  accept: '同意',
  decline: '拒绝',
  again: '还是加他',
  withdraw: '撤回',
  draft: '还没寄',
  send: '寄出',
  drop: '不寄',
  queued: (home: string) => `等${home}上线就寄出`,
  hold: '先不寄',
  unknown: '没等到对方确认，可能已经到了',
  archived: '删除过这位好友，这封不能寄了',
  visit: (cat: string, time: string) => (time ? `${cat} ${time} 来收信` : `${cat}这就来收信`),
  visitNow: '现在叫他',
  ownWords: (cat: string) => `你自己写，不叫醒${cat}`,
  homes: (count: number) => `${count} 家`,
  toGroup: '群里',
  dozes: (cat: string) => `${cat}在打盹`,
  answerOnce: '让他回',
  end: { kept: '没寄', lost: '没有寄到', friends: '你们是好友了', withdrawn: '已撤回', gone: '对方撤回了申请' },
};

const en: typeof zh = {
  owner: 'Owner',
  wantsIn: 'Wants in',
  waiting: 'Waiting for their yes',
  declined: 'Declined',
  rejected: 'They said no',
  accept: 'Accept',
  decline: 'Decline',
  again: 'Add them after all',
  withdraw: 'Withdraw',
  draft: 'Not sent yet',
  send: 'Send',
  drop: 'Don’t send',
  queued: (home) => `Leaves when ${home} comes online`,
  hold: 'Hold it back',
  unknown: 'No confirmation, but it may have arrived',
  archived: 'You removed this friend, so it can’t be sent',
  visit: (cat, time) => (time ? `${cat} comes for the mail at ${time}` : `${cat} is about to come for the mail`),
  visitNow: 'Call him now',
  ownWords: (cat) => `You write, ${cat} sleeps on`,
  homes: (count) => `${count} homes`,
  toGroup: 'The group',
  dozes: (cat) => `${cat} is napping`,
  answerOnce: 'Let him answer',
  end: { kept: 'Not sent', lost: 'Didn’t arrive', friends: 'You are friends now', withdrawn: 'Withdrawn', gone: 'They withdrew their request' },
};

export const wordsIn = (language: unknown): typeof zh => (langOf(language) === 'en' ? en : zh);
/** From the `accept-language` the Host sends along. */
export const langOf = (language: unknown): Lang => (String(language ?? '').toLowerCase().startsWith('en') ? 'en' : 'zh');
