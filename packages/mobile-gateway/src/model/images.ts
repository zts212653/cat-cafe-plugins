/**
 * Pictures in messages, as the phone gets them. The phone cannot reach the host, so every picture goes
 * through the gateway: `src` is `/v1/media?u=<host path>`, and only host paths the gateway serves are kept
 * (`isMediaPath`; the route checks the same rule). Three sources:
 * - a cat's gallery (`media_gallery` rich block);
 * - a work card (`card` with `meta.kind` `work_reference`) of a picture or video work: the host serves that
 *   version's file at `/api/content-publications/<contentRef>/media/<ownerRevision>` (an HTML work has no
 *   picture there; its card stays a card);
 * - pictures attached to the message itself (`contentBlocks` `{type: "image", url}`): an upload is written as the
 *   host path it has (`/uploads/<file>`); what a plugin brought in, such as a picture in a friend's letter, is
 *   written `hmr:<id>` and served at `/api/media/hmr/<id>`.
 */

import type { FileItem, ImageItem, MessageBlock, WorkBlock, WorkMediaKind } from './protocol.js';

/**
 * The words of a message of pictures alone: the host takes no message without words, so the gateway sends
 * these with them. The desktop and the cats see them; the phone, which shows the pictures, does not.
 */
export const PICTURES_ONLY_TEXT = '[图片]';
/** The words of a message of files alone: the host takes no message without words, so the gateway sends these. */
export const FILES_ONLY_TEXT = '[文件]';

