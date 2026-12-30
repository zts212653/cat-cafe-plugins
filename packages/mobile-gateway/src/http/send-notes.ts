import { WORK_REF } from '../model/images.js';
import {
  buildWorkAnnotationQuote,
  type UpstreamContentReview,
  type UpstreamContentReviewView,
} from '../model/work-notes.js';
import { UpstreamError } from '../upstream/http.js';
import { HttpError, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

/** Reference to one saved work annotation (or reply) carried on `POST /v1/conversations/:id/messages`. */
export interface SendNote {
  readonly reviewId: string;
  readonly annotationId: string;
  readonly replyId?: string;
  /** Edited note words when the owner changed a held note before sending; overrides ledger body as attachment comment. */
  readonly body?: string;
  /** Explicit recipient cat for this note when one message carries notes for different cats. */
  readonly catId?: string;
}

export const SEND_NOTES_MAX = 50;
const SEND_NOTE_BODY_MAX = 10_000;
const SEND_NOTE_CAT_ID_MAX = 128;
const CONTROL_OR_SLASH = /[\r\n\0/\\]/;
const GONE_STATUS = new Set([403, 404, 410]);
const MAX_TITLE_CACHE = 500;

function noteId(value: unknown, field: string, max = 256): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s || s.length > max || s === '.' || s === '..' || CONTROL_OR_SLASH.test(s)) {
    throw new HttpError(400, 'bad_notes', `${field} must be a valid non-empty id`);
  }
  return s;
}

/**
 * `notes` of a send body: null when left out (or null); else 1 to `SEND_NOTES_MAX` distinct
 * `{ reviewId, annotationId, replyId?, body?, catId? }` references. Anything else is 400 `bad_notes`.
 */
export function sendNotesOf(value: unknown): SendNote[] | null {
  if (value === undefined || value === null) return null;
  const bad = (message: string) => new HttpError(400, 'bad_notes', message);
  if (!Array.isArray(value) || value.length < 1 || value.length > SEND_NOTES_MAX) {
    throw bad(`notes must be 1 to ${SEND_NOTES_MAX} items`);
  }
  const seen = new Set<string>();
  return value.map((raw, i) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad(`notes[${i}] must be an object`);
    const item = raw as { reviewId?: unknown; annotationId?: unknown; replyId?: unknown; body?: unknown; catId?: unknown };
    const reviewId = noteId(item.reviewId, `notes[${i}].reviewId`);
    const annotationId = noteId(item.annotationId, `notes[${i}].annotationId`);
    let replyId: string | undefined;
    if (item.replyId !== undefined && item.replyId !== null) {
      replyId = noteId(item.replyId, `notes[${i}].replyId`);
    }
    let body: string | undefined;
    if (item.body !== undefined && item.body !== null) {
      if (typeof item.body !== 'string') throw bad(`notes[${i}].body must be a string`);
      const trimmed = item.body.trim();
      if (!trimmed || trimmed.length > SEND_NOTE_BODY_MAX) {
        throw bad(`notes[${i}].body must be 1 to ${SEND_NOTE_BODY_MAX} non-blank characters`);
      }
      body = trimmed;
    }
    let catId: string | undefined;
    if (item.catId !== undefined && item.catId !== null) {
      catId = noteId(item.catId, `notes[${i}].catId`, SEND_NOTE_CAT_ID_MAX);
    }
    const key = `${reviewId}\0${annotationId}\0${replyId ?? ''}`;
    if (seen.has(key)) throw bad(`notes[${i}] duplicates an earlier note`);
    seen.add(key);
    return {
      reviewId,
      annotationId,
      ...(replyId ? { replyId } : {}),
      ...(body ? { body } : {}),
      ...(catId ? { catId } : {}),
    };
  });
}

/**
 * Resolves `notes` references against the host's authoritative review ledgers and constructs canonical
 * `work_annotation` `QuoteContextAttachment` objects so the phone never fabricates or duplicates ledger facts.
 */
