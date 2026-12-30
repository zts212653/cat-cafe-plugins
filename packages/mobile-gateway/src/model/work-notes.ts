import { HttpError } from '../http/io.js';
import type { GatewayStore } from '../state/store.js';
import { reviewSnapshotSrc, WORK_REF } from './images.js';
import { avatarUrl } from './present.js';
import type {
  MessageNote,
  MessageNotePicture,
  WorkAnnotation,
  WorkAnnotationAuthor,
  WorkAnnotationDispatch,
  WorkAnnotationPicture,
  WorkAnnotationReply,
  WorkPictureRegion,
  WorkPictureTag,
} from './protocol.js';

/** Matches host MAX_PICTURE_SNAPSHOT_BYTES / MAX_PICTURE_SNAPSHOT_BASE64 / MAX_ANCHOR_INK_POINTS. */
export const MAX_PICTURE_SNAPSHOT_BYTES = 10 * 1024 * 1024;
export const MAX_PICTURE_SNAPSHOT_BASE64 = Math.ceil(MAX_PICTURE_SNAPSHOT_BYTES / 3) * 4 + 64;
export const MAX_PICTURE_NAME_LEN = 300;
export const MAX_PICTURE_INDEX = 10_000;
export const MAX_PICTURE_FINGERPRINT_LEN = 128;
export const MAX_INK_STROKES = 40;
export const MAX_INK_POINTS = 600;

const PICTURE_TAGS: ReadonlySet<string> = new Set(['img', 'svg', 'canvas', 'video']);
const SNAPSHOT_ID = /^[a-f0-9]{64}$/;
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';
const PNG_MAGIC = Buffer.from('89504e470d0a1a0a', 'hex');

export interface UpstreamReviewActor {
  readonly kind?: string;
  readonly actorId?: string;
}

export interface UpstreamReviewDispatch {
  readonly catId?: string;
  readonly threadId?: string;
  readonly operationId?: string;
  readonly state?: string;
  readonly messageId?: string;
  readonly failure?: string;
  readonly at?: string | number;
}

export interface UpstreamReviewReply {
  readonly id?: string;
  readonly body?: string;
  readonly author?: UpstreamReviewActor;
  readonly threadId?: string;
  readonly dispatch?: UpstreamReviewDispatch;
  readonly createdAt?: string | number;
  readonly updatedAt?: string | number;
}

export interface UpstreamPictureSnapshot {
  readonly snapshotId?: string;
  readonly mime?: string;
  readonly width?: number;
  readonly height?: number;
}

export interface UpstreamReviewAnchor {
  readonly kind?: string;
  readonly baseRevision?: string;
  readonly quote?: string;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly ownerRevision?: number;
  readonly lines?: { readonly start?: number; readonly end?: number };
  readonly pictureName?: string;
  readonly pictureIndex?: number;
  readonly pictureTag?: string;
  readonly fingerprint?: string;
  readonly snapshot?: UpstreamPictureSnapshot;
  readonly region?: unknown;
  readonly anchor?: unknown;
}

export interface UpstreamReviewAnnotation {
  readonly id?: string;
  readonly operationId?: string;
  readonly body?: string;
  readonly state?: string;
  readonly createdAt?: string | number;
  readonly updatedAt?: string | number;
  readonly author?: UpstreamReviewActor;
  readonly anchor?: UpstreamReviewAnchor;
  readonly replies?: readonly UpstreamReviewReply[];
  readonly dispatch?: UpstreamReviewDispatch;
}

export interface UpstreamReviewSource {
  readonly kind?: string;
  readonly contentRef?: string;
  readonly ownerRevision?: number;
  readonly revision?: string;
  readonly mime?: string;
  readonly readThreadId?: string;
  readonly locator?: { readonly worktreeId?: string; readonly path?: string };
  readonly publication?: { readonly contentRef?: string; readonly ownerRevision?: number };
}

export interface UpstreamContentReview {
  readonly reviewId?: string;
  readonly contentRef?: string;
  readonly revision?: number;
  readonly source?: UpstreamReviewSource;
  readonly sourceHistory?: readonly UpstreamReviewSource[];
  readonly annotations?: readonly UpstreamReviewAnnotation[];
}

export interface UpstreamContentReviewView {
  readonly review?: UpstreamContentReview;
}

export interface UpstreamReviewAuthor {
  readonly catId?: string;
  readonly thread?: { readonly id?: string; readonly title?: string | null } | null;
}