/** A file directly in the host's uploads folder. */
const UPLOAD = /^\/uploads\/([A-Za-z0-9._-]+)$/;
/** A workspace file by its query (worktree and path); no control characters, no fragment. */
const WORKSPACE_RAW = /^\/api\/workspace\/file\/raw\?[^\x00-\x1f\x7f#]+$/;
/** One version of a published work, its `work:` content ref encoded as the web encodes it. */
const WORK_MEDIA = /^\/api\/content-publications\/work%3A[0-9a-f]{64}\/media\/[1-9][0-9]{0,15}$/;
/** A file a plugin brought into the conversation, by the id the host gave it. */
const BROUGHT = /^\/api\/media\/hmr\/hmr_[A-Za-z0-9_-]{32}$/;
/** The host's cover image endpoint for a published work version. */
const WORK_COVER = /^\/api\/works\/cover\/image\?[^\x00-\x1f\x7f#]+$/;
/** A frozen PNG snapshot stored alongside a publication content-review ledger. */
const REVIEW_SNAPSHOT = /^\/api\/content-reviews\/([A-Za-z0-9._-]{1,256})\/snapshots\/[a-f0-9]{64}$/;
export const WORK_REF = /^work:[0-9a-f]{64}$/;

/** Whether `GET /v1/media` serves this host path. */
export function isMediaPath(path: string): boolean {
  const upload = UPLOAD.exec(path);
  if (upload) return upload[1] !== '.' && upload[1] !== '..';
  const snapshot = REVIEW_SNAPSHOT.exec(path);
  if (snapshot) return snapshot[1] !== '.' && snapshot[1] !== '..';
  return WORKSPACE_RAW.test(path) || WORK_MEDIA.test(path) || WORK_COVER.test(path) || BROUGHT.test(path);
}

/** Host path for one frozen PNG snapshot on a publication review ledger; null if either id is invalid. */
export function reviewSnapshotPath(reviewId: string, snapshotId: string): string | null {
  const path = `/api/content-reviews/${reviewId}/snapshots/${snapshotId}`;
  return isMediaPath(path) ? path : null;
}

/** Gateway `/v1/media` URL for one frozen PNG snapshot on a publication review ledger; null if invalid. */
export function reviewSnapshotSrc(reviewId: string, snapshotId: string): string | null {
  const path = reviewSnapshotPath(reviewId, snapshotId);
  return path ? mediaSrc(path) : null;
}

/**
 * Whether the picture at this host path never changes and stays his to see: an upload (named once, never taken
 * back). A workspace file can be written over, and a work can be withdrawn (the host then refuses its media), so
 * the phone must ask again rather than keep either.
 */
export function isLastingMedia(path: string): boolean {
  return UPLOAD.test(path);
}

/** Whether a plugin brought this file in: the host keeps no type for those and serves them as plain bytes. */
export function isBroughtMedia(path: string): boolean {
  return BROUGHT.test(path);
}

/** The gateway path the phone loads a host picture from. */
export function mediaSrc(path: string): string {
  return `/v1/media?u=${encodeURIComponent(path)}`;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function item(url: unknown, alt: unknown, caption?: unknown): ImageItem | null {
  if (typeof url !== 'string') return null;
  const path = url.startsWith('hmr:') ? `/api/media/hmr/${url.slice('hmr:'.length)}` : url;
  if (!isMediaPath(path)) return null;
  const a = text(alt);
  const c = text(caption);
  return { src: mediaSrc(path), ...(a ? { alt: a } : {}), ...(c ? { caption: c } : {}) };
}

function images(items: ImageItem[], title?: string): MessageBlock | null {
  return items.length ? { kind: 'images', ...(title ? { title } : {}), items } : null;
}

/** A `media_gallery` block's servable pictures; null when it has none. */
export function galleryImages(b: Readonly<Record<string, unknown>>): MessageBlock | null {
  const list = Array.isArray(b.items) ? b.items : [];
  const items = list.flatMap((raw) => {
    const i = raw as Record<string, unknown> | null;
    const mapped = i && typeof i === 'object' ? item(i.url, i.alt, i.caption) : null;
    return mapped ? [mapped] : [];
  });
  return images(items, text(b.title));
}

export function workMediaKindOf(mime: unknown, fallbackType?: unknown): WorkMediaKind {
  const m = typeof mime === 'string' ? mime.trim().toLowerCase() : '';
  if (m === 'text/html' || m.startsWith('text/html;')) return 'html';
  if (m.startsWith('text/')) return 'document';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('image/')) return 'image';
  const t = typeof fallbackType === 'string' ? fallbackType.trim().toLowerCase() : '';
  if (t === 'widget' || t === 'html') return 'html';
  if (t === 'video') return 'video';
  return 'image';
}

/** A work card (`meta.kind === 'work_reference'`) mapped to a first-class tappable `work` block. */
export function workBlock(b: Readonly<Record<string, unknown>>): WorkBlock | null {
  const meta = b.meta as {
    kind?: unknown;
    mediaType?: unknown;
    coverUrl?: unknown;
    reference?: { contentRef?: unknown; ownerRevision?: unknown } | null;
  } | undefined;
  if (!meta || meta.kind !== 'work_reference') return null;
  const ref = meta.reference?.contentRef;
  const revision = meta.reference?.ownerRevision;
  if (typeof ref !== 'string' || !WORK_REF.test(ref) || !Number.isSafeInteger(revision) || (revision as number) < 1) return null;
  const mime = text(meta.mediaType);
  const mediaKind = workMediaKindOf(mime);
  const title = text(b.title) ?? '作品';
  let coverSrc: string | undefined;
  const explicitCover = text(meta.coverUrl) ?? text(b.coverUrl);
  if (explicitCover && isMediaPath(explicitCover)) {
    coverSrc = mediaSrc(explicitCover);
  } else if (mediaKind === 'image') {
    coverSrc = mediaSrc(`/api/content-publications/${encodeURIComponent(ref)}/media/${revision}`);
  }
  return {
    kind: 'work',
    contentRef: ref,
    ownerRevision: revision as number,
    title,
    mediaKind,
    ...(mime ? { mime } : {}),
    ...(coverSrc ? { coverSrc } : {}),
  };
}

/** The pictures attached to a message (`contentBlocks` images), as one block; null when none can be served. */
export function picturesOf(contentBlocks: readonly unknown[] | undefined): MessageBlock | null {
  const items = (contentBlocks ?? []).flatMap((raw) => {
    const b = raw as { type?: unknown; url?: unknown; alt?: unknown } | null;
    const mapped = b && typeof b === 'object' && b.type === 'image' ? item(b.url, b.alt) : null;
    return mapped ? [mapped] : [];
  });
  return images(items);
}

/** Non-image files attached to a message (`contentBlocks` `{type: "file"}`), as one block; null when none. */
export function filesOf(contentBlocks: readonly unknown[] | undefined): MessageBlock | null {
  const items: FileItem[] = [];
  for (const raw of contentBlocks ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const b = raw as { type?: unknown; name?: unknown; fileName?: unknown; mimeType?: unknown; size?: unknown };
    if (b.type !== 'file') continue;
    const name = text(b.name) ?? text(b.fileName);
    if (!name) continue;
    const mimeType = text(b.mimeType);
    const size = typeof b.size === 'number' && Number.isFinite(b.size) && b.size >= 0 ? b.size : undefined;
    items.push({ name, ...(mimeType ? { mimeType } : {}), ...(size !== undefined ? { size } : {}) });
  }
  return items.length ? { kind: 'files', items } : null;
}
