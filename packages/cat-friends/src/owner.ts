import type { Caller, CatFriendsHost } from './host.ts';
import { Refusal } from './refusal.ts';

/**
 * The owner himself said something to this cat in this very turn: he started it, or spoke while it ran. All of it is
 * returned, the newest first. A friend's letter, a timer or another cat never qualifies. Same conditions as the Host's
 * `ownerChat`, which direct tools cannot use. `messaging.get` already hides recalled, deleted and unreadable messages,
 * but not queued ones.
 */
export async function requireOwnerMessage(host: CatFriendsHost, caller: Caller) {
  await caller.assertCurrent();
  // How the turn began says nothing about what came later: the Host names only what he wrote under his own login.
  const first = caller.ownerAuthProvenance === 'strict' ? caller.originTriggerMessageId : undefined;
  const ids = [...(first ? [first] : []), ...(caller.laterOwnerMessageIds ?? [])].reverse();
  const messages = await Promise.all(ids.map((id) => host.messaging.get(id)));
  const [newest, ...before] = messages.filter(
    (message): message is NonNullable<typeof message> =>
      message?.from?.kind === 'user' &&
      message.from.userId === caller.userId &&
      message.userId === caller.userId &&
      message.threadId === caller.threadId &&
      (message.deliveryStatus === undefined || message.deliveryStatus === 'delivered'),
  );
  const thread = await host.threads.get(caller.threadId);
  const allowed = thread?.createdBy === caller.userId && caller.toolExecutionPolicy === undefined && caller.source?.kind !== 'adopted_hold';
  if (!allowed || !newest) throw new Refusal('这一步要铲屎官在这个对话里亲自开口才能做。先结束这一轮，等铲屎官的下一句话');
  await caller.assertCurrent();
  return [newest, ...before] as const;
}
