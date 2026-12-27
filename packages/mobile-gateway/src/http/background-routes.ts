import type { IncomingHttpHeaders, ServerResponse } from 'node:http';
import { UpstreamTooLarge, type RawResponse } from '../upstream/http.js';
import { HttpError, sendJson, upstreamFailure } from './io.js';
import type { RouteServices } from './routes.js';

/** A background the host keeps (cat-cafe `backgroundImageUrlSchema`): an upload, or one of the web's own pictures. */
const BACKGROUND_URL = /^\/(?:uploads|backgrounds)\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:png|jpg|jpeg|webp)$/i;
const MAX_BYTES = 25 * 1024 * 1024;
const GONE = new Set([403, 404, 410]);
/** How long the gateway trusts what it found out about the web's pictures and the small copies it made. */
const KEEP_MS = 10 * 60_000;

export interface BackgroundChoice {
  /** Its name in the host's shell copy, `backgroundCopy.<key>`: the phone says what the desktop says. */
  readonly key: string;
  /** What the host stores when this picture is chosen. */
  readonly url: string;
  /** The same picture drawn upright for a phone, when there is one; the others are cut to the phone's shape. */
  readonly phone?: string;
}

/**
 * The desktop's own pictures, in its order (cat-cafe `BACKGROUND_ART`). Only those the web serves now are offered,
 * so a picture this list names before the Mac's Cat Café has it stays out of sight until it does.
 */
export const BACKGROUND_CHOICES: readonly BackgroundChoice[] = [
  { key: 'familyHome', url: '/backgrounds/family-home-lights.webp', phone: '/backgrounds/phone/family-home-lights.webp' },
  { key: 'cafe', url: '/backgrounds/cafe-night.jpg' },
  { key: 'study', url: '/backgrounds/main-planet-study.jpg' },
  { key: 'sunset', url: '/backgrounds/sunset-clouds.jpg' },
  { key: 'familyWindow', url: '/backgrounds/family-window-companions.webp' },
  { key: 'familyCloud', url: '/backgrounds/family-cloud-day-off.webp' },
  { key: 'familyNap', url: '/backgrounds/family-nap-circle.webp' },
];

type DesktopBackground = { kind: 'none' } | { kind: 'image'; url: string; name: string };

const imageType = (headers: IncomingHttpHeaders): boolean =>
  String(headers['content-type'] ?? '').toLowerCase().startsWith('image/');

/** The desktop's default background as the host stores it (`chatBackgrounds.global`); a conversation's own is not the phone's. */
export function desktopBackground(body: unknown): DesktopBackground {
  const global = (body as { global?: unknown } | null)?.global as Record<string, unknown> | undefined;
  if (global?.kind !== 'image' || typeof global.url !== 'string' || !BACKGROUND_URL.test(global.url)) return { kind: 'none' };
  const name = typeof global.name === 'string' && global.name.trim() ? global.name.trim().slice(0, 160) : global.url.split('/').pop()!;
  return { kind: 'image', url: global.url, name };
}

/**
 * F124: the background the phone puts behind its pages, from the same pictures as the desktop's. What the phone
 * shows, and how strongly, it keeps itself: the desktop's strength is measured against the desktop's text.
 *
 * - `GET /v1/background`: `{desktop, choices}`, the desktop's default background (`{kind: "none"}` on a host older
 *   than backgrounds) and the pictures the phone can pick (`{key, url}`).
 * - `GET /v1/background/image?u=<url>[&thumb=1]`: one of those pictures, or an upload the desktop uses; its upright
 *   drawing when there is one, and `thumb=1` a small PNG for the picker. The host's refusal or 404 is
 *   `background_not_found`.
 */
