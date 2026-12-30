import type { IncomingHttpHeaders, ServerResponse } from 'node:http';
import { UpstreamTooLarge, type RawResponse } from '../upstream/http.js';
import { HttpError, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

/** An emote's id as the host names it (cat-cafe `HOME_EMOTES`, `facepalm`, `iced-coffee`): its picture is `<id>.webp`. */
const EMOTE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The host's pictures are about 10 KB; this only stops something else from being passed along. */
const MAX_BYTES = 1024 * 1024;
const GONE = new Set([403, 404, 410]);

const imageType = (headers: IncomingHttpHeaders): boolean =>
  String(headers['content-type'] ?? '').toLowerCase().startsWith('image/');

/**
 * F124: the household cat emotes (`[捂脸]` drawn as a small cat), from the same pictures the desktop shows. Which code
 * is which picture the phone knows from its bundled table; the pictures stay on the Mac's web, one copy.
 *
 * - `GET /v1/emotes/<id>`: the picture the web serves at `/emotes/home-cats/<id>.webp`. A host without it (older than
 *   emotes, or an id it does not have) is `emote_not_found`, and the phone keeps the code as words.
 */
export function createEmoteRoutes(s: RouteServices) {
  async function image(id: string, res: ServerResponse): Promise<void> {
    if (!EMOTE_ID.test(id)) throw new HttpError(404, 'emote_not_found', 'No such emote');
    let got: RawResponse;
    try {
      got = await s.upstream.raw('GET', `/emotes/home-cats/${id}.webp`, {
        base: s.webBase,
        headers: { accept: 'image/*' },
        maxBytes: MAX_BYTES,
        wantBody: (status, headers) => status === 200 && imageType(headers),
      });
    } catch (error) {
      if (error instanceof UpstreamTooLarge) throw new HttpError(502, 'emote_too_large', 'The picture is larger than 1 MB');
      throw upstreamFailure(error, false);
    }
    if (GONE.has(got.status)) throw new HttpError(404, 'emote_not_found', 'No such emote');
    if (got.status !== 200) throw new HttpError(502, 'upstream_error', `Cat Café answered ${got.status}`);
    // The web answers its own page, not a 404, for a path it has no file for.
    if (!imageType(got.headers)) throw new HttpError(404, 'emote_not_found', 'No such emote');
    res.writeHead(200, {
      'content-type': String(got.headers['content-type']),
      'content-length': got.body.length,
      'cache-control': 'private, max-age=86400',
    });
    res.end(got.body);
  }

  return { image };
}
