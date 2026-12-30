import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import test from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { deflateSync } from 'node:zlib';
import { createFaceRoute } from '../src/http/faces.ts';
import { HttpError } from '../src/http/io.ts';
import { sendFilesOf, sendImagesOf } from '../src/http/send-images.ts';
import { parsePictureSubmission } from '../src/model/work-notes.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { bootAsk } from './ask-world.ts';
import { call } from './https-client.ts';
import { boot } from './integration-world.ts';

// A long-running host compiles thousands of RegExps and stops optimizing new ones; any regex matched across a whole
// multi-megabyte base64 payload then exhausts the stack past ~4M chars (~3 MB binary) and throws RangeError.
setFlagsFromString('--no-regexp-optimization');

const MB = 1024 * 1024;
const HTML_REF = `work:${'9a8b'.repeat(16)}`;
const THREAD = 'thread_demo_real_size';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head, data, crc]);
}

/** Genuine valid RGB PNG >4 MB (random pixel bytes stay incompressible, like real photos/screenshots). */
function realLargePng(width = 1536, height = 1024): Buffer {
  const sig = Buffer.from('89504e470d0a1a0a', 'hex');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor RGB
  const stride = width * 3 + 1;
  const raw = Buffer.allocUnsafe(stride * height);
  const pixels = randomBytes(width * 3 * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: None
    pixels.copy(raw, y * stride + 1, y * width * 3, (y + 1) * width * 3);
  }
  const idat = deflateSync(raw, { level: 0 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

const BIG_PNG = realLargePng(1536, 1024);
assert.ok(BIG_PNG.byteLength > 4 * MB, `expected >4 MB PNG, got ${BIG_PNG.byteLength}`);
const BIG_PNG_B64 = BIG_PNG.toString('base64');
assert.ok(BIG_PNG_B64.length > 5_000_000);

const BIG_FILE = randomBytes(4 * MB + 128 * 1024);
const BIG_FILE_B64 = BIG_FILE.toString('base64');

test('F342: work picture snapshot >4 MB succeeds under --no-regexp-optimization and rejects bad base64', async (t) => {
  const parsedDataUrl = parsePictureSubmission({
    name: 'Hero',
    index: 0,
    tag: 'img',
    snapshotData: `data:image/png;base64,${BIG_PNG_B64}`,
    region: { kind: 'image-region', x: 100, y: 120, width: 320, height: 200 },
  });
  assert.equal(parsedDataUrl.snapshotData.length, BIG_PNG_B64.length);

  const parsedRaw = parsePictureSubmission({
    name: 'Hero',
    index: 0,
    tag: 'img',
    snapshotData: BIG_PNG_B64,
  });
  assert.equal(parsedRaw.snapshotData.length, BIG_PNG_B64.length);

  // Strict base64 checks still reject corrupted payloads cleanly with 400.
  assert.throws(
    () => parsePictureSubmission({ name: 'Hero', index: 0, tag: 'img', snapshotData: 'not!valid!b64' }),
    (err: unknown) => err instanceof HttpError && err.status === 400,
  );
  const pngWithBadTail = `${BIG_PNG.subarray(0, 64).toString('base64').slice(0, -4)}!!!!`;
  assert.throws(
    () => parsePictureSubmission({ name: 'Hero', index: 0, tag: 'img', snapshotData: pngWithBadTail }),
    (err: unknown) => err instanceof HttpError && err.status === 400,
  );

  // End-to-end HTTP POST /v1/works/:contentRef/annotations with >4 MB PNG snapshot.
  const now = Date.now();
  const b = await boot({
    cats: [{ id: 'cat_demo_a', name: '示例猫甲', variantLabel: 'Model A', defaultModel: 'model-a' }],
    labels: [],
    threads: [
      {
        id: THREAD,
        title: '示例大图圈注',
        parentThreadId: null,
        pinned: false,
        labels: [],
        participants: ['cat_demo_a'],
        createdAt: now - 60_000,
        lastActiveAt: now,
        unreadCount: 0,
      },
    ],
    messages: new Map([[THREAD, []]]),
    executions: [],
    groups: [],
    constellation: { v: 1, generatedAt: now, allCount: 1, stars: [], waiting: [] },
    cancel: () => ({ status: 200, body: { ok: true, cancelled: true } }),
    htmlWorks: new Map([
      [
        HTML_REF,
        {
          title: '示例大图稿',
          threadId: THREAD,
          currentOwnerRevision: 1,
          committerCatId: 'cat_demo_a',
          author: { catId: 'cat_demo_a', thread: { id: THREAD, title: '示例大图圈注' } },
          revisions: {
            1: {
              title: '示例大图稿',
              html: '<!doctype html><img alt="Hero" src="hero.png" />',
              author: { catId: 'cat_demo_a', thread: { id: THREAD, title: '示例大图圈注' } },
            },
          },
        },
      ],
    ]),
  });
  t.after(b.close);

  const { code } = await new DeviceRegistry(b.storage).createPairCode();
  const pair = await call(b.port, 'POST', '/v1/pair', { body: { code, deviceName: '示例 iPhone', platform: 'ios' } });
  const key = pair.body.deviceKey as string;

  const res = await call(b.port, 'POST', `/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
    key,
    body: {
      revision: 1,
      threadId: THREAD,
      kind: 'html',
      body: '这张大图颜色偏暗',
      operationId: 'op-real-size-pic-1',
      picture: {
        name: 'Hero',
        index: 0,
        tag: 'img',
        snapshotData: `data:image/png;base64,${BIG_PNG_B64}`,
        region: { kind: 'image-region', x: 768, y: 512, width: 332, height: 221 },
      },
    },
  });
  assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
  assert.equal(res.body.annotation.picture.width, 1536);
  assert.equal(res.body.annotation.picture.height, 1024);
});

test('sendImagesOf and POST /messages accept >4 MB photo under --no-regexp-optimization and reject bad base64', async (t) => {
  const images = sendImagesOf([{ type: 'image/png', data: BIG_PNG_B64 }]);
  assert.equal(images?.length, 1);
  assert.equal(images![0]!.data.byteLength, BIG_PNG.byteLength);

  // Non-canonical / corrupt base64 still rejected with 400 bad_images.
  const corrupted = `${BIG_PNG.subarray(0, 64).toString('base64').slice(0, -4)}!!!!`;
  assert.throws(
    () => sendImagesOf([{ type: 'image/png', data: corrupted }]),
    (err: unknown) => err instanceof HttpError && err.status === 400 && err.code === 'bad_images',
  );

  const g = await bootAsk();
  t.after(g.close);
  const res = await g.send({
    clientId: randomUUID(),
    text: '示例：发一张超过 4 MB 的真图',
    images: [{ type: 'image/png', data: BIG_PNG_B64 }],
  });
  assert.equal(res.status, 202, `expected 202, got ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
  const post = g.upstream.posts.at(-1);
  assert.equal(post.files.length, 1);
  assert.equal(post.files[0].data.byteLength, BIG_PNG.byteLength);
});

test('sendFilesOf and POST /messages accept >4 MB file under --no-regexp-optimization and reject bad base64', async (t) => {
  const files = sendFilesOf([{ name: 'report.bin', type: 'application/octet-stream', data: BIG_FILE_B64 }]);
  assert.equal(files?.length, 1);
  assert.equal(files![0]!.data.byteLength, BIG_FILE.byteLength);

  assert.throws(
    () => sendFilesOf([{ name: 'bad.bin', type: 'application/octet-stream', data: 'abcd!!!!' }]),
    (err: unknown) => err instanceof HttpError && err.status === 400 && err.code === 'bad_files',
  );

  const g = await bootAsk();
  t.after(g.close);
  const res = await g.send({
    clientId: randomUUID(),
    text: '示例：发一个超过 4 MB 的文件',
    files: [{ name: 'report.bin', type: 'application/octet-stream', data: BIG_FILE_B64 }],
  });
  assert.equal(res.status, 202, `expected 202, got ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
  const post = g.upstream.posts.at(-1);
  assert.equal(post.files.length, 1);
  assert.equal(post.files[0].data.byteLength, BIG_FILE.byteLength);
});

test('createFaceRoute serves >4 MB data-URL face under --no-regexp-optimization without regex stack overflow', async () => {
  const bigDataUrl = `data:image/png;base64,${BIG_PNG_B64}`;
  const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`;
  const faces = new Map<string, string>([
    ['big-png', bigDataUrl],
    ['small-svg', svgDataUrl],
    ['bad-data', 'data:text/plain;base64,abc'],
    ['no-comma', `data:image/png;base64${'A'.repeat(200)}`],
  ]);

  const route = createFaceRoute({
    store: { outsideFace: (id: string) => faces.get(id) },
    resizeAvatar: async (image: Buffer) => Buffer.concat([Buffer.from('resized:'), image]),
    upstream: {
      session: async () => {
        throw new Error('upstream should not be called for data URLs');
      },
      raw: async () => {
        throw new Error('upstream should not be called for data URLs');
      },
    },
  } as any);

  const invoke = async (id: string) => {
    let status = 0;
    let headers: Record<string, unknown> = {};
    let body: Buffer = Buffer.alloc(0);
    const res = {
      writeHead(code: number, h: Record<string, unknown>) {
        status = code;
        headers = h;
      },
      end(chunk?: Buffer) {
        body = chunk ?? Buffer.alloc(0);
      },
    } as unknown as ServerResponse;
    await route(id, res);
    return { status, headers, body };
  };

  const pngOut = await invoke('big-png');
  assert.equal(pngOut.status, 200);
  assert.equal(pngOut.headers['content-type'], 'image/png');
  assert.equal(pngOut.body.byteLength, BIG_PNG.byteLength);

  const svgOut = await invoke('small-svg');
  assert.equal(svgOut.status, 200);
  assert.equal(svgOut.headers['content-type'], 'image/png');
  assert.equal(svgOut.body.toString('utf8'), 'resized:<svg></svg>');

  await assert.rejects(() => invoke('bad-data'), (err: unknown) => err instanceof HttpError && err.status === 404);
  await assert.rejects(() => invoke('no-comma'), (err: unknown) => err instanceof HttpError && err.status === 404);
});