export interface ParsedPictureSubmission {
  readonly name: string;
  readonly index: number;
  readonly tag: WorkPictureTag;
  readonly fingerprint?: string;
  readonly snapshotData: string;
  readonly region?: WorkPictureRegion;
}

/** Words standing in for a picture note where only plain text is shown (mirrors host `notedDocumentPictureText`). */
export function notedDocumentPictureText(pictureName: string, region?: WorkPictureRegion): string {
  const label = pictureName.trim() || 'Picture';
  if (!region) return `${label}（整张图）`;
  const marked = region.kind === 'image-point' ? '点' : region.kind === 'image-region' && region.ink ? '画' : '圈';
  return `${label} · 图上${marked}出的一处`;
}

function parseEpochMs(raw: string | number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Validates a still-image region (`image-region` with optional `ink`, or `image-point`); returns null if invalid. */
export function parsePictureRegion(raw: unknown): WorkPictureRegion | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  // Picture snapshots have no animation frames and cannot carry video ranges.
  if (rec.frameIndex !== undefined || rec.endFrameIndex !== undefined || rec.timestampMs !== undefined) return null;
  if (rec.kind === 'image-point') {
    for (const key of Object.keys(rec)) {
      if (key !== 'kind' && key !== 'x' && key !== 'y') return null;
    }
    if (!isNonNegativeFinite(rec.x) || !isNonNegativeFinite(rec.y)) return null;
    return { kind: 'image-point', x: rec.x, y: rec.y };
  }
  if (rec.kind === 'image-region') {
    for (const key of Object.keys(rec)) {
      if (key !== 'kind' && key !== 'x' && key !== 'y' && key !== 'width' && key !== 'height' && key !== 'ink') return null;
    }
    if (
      !isNonNegativeFinite(rec.x) ||
      !isNonNegativeFinite(rec.y) ||
      !isPositiveFinite(rec.width) ||
      !isPositiveFinite(rec.height)
    ) {
      return null;
    }
    let ink: (readonly [number, number])[][];
    if (rec.ink !== undefined) {
      if (!Array.isArray(rec.ink) || rec.ink.length < 1 || rec.ink.length > MAX_INK_STROKES) return null;
      ink = [];
      let totalPoints = 0;
      for (const stroke of rec.ink) {
        if (!Array.isArray(stroke) || stroke.length < 2) return null;
        totalPoints += stroke.length;
        if (totalPoints > MAX_INK_POINTS) return null;
        const points: [number, number][] = [];
        for (const pt of stroke) {
          if (!Array.isArray(pt) || pt.length !== 2 || !isNonNegativeFinite(pt[0]) || !isNonNegativeFinite(pt[1])) {
            return null;
          }
          points.push([pt[0], pt[1]]);
        }
        ink.push(points);
      }
      return { kind: 'image-region', x: rec.x, y: rec.y, width: rec.width, height: rec.height, ink };
    }
    return { kind: 'image-region', x: rec.x, y: rec.y, width: rec.width, height: rec.height };
  }
  return null;
}

/** Exact equality for two picture regions (including brushed `ink` strokes), used for idempotent replay checks. */
export function samePictureRegion(a: WorkPictureRegion | undefined, b: WorkPictureRegion | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.x !== b.x || a.y !== b.y) return false;
  if (a.kind === 'image-point') return true;
  if (b.kind !== 'image-region') return false;
  if (a.width !== b.width || a.height !== b.height) return false;
  const inkA = a.ink;
  const inkB = b.ink;
  if (!inkA && !inkB) return true;
  if (!inkA || !inkB || inkA.length !== inkB.length) return false;
  for (let i = 0; i < inkA.length; i++) {
    const sA = inkA[i]!;
    const sB = inkB[i]!;
    if (sA.length !== sB.length) return false;
    for (let j = 0; j < sA.length; j++) {
      if (sA[j]![0] !== sB[j]![0] || sA[j]![1] !== sB[j]![1]) return false;
    }
  }
  return true;
}

