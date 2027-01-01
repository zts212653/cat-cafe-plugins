import type { MessageReaction } from './protocol.js';

/** A key the host can hold: one of its emojis, `emote:<id>` or `sticker:<id>` (cat-cafe `message-reactions.ts`). */
const KEY_MAX = 100;
const ACTORS = new Set(['owner', 'cat']);

/**
 * F124: the stickers and emojis stuck on a cat's message (`item.reactions`, socket `message_reactions_updated`, the
 * toggle's answer), in the host's order. Which keys are allowed is the host's to say; this only keeps entries of the
 * host's shape, so one odd entry does not cost the phone the others.
 */
export function reactionsOf(raw: unknown): MessageReaction[] {
  if (!Array.isArray(raw)) return [];
  const out: MessageReaction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.key !== 'string' || !r.key.trim() || r.key.length > KEY_MAX) continue;
    if (typeof r.actorKind !== 'string' || !ACTORS.has(r.actorKind)) continue;
    if (typeof r.actorId !== 'string' || !r.actorId) continue;
    const createdAt = typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : 0;
    out.push({ key: r.key, actorKind: r.actorKind as MessageReaction['actorKind'], actorId: r.actorId, createdAt });
  }
  return out;
}
