import type { ServerResponse } from 'node:http';
import { HttpError } from './io.js';
import { SVG } from '../model/outside.js';
import type { RouteServices } from './routes.js';

const MAX_BYTES = 16 * 1024 * 1024;

/**
 * `GET /v1/faces/:id`: the picture of someone outside, or the mark of the line, as Home names it. The name is made from
 * the picture, so what it stands for never changes. One the plugin sent along goes out as it is, but an SVG, which the
 * phone cannot draw; that and one the host keeps go out as a small PNG.
 */
export function createFaceRoute(s: RouteServices) {
  async function read(face: string): Promise<{ type: string; image: Buffer }> {
    const sent = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(face);
    if (sent) {
      const image = Buffer.from(sent[2]!, 'base64');
      return sent[1] === SVG ? { type: 'image/png', image: await s.resizeAvatar(image) } : { type: sent[1]!, image };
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
