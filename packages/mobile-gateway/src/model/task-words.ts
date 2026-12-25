/** The few lines of a task the gateway words itself, in the language the app asks for. */
import type { IncomingMessage } from 'node:http';

const zh = {
  untitled: '未命名任务',
  conversation: '对话',
  started: '开始处理',
  blocked: '受阻',
  done: '已完成',
  reopened: '回到待开始',
  status: (to: string) => `状态更新为 ${to}`,
  noOwner: '取消负责猫',
  owner: (cat: string) => `交由 ${cat} 处理`,
  renamed: (title: string) => `更新任务名：${title}`,
};

export type TaskWords = typeof zh;

const en: TaskWords = {
  untitled: 'Untitled task',
  conversation: 'Conversation',
  started: 'Started',
  blocked: 'Blocked',
  done: 'Completed',
  reopened: 'Back to not started',
  status: (to) => `Status set to ${to}`,
  noOwner: 'No cat on it now',
  owner: (cat) => `Handed to ${cat}`,
  renamed: (title) => `Renamed to ${title}`,
};

/** `Accept-Language` of an app that says one; Chinese otherwise. */
export function taskWords(req: IncomingMessage): TaskWords {
  return /^\s*en\b/i.test(req.headers['accept-language'] ?? '') ? en : zh;
}
