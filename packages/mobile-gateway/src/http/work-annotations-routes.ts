import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ANNOTATION_BODY_MAX_BYTES } from '../constants.js';
import type { WorkAnnotation, WorkMediaKind } from '../model/protocol.js';
import {
  mapAnnotations,
  mapReviewAuthor,
  parsePictureRegion,
  parsePictureSubmission,
  samePictureRegion,
  type ParsedPictureSubmission,
  type UpstreamContentReview,
  type UpstreamContentReviewView,
  type UpstreamReviewAnnotation,
  type UpstreamReviewAuthor,
} from '../model/work-notes.js';
import type { DeviceRecord } from '../pairing/devices.js';
import { UpstreamError } from '../upstream/http.js';
import { HttpError, readJson, safeId, sendJson, str, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

const MAX_QUOTE_LEN = 1000;
const MAX_CONTEXT_LEN = 64;
const MAX_ANNOTATION_BODY = 10_000;
const MAX_SEEN_SNAPSHOT_OPS = 500;
const GONE_STATUS = new Set([403, 404, 410]);

type ExpectedAnnotation =
  | {
      readonly kind: 'text';
      readonly isHtml: boolean;
      readonly revision: number;
      readonly body: string;
      readonly quote: string;
      readonly prefix: string;
      readonly suffix: string;
    }
  | {
      readonly kind: 'picture';
      readonly revision: number;
      readonly body: string;
      readonly picture: ParsedPictureSubmission;
    };

function optionalSafeId(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new HttpError(400, 'bad_request', `Invalid ${label}`);
  return safeId(value, label, max);
}

function collapseText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function extractUpstreamErrorCode(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as { error?: unknown; code?: unknown };
  if (typeof rec.code === 'string' && rec.code) return rec.code;
  if (typeof rec.error === 'string' && rec.error) return rec.error;
  if (rec.error && typeof rec.error === 'object') {
    const nested = (rec.error as { code?: unknown }).code;
    if (typeof nested === 'string' && nested) return nested;
  }
  return undefined;
}

function matchesSubmittedAnnotation(
  persisted: UpstreamReviewAnnotation,
  expected: ExpectedAnnotation,
  seenSnapshotHash: string | undefined,
): boolean {
  const persistedBody = typeof persisted.body === 'string' ? persisted.body.trim() : '';
  if (persistedBody !== expected.body) return false;

  if (expected.kind === 'picture') {
    const anchor = persisted.anchor;
    if (!anchor || anchor.kind !== 'rendered_picture') return false;
    if (anchor.ownerRevision !== undefined && anchor.ownerRevision !== expected.revision) return false;
    if (anchor.pictureName !== expected.picture.name) return false;
    if (anchor.pictureIndex !== expected.picture.index) return false;
    if (anchor.pictureTag !== expected.picture.tag) return false;
    const persistedFp = typeof anchor.fingerprint === 'string' && anchor.fingerprint.trim() ? anchor.fingerprint.trim() : undefined;
    if (persistedFp !== expected.picture.fingerprint) return false;
    const persistedRegion = anchor.region !== undefined ? (parsePictureRegion(anchor.region) ?? undefined) : undefined;
    if (!samePictureRegion(persistedRegion, expected.picture.region)) return false;
    if (seenSnapshotHash !== undefined && seenSnapshotHash !== expected.picture.snapshotHash) return false;
    return true;
  }

  if (persisted.anchor?.kind === 'rendered_picture') return false;
  const persistedQuote = typeof persisted.anchor?.quote === 'string' ? collapseText(persisted.anchor.quote) : '';
  if (persistedQuote !== expected.quote) return false;
  if (!expected.isHtml) return true;
  const persistedRev = persisted.anchor?.ownerRevision;
  if (persistedRev !== undefined && persistedRev !== expected.revision) return false;
  const persistedPrefix = typeof persisted.anchor?.prefix === 'string' ? collapseText(persisted.anchor.prefix) : '';
  const persistedSuffix = typeof persisted.anchor?.suffix === 'string' ? collapseText(persisted.anchor.suffix) : '';
  return persistedPrefix === expected.prefix && persistedSuffix === expected.suffix;
}

function reviewMatchesWork(review: UpstreamContentReview | undefined, contentRef: string): boolean {
  if (!review) return false;
  if (typeof review.source?.contentRef === 'string' && review.source.contentRef) {
    return review.source.contentRef === contentRef;
  }
  if (typeof review.contentRef === 'string' && review.contentRef) {
    return review.contentRef === contentRef;
  }
  return true;
}

export interface WorkAnnotationRouteDeps {
  readonly requireNotRevoked: (device: DeviceRecord) => void;
  readonly parseContentRef: (raw: string) => string;
  readonly parseRevision: {
    (raw: string | number | null | undefined, required: true): number;
    (raw: string | number | null | undefined, required: false): number | undefined;
  };
  readonly parseKindParam: (raw: string | null | undefined) => WorkMediaKind | undefined;
  readonly rememberWork: (contentRef: string, hint: { readonly threadId?: string; readonly kind?: WorkMediaKind }) => void;
  readonly resolveWorkOrigin: (contentRef: string, revision: number) => Promise<{ threadId: string | null; kind: WorkMediaKind }>;
}

export function createWorkAnnotationRoutes(s: RouteServices, deps: WorkAnnotationRouteDeps) {
  /** In-process snapshot hash per `(reviewId, operationId)` so retries with swapped PNG bytes fail closed. */
  const seenSnapshotOps = new Map<string, string>();

  function rememberSnapshotOp(reviewId: string, operationId: string, snapshotHash: string): void {
    const key = `${reviewId}\0${operationId}`;
    seenSnapshotOps.delete(key);
    seenSnapshotOps.set(key, snapshotHash);
    if (seenSnapshotOps.size > MAX_SEEN_SNAPSHOT_OPS) {
      const oldest = seenSnapshotOps.keys().next().value;
      if (oldest) seenSnapshotOps.delete(oldest);
    }
  }

  async function readOperationReceipt(
    reviewId: string,
    operationId: string,
  ): Promise<{ readonly revision?: number } | null> {
    try {
      const answer = await s.upstream.json<{ receipt?: { readonly revision?: number } | null }>(
        'GET',
        `/api/content-reviews/${encodeURIComponent(reviewId)}/operations/${encodeURIComponent(operationId)}`,
      );
      return answer?.receipt && typeof answer.receipt === 'object' ? answer.receipt : null;
    } catch {
      return null;
    }
  }

  async function loadExistingReview(
    contentRef: string,
    opts: {
      readonly reviewId?: string;
      readonly revision?: number;
      readonly threadId?: string | null;
      readonly kind?: WorkMediaKind;
    },
  ): Promise<{ reviewId: string; reviewRevision: number; review: UpstreamContentReview }> {
    if (opts.reviewId) {
      let view: UpstreamContentReviewView;
      try {
        view = await s.upstream.json<UpstreamContentReviewView>('GET', `/api/content-reviews/${encodeURIComponent(opts.reviewId)}`);
      } catch (error) {
        if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
          throw new HttpError(404, 'annotation_not_found', 'No such annotation');
        }
        throw upstreamFailure(error, false);
      }
      const review = view.review;
      if (!review?.reviewId || !review.revision || !reviewMatchesWork(review, contentRef)) {
        throw new HttpError(404, 'annotation_not_found', 'No such annotation');
      }
      return { reviewId: review.reviewId, reviewRevision: review.revision, review };
    }

    const rev = opts.revision ?? 1;
    let threadId = opts.threadId ?? null;
    let kind = opts.kind;
    if (threadId || kind) {
      deps.rememberWork(contentRef, { ...(threadId ? { threadId } : {}), ...(kind ? { kind } : {}) });
    }
    if (!threadId || !kind) {
      try {
        const origin = await deps.resolveWorkOrigin(contentRef, rev);
        if (!threadId) threadId = origin.threadId;
        if (!kind) kind = origin.kind;
      } catch (error) {
        if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
          throw new HttpError(404, 'work_not_found', 'No such work');
        }
        throw upstreamFailure(error, false);
      }
    }

    try {
      if (kind === 'html' && threadId) {
        const answer = await s.upstream.json<{ view?: UpstreamContentReviewView | null }>(
          'POST',
          '/api/content-reviews/html-work',
          { contentRef, ownerRevision: rev, threadId },
        );
        const review = answer.view?.review;
        if (!review?.reviewId || !review.revision) {
          throw new HttpError(404, 'annotation_not_found', 'No such annotation');
        }
        return { reviewId: review.reviewId, reviewRevision: review.revision, review };
      }
      const resolved = await s.upstream.json<{ contexts?: ReadonlyArray<{ reviewId?: string }> }>(
        'POST',
        '/api/content-reviews/resolve',
        { contentRef, ownerRevision: rev },
      );
      const firstId = resolved.contexts?.find((c) => typeof c.reviewId === 'string' && c.reviewId)?.reviewId;
      if (!firstId) throw new HttpError(404, 'annotation_not_found', 'No such annotation');
      const view = await s.upstream.json<UpstreamContentReviewView>('GET', `/api/content-reviews/${encodeURIComponent(firstId)}`);
      const review = view.review;
      if (!review?.reviewId || !review.revision) {
        throw new HttpError(404, 'annotation_not_found', 'No such annotation');
      }
      return { reviewId: review.reviewId, reviewRevision: review.revision, review };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
        throw new HttpError(404, 'work_not_found', 'No such work');
      }
      throw upstreamFailure(error, false);
    }
  }

  /**
   * `GET /v1/works/:contentRef/annotations?revision=&threadId=&kind=`: strictly read-only.
   * Opening a work never creates a review ledger on the host.
   */
  async function getAnnotations(rawRef: string, url: URL, res: ServerResponse): Promise<void> {
    const contentRef = deps.parseContentRef(rawRef);
    const revision = deps.parseRevision(url.searchParams.get('revision'), true);
    let threadId = url.searchParams.get('threadId')?.trim() || null;
    let kindParam = deps.parseKindParam(url.searchParams.get('kind')?.trim());
    if (threadId || kindParam) {
      deps.rememberWork(contentRef, { ...(threadId ? { threadId } : {}), ...(kindParam ? { kind: kindParam } : {}) });
    }
    if (!threadId || !kindParam) {
      try {
        const origin = await deps.resolveWorkOrigin(contentRef, revision);
        if (!threadId) threadId = origin.threadId;
        if (!kindParam) kindParam = origin.kind;
      } catch (error) {
        if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
          throw new HttpError(404, 'work_not_found', 'No such work');
        }
        throw upstreamFailure(error);
      }
    }

    try {
      if (kindParam === 'html' && threadId) {
        const answer = await s.upstream.json<{ view?: UpstreamContentReviewView | null; author?: UpstreamReviewAuthor | null }>(
          'POST',
          '/api/content-reviews/html-work',
          { contentRef, ownerRevision: revision, threadId },
        );
        const review = answer.view?.review;
        const author = mapReviewAuthor(s.store, answer.author);
        sendJson(res, 200, {
          reviewId: review?.reviewId ?? null,
          revision: review?.revision ?? null,
          authorCatId: author?.cat.id ?? null,
          author,
          annotations: mapAnnotations(s.store, review?.annotations, review?.reviewId, review?.source?.ownerRevision ?? revision),
        });
        return;
      }
      const resolved = await s.upstream.json<{ contexts?: ReadonlyArray<{ reviewId?: string }> }>(
        'POST',
        '/api/content-reviews/resolve',
        { contentRef, ownerRevision: revision },
      );
      const firstId = resolved.contexts?.find((c) => typeof c.reviewId === 'string' && c.reviewId)?.reviewId;
      if (!firstId) {
        sendJson(res, 200, { reviewId: null, revision: null, authorCatId: null, author: null, annotations: [] });
        return;
      }
      const view = await s.upstream.json<UpstreamContentReviewView>('GET', `/api/content-reviews/${encodeURIComponent(firstId)}`);
      const revId = view.review?.reviewId ?? firstId;
      sendJson(res, 200, {
        reviewId: revId,
        revision: view.review?.revision ?? null,
        authorCatId: null,
        author: null,
        annotations: mapAnnotations(s.store, view.review?.annotations, revId, view.review?.source?.ownerRevision ?? revision),
      });
    } catch (error) {
      if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
        throw new HttpError(404, 'work_not_found', 'No such work');
      }
      throw upstreamFailure(error);
    }
  }

  /**
   * Checks whether `operationId` already landed on `review` (either by finding the persisted annotation
   * or inspecting the host's operation receipt). Recognizes identical retries as idempotent replays and
   * rejects reused `operationId`s whose payload changed.
   */
  async function inspectExistingOperation(
    review: UpstreamContentReview | undefined,
    reviewId: string,
    operationId: string,
    expected: ExpectedAnnotation,
  ): Promise<
    | { readonly kind: 'none' }
    | { readonly kind: 'reused' }
    | {
        readonly kind: 'replayed';
        readonly reviewId: string;
        readonly revision: number;
        readonly annotation: WorkAnnotation;
        readonly annotations: WorkAnnotation[];
      }
  > {
    const rawAnnotations = review?.annotations ?? [];
    const idx = rawAnnotations.findIndex((ann) => ann.operationId === operationId);
    if (idx >= 0) {
      const persisted = rawAnnotations[idx]!;
      const seenHash = seenSnapshotOps.get(`${reviewId}\0${operationId}`);
      if (!matchesSubmittedAnnotation(persisted, expected, seenHash)) {
        return { kind: 'reused' };
      }
      const effectiveReviewId = review?.reviewId ?? reviewId;
      const mapped = mapAnnotations(s.store, rawAnnotations, effectiveReviewId, review?.source?.ownerRevision ?? expected.revision);
      const matched = mapped.find((a) => a.id === persisted.id) ?? mapped[idx] ?? mapped[mapped.length - 1]!;
      return {
        kind: 'replayed',
        reviewId: effectiveReviewId,
        revision: review?.revision ?? 1,
        annotation: matched,
        annotations: mapped,
      };
    }

    const receipt = await readOperationReceipt(reviewId, operationId);
    if (receipt) {
      return { kind: 'reused' };
    }
    return { kind: 'none' };
  }

  /**
   * `POST /v1/works/:contentRef/annotations`: saves a text selection or picture annotation onto the host's
   * `/api/content-reviews` ledger. Only this route widens the request body ceiling to 16 MB for a 10 MB PNG snapshot.
   */
  async function createAnnotation(rawRef: string, device: DeviceRecord, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const contentRef = deps.parseContentRef(rawRef);
    const body = await readJson(req, ANNOTATION_BODY_MAX_BYTES);
    const revision = deps.parseRevision(body.revision as number | string | undefined, true);
    const noteBody = str(body.body, MAX_ANNOTATION_BODY)?.trim();
    if (!noteBody) throw new HttpError(400, 'bad_request', `body must be 1 to ${MAX_ANNOTATION_BODY} non-blank characters`);

    const hasPicture = body.picture !== undefined && body.picture !== null;
    const rawQuote = typeof body.quote === 'string' ? collapseText(body.quote) : '';
    if (hasPicture && rawQuote) {
      throw new HttpError(400, 'bad_request', 'Provide either picture or quote, not both');
    }

    let parsedPicture: ParsedPictureSubmission | null = null;
    let prefix = '';
    let suffix = '';
    if (hasPicture) {
      parsedPicture = parsePictureSubmission(body.picture);
    } else {
      if (!rawQuote || rawQuote.length > MAX_QUOTE_LEN) {
        throw new HttpError(400, 'bad_request', `quote must be 1 to ${MAX_QUOTE_LEN} characters after whitespace collapse`);
      }
      prefix = typeof body.prefix === 'string' ? collapseText(body.prefix).slice(-MAX_CONTEXT_LEN) : '';
      suffix = typeof body.suffix === 'string' ? collapseText(body.suffix).slice(0, MAX_CONTEXT_LEN) : '';
    }

    const operationId = str(body.operationId, 128) ?? randomUUID();
    let threadId = str(body.threadId, 128) ?? null;
    let kind: WorkMediaKind | undefined = deps.parseKindParam(typeof body.kind === 'string' ? body.kind : undefined);

    if (threadId || kind) {
      deps.rememberWork(contentRef, { ...(threadId ? { threadId } : {}), ...(kind ? { kind } : {}) });
    }

    deps.requireNotRevoked(device);

    if (!threadId || !kind) {
      try {
        const origin = await deps.resolveWorkOrigin(contentRef, revision);
        if (!threadId) threadId = origin.threadId;
        if (!kind) kind = origin.kind;
      } catch (error) {
        if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
          throw new HttpError(404, 'work_not_found', 'No such work');
        }
        throw upstreamFailure(error);
      }
    }

    const isHtml = kind === 'html' && Boolean(threadId);
    if (parsedPicture && !isHtml) {
      throw new HttpError(400, 'bad_request', 'Picture annotations are only supported on HTML works');
    }

    const expected: ExpectedAnnotation = parsedPicture
      ? { kind: 'picture', revision, body: noteBody, picture: parsedPicture }
      : { kind: 'text', isHtml, revision, body: noteBody, quote: rawQuote, prefix, suffix };
    deps.requireNotRevoked(device);

    const loadOrPrepare = async (): Promise<{ reviewId: string; reviewRevision: number; review?: UpstreamContentReview }> => {
      if (isHtml && threadId) {
        const current = await s.upstream.json<{ view?: UpstreamContentReviewView | null }>(
          'POST',
          '/api/content-reviews/html-work',
          { contentRef, ownerRevision: revision, threadId },
        );
        if (current.view?.review?.reviewId && current.view.review.revision) {
          return {
            reviewId: current.view.review.reviewId,
            reviewRevision: current.view.review.revision,
            review: current.view.review,
          };
        }
        const prepared = await s.upstream.json<UpstreamContentReviewView>('POST', '/api/content-reviews/prepare', {
          htmlWork: { contentRef, ownerRevision: revision, threadId },
          operationId: `prepare-${operationId}`,
        });
        if (!prepared.review?.reviewId || !prepared.review.revision) {
          throw new HttpError(502, 'upstream_error', 'Cat Café prepared a review without an id');
        }
        return {
          reviewId: prepared.review.reviewId,
          reviewRevision: prepared.review.revision,
          review: prepared.review,
        };
      }
      const prepared = await s.upstream.json<UpstreamContentReviewView>('POST', '/api/content-reviews/prepare', {
        publication: { contentRef, ownerRevision: revision },
        operationId: `prepare-${operationId}`,
      });
      if (!prepared.review?.reviewId || !prepared.review.revision) {
        throw new HttpError(502, 'upstream_error', 'Cat Café prepared a review without an id');
      }
      return {
        reviewId: prepared.review.reviewId,
        reviewRevision: prepared.review.revision,
        review: prepared.review,
      };
    };

    try {
      let ledger = await loadOrPrepare();
      const precheck = await inspectExistingOperation(ledger.review, ledger.reviewId, operationId, expected);
      if (precheck.kind === 'replayed') {
        sendJson(res, 200, {
          reviewId: precheck.reviewId,
          revision: precheck.revision,
          annotation: precheck.annotation,
          annotations: precheck.annotations,
          replayed: true,
        });
        return;
      }
      if (precheck.kind === 'reused') {
        throw new HttpError(409, 'operation_reused', 'This annotation operation id was already used with different content');
      }

      const target =
        parsedPicture && threadId
          ? {
              kind: 'rendered_picture',
              ownerRevision: revision,
              threadId,
              pictureName: parsedPicture.name,
              pictureIndex: parsedPicture.index,
              pictureTag: parsedPicture.tag,
              ...(parsedPicture.fingerprint ? { fingerprint: parsedPicture.fingerprint } : {}),
              snapshotData: parsedPicture.snapshotData,
              ...(parsedPicture.region ? { region: parsedPicture.region } : {}),
            }
          : isHtml && threadId
            ? { kind: 'rendered_text_quote', ownerRevision: revision, threadId, quote: rawQuote, prefix, suffix }
            : { kind: 'text_quote', quote: rawQuote };

      for (let attempt = 0; attempt < 2; attempt++) {
        deps.requireNotRevoked(device);
        const answer = await s.upstream.send(
          'POST',
          `/api/content-reviews/${encodeURIComponent(ledger.reviewId)}/annotations`,
          { expectedRevision: ledger.reviewRevision, operationId, body: noteBody, target },
        );
        if (answer.status >= 200 && answer.status < 300) {
          const payload = answer.body as (UpstreamContentReviewView & { replayed?: boolean }) | null;
          const review = payload?.review;
          const effectiveReviewId = review?.reviewId ?? ledger.reviewId;
          if (parsedPicture) rememberSnapshotOp(effectiveReviewId, operationId, parsedPicture.snapshotHash);
          const annotations = mapAnnotations(s.store, review?.annotations, effectiveReviewId, review?.source?.ownerRevision ?? revision);
          const created =
            annotations.find((_, idx) => review?.annotations?.[idx]?.operationId === operationId) ??
            annotations[annotations.length - 1] ??
            null;
          sendJson(res, payload?.replayed ? 200 : 201, {
            reviewId: effectiveReviewId,
            revision: review?.revision ?? ledger.reviewRevision + 1,
            annotation: created,
            annotations,
            ...(payload?.replayed ? { replayed: true } : {}),
          });
          return;
        }
        if (answer.status === 409) {
          const errCode = extractUpstreamErrorCode(answer.body);
          const fresh = await s.upstream.json<UpstreamContentReviewView>(
            'GET',
            `/api/content-reviews/${encodeURIComponent(ledger.reviewId)}`,
          );
          const recheck = await inspectExistingOperation(fresh.review, ledger.reviewId, operationId, expected);
          if (recheck.kind === 'replayed') {
            sendJson(res, 200, {
              reviewId: recheck.reviewId,
              revision: recheck.revision,
              annotation: recheck.annotation,
              annotations: recheck.annotations,
              replayed: true,
            });
            return;
          }
          if (recheck.kind === 'reused' || errCode === 'operation_reused') {
            throw new HttpError(409, 'operation_reused', 'This annotation operation id was already used with different content');
          }
          if (attempt === 0 && (errCode === 'revision_conflict' || !errCode) && fresh.review?.reviewId && fresh.review.revision) {
            ledger = { reviewId: fresh.review.reviewId, reviewRevision: fresh.review.revision, review: fresh.review };
            continue;
          }
          throw new HttpError(409, 'annotation_conflict', 'Annotations changed elsewhere; try again');
        }
        if (GONE_STATUS.has(answer.status)) throw new HttpError(404, 'work_not_found', 'No such work');
        if (answer.status === 400) throw new HttpError(400, 'bad_request', 'Invalid annotation payload');
        throw new HttpError(502, 'upstream_error', `Cat Café answered ${answer.status}`);
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
        throw new HttpError(404, 'work_not_found', 'No such work');
      }
      throw upstreamFailure(error);
    }
  }

  /**
   * `POST /v1/works/:contentRef/annotations/:annotationId/replies`: appends a human reply under an annotation
   * via host `POST /api/content-reviews/:reviewId/actions` (`kind: 'reply'`).
   */
  async function replyAnnotation(
    rawRef: string,
    rawAnnotationId: string,
    device: DeviceRecord,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const contentRef = deps.parseContentRef(rawRef);
    const annotationId = safeId(rawAnnotationId, 'annotationId', 256);
    const body = await readJson(req);
    const noteBody = str(body.body, MAX_ANNOTATION_BODY)?.trim();
    if (!noteBody) throw new HttpError(400, 'bad_request', `body must be 1 to ${MAX_ANNOTATION_BODY} non-blank characters`);

    const rawReviewId = optionalSafeId(body.reviewId, 'reviewId', 256);
    const revision = deps.parseRevision(body.revision as number | string | undefined, false);
    const threadId = str(body.threadId, 128) ?? null;
    const kind = deps.parseKindParam(typeof body.kind === 'string' ? body.kind : undefined);
    const rawOperationId = optionalSafeId(body.operationId, 'operationId', 128);
    const rawReplyId = optionalSafeId(body.replyId, 'replyId', 256);
    const operationId = rawOperationId ?? rawReplyId ?? randomUUID();
    const replyId = rawReplyId ?? (rawOperationId ? `reply-${rawOperationId}`.slice(0, 256) : operationId);

    deps.requireNotRevoked(device);
    let ledger = await loadExistingReview(contentRef, { reviewId: rawReviewId, revision, threadId, kind });

    const inspectReply = async (review: UpstreamContentReview) => {
      const targetAnn = (review.annotations ?? []).find((item) => item.id === annotationId);
      if (!targetAnn) throw new HttpError(404, 'annotation_not_found', 'No such annotation');
      const existingReply = (targetAnn.replies ?? []).find((item) => item.id === replyId);
      if (existingReply) {
        const existingBody = typeof existingReply.body === 'string' ? existingReply.body.trim() : '';
        if (existingBody !== noteBody) return { kind: 'reused' as const };
        const effectiveId = review.reviewId ?? ledger.reviewId;
        const annotations = mapAnnotations(s.store, review.annotations, effectiveId, review.source?.ownerRevision ?? 1);
        const mappedAnn = annotations.find((a) => a.id === annotationId) ?? null;
        const mappedReply = mappedAnn?.replies?.find((r) => r.id === replyId) ?? null;
        return {
          kind: 'replayed' as const,
          reviewId: effectiveId,
          revision: review.revision ?? ledger.reviewRevision,
          annotation: mappedAnn,
          reply: mappedReply,
          annotations,
        };
      }
      const receipt = await readOperationReceipt(ledger.reviewId, operationId);
      if (receipt) return { kind: 'reused' as const };
      return { kind: 'none' as const };
    };

    try {
      const precheck = await inspectReply(ledger.review);
      if (precheck.kind === 'replayed') {
        sendJson(res, 200, {
          reviewId: precheck.reviewId,
          revision: precheck.revision,
          annotation: precheck.annotation,
          reply: precheck.reply,
          annotations: precheck.annotations,
          replayed: true,
        });
        return;
      }
      if (precheck.kind === 'reused') {
        throw new HttpError(409, 'operation_reused', 'This reply operation id was already used with different content');
      }

      const action = { kind: 'reply', annotationId, replyId, body: noteBody };
      for (let attempt = 0; attempt < 2; attempt++) {
        deps.requireNotRevoked(device);
        const answer = await s.upstream.send(
          'POST',
          `/api/content-reviews/${encodeURIComponent(ledger.reviewId)}/actions`,
          { expectedRevision: ledger.reviewRevision, operationId, action },
        );
        if (answer.status >= 200 && answer.status < 300) {
          const payload = answer.body as (UpstreamContentReviewView & { replayed?: boolean }) | null;
          const review = payload?.review;
          const effectiveId = review?.reviewId ?? ledger.reviewId;
          const annotations = mapAnnotations(s.store, review?.annotations, effectiveId, review?.source?.ownerRevision ?? 1);
          const mappedAnn = annotations.find((a) => a.id === annotationId) ?? null;
          const mappedReply = mappedAnn?.replies?.find((r) => r.id === replyId) ?? null;
          sendJson(res, payload?.replayed ? 200 : 201, {
            reviewId: effectiveId,
            revision: review?.revision ?? ledger.reviewRevision + 1,
            annotation: mappedAnn,
            reply: mappedReply,
            annotations,
            ...(payload?.replayed ? { replayed: true } : {}),
          });
          return;
        }
        if (answer.status === 409) {
          const errCode = extractUpstreamErrorCode(answer.body);
          const fresh = await s.upstream.json<UpstreamContentReviewView>(
            'GET',
            `/api/content-reviews/${encodeURIComponent(ledger.reviewId)}`,
          );
          if (fresh.review) {
            const recheck = await inspectReply(fresh.review);
            if (recheck.kind === 'replayed') {
              sendJson(res, 200, {
                reviewId: recheck.reviewId,
                revision: recheck.revision,
                annotation: recheck.annotation,
                reply: recheck.reply,
                annotations: recheck.annotations,
                replayed: true,
              });
              return;
            }
            if (recheck.kind === 'reused' || errCode === 'operation_reused') {
              throw new HttpError(409, 'operation_reused', 'This reply operation id was already used with different content');
            }
            if (attempt === 0 && (errCode === 'revision_conflict' || !errCode) && fresh.review.reviewId && fresh.review.revision) {
              ledger = { reviewId: fresh.review.reviewId, reviewRevision: fresh.review.revision, review: fresh.review };
              continue;
            }
          }
          if (errCode === 'operation_reused') {
            throw new HttpError(409, 'operation_reused', 'This reply operation id was already used with different content');
          }
          throw new HttpError(409, 'annotation_conflict', 'Annotations changed elsewhere; try again');
        }
        if (GONE_STATUS.has(answer.status)) throw new HttpError(404, 'annotation_not_found', 'No such annotation');
        if (answer.status === 400) throw new HttpError(400, 'bad_request', 'Invalid reply payload');
        throw new HttpError(502, 'upstream_error', `Cat Café answered ${answer.status}`);
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
        throw new HttpError(404, 'annotation_not_found', 'No such annotation');
      }
      throw upstreamFailure(error, false);
    }
  }

  /**
   * `PATCH /v1/works/:contentRef/annotations/:annotationId`: resolves or reopens an annotation
   * via host `POST /api/content-reviews/:reviewId/actions` (`kind: 'set_annotation_state'`).
   */
  async function setAnnotationState(
    rawRef: string,
    rawAnnotationId: string,
    device: DeviceRecord,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const contentRef = deps.parseContentRef(rawRef);
    const annotationId = safeId(rawAnnotationId, 'annotationId', 256);
    const body = await readJson(req);
    const state = body.state === 'open' || body.state === 'resolved' ? body.state : null;
    if (!state) throw new HttpError(400, 'bad_request', 'state must be open or resolved');

    const rawReviewId = optionalSafeId(body.reviewId, 'reviewId', 256);
    const revision = deps.parseRevision(body.revision as number | string | undefined, false);
    const threadId = str(body.threadId, 128) ?? null;
    const kind = deps.parseKindParam(typeof body.kind === 'string' ? body.kind : undefined);
    const operationId = optionalSafeId(body.operationId, 'operationId', 128) ?? randomUUID();

    deps.requireNotRevoked(device);
    let ledger = await loadExistingReview(contentRef, { reviewId: rawReviewId, revision, threadId, kind });
    if (!(ledger.review.annotations ?? []).some((item) => item.id === annotationId)) {
      throw new HttpError(404, 'annotation_not_found', 'No such annotation');
    }

    const action = { kind: 'set_annotation_state', annotationId, state };

    const sendAction = async (expectedRevision: number) => {
      deps.requireNotRevoked(device);
      return s.upstream.send(
        'POST',
        `/api/content-reviews/${encodeURIComponent(ledger.reviewId)}/actions`,
        { expectedRevision, operationId, action },
      );
    };

    const replySuccess = (payload: (UpstreamContentReviewView & { replayed?: boolean }) | null) => {
      const review = payload?.review;
      const effectiveId = review?.reviewId ?? ledger.reviewId;
      const annotations = mapAnnotations(s.store, review?.annotations, effectiveId, review?.source?.ownerRevision ?? 1);
      const mappedAnn = annotations.find((a) => a.id === annotationId) ?? null;
      sendJson(res, 200, {
        reviewId: effectiveId,
        revision: review?.revision ?? ledger.reviewRevision + 1,
        annotation: mappedAnn,
        annotations,
        ...(payload?.replayed ? { replayed: true } : {}),
      });
    };

    try {
      // If this operationId already landed on the host, replay against its original expectedRevision so the host
      // authoritatively verifies the mutation fingerprint (identical retry -> 200 replayed; edited -> 409 operation_reused).
      const priorReceipt = await readOperationReceipt(ledger.reviewId, operationId);
      if (priorReceipt) {
        if (typeof priorReceipt.revision !== 'number' || !Number.isSafeInteger(priorReceipt.revision) || priorReceipt.revision < 2) {
          throw new HttpError(409, 'operation_reused', 'This operation id was already used');
        }
        const replayed = await sendAction(priorReceipt.revision - 1);
        if (replayed.status >= 200 && replayed.status < 300) {
          replySuccess({ ...(replayed.body as UpstreamContentReviewView), replayed: true });
          return;
        }
        if (replayed.status === 409) {
          throw new HttpError(409, 'operation_reused', 'This operation id was already used with different content');
        }
        if (GONE_STATUS.has(replayed.status)) throw new HttpError(404, 'annotation_not_found', 'No such annotation');
        throw new HttpError(502, 'upstream_error', `Cat Café answered ${replayed.status}`);
      }

      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = await sendAction(ledger.reviewRevision);
        if (answer.status >= 200 && answer.status < 300) {
          replySuccess(answer.body as (UpstreamContentReviewView & { replayed?: boolean }) | null);
          return;
        }
        if (answer.status === 409) {
          const errCode = extractUpstreamErrorCode(answer.body);
          if (errCode === 'operation_reused') {
            throw new HttpError(409, 'operation_reused', 'This operation id was already used with different content');
          }
          const receipt = await readOperationReceipt(ledger.reviewId, operationId);
          if (receipt && typeof receipt.revision === 'number' && receipt.revision >= 2) {
            const replayed = await sendAction(receipt.revision - 1);
            if (replayed.status >= 200 && replayed.status < 300) {
              replySuccess({ ...(replayed.body as UpstreamContentReviewView), replayed: true });
              return;
            }
            if (replayed.status === 409) {
              throw new HttpError(409, 'operation_reused', 'This operation id was already used with different content');
            }
          }
          const fresh = await s.upstream.json<UpstreamContentReviewView>(
            'GET',
            `/api/content-reviews/${encodeURIComponent(ledger.reviewId)}`,
          );
          if (attempt === 0 && (errCode === 'revision_conflict' || !errCode) && fresh.review?.reviewId && fresh.review.revision) {
            if (!(fresh.review.annotations ?? []).some((item) => item.id === annotationId)) {
              throw new HttpError(404, 'annotation_not_found', 'No such annotation');
            }
            ledger = { reviewId: fresh.review.reviewId, reviewRevision: fresh.review.revision, review: fresh.review };
            continue;
          }
          throw new HttpError(409, 'annotation_conflict', 'Annotations changed elsewhere; try again');
        }
        if (GONE_STATUS.has(answer.status)) throw new HttpError(404, 'annotation_not_found', 'No such annotation');
        if (answer.status === 400) throw new HttpError(400, 'bad_request', 'Invalid annotation state');
        throw new HttpError(502, 'upstream_error', `Cat Café answered ${answer.status}`);
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
        throw new HttpError(404, 'annotation_not_found', 'No such annotation');
      }
      throw upstreamFailure(error, false);
    }
  }

  return { getAnnotations, createAnnotation, replyAnnotation, setAnnotationState };
}
