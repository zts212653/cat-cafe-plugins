import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { HttpError } from './io.js';
import type { RouteServices } from './routes.js';

const run = promisify(execFile);

/** The phone draws avatars at 40 pt at most: 256 px covers a 3× screen with room to spare. */
export const AVATAR_SIDE = 256;
/** The largest original the gateway reads (the owner's avatars are often over 2 MB). */
const AVATAR_MAX_BYTES = 16 * 1024 * 1024;
const AVATAR_TTL_MS = 10 * 60_000;
const SIPS_TIMEOUT_MS = 15_000;

/** Turns an image into a PNG whose longer side is at most AVATAR_SIDE px; rejects when it cannot. */
export type AvatarResizer = (image: Buffer) => Promise<Buffer>;

/** The resizer on the owner's Mac: macOS `sips`, through temporary files that are always removed. */
export async function sipsThumbnail(image: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'mobile-gateway-avatar-'));
  try {
    // sips knows every kind of picture by its bytes but SVG, which it knows by its name.
    const input = join(dir, /^\s*<(\?xml|svg)/.test(image.subarray(0, 100).toString()) ? 'original.svg' : 'original');
    const output = join(dir, 'thumbnail.png');
    await writeFile(input, image);
    await run('/usr/bin/sips', ['-Z', String(AVATAR_SIDE), '-s', 'format', 'png', input, '--out', output], { timeout: SIPS_TIMEOUT_MS });
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * `GET /v1/avatars/:catId`: the cat's avatar as a small PNG thumbnail. The original comes from the API's
 * uploads or the web's assets; the thumbnail is kept for AVATAR_TTL_MS, and a home asking for one cat
 * many times at once makes it once. When there is no image, or it cannot be read or resized, the answer
 * is 404 and the next request tries again.
 *
 * A cat can change its avatar on the desktop, so the phone asks again for one it holds, sending the thumbnail's
 * version (`ETag`) as `If-None-Match`: when it still matches, the answer is 304 with no picture. A changed avatar
 * comes with a new address in the cat list, and a thumbnail made from the old one is not served after that.
 */
export function createAvatarRoute(s: RouteServices) {
  const thumbnails = new Map<string, { at: number; source: string | null | undefined; image: Promise<{ body: Buffer; version: string }> }>();

  async function thumbnail(catId: string, path: string | null | undefined): Promise<{ body: Buffer; version: string }> {
    if (!path || !path.startsWith('/') || path.startsWith('//')) throw new Error('no avatar');
    const fromApi = path.startsWith('/api/') || path.startsWith('/uploads/');
    const session = fromApi ? await s.upstream.session().catch(() => null) : null;
    const original = await s.upstream.raw('GET', path, {
      ...(fromApi ? {} : { base: s.webBase }),
      headers: { accept: 'image/*', ...(session ? { cookie: session.cookie } : {}) },
    });
    const type = String(original.headers['content-type'] ?? '');
    if (original.status !== 200 || !type.startsWith('image/') || original.body.length > AVATAR_MAX_BYTES) throw new Error('no usable avatar');
    try {
      const body = await s.resizeAvatar(original.body);
      return { body, version: `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"` };
    } catch (error) {
      s.log('warn', 'mobile gateway: could not make an avatar thumbnail', { catId, error: String(error) });
      throw error;
    }
  }

  return async function avatar(catId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const source = s.store.cats.get(catId)?.avatar;
    let entry = thumbnails.get(catId);
    if (!entry || entry.source !== source || s.now() - entry.at >= AVATAR_TTL_MS) {
      const made = { at: s.now(), source, image: thumbnail(catId, source) };
      thumbnails.set(catId, made);
      made.image.catch(() => {
        if (thumbnails.get(catId) === made) thumbnails.delete(catId);
      });
      entry = made;
    }
    let made: { body: Buffer; version: string };
    try {
      made = await entry.image;
    } catch {
      throw new HttpError(404, 'avatar_not_found', 'No avatar for this cat');
    }
    const kept = { etag: made.version, 'cache-control': 'private, max-age=3600' };
    if (holds(req.headers['if-none-match'], made.version)) {
      res.writeHead(304, kept);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': made.body.length, ...kept });
    res.end(made.body);
  };
}

/** Whether the phone already holds this version. `If-None-Match` can list several, and a proxy on the way can mark
 * them weak (`W/"…"`): the picture is the same either way. */
function holds(header: string | undefined, version: string): boolean {
  return !!header && header.split(',').some((tag) => tag.trim().replace(/^W\//, '') === version);
}