/** Validates the `picture` payload on `POST /v1/works/:contentRef/annotations`. Throws 400 `bad_request` on invalid input. */
export function parsePictureSubmission(raw: unknown): ParsedPictureSubmission {
  const bad = (message: string) => new HttpError(400, 'bad_request', message);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('picture must be an object');
  const pic = raw as Record<string, unknown>;
  const name = typeof pic.name === 'string' ? pic.name.trim() : '';
  if (!name || name.length > MAX_PICTURE_NAME_LEN) {
    throw bad(`picture.name must be 1 to ${MAX_PICTURE_NAME_LEN} non-blank characters`);
  }
  const index = pic.index;
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index > MAX_PICTURE_INDEX) {
    throw bad(`picture.index must be an integer between 0 and ${MAX_PICTURE_INDEX}`);
  }
  const tag = pic.tag;
  if (typeof tag !== 'string' || !PICTURE_TAGS.has(tag)) {
    throw bad('picture.tag must be img, svg, canvas, or video');
  }
  let fingerprint: string | undefined;
  if (pic.fingerprint !== undefined && pic.fingerprint !== null) {
    if (typeof pic.fingerprint !== 'string') throw bad('picture.fingerprint must be a string');
    const trimmed = pic.fingerprint.trim();
    if (!trimmed || trimmed.length > MAX_PICTURE_FINGERPRINT_LEN) {
      throw bad(`picture.fingerprint must be 1 to ${MAX_PICTURE_FINGERPRINT_LEN} non-blank characters`);
    }
    fingerprint = trimmed;
  }
  if (typeof pic.snapshotData !== 'string') throw bad('picture.snapshotData must be a base64 PNG string');
  const trimmedData = pic.snapshotData.trim();
  if (!trimmedData || trimmedData.length > MAX_PICTURE_SNAPSHOT_BASE64) {
    throw bad('picture.snapshotData is empty or exceeds the 10 MB snapshot limit');
  }
  let rawBase64 = trimmedData;
  if (trimmedData.slice(0, 5).toLowerCase() === 'data:') {
    if (trimmedData.slice(0, PNG_DATA_URL_PREFIX.length).toLowerCase() !== PNG_DATA_URL_PREFIX) {
      throw bad('picture.snapshotData data URL must be image/png');
    }
    rawBase64 = trimmedData.slice(PNG_DATA_URL_PREFIX.length);
  }
  // Never match a regex across the whole base64 payload: under V8 unoptimized RegExp mode multi-MB scans can blow the stack.
  if (!rawBase64 || rawBase64.length % 4 !== 0) {
    throw bad('picture.snapshotData must be valid base64');
  }
  const bytes = Buffer.from(rawBase64, 'base64');
  if (bytes.toString('base64') !== rawBase64) {
    throw bad('picture.snapshotData must be valid base64');
  }
  if (bytes.length === 0 || bytes.length > MAX_PICTURE_SNAPSHOT_BYTES) {
    throw bad('picture snapshot must be 1 byte to 10 MB');
  }
  if (bytes.length < PNG_MAGIC.length || !bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    throw bad('picture.snapshotData must be a PNG image');
  }
  let region: WorkPictureRegion | undefined;
  if (pic.region !== undefined && pic.region !== null) {
    const parsed = parsePictureRegion(pic.region);
    if (!parsed) throw bad('picture.region is invalid');
    region = parsed;
  }
  return {
    name,
    index,
    tag: tag as WorkPictureTag,
    ...(fingerprint ? { fingerprint } : {}),
    snapshotData: rawBase64,
    ...(region ? { region } : {}),
  };
}

function mapDispatch(raw: UpstreamReviewDispatch | undefined): WorkAnnotationDispatch | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const state = raw.state === 'sending' || raw.state === 'sent' || raw.state === 'failed' ? raw.state : undefined;
  const catId = typeof raw.catId === 'string' && raw.catId ? raw.catId : undefined;
  const threadId = typeof raw.threadId === 'string' && raw.threadId ? raw.threadId : undefined;
  if (!state || !catId || !threadId) return undefined;
  const messageId = typeof raw.messageId === 'string' && raw.messageId ? raw.messageId : undefined;
  return {
    state,
    catId,
    threadId,
    ...(messageId ? { messageId } : {}),
    at: parseEpochMs(raw.at),
  };
}

function mapActor(
  store: GatewayStore,
  actor: UpstreamReviewActor | undefined,
): { readonly authorKind: 'human' | 'cat'; readonly authorName: string; readonly authorCatId?: string } {
  const authorKind: 'human' | 'cat' = actor?.kind === 'cat' ? 'cat' : 'human';
  const actorId = typeof actor?.actorId === 'string' ? actor.actorId : '';
  if (authorKind === 'cat') {
    return {
      authorKind,
      authorName: store.cats.get(actorId)?.name ?? (actorId || '猫猫'),
      ...(actorId ? { authorCatId: actorId } : {}),
    };
  }
  return { authorKind, authorName: '我' };
}

