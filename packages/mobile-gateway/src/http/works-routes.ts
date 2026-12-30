import type { IncomingMessage, ServerResponse } from 'node:http';
import { isMediaPath, mediaSrc, WORK_REF, workMediaKindOf } from '../model/images.js';
import { avatarUrl } from '../model/present.js';
import type { CatRef, WorkDetail, WorkMediaKind, WorksFilter, WorkSummary } from '../model/protocol.js';
import type { DeviceRecord } from '../pairing/devices.js';
import type { GatewayStore } from '../state/store.js';
import { query, UpstreamError } from '../upstream/http.js';
import { HttpError, sendJson, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

import { catalogueItem, catalogueHeaders, ENTRY_REF, readCatalogueEntry, readCatalogueText, threadCatalogue } from './catalogue-works.js';
import { createWorkAnnotationRoutes } from './work-annotations-routes.js';

const WORKS_FILTERS: ReadonlySet<string> = new Set(['recent', 'placed', 'html', 'image', 'video', 'document']);
const ALLOWED_RANGE = /^bytes=\d*-\d*(?:,\s*\d*-\d*)*$/;
const MAX_REVISION = 1_000_000;
const MAX_SEARCH_PAGES = 5;
const MAX_KNOWN_WORKS = 500;
const GONE_STATUS = new Set([403, 404, 410]);

export interface UpstreamWorkArtifact {
  readonly id?: string;
  readonly artifactRef?: string;
  readonly url?: string;
  readonly ref?: string;
  readonly shelf?: string;
  readonly publicationItem?: unknown;
  readonly type?: string;
  readonly name?: string;
  readonly mime?: string;
  readonly catId?: string | null;
  readonly createdAt?: number;
  readonly catalogueTime?: number;
  readonly sourceMessageId?: string | null;
  readonly threadId?: string;
  readonly threadTitle?: string;
  readonly work?: {
    readonly contentRef?: string;
    readonly ownerRevision?: number;
    readonly currentOwnerRevision?: number;
    readonly versionCreatedAt?: number;
    readonly creatorCatId?: string | null;
    readonly committerCatId?: string | null;
    readonly presentation?: {
      readonly url?: string;
      readonly type?: string;
      readonly name?: string;
      readonly mime?: string;
    };
  };
}

interface UpstreamWorksPage {
  readonly incompleteSources?: boolean;
  readonly artifacts?: readonly UpstreamWorkArtifact[];
  readonly nextCursor?: string;
  readonly complete?: boolean;
}

interface UpstreamPublicationDescribe {
  readonly asset?: {
    readonly contentRef?: string;
    readonly ownerRevision?: number;
    readonly mediaType?: string;
    readonly sourcePublication?: {
      readonly label?: string;
      readonly title?: string;
      readonly createdAt?: number;
    };
  };
  readonly currentOwnerRevision?: number;
  readonly origin?: {
    readonly threadId?: string;
    readonly threadTitle?: string;
    readonly title?: string;
    readonly label?: string;
    readonly catId?: string | null;
    readonly committerCatId?: string | null;
    readonly creatorCatId?: string | null;
    readonly updatedAt?: number;
    readonly createdAt?: number;
  };
}

interface UpstreamWorkCommandActor {
  readonly kind?: string;
  readonly actorId?: string;
}

interface UpstreamWorkCommandRead {
  readonly reference?: {
    readonly contentRef?: string;
    readonly ownerRevision?: number;
  };
  readonly currentOwnerRevision?: number;
  readonly description?: {
    readonly mediaType?: string;
    readonly publicationScope?: {
      readonly kind?: string;
      readonly threadId?: string;
      readonly createdBy?: UpstreamWorkCommandActor;
    };
  };
  readonly version?: {
    readonly title?: string;
    readonly createdAt?: number;
  };
  readonly revision?: {
    readonly committedBy?: UpstreamWorkCommandActor;
    readonly createdAt?: number;
  };
}

interface UpstreamWorkCommandReadBody {
  readonly reference?: {
    readonly contentRef?: string;
    readonly ownerRevision?: number;
  };
  readonly mediaType?: string;
  readonly html?: string;
}

interface UpstreamCoverView {
  readonly state?: string;
  readonly image?: { readonly url?: string };
}

interface KnownWorkHint {
  readonly threadId?: string;
  readonly kind?: WorkMediaKind;
  readonly currentOwnerRevision?: number;
}

function catRefOf(store: GatewayStore, catId: string | null | undefined): CatRef | null {
  if (!catId || typeof catId !== 'string') return null;
  const known = store.cats.get(catId);
  return {
    id: catId,
    name: known?.name ?? catId,
    model: known?.model ?? null,
    avatarUrl: avatarUrl(catId),
  };
}

function parseContentRef(raw: string): string {
  const ref = raw.trim();
  if (!WORK_REF.test(ref)) throw new HttpError(400, 'bad_request', 'contentRef must be work:<64-hex>');
  return ref;
}

function parseRevision(raw: string | number | null | undefined, required: true): number;
function parseRevision(raw: string | number | null | undefined, required: false): number | undefined;
function parseRevision(raw: string | number | null | undefined, required: boolean): number | undefined {
  if (raw === undefined || raw === null || raw === '') {
    if (required) throw new HttpError(400, 'bad_request', 'revision must be a positive integer');
    return undefined;
  }
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_REVISION) {
    throw new HttpError(400, 'bad_request', 'revision must be a positive integer');
  }
  return n;
}

