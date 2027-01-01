import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { classifyMessage } from '../model/messages.js';
import { reactionsOf } from '../model/reactions.js';
import { UpstreamTooLarge, type RawResponse } from '../upstream/http.js';
import { readMessagesById } from '../upstream/reads.js';
import { HttpError, readJson, safeId, sendJson, sendUpstreamRaw, str, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

/** The host's sticker ids (`cafe-expressions` catalogue: `xianxian-applied`, `opus56-orange`). */
const STICKER_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** The catalogue's largest picture is about 2 MB. */
const MAX_STICKER_BYTES = 4 * 1024 * 1024;
const GONE = new Set([403, 404, 410]);

const imageType = (headers: IncomingHttpHeaders): boolean =>
  String(headers['content-type'] ?? '').toLowerCase().startsWith('image/');

/**
 * F124: stickers and emojis stuck on a cat's message, as the desktop's strip under a reply. The host decides which
 * keys exist, who may stick them and on what; the phone's request goes to the same route the desktop's does, so a
 * sticker never wakes the cat (the host tells it at its next turn).
 *
 * - `POST /v1/conversations/:id/messages/:messageId/reactions` `{key, active}`: the host's
 *   `POST /api/messages/:messageId/reactions/toggle`. `active` is always sent, so a request sent again after a lost
 *   answer sticks (or peels) once instead of undoing itself. Answers `{active, reactions}`.
 * - `GET` on the same path: the message's stickers as the host has them now, read by id. The phone asks when answers
 *   and events crossed and it cannot tell which is newer.
 * - `GET /v1/stickers/<id>`: a catalogue sticker's picture (`GET /api/message-stickers/<id>`), for one stuck from the
 *   desktop, cached no longer than the host allows.
 */
export function createReactionRoutes(s: RouteServices, requireConversation: (threadId: string) => Promise<unknown>) {
  async function toggle(threadId: string, rawMessageId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const messageId = safeId(rawMessageId, 'message id', 200);
    const body = await readJson(req, 4 * 1024);
    const key = str(body.key, 100)?.trim();
    if (!key || /[\r\n\0]/.test(key)) throw new HttpError(400, 'bad_request', 'key must be a sticker or emoji key of at most 100 characters');
    if (typeof body.active !== 'boolean') throw new HttpError(400, 'bad_request', 'active must be true (stick) or false (peel)');
    await requireConversation(threadId);
    let upstreamRes: RawResponse;
    try {
      upstreamRes = await s.upstream.forward('POST', `/api/messages/${encodeURIComponent(messageId)}/reactions/toggle`, {
        body: { key, active: body.active },
        headers: { origin: new URL(s.webBase).origin },
      });
    } catch {
      throw new HttpError(503, 'upstream_unavailable', 'Cat Café is not reachable on this Mac right now');
    }
    if (upstreamRes.status !== 200) return sendUpstreamRaw(res, upstreamRes);
    let answer: Record<string, unknown>;
    try {
      answer = JSON.parse(upstreamRes.body.toString('utf8')) as Record<string, unknown>;
    } catch {
      throw new HttpError(502, 'upstream_error', 'Cat Café answered something unreadable');
    }
    sendJson(res, 200, { active: answer.active === true, reactions: reactionsOf(answer.reactions) });
  }

  async function read(threadId: string, rawMessageId: string, res: ServerResponse): Promise<void> {
    const messageId = safeId(rawMessageId, 'message id', 200);
    await requireConversation(threadId);
    let found;
    try {
      found = (await readMessagesById(s.upstream, threadId, [messageId])).find((m) => m.id === messageId);
    } catch (error) {
      throw upstreamFailure(error);
    }
    if (!found) throw new HttpError(404, 'message_not_found', 'No such message in this conversation');
    sendJson(res, 200, { reactions: classifyMessage(found) === 'cat' ? reactionsOf(found.reactions) : [] });
  }

  async function sticker(id: string, res: ServerResponse): Promise<void> {
    if (!STICKER_ID.test(id)) throw new HttpError(404, 'sticker_not_found', 'No such sticker');
    let got: RawResponse;
    try {
      got = await s.upstream.fetchFile(`/api/message-stickers/${id}`, {
        accept: 'image/*',
        maxBytes: MAX_STICKER_BYTES,
        wantBody: (status, headers) => status === 200 && imageType(headers),
      });
    } catch (error) {
      if (error instanceof UpstreamTooLarge) throw new HttpError(502, 'sticker_too_large', 'The picture is larger than 4 MB');
      throw upstreamFailure(error, false);
    }
    if (GONE.has(got.status)) throw new HttpError(404, 'sticker_not_found', 'No such sticker');
    if (got.status !== 200 || !imageType(got.headers)) throw new HttpError(502, 'upstream_error', `Cat Café answered ${got.status}`);
    // Never looser than the host's (as media.ts): its art is `no-store`, so the phone keeps it only while it runs.
    const cache = /\bno-store\b/i.test(String(got.headers['cache-control'] ?? '')) ? 'private, no-store' : 'private, no-cache';
    res.writeHead(200, { 'content-type': String(got.headers['content-type']), 'content-length': got.body.length, 'cache-control': cache });
    res.end(got.body);
  }

  return { toggle, read, sticker };
}