function mapReplies(store: GatewayStore, raw: readonly UpstreamReviewReply[] | undefined): WorkAnnotationReply[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkAnnotationReply[] = [];
  for (const item of raw) {
    const id = typeof item?.id === 'string' && item.id ? item.id : undefined;
    const body = typeof item?.body === 'string' ? item.body : '';
    if (!id || !body) continue;
    const actor = mapActor(store, item.author);
    const updatedAt = item.updatedAt !== undefined ? parseEpochMs(item.updatedAt) : undefined;
    const dispatch = mapDispatch(item.dispatch);
    out.push({
      id,
      body,
      authorName: actor.authorName,
      authorKind: actor.authorKind,
      ...(actor.authorCatId ? { authorCatId: actor.authorCatId } : {}),
      createdAt: parseEpochMs(item.createdAt),
      ...(updatedAt ? { updatedAt } : {}),
      ...(dispatch ? { dispatch } : {}),
    });
  }
  return out;
}

function mapPictureAnchor(
  reviewId: string | undefined,
  anchor: UpstreamReviewAnchor | undefined,
): WorkAnnotationPicture | undefined {
  if (!anchor || anchor.kind !== 'rendered_picture') return undefined;
  const name = typeof anchor.pictureName === 'string' && anchor.pictureName.trim() ? anchor.pictureName.trim() : '';
  const index = anchor.pictureIndex;
  const tag = typeof anchor.pictureTag === 'string' && PICTURE_TAGS.has(anchor.pictureTag) ? (anchor.pictureTag as WorkPictureTag) : undefined;
  const snap = anchor.snapshot;
  const snapshotId = typeof snap?.snapshotId === 'string' && SNAPSHOT_ID.test(snap.snapshotId) ? snap.snapshotId : undefined;
  const width = typeof snap?.width === 'number' && Number.isSafeInteger(snap.width) && snap.width > 0 ? snap.width : undefined;
  const height = typeof snap?.height === 'number' && Number.isSafeInteger(snap.height) && snap.height > 0 ? snap.height : undefined;
  if (!name || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || !tag || !snapshotId || !width || !height) {
    return undefined;
  }
  const snapshotSrc = reviewId ? reviewSnapshotSrc(reviewId, snapshotId) : null;
  if (!snapshotSrc) return undefined;
  const fingerprint = typeof anchor.fingerprint === 'string' && anchor.fingerprint.trim() ? anchor.fingerprint.trim() : undefined;
  const region = anchor.region !== undefined ? (parsePictureRegion(anchor.region) ?? undefined) : undefined;
  return {
    name,
    index,
    tag,
    ...(fingerprint ? { fingerprint } : {}),
    snapshotId,
    snapshotSrc,
    width,
    height,
    ...(region ? { region } : {}),
  };
}

export function mapAnnotations(
  store: GatewayStore,
  raw: readonly UpstreamReviewAnnotation[] | undefined,
  reviewId?: string,
  fallbackOwnerRevision = 1,
): WorkAnnotation[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkAnnotation[] = [];
  for (const item of raw) {
    const id = typeof item.id === 'string' && item.id ? item.id : undefined;
    const body = typeof item.body === 'string' ? item.body : '';
    if (!id || !body) continue;
    const picture = mapPictureAnchor(reviewId, item.anchor);
    const quote = picture
      ? notedDocumentPictureText(picture.name, picture.region)
      : typeof item.anchor?.quote === 'string'
        ? item.anchor.quote
        : '';
    const prefix = !picture && typeof item.anchor?.prefix === 'string' && item.anchor.prefix ? item.anchor.prefix : undefined;
    const suffix = !picture && typeof item.anchor?.suffix === 'string' && item.anchor.suffix ? item.anchor.suffix : undefined;
    const ownerRevision = Number.isSafeInteger(item.anchor?.ownerRevision)
      ? (item.anchor!.ownerRevision as number)
      : fallbackOwnerRevision;
    const actor = mapActor(store, item.author);
    const replies = mapReplies(store, item.replies);
    const dispatch = mapDispatch(item.dispatch);
    out.push({
      id,
      index: out.length + 1,
      body,
      quote,
      ...(prefix ? { prefix } : {}),
      ...(suffix ? { suffix } : {}),
      ownerRevision,
      authorName: actor.authorName,
      authorKind: actor.authorKind,
      ...(actor.authorCatId ? { authorCatId: actor.authorCatId } : {}),
      createdAt: parseEpochMs(item.createdAt),
      resolved: item.state === 'resolved',
      ...(picture ? { picture } : {}),
      replies,
      ...(dispatch ? { dispatch } : {}),
    });
  }
  return out;
}