function parseKindParam(raw: string | null | undefined): WorkMediaKind | undefined {
  if (raw === 'html' || raw === 'image' || raw === 'video' || raw === 'document') return raw;
  return undefined;
}

function isAllowedWorkMime(contentType: string | undefined): string | null {
  if (!contentType) return null;
  const mime = contentType.split(';')[0]!.trim().toLowerCase();
  if (
    mime === 'text/html' ||
    mime === 'text/plain' || mime === 'text/markdown' || mime === 'text/x-markdown' ||
    mime === 'application/pdf' ||
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/')
  ) {
    return contentType;
  }
  return null;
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

function isInvalidMediaError(status: number, body: unknown): boolean {
  if (status !== 400 && status !== 415) return false;
  const code = extractUpstreamErrorCode(body);
  return code === 'invalid_media' || code === 'unsupported_media_type' || code === 'unsupported_content';
}

export function workContentUrl(
  contentRef: string,
  revision: number,
  opts?: { readonly threadId?: string | null; readonly kind?: WorkMediaKind },
): string {
  return `/v1/works/${encodeURIComponent(contentRef)}/content${query({
    revision,
    ...(opts?.threadId ? { threadId: opts.threadId } : {}),
    ...(opts?.kind ? { kind: opts.kind } : {}),
  })}`;
}

async function resolveVideoCoverSrc(s: RouteServices, contentRef: string, ownerRevision: number): Promise<string | undefined> {
  try {
    const cover = await s.upstream.json<UpstreamCoverView>(
      'GET',
      `/api/works/cover${query({ contentRef, ownerRevision })}`,
    );
    const url = cover?.state === 'image' ? cover.image?.url : undefined;
    return typeof url === 'string' && isMediaPath(url) ? mediaSrc(url) : undefined;
  } catch {
    return undefined;
  }
}

export async function projectWorkArtifacts(
  s: RouteServices,
  artifacts: readonly UpstreamWorkArtifact[],
  fallbackThread?: { readonly id: string; readonly title: string },
): Promise<WorkSummary[]> {
  const byRef = new Map<string, { summary: WorkSummary; needsVideoCover: boolean }>();

  for (const item of artifacts) {
    const threadId = item.threadId ?? fallbackThread?.id ?? '';
    const entry = catalogueItem(item, threadId);
    if (!entry) continue;
    const { contentRef: ref, ownerRevision: rev, kind } = entry;
    const presentation = item.work?.presentation;
    const mime = presentation?.mime ?? item.mime;
    const currentRev = Math.max(rev, Number.isSafeInteger(item.work?.currentOwnerRevision) ? (item.work?.currentOwnerRevision ?? 0) : 0);
    const title = (presentation?.name ?? item.name ?? '').trim() || '未命名作品';
    const threadTitle =
      item.threadTitle ??
      s.store.threads.get(threadId)?.title ??
      fallbackThread?.title ??
      '未命名对话';
    const catId = item.work?.committerCatId ?? item.work?.creatorCatId ?? item.catId ?? null;
    const updatedAt = item.catalogueTime ?? item.createdAt ?? item.work?.versionCreatedAt ?? 0;
    const coverSrc =
      kind === 'image'
        ? mediaSrc(entry.url && ENTRY_REF.test(ref) ? entry.url : `/api/content-publications/${encodeURIComponent(ref)}/media/${rev}`)
        : undefined;

    const candidate: WorkSummary = {
      contentRef: ref,
      ownerRevision: rev as number,
      currentOwnerRevision: currentRev,
      title,
      kind,
      ...(mime ? { mime } : {}),
      threadId,
      threadTitle,
      cat: catRefOf(s.store, catId),
      updatedAt,
      ...(coverSrc ? { coverSrc } : {}),
      ...(item.sourceMessageId ? { sourceMessageId: item.sourceMessageId } : {}),
    };

    const existing = byRef.get(ref);
    if (
      !existing ||
      candidate.ownerRevision > existing.summary.ownerRevision ||
      (candidate.ownerRevision === existing.summary.ownerRevision && candidate.updatedAt > existing.summary.updatedAt)
    ) {
      byRef.set(ref, { summary: candidate, needsVideoCover: kind === 'video' && WORK_REF.test(ref) });
    }
  }

  const list = [...byRef.values()];
  // Resolve video covers with bounded concurrency (max 4 at once).
  const videoEntries = list.filter((entry) => entry.needsVideoCover);
  const workerCount = Math.min(4, videoEntries.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < videoEntries.length) {
        const entry = videoEntries[cursor++]!;
        const coverSrc = await resolveVideoCoverSrc(s, entry.summary.contentRef, entry.summary.ownerRevision);
        if (coverSrc) {
          entry.summary = { ...entry.summary, coverSrc };
        }
      }
    }),
  );

  return list.map((entry) => entry.summary).sort((a, b) => b.updatedAt - a.updatedAt);
}

