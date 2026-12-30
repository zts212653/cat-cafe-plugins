import type { ServerResponse } from 'node:http';
import { HttpError } from './io.js';
import { SVG } from '../model/outside.js';
import type { RouteServices } from './routes.js';

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil(MAX_BYTES / 3) * 4;
const DATA_URL_HEADER = /^data:(image\/[a-z+]+);base64$/;
const MAX_DATA_URL_HEADER_LEN = 64;

/**
 * `GET /v1/faces/:id`: the picture of someone outside, or the mark of the line, as Home names it. The name is made from
 * the picture, so what it stands for never changes. One the plugin sent along goes out as it is, but an SVG, which the
 * phone cannot draw; that and one the host keeps go out as a small PNG.
 */
export function createFaceRoute(s: RouteServices) {
  async function read(face: string): Promise<{ type: string; image: Buffer }> {
    if (face.startsWith('data:')) {
      // Split at the comma instead of running a regex across the base64 body (avoids V8 unoptimized RegExp stack overflow).
      const comma = face.indexOf(',');
      if (comma <= 0 || comma > MAX_DATA_URL_HEADER_LEN) throw new Error('no usable picture');
      const header = DATA_URL_HEADER.exec(face.slice(0, comma));
      const payload = face.slice(comma + 1);
      if (!header || !payload || payload.length > MAX_BASE64_CHARS) throw new Error('no usable picture');
      const image = Buffer.from(payload, 'base64');
      if (!image.length || image.length > MAX_BYTES) throw new Error('no usable picture');
      return header[1] === SVG ? { type: 'image/png', image: await s.resizeAvatar(image) } : { type: header[1]!, image };
    }
    const { cookie } = await s.upstream.session();
    const path = face.startsWith('hmr:') ? `/api/media/hmr/${face.slice('hmr:'.length)}` : face;
    const kept = await s.upstream.raw('GET', path, { headers: { accept: 'image/*', cookie }, maxBytes: MAX_BYTES });
    if (kept.status !== 200 || !String(kept.headers['content-type'] ?? '').startsWith('image/')) throw new Error('no usable picture');
    return { type: 'image/png', image: await s.resizeAvatar(kept.body) };
  }

  return async function face(id: string, res: ServerResponse): Promise<void> {
    const known = s.store.outsideFace(id);
    const found = known && (await read(known).catch(() => undefined));
    if (!found) throw new HttpError(404, 'face_not_found', 'No such picture');
    res.writeHead(200, { 'content-type': found.type, 'content-length': found.image.length, 'cache-control': 'private, max-age=31536000, immutable' });
    res.end(found.image);
  };
}