export function mapReviewAuthor(
  store: GatewayStore,
  raw: UpstreamReviewAuthor | null | undefined,
): WorkAnnotationAuthor | null {
  const catId = typeof raw?.catId === 'string' && raw.catId.trim() ? raw.catId.trim() : null;
  if (!catId) return null;
  const known = store.cats.get(catId);
  const cat = {
    id: catId,
    name: known?.name ?? catId,
    model: known?.model ?? null,
    avatarUrl: avatarUrl(catId),
  };
  const threadId = typeof raw?.thread?.id === 'string' && raw.thread.id.trim() ? raw.thread.id.trim() : null;
  const thread = threadId
    ? {
        id: threadId,
        title:
          (typeof raw?.thread?.title === 'string' && raw.thread.title.trim() ? raw.thread.title.trim() : null) ??
          store.threads.get(threadId)?.title ??
          null,
      }
    : null;
  return { cat, thread };
}

/**
 * Builds the canonical host `work_annotation` `QuoteContextAttachment` from a host review ledger and annotation
 * (matching host `workAnnotationQuote` and desktop `workNoteQuote`). Returns null when the anchor cannot be quoted.
 */
export function buildWorkAnnotationQuote(
  review: UpstreamContentReview,
  annotation: UpstreamReviewAnnotation,
  title: string,
  opts?: { readonly reply?: UpstreamReviewReply; readonly body?: string; readonly recipientCatId?: string },
): Record<string, unknown> | null {
  const reviewId = typeof review.reviewId === 'string' && review.reviewId ? review.reviewId : null;
  const annotationId = typeof annotation.id === 'string' && annotation.id ? annotation.id : null;
  const anchor = annotation.anchor;
  const source = review.source;
  if (!reviewId || !annotationId || !anchor || !source) return null;

  let quoteText: string;
  let where: Record<string, unknown>;

  if (source.kind === 'html-work') {
    const contentRef = typeof source.contentRef === 'string' && WORK_REF.test(source.contentRef) ? source.contentRef : null;
    const ownerRevision = Number.isSafeInteger(anchor.ownerRevision)
      ? (anchor.ownerRevision as number)
      : Number.isSafeInteger(source.ownerRevision)
        ? (source.ownerRevision as number)
        : null;
    if (!contentRef || !ownerRevision || ownerRevision < 1) return null;
    if (anchor.kind === 'rendered_text_quote' && typeof anchor.quote === 'string' && anchor.quote.length > 0) {
      quoteText = anchor.quote;
      where = { contentRef, ownerRevision };
    } else if (anchor.kind === 'rendered_picture') {
      const name = typeof anchor.pictureName === 'string' && anchor.pictureName.trim() ? anchor.pictureName.trim() : '';
      const index = anchor.pictureIndex;
      const snap = anchor.snapshot;
      const snapshotId = typeof snap?.snapshotId === 'string' && SNAPSHOT_ID.test(snap.snapshotId) ? snap.snapshotId : null;
      const width = typeof snap?.width === 'number' && Number.isSafeInteger(snap.width) && snap.width > 0 ? snap.width : null;
      const height = typeof snap?.height === 'number' && Number.isSafeInteger(snap.height) && snap.height > 0 ? snap.height : null;
      if (!name || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || !snapshotId || !width || !height) {
        return null;
      }
      const region = anchor.region !== undefined ? (parsePictureRegion(anchor.region) ?? undefined) : undefined;
      quoteText = notedDocumentPictureText(name, region);
      where = {
        contentRef,
        ownerRevision,
        picture: {
          name,
          index,
          snapshotId,
          width,
          height,
          ...(region ? { region } : {}),
        },
      };
    } else {
      return null;
    }
  } else {
    return null;
  }

  const annotations = review.annotations ?? [];
  const idx = annotations.findIndex((item) => item.id === annotationId);
  const reply = opts?.reply;
  const replyId = typeof reply?.id === 'string' && reply.id ? reply.id : undefined;
  const commentSource = reply
    ? reply.author?.kind === 'cat'
      ? undefined
      : (opts?.body ?? reply.body)
    : (opts?.body ?? annotation.body);
  const comment = typeof commentSource === 'string' && commentSource.trim() ? commentSource.trim() : undefined;
  const safeTitle = title.trim().slice(0, 240) || '作品';

  return {
    v: 1,
    id: `work-annotation-${replyId ? `reply-${replyId}` : annotationId}`.slice(0, 128),
    kind: 'quote',
    text: quoteText,
    ...(comment ? { comment } : {}),
    source: {
      kind: 'work_annotation',
      ...where,
      title: safeTitle,
      reviewId,
      annotationId,
      ...(idx >= 0 ? { annotationNumber: idx + 1 } : {}),
      ...(opts?.recipientCatId ? { recipientCatId: opts.recipientCatId } : {}),
      ...(replyId ? { replyId } : {}),
    },
  };
}

