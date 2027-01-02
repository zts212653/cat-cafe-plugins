import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DeviceRecord } from '../pairing/devices.js';
import { UpstreamError } from '../upstream/http.js';
import { readMessagesById } from '../upstream/reads.js';
import { HttpError, readJson, safeId, sendJson, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

/** Matches host `chatReferenceBatchSchema`: at most 64 references, each up to 2048 chars. */
const MAX_REFERENCES = 64;
const MAX_REFERENCE_LENGTH = 2048;
/** Preview text cap in UTF-8 bytes, always cut on a line boundary. */
const MAX_PREVIEW_BYTES = 24 * 1024;
const WINDOW_BEFORE_LINE = 20;
const WINDOW_AFTER_LINE = 80;
const DEFAULT_PREVIEW_LINES = 120;

/** Pure 7-40 hex string (commit SHA — not resolved on phone in this step). */
const COMMIT_HEX = /^[0-9a-f]{7,40}$/i;
/** Trailing `:line` or `:line:col` suffix stripped before checking verbatim presence in message.content. */
const TRAILING_LINE_COL = /:[1-9]\d*(?::[1-9]\d*)?$/;

export interface ReferenceRouteGuards {
  readonly requireConversation: (threadId: string) => Promise<void>;
  readonly requireNotRevoked: (device: DeviceRecord) => void;
}

interface HostChatFileTarget {
  readonly kind: 'file';
  readonly entryType?: unknown;
  readonly worktreeId?: unknown;
  readonly path?: unknown;
  readonly line?: unknown;
  readonly mime?: unknown;
  readonly size?: unknown;
  readonly modifiedAt?: unknown;
}

type HostChatTarget = HostChatFileTarget | { readonly kind: 'missing' } | { readonly kind?: unknown } | null;

interface HostChatReferencesResponse {
  readonly groups?: ReadonlyArray<{
    readonly threadId?: unknown;
    readonly results?: ReadonlyArray<{ readonly reference?: unknown; readonly target?: HostChatTarget }>;
  }>;
}

interface HostWorkspaceFileResponse {
  readonly content?: unknown;
  readonly mime?: unknown;
  readonly size?: unknown;
  readonly truncated?: unknown;
  readonly binary?: unknown;
}

export interface MobileFileReferenceTarget {
  readonly kind: 'file' | 'directory';
  readonly name: string;
  readonly directory: string;
  readonly line: number | null;
  readonly mime: string;
  readonly size: number;
  readonly modifiedAt: string;
}

export type MobileReferenceTarget = MobileFileReferenceTarget | { readonly kind: 'missing' } | null;

export interface MobileFilePreview {
  readonly startLine: number;
  readonly lines: readonly string[];
  readonly truncated: boolean;
}

/**
 * Ported from host `packages/shared/src/chat-references.ts` (`isChatPathCandidate`).
 * Rejects URLs, anchors, newlines/NULs, and prose that cannot be a workspace path candidate.
 */
export function isChatPathCandidate(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= MAX_REFERENCE_LENGTH &&
    !/[\n\r\0]/.test(value) &&
    !/^[a-z][a-z0-9+.-]*:\/\//i.test(value) &&
    !value.startsWith('//') &&
    !value.startsWith('#') &&
    (/^[\p{L}\p{N}_@-]+$/u.test(value) ||
      /^(?:\/|~\/|\.\.?\/)/.test(value) ||
      /^(?:[^\s<>*?"|:]+\/)+[^<>*?"|]*$/.test(value) ||
      /^[^\s<>*?"|/]+\.[a-z0-9]{1,12}(?::[1-9]\d*(?::[1-9]\d*)?)?$/i.test(value))
  );
}

function safeEncodeURI(value: string): string | null {
  try {
    return encodeURI(value);
  } catch {
    return null;
  }
}

/**
 * A phone request may only query paths actually named in the message itself: must pass `isChatPathCandidate`,
 * must not be a pure 7-40 hex commit SHA, and after stripping any trailing `:line` / `:line:col`, the bare path
 * (or its `encodeURI` form, for Markdown links like `[label](docs/My%20Guide.md#L3)` queried as `docs/My Guide.md:3`)
 * must appear verbatim in `message.content`.
 */
export function isAllowedMessageReference(reference: string, messageContent: string): boolean {
  if (!isChatPathCandidate(reference) || COMMIT_HEX.test(reference)) return false;
  const bare = reference.replace(TRAILING_LINE_COL, '');
  if (!bare || COMMIT_HEX.test(bare)) return false;
  if (messageContent.includes(bare)) return true;
  const encoded = safeEncodeURI(bare);
  return encoded !== null && messageContent.includes(encoded);
}

/** Split a host repo-relative path into its final name and repo-relative directory (with trailing `/`, or `""` at root). */
export function splitRepoRelativePath(rawPath: string): { name: string; directory: string } {
  const clean = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const slash = clean.lastIndexOf('/');
  if (slash < 0) return { name: clean, directory: '' };
  return { name: clean.slice(slash + 1), directory: clean.slice(0, slash + 1) };
}

function positiveLineOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** Map a single host target for Route 1, stripping `absolutePath`, `worktreeId`, and any host filesystem metadata. */
function mapReferenceTarget(target: HostChatTarget): MobileReferenceTarget {
  if (!target || typeof target !== 'object') return null;
  if (target.kind === 'missing') return { kind: 'missing' };
  if (target.kind !== 'file') return null;
  const file = target as HostChatFileTarget;
  if (typeof file.path !== 'string' || !file.path) return null;
  if (file.entryType !== 'file' && file.entryType !== 'directory') return null;
  const { name, directory } = splitRepoRelativePath(file.path);
  return {
    kind: file.entryType,
    name,
    directory,
    line: positiveLineOf(file.line),
    mime: typeof file.mime === 'string' ? file.mime : '',
    size: typeof file.size === 'number' && Number.isFinite(file.size) && file.size >= 0 ? file.size : 0,
    modifiedAt: typeof file.modifiedAt === 'string' ? file.modifiedAt : '',
  };
}

/**
 * Slice a UTF-8 text file into a line window bounded by `MAX_PREVIEW_BYTES` on line boundaries:
 * - with `line`: `max(1, line - 20)` through `line + 80` (1-based inclusive)
 * - without `line`: first 120 lines
 * `lineCount` is the total lines in the file, or `null` when the host itself truncated the read.
 */
export function buildTextPreview(
  content: string,
  line: number | null,
  hostTruncated: boolean,
): { lineCount: number | null; preview: MobileFilePreview } {
  const normalized = content.replace(/\r\n/g, '\n');
  const allLines =
    normalized.length === 0 ? [] : (normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized).split('\n');
  const total = allLines.length;
  const lineCount = hostTruncated ? null : total;
  if (total === 0) {
    return { lineCount, preview: { startLine: 1, lines: [], truncated: hostTruncated } };
  }
  const startLine = line !== null ? Math.max(1, line - WINDOW_BEFORE_LINE) : 1;
  const endLine = line !== null ? line + WINDOW_AFTER_LINE : DEFAULT_PREVIEW_LINES;
  const candidate = allLines.slice(startLine - 1, endLine);
  const lines: string[] = [];
  let bytes = 0;
  let cutByBytes = false;
  for (const entry of candidate) {
    const sep = lines.length > 0 ? 1 : 0;
    const lineBytes = Buffer.byteLength(entry, 'utf8');
    if (bytes + sep + lineBytes > MAX_PREVIEW_BYTES) {
      cutByBytes = true;
      break;
    }
    bytes += sep + lineBytes;
    lines.push(entry);
  }
  const truncated = hostTruncated || cutByBytes || startLine > 1 || startLine - 1 + lines.length < total;
  return { lineCount, preview: { startLine, lines, truncated } };
}

/**
 * Task 640 ⑨: resolve and preview workspace file references mentioned in a conversation message.
 * Security boundary (mirrors `catalogue-works.ts`): the phone never supplies arbitrary workspace coordinates,
 * and the gateway never returns `absolutePath`, `worktreeId`, or `sha256`.
 */
export function createReferenceRoutes(s: RouteServices, guards: ReferenceRouteGuards) {
  async function loadMessageContent(threadId: string, rawMessageId: string): Promise<string> {
    const messageId = safeId(rawMessageId, 'message id', 200);
    await guards.requireConversation(threadId);
    let found;
    try {
      found = (await readMessagesById(s.upstream, threadId, [messageId])).find((m) => m.id === messageId);
    } catch (error) {
      throw upstreamFailure(error);
    }
    if (!found) throw new HttpError(404, 'message_not_found', 'No such message in this conversation');
    return typeof found.content === 'string' ? found.content : '';
  }

  async function queryHostReferences(threadId: string, references: readonly string[]): Promise<Map<string, HostChatTarget>> {
    let answer: HostChatReferencesResponse;
    try {
      answer = await s.upstream.json<HostChatReferencesResponse>('POST', '/api/workspace/chat-references', {
        groups: [{ threadId, references: [...references] }],
      });
    } catch (error) {
      if (error instanceof UpstreamError) {
        if (error.status === 503) throw new HttpError(503, 'workspace_unavailable', 'Workspace is temporarily unavailable');
        throw new HttpError(502, 'upstream_error', `Cat Café answered ${error.status}`);
      }
      throw new HttpError(503, 'workspace_unavailable', 'Cat Café is not reachable on this Mac right now');
    }
    const groups = Array.isArray(answer?.groups) ? answer.groups : [];
    const group = groups.find((g) => g?.threadId === threadId) ?? groups[0];
    const byRef = new Map<string, HostChatTarget>();
    if (Array.isArray(group?.results)) {
      for (const row of group.results) {
        if (typeof row?.reference === 'string') byRef.set(row.reference, row.target ?? null);
      }
    }
    return byRef;
  }

  /** `POST /v1/conversations/:id/messages/:messageId/references` `{"references": [...]}` */
  async function resolve(
    threadId: string,
    rawMessageId: string,
    device: DeviceRecord,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const messageId = safeId(rawMessageId, 'message id', 200);
    const body = await readJson(req);
    const rawRefs = body.references;
    if (
      !Array.isArray(rawRefs) ||
      rawRefs.length < 1 ||
      rawRefs.length > MAX_REFERENCES ||
      !rawRefs.every((item): item is string => typeof item === 'string' && item.length >= 1 && item.length <= MAX_REFERENCE_LENGTH)
    ) {
      throw new HttpError(400, 'bad_request', `references must be 1 to ${MAX_REFERENCES} strings of 1 to ${MAX_REFERENCE_LENGTH} characters`);
    }
    guards.requireNotRevoked(device);
    const content = await loadMessageContent(threadId, messageId);
    const allowed: string[] = [];
    const allowedSet = new Set<string>();
    for (const ref of rawRefs) {
      if (isAllowedMessageReference(ref, content) && !allowedSet.has(ref)) {
        allowedSet.add(ref);
        allowed.push(ref);
      }
    }
    const resolved = allowed.length > 0 ? await queryHostReferences(threadId, allowed) : new Map<string, HostChatTarget>();
    const results = rawRefs.map((reference) => ({
      reference,
      target: allowedSet.has(reference) ? mapReferenceTarget(resolved.get(reference) ?? null) : null,
    }));
    sendJson(res, 200, { results });
  }

  /** `GET /v1/conversations/:id/messages/:messageId/references/preview?reference=...` */
  async function preview(
    threadId: string,
    rawMessageId: string,
    url: URL,
    device: DeviceRecord,
    res: ServerResponse,
  ): Promise<void> {
    const messageId = safeId(rawMessageId, 'message id', 200);
    for (const key of url.searchParams.keys()) {
      if (key !== 'reference') throw new HttpError(400, 'bad_request', `Unsupported query parameter: ${key}`);
    }
    const refs = url.searchParams.getAll('reference');
    const reference = refs.length === 1 ? refs[0]! : '';
    if (!reference || reference.length > MAX_REFERENCE_LENGTH) {
      throw new HttpError(400, 'bad_request', `reference query parameter must be 1 to ${MAX_REFERENCE_LENGTH} characters`);
    }
    guards.requireNotRevoked(device);
    const content = await loadMessageContent(threadId, messageId);
    if (!isAllowedMessageReference(reference, content)) {
      throw new HttpError(404, 'reference_not_found', 'Reference is not in this message');
    }
    const resolved = await queryHostReferences(threadId, [reference]);
    const target = resolved.get(reference) ?? null;
    if (!target || typeof target !== 'object') {
      throw new HttpError(404, 'reference_not_found', 'Reference could not be resolved');
    }
    if (target.kind === 'missing') {
      return sendJson(res, 200, { kind: 'missing' });
    }
    if (target.kind !== 'file') {
      throw new HttpError(404, 'reference_not_found', 'Reference is not a workspace file');
    }
    const fileTarget = target as HostChatFileTarget;
    if (typeof fileTarget.path !== 'string' || !fileTarget.path) {
      throw new HttpError(404, 'reference_not_found', 'Reference could not be resolved');
    }
    const { name, directory } = splitRepoRelativePath(fileTarget.path);
    if (fileTarget.entryType === 'directory') {
      return sendJson(res, 200, { kind: 'directory', name, directory });
    }
    if (fileTarget.entryType !== 'file' || typeof fileTarget.worktreeId !== 'string' || !fileTarget.worktreeId) {
      throw new HttpError(404, 'reference_not_found', 'Reference could not be resolved');
    }

    let file: HostWorkspaceFileResponse;
    try {
      const qs = new URLSearchParams({ worktreeId: fileTarget.worktreeId, path: fileTarget.path });
      file = await s.upstream.json<HostWorkspaceFileResponse>('GET', `/api/workspace/file?${qs.toString()}`);
    } catch (error) {
      if (error instanceof UpstreamError) {
        if (error.status === 404) return sendJson(res, 200, { kind: 'missing' });
        if (error.status === 403) throw new HttpError(403, 'file_access_denied', 'File access denied');
        if (error.status === 503) throw new HttpError(503, 'workspace_unavailable', 'Workspace is temporarily unavailable');
        throw new HttpError(502, 'upstream_error', `Cat Café answered ${error.status}`);
      }
      throw new HttpError(503, 'workspace_unavailable', 'Cat Café is not reachable on this Mac right now');
    }

    const line = positiveLineOf(fileTarget.line);
    const mime =
      typeof file.mime === 'string' && file.mime
        ? file.mime
        : typeof fileTarget.mime === 'string'
          ? fileTarget.mime
          : '';
    const size =
      typeof file.size === 'number' && Number.isFinite(file.size) && file.size >= 0
        ? file.size
        : typeof fileTarget.size === 'number' && Number.isFinite(fileTarget.size) && fileTarget.size >= 0
          ? fileTarget.size
          : 0;
    const modifiedAt = typeof fileTarget.modifiedAt === 'string' ? fileTarget.modifiedAt : '';

    if (file.binary === true || typeof file.content !== 'string') {
      return sendJson(res, 200, {
        kind: 'file',
        name,
        directory,
        line,
        mime,
        size,
        modifiedAt,
        lineCount: null,
        preview: null,
        reason: 'binary',
      });
    }

    const { lineCount, preview: textPreview } = buildTextPreview(file.content, line, file.truncated === true);
    sendJson(res, 200, {
      kind: 'file',
      name,
      directory,
      line,
      mime,
      size,
      modifiedAt,
      lineCount,
      preview: textPreview,
    });
  }

  return { resolve, preview };
}