export function createWorkNoteResolver(s: RouteServices) {
  /** Immutable `(contentRef, ownerRevision)` -> work title cache. */
  const titleCache = new Map<string, string>();

  async function resolveWorkTitle(contentRef: string, ownerRevision: number, threadId: string): Promise<string> {
    const key = `${contentRef}#${ownerRevision}`;
    const cached = titleCache.get(key);
    if (cached !== undefined) return cached;
    if (WORK_REF.test(contentRef) && threadId) {
      try {
        const read = await s.upstream.json<{ version?: { readonly title?: string } }>('POST', '/api/works/command', {
          threadId,
          command: { action: 'read', reference: { contentRef, ownerRevision } },
        });
        const found = typeof read?.version?.title === 'string' ? read.version.title.trim() : '';
        if (found) {
          const title = found.slice(0, 240);
          titleCache.delete(key);
          titleCache.set(key, title);
          if (titleCache.size > MAX_TITLE_CACHE) {
            const oldest = titleCache.keys().next().value;
            if (oldest) titleCache.delete(oldest);
          }
          return title;
        }
      } catch {
        // Non-fatal fallback: do not cache a transient failure.
      }
    }
    return '作品';
  }

  async function loadReview(reviewId: string): Promise<UpstreamContentReview> {
    let view: UpstreamContentReviewView;
    try {
      view = await s.upstream.json<UpstreamContentReviewView>('GET', `/api/content-reviews/${encodeURIComponent(reviewId)}`);
    } catch (error) {
      if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
        throw new HttpError(404, 'note_not_found', 'No such review ledger');
      }
      throw upstreamFailure(error, false);
    }
    if (!view?.review?.reviewId) throw new HttpError(404, 'note_not_found', 'No such review ledger');
    return view.review;
  }

  return async function resolveWorkNoteAttachments(
    notes: readonly SendNote[],
    targetThreadId: string,
    recipientCatId?: string,
  ): Promise<Record<string, unknown>[]> {
    const uniqueReviewIds = [...new Set(notes.map((n) => n.reviewId))];
    const reviews = new Map<string, UpstreamContentReview>();
    await Promise.all(
      uniqueReviewIds.map(async (reviewId) => {
        reviews.set(reviewId, await loadReview(reviewId));
      }),
    );

    const attachments: Record<string, unknown>[] = [];
    for (const ref of notes) {
      const review = reviews.get(ref.reviewId);
      if (!review) throw new HttpError(404, 'note_not_found', 'No such review ledger');
      const annotation = (review.annotations ?? []).find((item) => item.id === ref.annotationId);
      if (!annotation) throw new HttpError(404, 'note_not_found', 'No such annotation');
      const reply = ref.replyId ? (annotation.replies ?? []).find((item) => item.id === ref.replyId) : undefined;
      if (ref.replyId && !reply) throw new HttpError(404, 'note_not_found', 'No such annotation reply');

      const source = review.source;
      const contentRef = source?.kind === 'html-work' ? (source.contentRef ?? '') : (review.contentRef ?? '');
      const ownerRevision = Number.isSafeInteger(annotation.anchor?.ownerRevision)
        ? (annotation.anchor!.ownerRevision as number)
        : Number.isSafeInteger(source?.ownerRevision)
          ? (source!.ownerRevision as number)
          : 1;
      const readThreadId =
        typeof source?.readThreadId === 'string' && source.readThreadId.trim() ? source.readThreadId.trim() : targetThreadId;
      const title = await resolveWorkTitle(contentRef, ownerRevision, readThreadId);

      const effectiveRecipient = ref.catId ?? recipientCatId;
      const attachment = buildWorkAnnotationQuote(review, annotation, title, {
        ...(reply ? { reply } : {}),
        ...(ref.body ? { body: ref.body } : {}),
        ...(effectiveRecipient ? { recipientCatId: effectiveRecipient } : {}),
      });
      if (!attachment) {
        throw new HttpError(400, 'bad_notes', 'This annotation cannot be attached to a message');
      }
      attachments.push(attachment);
    }
    return attachments;
  };
}