/** Extracts `work_annotation` `context_attachment` blocks on a host message for phone chat display. */
export function notesOf(contentBlocks: readonly unknown[] | undefined): MessageNote[] {
  if (!Array.isArray(contentBlocks)) return [];
  const out: MessageNote[] = [];
  for (const rawBlock of contentBlocks) {
    if (!rawBlock || typeof rawBlock !== 'object') continue;
    const block = rawBlock as { type?: unknown; attachment?: unknown };
    if (block.type !== 'context_attachment' || !block.attachment || typeof block.attachment !== 'object') continue;
    const att = block.attachment as {
      kind?: unknown;
      text?: unknown;
      comment?: unknown;
      source?: {
        kind?: unknown;
        contentRef?: unknown;
        ownerRevision?: unknown;
        file?: unknown;
        title?: unknown;
        reviewId?: unknown;
        annotationId?: unknown;
        annotationNumber?: unknown;
        replyId?: unknown;
        picture?: {
          name?: unknown;
          index?: unknown;
          snapshotId?: unknown;
          width?: unknown;
          height?: unknown;
          region?: unknown;
        };
      };
    };
    if (att.kind !== 'quote' || att.source?.kind !== 'work_annotation') continue;
    const src = att.source;
    const reviewId = typeof src.reviewId === 'string' && src.reviewId ? src.reviewId : null;
    const annotationId = typeof src.annotationId === 'string' && src.annotationId ? src.annotationId : null;
    const contentRef = typeof src.contentRef === 'string' && src.contentRef ? src.contentRef : null;
    const title = typeof src.title === 'string' && src.title ? src.title : null;
    const quote = typeof att.text === 'string' ? att.text : '';
    if (!reviewId || !annotationId || !contentRef || !title || !quote) continue;
    const ownerRevision =
      typeof src.ownerRevision === 'number' && Number.isSafeInteger(src.ownerRevision) && src.ownerRevision > 0
        ? src.ownerRevision
        : undefined;
    const annotationNumber =
      typeof src.annotationNumber === 'number' && Number.isSafeInteger(src.annotationNumber) && src.annotationNumber > 0
        ? src.annotationNumber
        : undefined;
    const replyId = typeof src.replyId === 'string' && src.replyId ? src.replyId : undefined;
    const comment = typeof att.comment === 'string' && att.comment.trim() ? att.comment : undefined;
    let picture: MessageNotePicture | undefined;
    if (src.picture && typeof src.picture === 'object') {
      const p = src.picture;
      const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : null;
      const index = typeof p.index === 'number' && Number.isSafeInteger(p.index) && p.index >= 0 ? p.index : null;
      const snapshotId = typeof p.snapshotId === 'string' && SNAPSHOT_ID.test(p.snapshotId) ? p.snapshotId : null;
      const width = typeof p.width === 'number' && Number.isSafeInteger(p.width) && p.width > 0 ? p.width : null;
      const height = typeof p.height === 'number' && Number.isSafeInteger(p.height) && p.height > 0 ? p.height : null;
      if (name && index !== null && snapshotId && width && height) {
        const snapshotSrc = !src.file && WORK_REF.test(contentRef) ? (reviewSnapshotSrc(reviewId, snapshotId) ?? undefined) : undefined;
        const region = p.region !== undefined ? (parsePictureRegion(p.region) ?? undefined) : undefined;
        picture = {
          name,
          index,
          snapshotId,
          ...(snapshotSrc ? { snapshotSrc } : {}),
          width,
          height,
          ...(region ? { region } : {}),
        };
      }
    }
    out.push({
      reviewId,
      annotationId,
      ...(annotationNumber !== undefined ? { annotationNumber } : {}),
      ...(replyId ? { replyId } : {}),
      contentRef,
      ...(ownerRevision !== undefined ? { ownerRevision } : {}),
      title,
      quote,
      ...(comment ? { comment } : {}),
      ...(picture ? { picture } : {}),
    });
  }
  return out;
}
