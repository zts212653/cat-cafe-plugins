/**
 * What a cat thought before it answered (protocol v1, `Message.thinking`), as one text the way the desktop shows it.
 *
 * The host keeps two sources on a reply: the streamed `thinking`, and a provider's own summary of it
 * (`extra.providerSummary`, `{v: 1, owner: {threadId, catId, turnInvocationId}, content}`), which counts only when it
 * belongs to this reply's thread, cat and turn. The desktop merges the two without repeating what both carry; the rules
 * here are its `resolveReplyThinking` and `messageProviderSummary`
 * (cat-cafe packages/web/src/components/reply-layers/provider-summary.ts at 19b8dbe6489).
 */

import type { UpstreamMessage } from './messages.js';

const SEPARATOR = '\n\n---\n\n';

const normalize = (value: unknown): string => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '');

const withoutSeparators = (value: string): string => value.replace(/\n{2,}---\n{2,}/g, '\n\n');

const paragraphs = (value: string): string[] =>
  value
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== '---');

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exactly these keys, as the desktop's strict schema reads them. */
const hasKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
};

/**
 * The provider's summary when it is this reply's own: `{v: 1, owner: {threadId, catId, turnInvocationId}, content}`
 * with nothing else and every owner field a string (the desktop's `readProviderSummary` schema), owned by this
 * thread, cat and turn.
 */
function summaryOf(m: UpstreamMessage, conversationId: string, catId: string): string {
  const summary: unknown = m.extra?.providerSummary;
  if (!isRecord(summary) || !hasKeys(summary, ['v', 'owner', 'content']) || summary.v !== 1) return '';
  const { owner, content } = summary;
  if (typeof content !== 'string' || !content) return '';
  if (!isRecord(owner) || !hasKeys(owner, ['threadId', 'catId', 'turnInvocationId'])) return '';
  const { threadId, catId: ownerCat, turnInvocationId } = owner;
  if (typeof threadId !== 'string' || typeof ownerCat !== 'string' || typeof turnInvocationId !== 'string') return '';
  const stream = m.extra?.stream as { turnInvocationId?: unknown; invocationId?: unknown } | undefined;
  const turn =
    m.lifecycle?.kind === 'response'
      ? str(m.lifecycle.invocationId)
      : (str(stream?.turnInvocationId) ?? str(stream?.invocationId) ?? '');
  return threadId === conversationId && ownerCat === catId && turnInvocationId === turn ? content : '';
}

/** The merged thinking text, or undefined when the reply has none. `catId` is the reply's cat (`catIdOf`). */
export function thinkingOf(m: UpstreamMessage, conversationId: string, catId: string): string | undefined {
  const thinking = normalize(m.thinking);
  const summary = normalize(summaryOf(m, conversationId, catId));
  if (!thinking) return summary || undefined;
  if (!summary) return thinking;
  const collapsed = withoutSeparators(thinking);
  if (thinking === summary || collapsed === summary || thinking.includes(summary) || collapsed.includes(summary)) return thinking;
  if (summary.includes(thinking) || summary.includes(collapsed)) return summary;
  const missing = paragraphs(summary).filter((part) => !thinking.includes(part));
  if (!missing.length) return thinking;
  if (paragraphs(thinking).every((part) => summary.includes(part))) return summary;
  return thinking + SEPARATOR + missing.join('\n\n');
}