function matchesWorkQuery(work: WorkSummary, needle: string): boolean {
  const kindLabel = { html: '页面', video: '视频', image: '图片', document: '文档', source: '代码与 PR' }[work.kind];
  const hay = `${work.title}\n${work.threadTitle}\n${work.cat?.name ?? ''}\n${kindLabel}`.toLowerCase();
  return hay.includes(needle);
}

export function createWorksRoutes(
  s: RouteServices,
  deps: { readonly requireNotRevoked: (device: DeviceRecord) => void },
) {
  const knownWorks = new Map<string, KnownWorkHint>();

  function rememberWork(contentRef: string, hint: KnownWorkHint): void {
    const prev = knownWorks.get(contentRef);
    const merged: KnownWorkHint = {
      threadId: hint.threadId ?? prev?.threadId,
      kind: hint.kind ?? prev?.kind,
      currentOwnerRevision: Math.max(hint.currentOwnerRevision ?? 0, prev?.currentOwnerRevision ?? 0) || undefined,
    };
    knownWorks.delete(contentRef);
    knownWorks.set(contentRef, merged);
    if (knownWorks.size > MAX_KNOWN_WORKS) {
      const oldest = knownWorks.keys().next().value;
      if (oldest) knownWorks.delete(oldest);
    }
  }

  function hostQueryForFilter(filter: WorksFilter, cursor?: string): string {
    const type = filter === 'document' ? 'file' : filter === 'html' ? 'widget' : filter === 'image' ? 'image' : filter === 'video' ? 'video' : 'all';
    return query({
      view: 'works',
      read: 'pages',
      type,
      ...(filter === 'placed' ? { surface: 'home' } : {}),
      ...(cursor ? { cursor } : {}),
    });
  }

  async function locateWorkHintViaArtifacts(contentRef: string, type: 'widget' | 'all' = 'widget'): Promise<KnownWorkHint | null> {
    let cursor: string | undefined;
    for (let pageIdx = 0; pageIdx < MAX_SEARCH_PAGES; pageIdx++) {
      let page: UpstreamWorksPage;
      try {
        page = await s.upstream.json<UpstreamWorksPage>(
          'GET',
          `/api/artifacts${query({ view: 'works', read: 'pages', type, ...(cursor ? { cursor } : {}) })}`,
        );
      } catch {
        return null;
      }
      for (const item of page.artifacts ?? []) {
        const ref = item.work?.contentRef;
        if (!ref || !WORK_REF.test(ref)) continue;
        const presentation = item.work?.presentation;
        const hint: KnownWorkHint = {
          ...(item.threadId ? { threadId: item.threadId } : {}),
          kind: workMediaKindOf(presentation?.mime ?? item.mime, presentation?.type ?? item.type),
          ...(Number.isSafeInteger(item.work?.currentOwnerRevision) ? { currentOwnerRevision: item.work!.currentOwnerRevision } : {}),
        };
        rememberWork(ref, hint);
        if (ref === contentRef) return knownWorks.get(contentRef) ?? hint;
      }
      cursor = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : undefined;
      if (!cursor || page.complete) break;
    }
    return knownWorks.get(contentRef) ?? null;
  }

  async function readHtmlWorkViaCommand(
    contentRef: string,
    threadId: string,
    requestedRev?: number,
  ): Promise<{ detail: WorkDetail; ownerThreadId: string }> {
    const readOnce = async (rev: number): Promise<UpstreamWorkCommandRead> => {
      try {
        return await s.upstream.json<UpstreamWorkCommandRead>('POST', '/api/works/command', {
          threadId,
          command: { action: 'read', reference: { contentRef, ownerRevision: rev } },
        });
      } catch (error) {
        if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
          throw new HttpError(404, 'work_not_found', 'No such work');
        }
        throw upstreamFailure(error);
      }
    };

    const known = knownWorks.get(contentRef);
    let rev = requestedRev ?? known?.currentOwnerRevision ?? 1;
    let info = await readOnce(rev);
    if (info.reference?.contentRef !== contentRef || info.reference?.ownerRevision !== rev) {
      throw new HttpError(502, 'upstream_error', 'Cat Café returned a different work version');
    }
    const latest = Math.max(rev, Number.isSafeInteger(info.currentOwnerRevision) ? (info.currentOwnerRevision as number) : rev);
    if (requestedRev === undefined && latest > rev) {
      rev = latest;
      info = await readOnce(rev);
      if (info.reference?.contentRef !== contentRef || info.reference?.ownerRevision !== rev) {
        throw new HttpError(502, 'upstream_error', 'Cat Café returned a different work version');
      }
    }

    const mime = info.description?.mediaType ?? 'text/html';
    const kind: WorkMediaKind = workMediaKindOf(mime);
    const scope = info.description?.publicationScope;
    const ownerThreadId =
      scope?.kind === 'work' && typeof scope.threadId === 'string' && scope.threadId.trim()
        ? scope.threadId.trim()
        : threadId;
    const threadTitle = s.store.threads.get(ownerThreadId)?.title ?? s.store.threads.get(threadId)?.title ?? null;
    const title = info.version?.title?.trim() || '作品';
    const committedBy = info.revision?.committedBy;
    const createdBy = scope?.createdBy;
    const catId =
      (committedBy?.kind === 'cat' ? committedBy.actorId : null) ??
      (createdBy?.kind === 'cat' ? createdBy.actorId : null) ??
      null;
    const currentOwnerRevision = Math.max(rev, Number.isSafeInteger(info.currentOwnerRevision) ? (info.currentOwnerRevision as number) : rev);
    const revisions = Array.from({ length: currentOwnerRevision }, (_, i) => i + 1);
    const updatedAt = info.revision?.createdAt ?? info.version?.createdAt ?? null;
    const coverSrc =
      kind === 'image'
        ? mediaSrc(`/api/content-publications/${encodeURIComponent(contentRef)}/media/${rev}`)
        : kind === 'video'
          ? await resolveVideoCoverSrc(s, contentRef, rev)
          : undefined;

    rememberWork(contentRef, { threadId: ownerThreadId, kind, currentOwnerRevision });

    return {
      ownerThreadId,
      detail: {
        contentRef,
        title,
        kind,
        mime,
        ownerRevision: rev,
        currentOwnerRevision,
        revisions,
        threadId: ownerThreadId,
        threadTitle,
        cat: catRefOf(s.store, catId),
        ...(coverSrc ? { coverSrc } : {}),
        contentUrl: workContentUrl(contentRef, rev, { threadId: ownerThreadId, kind }),
        updatedAt,
      },
    };
  }

  /** `GET /v1/works?filter=recent|placed|html|image|video&cursor=&q=` */
  async function listWorks(url: URL, res: ServerResponse): Promise<void> {
    const rawFilter = url.searchParams.get('filter') ?? 'recent';
    if (!WORKS_FILTERS.has(rawFilter)) {
      throw new HttpError(400, 'bad_request', 'filter must be recent, placed, html, image, or video');
    }
    const filter = rawFilter as WorksFilter;
    const initialCursor = url.searchParams.get('cursor') || undefined;
    const rawQ = url.searchParams.get('q')?.trim() ?? '';
    const needle = rawQ.toLowerCase();

    const thread = url.searchParams.get('threadId')?.trim();
    if (thread) {
      const page = await threadCatalogue(s, thread);
      const works = await projectWorkArtifacts(s, page.artifacts, { id: thread, title: s.store.threads.get(thread)?.title ?? '' });
      sendJson(res, 200, { works, total: page.total ?? works.length, complete: true });
      return;
    }

    let works: WorkSummary[] = [];
    let nextCursor = initialCursor;
    let incompleteSources = false;
    const seen = new Set<string>();
    // Skip empty pages. Bound each request and let the client automatically follow the cursor.
    for (let i = 0; i < MAX_SEARCH_PAGES; ++i) {
      if (nextCursor) seen.add(nextCursor);
      let page: UpstreamWorksPage;
      try {
        page = await s.upstream.json<UpstreamWorksPage>('GET', '/api/artifacts' + hostQueryForFilter(filter, nextCursor),
          undefined, catalogueHeaders);
      } catch (error) { throw upstreamFailure(error); }
      nextCursor = page.nextCursor;
      incompleteSources ||= page.incompleteSources === true;
      if (!Array.isArray(page.artifacts) ||
          (page.complete === false && !nextCursor) || (page.complete && nextCursor) ||
          (nextCursor !== undefined && (typeof nextCursor !== 'string' || !nextCursor || seen.has(nextCursor)))) {
        throw new HttpError(502, 'upstream_error', 'Could not read works');
      }
      works = await projectWorkArtifacts(s, page.artifacts);
      if (needle) works = works.filter((work) => matchesWorkQuery(work, needle));
      if (!nextCursor || works.length) break;
    }
    for (const work of works) {
      rememberWork(work.contentRef, {
        ...(work.threadId ? { threadId: work.threadId } : {}),
        kind: work.kind,
        currentOwnerRevision: work.currentOwnerRevision,
      });
    }
    sendJson(res, 200, {
      works,
      ...(nextCursor ? { nextCursor } : {}),
      complete: !nextCursor,
      ...(incompleteSources ? { incompleteSources: true } : {}),
    });
  }

  /** `GET /v1/works/:contentRef?revision=&threadId=&kind=` */
  async function workDetail(rawRef: string, url: URL, res: ServerResponse): Promise<void> {
    if (ENTRY_REF.test(rawRef)) {
      const threadId = url.searchParams.get('threadId') ?? '';
      const entry = await readCatalogueEntry(s, rawRef, threadId, parseRevision(url.searchParams.get('revision'), false) ?? 1);
      const [summary] = await projectWorkArtifacts(s, [entry.item], { id: threadId, title: s.store.threads.get(threadId)?.title ?? '' });
      if (!summary) throw new HttpError(404, 'work_not_found', 'No such work');
      sendJson(res, 200, { work: { ...summary, mime: summary.mime ?? '', revisions: [1],
        contentUrl: workContentUrl(rawRef, 1, { threadId, kind: entry.kind }) } });
      return;
    }
    const contentRef = parseContentRef(rawRef);
    const requestedRev = parseRevision(url.searchParams.get('revision'), false);
    const queryThreadId = url.searchParams.get('threadId')?.trim() || undefined;
    const queryKind = parseKindParam(url.searchParams.get('kind')?.trim());
    const cached = knownWorks.get(contentRef);
    const knownThreadId = queryThreadId ?? cached?.threadId;
    const knownKind = queryKind ?? cached?.kind;

    // HTML works live on `/api/works/command` (`read`), never on `/api/content-publications/*`.
    if (knownKind === 'html') {
      const threadId = knownThreadId ?? (await locateWorkHintViaArtifacts(contentRef, 'widget'))?.threadId;
      if (!threadId) {
        throw new HttpError(400, 'bad_request', 'threadId is required to read an HTML work');
      }
      const { detail } = await readHtmlWorkViaCommand(contentRef, threadId, requestedRev);
      sendJson(res, 200, { work: detail });
      return;
    }

    let described: UpstreamPublicationDescribe;
    try {
      described = await s.upstream.json<UpstreamPublicationDescribe>(
        'GET',
        `/api/content-publications/${encodeURIComponent(contentRef)}${query({ ownerRevision: requestedRev })}`,
      );
    } catch (error) {
      if (error instanceof UpstreamError && isInvalidMediaError(error.status, error.body)) {
        const threadId = knownThreadId ?? (await locateWorkHintViaArtifacts(contentRef, 'widget'))?.threadId;
        if (threadId) {
          const { detail } = await readHtmlWorkViaCommand(contentRef, threadId, requestedRev);
          sendJson(res, 200, { work: detail });
          return;
        }
      }
      if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
        throw new HttpError(404, 'work_not_found', 'No such work');
      }
      throw upstreamFailure(error);
    }

    const ownerRevision = described.asset?.ownerRevision ?? requestedRev ?? 1;
    const currentOwnerRevision = Math.max(ownerRevision, described.currentOwnerRevision ?? ownerRevision);
    const mime = described.asset?.mediaType ?? 'application/octet-stream';
    const kind: WorkMediaKind = workMediaKindOf(mime);
    const threadId = described.origin?.threadId ?? knownThreadId ?? null;
    const threadTitle =
      described.origin?.threadTitle ??
      (threadId ? s.store.threads.get(threadId)?.title ?? null : null);
    const title =
      described.origin?.title ??
      described.origin?.label ??
      described.asset?.sourcePublication?.title ??
      described.asset?.sourcePublication?.label ??
      '作品';
    const catId = described.origin?.committerCatId ?? described.origin?.creatorCatId ?? described.origin?.catId ?? null;
    const coverSrc =
      kind === 'image'
        ? mediaSrc(`/api/content-publications/${encodeURIComponent(contentRef)}/media/${ownerRevision}`)
        : kind === 'video'
          ? await resolveVideoCoverSrc(s, contentRef, ownerRevision)
          : undefined;
    const revisions = Array.from({ length: currentOwnerRevision }, (_, i) => i + 1);
    const updatedAt =
      described.origin?.updatedAt ??
      described.origin?.createdAt ??
      described.asset?.sourcePublication?.createdAt ??
      null;

    rememberWork(contentRef, { ...(threadId ? { threadId } : {}), kind, currentOwnerRevision });

    const detail: WorkDetail = {
      contentRef,
      title,
      kind,
      mime,
      ownerRevision,
      currentOwnerRevision,
      revisions,
      threadId,
      threadTitle,
      cat: catRefOf(s.store, catId),
      ...(coverSrc ? { coverSrc } : {}),
      contentUrl: workContentUrl(contentRef, ownerRevision, { threadId, kind }),
      updatedAt,
    };
    sendJson(res, 200, { work: detail });
  }

  async function serveHtmlWorkBody(contentRef: string, revision: number, threadId: string, res: ServerResponse): Promise<void> {
    const fixed = await readHtmlBody(s, contentRef, revision, threadId);
    const bytes = Buffer.from(fixed.html, 'utf8');
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': String(bytes.byteLength),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(bytes);
  }

  /**
   * `GET /v1/works/:contentRef/content?revision=&threadId=&kind=`:
   * - HTML works read fixed-revision source via `POST /api/works/command` (`read-body`), matching desktop.
   * - Image/video works stream bytes directly from `/api/content-publications/.../media/...` with `Range` / `206`.
   */
  async function workContent(rawRef: string, url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const contentRef = ENTRY_REF.test(rawRef) ? rawRef : parseContentRef(rawRef);
    const revision = parseRevision(url.searchParams.get('revision'), true);
    const queryThreadId = url.searchParams.get('threadId')?.trim() || undefined;
    const queryKind = parseKindParam(url.searchParams.get('kind')?.trim());
    const cached = knownWorks.get(contentRef);
    const knownThreadId = queryThreadId ?? cached?.threadId;
    const knownKind = queryKind ?? cached?.kind;

    const entry = ENTRY_REF.test(contentRef) ? await readCatalogueEntry(s, contentRef, knownThreadId ?? '', revision) : undefined;
    if (entry && (entry.kind === 'document' || entry.kind === 'html')) {
      const content = await readCatalogueText(s, entry.url);
      res.writeHead(200, {
        'content-type': entry.kind === 'html' ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(content);
      return;
    }
    if (!entry && knownKind === 'html') {
      const threadId = knownThreadId ?? (await locateWorkHintViaArtifacts(contentRef, 'widget'))?.threadId;
      if (!threadId) {
        throw new HttpError(400, 'bad_request', 'threadId is required to read HTML work content');
      }
      await serveHtmlWorkBody(contentRef, revision, threadId, res);
      return;
    }

    const rawRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : undefined;
    if (rawRange && !ALLOWED_RANGE.test(rawRange)) {
      throw new HttpError(400, 'bad_request', 'Invalid Range header');
    }

    const abort = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abort.abort();
    };
    res.on('close', onClose);

    const upstreamPath = entry?.url ?? `/api/content-publications/${encodeURIComponent(contentRef)}/media/${revision}`;
    let opened;
    try {
      opened = await s.upstream.openStream(upstreamPath, {
        headers: {
          accept: '*/*',
          ...(rawRange ? { range: rawRange } : {}),
        },
        signal: abort.signal,
      });
    } catch (error) {
      res.off('close', onClose);
      throw upstreamFailure(error, false);
    }

    const { status, headers, stream, close } = opened;
    if (!entry && (status === 400 || status === 415)) {
      close();
      res.off('close', onClose);
      const threadId = knownThreadId ?? (await locateWorkHintViaArtifacts(contentRef, 'widget'))?.threadId;
      if (threadId) {
        rememberWork(contentRef, { threadId, kind: 'html' });
        await serveHtmlWorkBody(contentRef, revision, threadId, res);
        return;
      }
      throw new HttpError(502, 'upstream_error', `Cat Café answered ${status}`);
    }
    if (GONE_STATUS.has(status)) {
      close();
      res.off('close', onClose);
      throw new HttpError(404, 'work_not_found', 'No such work version');
    }
    if (status === 416) {
      close();
      res.off('close', onClose);
      res.writeHead(416, {
        ...(headers['content-range'] ? { 'content-range': String(headers['content-range']) } : {}),
        'cache-control': 'private, no-store',
      });
      res.end();
      return;
    }
    if (status !== 200 && status !== 206) {
      close();
      res.off('close', onClose);
      throw new HttpError(502, 'upstream_error', `Cat Café answered ${status}`);
    }

    const contentType = isAllowedWorkMime(typeof headers['content-type'] === 'string' ? headers['content-type'] : undefined);
    if (!contentType) {
      close();
      res.off('close', onClose);
      throw new HttpError(415, 'unsupported_media_type', 'Unsupported work content type');
    }

    const outHeaders: Record<string, string> = {
      'content-type': contentType,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'accept-ranges': typeof headers['accept-ranges'] === 'string' ? headers['accept-ranges'] : 'bytes',
    };
    if (typeof headers['content-length'] === 'string') outHeaders['content-length'] = headers['content-length'];
    if (status === 206 && typeof headers['content-range'] === 'string') outHeaders['content-range'] = headers['content-range'];

    res.writeHead(status, outHeaders);
    await new Promise<void>((resolve) => {
      const done = () => {
        res.off('close', onClose);
        resolve();
      };
      stream.on('error', () => {
        if (!res.writableEnded) res.destroy();
        done();
      });
      res.on('close', () => {
        close();
        done();
      });
      res.on('finish', done);
      stream.pipe(res);
    });
  }

  async function resolveWorkOrigin(contentRef: string, revision: number): Promise<{ threadId: string | null; kind: WorkMediaKind }> {
    const cached = knownWorks.get(contentRef);
    if (cached?.threadId && cached.kind) {
      return { threadId: cached.threadId, kind: cached.kind };
    }
    try {
      const described = await s.upstream.json<UpstreamPublicationDescribe>(
        'GET',
        `/api/content-publications/${encodeURIComponent(contentRef)}${query({ ownerRevision: revision })}`,
      );
      const result = {
        threadId: described.origin?.threadId ?? cached?.threadId ?? null,
        kind: workMediaKindOf(described.asset?.mediaType),
      };
      rememberWork(contentRef, { ...(result.threadId ? { threadId: result.threadId } : {}), kind: result.kind });
      return result;
    } catch (error) {
      if (error instanceof UpstreamError && isInvalidMediaError(error.status, error.body)) {
        const hint = await locateWorkHintViaArtifacts(contentRef, 'widget');
        if (hint?.threadId) {
          return { threadId: hint.threadId, kind: hint.kind ?? 'html' };
        }
      }
      throw error;
    }
  }

  const annotations = createWorkAnnotationRoutes(s, {
    requireNotRevoked: deps.requireNotRevoked,
    parseContentRef,
    parseRevision,
    parseKindParam,
    rememberWork,
    resolveWorkOrigin,
  });

  return { listWorks, workDetail, workContent, ...annotations };
}

export async function readHtmlBody(s: RouteServices, contentRef: string, revision: number, threadId: string) {
  let fixed: UpstreamWorkCommandReadBody;
  try {
    fixed = await s.upstream.json<UpstreamWorkCommandReadBody>('POST', '/api/works/command', {
      threadId,
      command: { action: 'read-body', reference: { contentRef, ownerRevision: revision } },
    });
  } catch (error) {
    if (error instanceof UpstreamError && GONE_STATUS.has(error.status)) {
      throw new HttpError(404, 'work_not_found', 'No such work version');
    }
    throw upstreamFailure(error);
  }
  if (
    fixed.reference?.contentRef !== contentRef ||
    fixed.reference?.ownerRevision !== revision ||
    typeof fixed.html !== 'string' ||
    (fixed.mediaType && fixed.mediaType !== 'text/html')
  ) {
    throw new HttpError(502, 'upstream_error', 'Cat Café returned invalid HTML work content');
  }
  return { html: fixed.html };
}