export function createBackgroundRoutes(s: RouteServices) {
  let offered: { at: number; choices: Promise<BackgroundChoice[]> } | null = null;
  const thumbs = new Map<string, { at: number; image: Promise<Buffer> }>();

  async function fromWeb(path: string, wantBody: boolean): Promise<RawResponse> {
    return s.upstream.raw('GET', path, {
      base: s.webBase,
      headers: { accept: 'image/*' },
      maxBytes: MAX_BYTES,
      wantBody: (status, headers) => wantBody && status === 200 && imageType(headers),
    });
  }

  /** The pictures the web serves now; a check that could not reach it is not kept. */
  async function available(): Promise<BackgroundChoice[]> {
    if (!offered || s.now() - offered.at >= KEEP_MS) {
      const made = {
        at: s.now(),
        choices: Promise.all(
          BACKGROUND_CHOICES.map(async (choice) => {
            const got = await fromWeb(choice.url, false);
            // A web restarting answers 5xx: that is not knowing, and is not kept.
            if (got.status >= 500) throw new Error(`web answered ${got.status}`);
            return got.status === 200 && imageType(got.headers) ? choice : null;
          }),
        ).then((found) => found.filter((choice): choice is BackgroundChoice => choice !== null)),
      };
      offered = made;
      made.choices.catch(() => {
        if (offered === made) offered = null;
      });
    }
    return offered.choices;
  }

  async function state(res: ServerResponse): Promise<void> {
    let answer: RawResponse;
    try {
      answer = await s.upstream.forward('GET', '/api/config/chat-background');
    } catch (error) {
      throw upstreamFailure(error, false);
    }
    if (answer.status !== 200 && answer.status !== 404) throw new HttpError(502, 'upstream_error', `Cat Café answered ${answer.status}`);
    let desktop: DesktopBackground = { kind: 'none' };
    if (answer.status === 200) {
      try {
        desktop = desktopBackground(JSON.parse(answer.body.toString('utf8')));
      } catch {
        throw new HttpError(502, 'upstream_error', 'Cat Café sent a background it could not read');
      }
    }
    let choices: BackgroundChoice[];
    try {
      choices = await available();
    } catch {
      choices = [];
    }
    sendJson(res, 200, { desktop, choices: choices.map(({ key, url }) => ({ key, url })) });
  }

  /** The picture: a web picture by its upright drawing when there is one, an upload with the owner's session. */
  async function original(url: string): Promise<{ body: Buffer; type: string }> {
    let got: RawResponse;
    try {
      if (url.startsWith('/uploads/')) {
        got = await s.upstream.fetchFile(url, { accept: 'image/*', maxBytes: MAX_BYTES, wantBody: (status, headers) => status === 200 && imageType(headers) });
      } else {
        const phone = BACKGROUND_CHOICES.find((choice) => choice.url === url)?.phone;
        got = await fromWeb(phone ?? url, true);
        if (phone && got.status === 404) got = await fromWeb(url, true);
      }
    } catch (error) {
      if (error instanceof UpstreamTooLarge) throw new HttpError(502, 'background_too_large', 'The picture is larger than 25 MB');
      throw upstreamFailure(error, false);
    }
    if (GONE.has(got.status)) throw new HttpError(404, 'background_not_found', 'No such background');
    if (got.status !== 200) throw new HttpError(502, 'upstream_error', `Cat Café answered ${got.status}`);
    if (!imageType(got.headers)) throw new HttpError(415, 'not_an_image', 'That file is not a picture');
    return { body: got.body, type: String(got.headers['content-type']) };
  }

  async function thumbnail(url: string): Promise<Buffer> {
    let entry = thumbs.get(url);
    if (!entry || s.now() - entry.at >= KEEP_MS) {
      const made = {
        at: s.now(),
        image: original(url).then((picture) =>
          s.resizeAvatar(picture.body).catch(() => {
            throw new HttpError(502, 'thumbnail_failed', 'Could not make a small copy of the picture');
          }),
        ),
      };
      thumbs.set(url, made);
      made.image.catch(() => {
        if (thumbs.get(url) === made) thumbs.delete(url);
      });
      entry = made;
    }
    return entry.image;
  }

  async function image(url: URL, res: ServerResponse): Promise<void> {
    const path = url.searchParams.get('u');
    const keys = [...url.searchParams.keys()];
    const thumb = url.searchParams.get('thumb');
    if (!path || !BACKGROUND_URL.test(path) || keys.some((key) => key !== 'u' && key !== 'thumb') || (thumb !== null && thumb !== '1')) {
      throw new HttpError(400, 'bad_request', 'u must be a background the host keeps');
    }
    let body: Buffer;
    let type: string;
    if (thumb) {
      try {
        body = await thumbnail(path);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(404, 'background_not_found', 'No such background');
      }
      type = 'image/png';
    } else {
      ({ body, type } = await original(path));
    }
    res.writeHead(200, { 'content-type': type, 'content-length': body.length, 'cache-control': 'private, max-age=86400' });
    res.end(body);
  }

  return { state, image };
}
