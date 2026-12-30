import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { mapMessage } from '../src/model/messages.ts';
import { notedDocumentPictureText } from '../src/model/work-notes.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import type { FakeState } from './fake-upstream.ts';
import { call, events } from './https-client.ts';
import { boot } from './integration-world.ts';

// All fixture ids, texts, and pictures here are made up (this repository is public).
const HTML_REF = `work:${'1a2b'.repeat(16)}`;
const OTHER_HTML_REF = `work:${'3c4d'.repeat(16)}`;
const IMG_REF = `work:${'5e6f'.repeat(16)}`;
const THREAD = 'thread_demo_article';
const OTHER_THREAD = 'thread_demo_other';
const MB = 1024 * 1024;

/** Minimal valid 1200x800 PNG header + payload (passes PNG magic + IHDR width/height). */
function fakePng(width = 1200, height = 800, tag = 'demo'): Buffer {
  const sig = Buffer.from('89504e470d0a1a0a', 'hex');
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 6;
  const tail = Buffer.from(`fake-png-${tag}`, 'utf8');
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, tail]);
}

const PNG_A = fakePng(1200, 800, 'arch-a');
const PNG_B = fakePng(1200, 800, 'arch-b');

async function withGateway(
  partial: Partial<FakeState>,
  fn: (ctx: {
    port: number;
    deviceKey: string;
    deviceId: string;
    revokeDevice: (id: string) => Promise<void>;
    upstream: Awaited<ReturnType<typeof boot>>['upstream'];
    get: (path: string, key?: string) => Promise<Awaited<ReturnType<typeof call>>>;
    post: (path: string, body: unknown, key?: string) => Promise<Awaited<ReturnType<typeof call>>>;
    patch: (path: string, body: unknown, key?: string) => Promise<Awaited<ReturnType<typeof call>>>;
  }) => Promise<void>,
) {
  const now = Date.now();
  const b = await boot({
    cats: [
      { id: 'cat_demo_a', name: '示例猫甲', variantLabel: 'Model A', defaultModel: 'model-a' },
      { id: 'cat_demo_b', name: '示例猫乙', variantLabel: 'Model B', defaultModel: 'model-b' },
    ],
    labels: [],
    threads: [
      {
        id: THREAD,
        title: '示例文章协作',
        parentThreadId: null,
        pinned: false,
        labels: [],
        participants: ['cat_demo_a', 'cat_demo_b'],
        createdAt: now - 60_000,
        lastActiveAt: now,
        unreadCount: 0,
      },
      {
        id: OTHER_THREAD,
        title: '示例另一条对话',
        parentThreadId: null,
        pinned: false,
        labels: [],
        participants: ['cat_demo_b'],
        createdAt: now - 60_000,
        lastActiveAt: now,
        unreadCount: 0,
      },
    ],
    messages: new Map([[THREAD, []], [OTHER_THREAD, []]]),
    executions: [],
    groups: [],
    constellation: { v: 1, generatedAt: now, allCount: 2, stars: [], waiting: [] },
    cancel: () => ({ status: 200, body: { ok: true, cancelled: true } }),
    htmlWorks: new Map([
      [
        HTML_REF,
        {
          title: '示例架构预览稿',
          threadId: THREAD,
          currentOwnerRevision: 6,
          committerCatId: 'cat_demo_a',
          author: { catId: 'cat_demo_a', thread: { id: THREAD, title: '示例文章协作' } },
          revisions: {
            5: {
              title: '示例架构预览稿 v5',
              html: '<p>旧版本段落</p><svg aria-label="图 1：系统架构"></svg>',
              author: { catId: 'cat_demo_b', thread: { id: OTHER_THREAD, title: '示例另一条对话' } },
            },
            6: {
              title: '示例架构预览稿',
              html: '<p>新版本段落</p><svg aria-label="图 1：系统架构"></svg>',
              author: { catId: 'cat_demo_a', thread: { id: THREAD, title: '示例文章协作' } },
            },
          },
        },
      ],
    ]),
    ...partial,
  });
  try {
    const devices = new DeviceRegistry(b.storage);
    const { code } = await devices.createPairCode();
    const paired = await call(b.port, 'POST', '/v1/pair', { body: { code, deviceName: 'Demo Phone', platform: 'ios' } });
    const deviceKey = paired.body.deviceKey as string;
    const deviceId = paired.body.deviceId as string;
    const revokeDevice = async (id: string) => {
      await b.settings.actions['mobile.revoke']!({ input: { deviceId: id } });
    };
    await fn({
      port: b.port,
      deviceKey,
      deviceId,
      revokeDevice,
      upstream: b.upstream,
      get: (path, key = deviceKey) => call(b.port, 'GET', path, { key }),
      post: (path, body, key = deviceKey) => call(b.port, 'POST', path, { key, body }),
      patch: (path, body, key = deviceKey) => call(b.port, 'PATCH', path, { key, body }),
    });
  } finally {
    await b.close();
  }
}

test('GET annotations returns default author (cat + thread), picture metadata, replies, and non-empty legacy quote text', async () => {
  const snapId = createHash('sha256').update(PNG_A).digest('hex');
  const existingReviewId = 'workspace-review-' + 'ab'.repeat(32);
  await withGateway(
    {
      contentReviews: new Map([
        [
          existingReviewId,
          {
            contentRef: HTML_REF,
            kind: 'html-work',
            snapshots: new Map([[snapId, PNG_A]]),
            review: {
              reviewId: existingReviewId,
              contentRef: HTML_REF,
              revision: 3,
              source: { kind: 'html-work', contentRef: HTML_REF, ownerRevision: 6, mime: 'text/html', readThreadId: THREAD },
              annotations: [
                {
                  id: 'ann_demo_pic_1',
                  operationId: 'op-pic-1',
                  body: '把这里两个字删掉',
                  state: 'open',
                  createdAt: '2026-12-29T10:00:00.000Z',
                  author: { kind: 'human', actorId: 'default-user' },
                  dispatch: {
                    state: 'sent',
                    catId: 'cat_demo_a',
                    threadId: THREAD,
                    messageId: 'msg_demo_1',
                    at: '2026-12-29T10:01:00.000Z',
                  },
                  anchor: {
                    kind: 'rendered_picture',
                    baseRevision: `sha256:${'1'.repeat(64)}`,
                    ownerRevision: 6,
                    pictureName: '图 1：系统架构',
                    pictureIndex: 0,
                    pictureTag: 'svg',
                    fingerprint: 'svg:fp123',
                    snapshot: { snapshotId: snapId, mime: 'image/png', width: 1200, height: 800 },
                    region: { kind: 'image-region', x: 40, y: 180, width: 204, height: 40 },
                  },
                  replies: [
                    {
                      id: 'rep_demo_cat_1',
                      body: '改好了，已发第 7 版。',
                      author: { kind: 'cat', actorId: 'cat_demo_a' },
                      createdAt: '2026-12-29T10:05:00.000Z',
                    },
                  ],
                },
                {
                  id: 'ann_demo_pic_whole',
                  operationId: 'op-pic-2',
                  body: '整张图配色更柔和一点',
                  state: 'resolved',
                  createdAt: '2026-12-29T10:06:00.000Z',
                  author: { kind: 'human', actorId: 'default-user' },
                  anchor: {
                    kind: 'rendered_picture',
                    baseRevision: `sha256:${'1'.repeat(64)}`,
                    ownerRevision: 5,
                    pictureName: '图 1：系统架构',
                    pictureIndex: 0,
                    pictureTag: 'img',
                    snapshot: { snapshotId: snapId, mime: 'image/png', width: 1200, height: 800 },
                  },
                  replies: [],
                },
              ],
            },
          },
        ],
      ]),
    },
    async ({ get, upstream }) => {
      const res = await get(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations?revision=6&threadId=${THREAD}&kind=html`);
      assert.equal(res.status, 200);
      assert.equal(upstream.reviewPrepares.length, 0, 'opening annotations remains strictly read-only');
      assert.equal(res.body.reviewId, existingReviewId);
      assert.equal(res.body.revision, 3);
      // Old App field preserved, plus full author with default thread.
      assert.equal(res.body.authorCatId, 'cat_demo_a');
      assert.deepEqual(res.body.author, {
        cat: { id: 'cat_demo_a', name: '示例猫甲', model: 'Model A', avatarUrl: '/v1/avatars/cat_demo_a' },
        thread: { id: THREAD, title: '示例文章协作' },
      });

      assert.equal(res.body.annotations.length, 2);
      const [boxed, whole] = res.body.annotations;
      assert.equal(boxed.quote, notedDocumentPictureText('图 1：系统架构', { kind: 'image-region', x: 40, y: 180, width: 204, height: 40 }));
      assert.equal(boxed.quote, '图 1：系统架构 · 图上圈出的一处');
      assert.equal(boxed.ownerRevision, 6);
      assert.deepEqual(boxed.picture, {
        name: '图 1：系统架构',
        index: 0,
        tag: 'svg',
        fingerprint: 'svg:fp123',
        snapshotId: snapId,
        snapshotSrc: `/v1/media?u=${encodeURIComponent(`/api/content-reviews/${existingReviewId}/snapshots/${snapId}`)}`,
        width: 1200,
        height: 800,
        region: { kind: 'image-region', x: 40, y: 180, width: 204, height: 40 },
      });
      assert.equal(boxed.dispatch.state, 'sent');
      assert.equal(boxed.replies.length, 1);
      assert.deepEqual(boxed.replies[0], {
        id: 'rep_demo_cat_1',
        body: '改好了，已发第 7 版。',
        authorName: '示例猫甲',
        authorKind: 'cat',
        authorCatId: 'cat_demo_a',
        createdAt: Date.parse('2026-12-29T10:05:00.000Z'),
      });

      // Whole-picture annotation fills legacy quote with "（整张图）" and preserves written ownerRevision 5.
      assert.equal(whole.quote, '图 1：系统架构（整张图）');
      assert.equal(whole.ownerRevision, 5);
      assert.equal(whole.resolved, true);
      assert.equal(whole.picture.region, undefined);

      // Snapshot URL returned in picture.snapshotSrc loads through /v1/media with private, no-store.
      const snap = await get(boxed.picture.snapshotSrc);
      assert.equal(snap.status, 200);
      assert.equal(snap.headers['content-type'], 'image/png');
      assert.equal(snap.headers['cache-control'], 'private, no-store');
      assert.ok(Buffer.from(snap.body).equals(PNG_A));
    },
  );
});

test('POST picture annotations supports box, brushed ink, point, whole picture, 10 MB snapshot ceiling, and strict operationId replay checks', async () => {
  await withGateway(
    { conflictNextAnnotationOnce: new Set(['rev_demo_1']) },
    async ({ post, get, revokeDevice, deviceId }) => {
      const basePayload = {
        revision: 6,
        threadId: THREAD,
        kind: 'html',
        body: '框里的字改短一点',
        operationId: 'op-pic-box-1',
        picture: {
          name: '图 1：系统架构',
          index: 0,
          tag: 'svg',
          fingerprint: 'svg:abc123',
          snapshotData: `data:image/png;base64,${PNG_A.toString('base64')}`,
          region: {
            kind: 'image-region',
            x: 100,
            y: 120,
            width: 180,
            height: 60,
            ink: [[[105, 130], [270, 170]]],
          },
        },
      };

      // 1. First create recovers from forced revision_conflict once and persists.
      const created = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, basePayload);
      assert.equal(created.status, 201);
      assert.equal(created.body.annotation.quote, '图 1：系统架构 · 图上画出的一处');
      assert.equal(created.body.annotation.picture.width, 1200);
      assert.equal(created.body.annotation.picture.height, 800);
      assert.deepEqual(created.body.annotation.picture.region, basePayload.picture.region);

      // 2. Identical retry with same operationId (even with re-captured PNG bytes or stripped data URL prefix) replays cleanly (200, replayed: true).
      const replayed = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
        ...basePayload,
        picture: { ...basePayload.picture, snapshotData: PNG_B.toString('base64') },
      });
      assert.equal(replayed.status, 200);
      assert.equal(replayed.body.replayed, true);
      assert.equal(replayed.body.annotation.id, created.body.annotation.id);

      // 3. Reusing operationId with ANY changed picture metadata/region/body must fail closed with 409 operation_reused.
      const mutatedCases: Array<[string, Record<string, unknown>]> = [
        ['body changed', { ...basePayload, body: '换了一句话' }],
        ['picture.name changed', { ...basePayload, picture: { ...basePayload.picture, name: '图 2：别的图' } }],
        ['picture.index changed', { ...basePayload, picture: { ...basePayload.picture, index: 1 } }],
        ['picture.tag changed', { ...basePayload, picture: { ...basePayload.picture, tag: 'img' } }],
        ['picture.fingerprint changed', { ...basePayload, picture: { ...basePayload.picture, fingerprint: 'svg:other' } }],
        ['picture.region box changed', { ...basePayload, picture: { ...basePayload.picture, region: { ...basePayload.picture.region, x: 101 } } }],
        ['picture.region ink changed', { ...basePayload, picture: { ...basePayload.picture, region: { ...basePayload.picture.region, ink: [[[105, 130], [271, 170]]] } } }],
        ['picture.region removed (whole)', { ...basePayload, picture: { ...basePayload.picture, region: undefined } }],
        ['switched from picture to text quote', { revision: 6, threadId: THREAD, kind: 'html', quote: '新版本段落', body: basePayload.body, operationId: basePayload.operationId }],
      ];
      for (const [label, mutated] of mutatedCases) {
        const res = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, mutated);
        assert.deepEqual([res.status, res.body.code], [409, 'operation_reused'], label);
      }

      // 4. Whole picture (no region) and image-point also succeed.
      const wholeRes = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
        revision: 6,
        threadId: THREAD,
        kind: 'html',
        body: '整张图的字号调大',
        operationId: 'op-pic-whole-1',
        picture: { name: '图 1：系统架构', index: 0, tag: 'canvas', snapshotData: PNG_A.toString('base64') },
      });
      assert.equal(wholeRes.status, 201);
      assert.equal(wholeRes.body.annotation.quote, '图 1：系统架构（整张图）');
      assert.equal(wholeRes.body.annotation.picture.region, undefined);

      const pointRes = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
        revision: 6,
        threadId: THREAD,
        kind: 'html',
        body: '这里对齐一下',
        operationId: 'op-pic-point-1',
        picture: {
          name: '图 1：系统架构',
          index: 0,
          tag: 'img',
          snapshotData: PNG_A.toString('base64'),
          region: { kind: 'image-point', x: 50, y: 80 },
        },
      });
      assert.equal(pointRes.status, 201);
      assert.equal(pointRes.body.annotation.quote, '图 1：系统架构 · 图上点出的一处');

      // 5. Validation rejects bad payloads cleanly without mutating.
      const badPayloads: Array<[string, Record<string, unknown>]> = [
        ['both picture and quote', { ...basePayload, operationId: 'op-bad-1', quote: '一段字' }],
        ['non-PNG bytes', { ...basePayload, operationId: 'op-bad-2', picture: { ...basePayload.picture, snapshotData: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64') } }],
        ['jpeg data url', { ...basePayload, operationId: 'op-bad-3', picture: { ...basePayload.picture, snapshotData: `data:image/jpeg;base64,${PNG_A.toString('base64')}` } }],
        ['bad base64', { ...basePayload, operationId: 'op-bad-4', picture: { ...basePayload.picture, snapshotData: 'not!valid!b64' } }],
        ['bad tag', { ...basePayload, operationId: 'op-bad-5', picture: { ...basePayload.picture, tag: 'div' } }],
        ['video-range region', { ...basePayload, operationId: 'op-bad-6', picture: { ...basePayload.picture, region: { kind: 'video-range', streamId: 'v', startTick: 0, endTick: 10 } } }],
        ['animation frameIndex on snapshot', { ...basePayload, operationId: 'op-bad-7', picture: { ...basePayload.picture, region: { kind: 'image-region', x: 1, y: 1, width: 10, height: 10, frameIndex: 0, timestampMs: 0 } } }],
        ['single-point ink stroke', { ...basePayload, operationId: 'op-bad-8', picture: { ...basePayload.picture, region: { kind: 'image-region', x: 1, y: 1, width: 10, height: 10, ink: [[[1, 1]]] } } }],
        ['non-HTML work picture note', { ...basePayload, kind: 'image', operationId: 'op-bad-9' }],
      ];
      for (const [label, bad] of badPayloads) {
        const res = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, bad);
        assert.equal(res.status, 400, label);
      }

      // 6. Snapshot up to 10 MB fits on POST .../annotations, >10 MB fails 400, and other routes keep 512 KB limit.
      const largePng = Buffer.alloc(9 * MB);
      PNG_A.copy(largePng);
      const largeRes = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
        revision: 6,
        threadId: THREAD,
        kind: 'html',
        body: '大图快照',
        operationId: 'op-pic-large',
        picture: { name: '大图', index: 1, tag: 'img', snapshotData: largePng.toString('base64') },
      });
      assert.equal(largeRes.status, 201);

      const overTenMb = Buffer.alloc(10 * MB + 128);
      PNG_A.copy(overTenMb);
      const tooBigSnap = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
        revision: 6,
        threadId: THREAD,
        kind: 'html',
        body: '超限快照',
        operationId: 'op-pic-too-big',
        picture: { name: '超大', index: 1, tag: 'img', snapshotData: overTenMb.toString('base64') },
      });
      assert.equal(tooBigSnap.status, 400);

      const tooBigOther = await post(
        `/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(created.body.annotation.id)}/replies`,
        { reviewId: created.body.reviewId, body: 'a'.repeat(600 * 1024) },
      );
      assert.deepEqual([tooBigOther.status, tooBigOther.body.code], [413, 'body_too_large'], 'reply route keeps 512 KB body limit');

      // 7. Old App text-only annotation still works on the same ledger.
      const oldText = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
        revision: 6,
        threadId: THREAD,
        kind: 'html',
        quote: '新版本段落',
        prefix: '',
        suffix: '',
        body: '旧客户端文字批注',
        operationId: 'op-old-text-1',
      });
      assert.equal(oldText.status, 201);
      assert.equal(oldText.body.annotation.quote, '新版本段落');
      assert.equal(oldText.body.annotation.picture, undefined);

      // Snapshot read still works before revoke, blocked after revoke.
      const snapUrl = created.body.annotation.picture.snapshotSrc as string;
      assert.equal((await get(snapUrl)).status, 200);
      await revokeDevice(deviceId);
      assert.equal((await get(snapUrl)).status, 401);
    },
  );
});

test('Reply and Resolve/Reopen routes forward to host /actions with replay, conflict retry, ownership check, and revoke enforcement', async () => {
  await withGateway({}, async ({ post, patch, get, upstream, revokeDevice, deviceId }) => {
    const created = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
      revision: 6,
      threadId: THREAD,
      kind: 'html',
      body: '这行标题加粗',
      operationId: 'op-seed-1',
      picture: { name: '图 1', index: 0, tag: 'svg', snapshotData: PNG_A.toString('base64') },
    });
    assert.equal(created.status, 201);
    const reviewId = created.body.reviewId as string;
    const annId = created.body.annotation.id as string;

    // 1. Reply with forced revision_conflict retries once and succeeds (201).
    upstream.state.conflictNextAnnotationOnce = new Set([reviewId]);
    const replyPayload = { reviewId, body: '顺便把副标题也改一下', operationId: 'op-reply-1', replyId: 'rep-human-1' };
    const replied = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}/replies`, replyPayload);
    assert.equal(replied.status, 201);
    assert.equal(replied.body.reply.id, 'rep-human-1');
    assert.equal(replied.body.reply.body, '顺便把副标题也改一下');
    assert.equal(replied.body.reply.authorKind, 'human');
    assert.equal(replied.body.annotation.replies.length, 1);

    // 2. Identical reply retry replays (200, replayed: true); edited body fails 409 operation_reused.
    const replayedReply = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}/replies`, replyPayload);
    assert.equal(replayedReply.status, 200);
    assert.equal(replayedReply.body.replayed, true);
    assert.equal(replayedReply.body.reply.id, 'rep-human-1');

    const reusedReply = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}/replies`, {
      ...replyPayload,
      body: '改了回复内容',
    });
    assert.deepEqual([reusedReply.status, reusedReply.body.code], [409, 'operation_reused']);

    // 3. Resolve annotation (with forced revision_conflict -> auto retry once).
    upstream.state.conflictNextAnnotationOnce = new Set([reviewId]);
    const resolved = await patch(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}`, {
      reviewId,
      state: 'resolved',
      operationId: 'op-resolve-1',
    });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.annotation.resolved, true);
    const revAfterResolve = resolved.body.revision as number;

    // 4. Repeating resolve while already resolved returns 200 directly without bumping revision;
    //    reopening succeeds, repeating open returns 200 directly, and reusing an older operationId when state changes fails 409 operation_reused.
    const resolveAgain = await patch(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}`, {
      reviewId,
      state: 'resolved',
      operationId: 'op-resolve-1',
    });
    assert.equal(resolveAgain.status, 200);
    assert.equal(resolveAgain.body.annotation.resolved, true);
    assert.equal(resolveAgain.body.revision, revAfterResolve);

    const reopened = await patch(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}`, {
      reviewId,
      state: 'open',
      operationId: 'op-reopen-1',
    });
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.annotation.resolved, false);

    const reopenAgain = await patch(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}`, {
      reviewId,
      state: 'open',
      operationId: 'op-reopen-2',
    });
    assert.equal(reopenAgain.status, 200);
    assert.equal(reopenAgain.body.annotation.resolved, false);
    assert.equal(reopenAgain.body.revision, reopened.body.revision);

    const reusedResolve = await patch(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}`, {
      reviewId,
      state: 'resolved',
      operationId: 'op-resolve-1',
    });
    assert.deepEqual([reusedResolve.status, reusedResolve.body.code], [409, 'operation_reused']);

    // 5. Cross-work reviewId mismatch and missing annotation fail closed with 404.
    const wrongWork = await patch(`/v1/works/${encodeURIComponent(OTHER_HTML_REF)}/annotations/${encodeURIComponent(annId)}`, {
      reviewId,
      state: 'resolved',
      operationId: 'op-wrong-work',
    });
    assert.deepEqual([wrongWork.status, wrongWork.body.code], [404, 'annotation_not_found']);

    const missingAnn = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/ann_missing/replies`, {
      reviewId,
      body: '不存在的批注',
    });
    assert.deepEqual([missingAnn.status, missingAnn.body.code], [404, 'annotation_not_found']);

    // 6. Wrong HTTP methods answer 405; revoked device answers 401.
    assert.equal((await get(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}`)).status, 405);
    assert.equal((await get(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}/replies`)).status, 405);

    await revokeDevice(deviceId);
    assert.equal(
      (await patch(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(annId)}`, { reviewId, state: 'resolved' })).status,
      401,
    );
  });
});

test('POST /v1/conversations/:id/messages with notes builds canonical work_annotation attachments from host ledger, supports retries, and projects Message.notes', async () => {
  await withGateway({}, async ({ port, deviceKey, post, get, upstream }) => {
    // Prepare 2 annotations (1 picture + 1 text) and 1 reply on the picture annotation.
    const picAnn = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
      revision: 6,
      threadId: THREAD,
      kind: 'html',
      body: '架构图左上角改成全栈',
      operationId: 'op-send-1',
      picture: {
        name: '图 1：系统架构',
        index: 0,
        tag: 'svg',
        fingerprint: 'svg:fp1',
        snapshotData: PNG_A.toString('base64'),
        region: { kind: 'image-region', x: 30, y: 40, width: 150, height: 48 },
      },
    });
    assert.equal(picAnn.status, 201);
    const reviewId = picAnn.body.reviewId as string;
    const picAnnId = picAnn.body.annotation.id as string;
    const snapshotId = picAnn.body.annotation.picture.snapshotId as string;

    const textAnn = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations`, {
      revision: 6,
      threadId: THREAD,
      kind: 'html',
      quote: '新版本段落',
      prefix: '',
      suffix: '',
      body: '这里换个更口语的词',
      operationId: 'op-send-2',
    });
    assert.equal(textAnn.status, 201);
    const textAnnId = textAnn.body.annotation.id as string;

    const replyRes = await post(`/v1/works/${encodeURIComponent(HTML_REF)}/annotations/${encodeURIComponent(picAnnId)}/replies`, {
      reviewId,
      body: '补充：字体也放大一号',
      replyId: 'rep-send-1',
      operationId: 'op-send-rep-1',
    });
    assert.equal(replyRes.status, 201);

    // Watch SSE stream on focused thread to verify full message (with notes) is published, not an empty echo.
    const stream = events(port, deviceKey);
    try {
      await stream.opened;
      assert.equal((await post('/v1/focus', { conversationId: THREAD })).status, 200);

      // 1. Send batched notes with empty text and explicit mentions.
      const clientId = randomUUID();
      const sent = await post(`/v1/conversations/${THREAD}/messages`, {
        clientId,
        text: '',
        mentions: ['cat_demo_a'],
        notes: [
          { reviewId, annotationId: picAnnId },
          { reviewId, annotationId: textAnnId },
        ],
      });
      assert.equal(sent.status, 202);
      const posted = upstream.posts.at(-1);
      assert.equal(posted.body.content, '');
      assert.deepEqual(posted.body.mentions, ['cat_demo_a']);
      assert.equal(posted.body.contextAttachments.length, 2);
      assert.deepEqual(posted.body.contextAttachments[0], {
        v: 1,
        id: `work-annotation-${picAnnId}`,
        kind: 'quote',
        text: '图 1：系统架构 · 图上圈出的一处',
        comment: '架构图左上角改成全栈',
        source: {
          kind: 'work_annotation',
          contentRef: HTML_REF,
          ownerRevision: 6,
          picture: {
            name: '图 1：系统架构',
            index: 0,
            snapshotId,
            width: 1200,
            height: 800,
            region: { kind: 'image-region', x: 30, y: 40, width: 150, height: 48 },
          },
          title: '示例架构预览稿',
          reviewId,
          annotationId: picAnnId,
          annotationNumber: 1,
          recipientCatId: 'cat_demo_a',
        },
      });
      assert.deepEqual(posted.body.contextAttachments[1], {
        v: 1,
        id: `work-annotation-${textAnnId}`,
        kind: 'quote',
        text: '新版本段落',
        comment: '这里换个更口语的词',
        source: {
          kind: 'work_annotation',
          contentRef: HTML_REF,
          ownerRevision: 6,
          title: '示例架构预览稿',
          reviewId,
          annotationId: textAnnId,
          annotationNumber: 2,
          recipientCatId: 'cat_demo_a',
        },
      });

      // Verify SSE pushed the full host message carrying Message.notes and notesOnly: true.
      const sseMsg = await stream.waitFor((e) => e.event === 'message' && (e.data as any).message.id === sent.body.messageId);
      const msg = (sseMsg.data as any).message;
      assert.equal(msg.notesOnly, true);
      assert.equal(msg.text, '架构图左上角改成全栈\n这里换个更口语的词');
      assert.equal(msg.notes.length, 2);
      assert.equal(msg.notes[0].picture.snapshotSrc, `/v1/media?u=${encodeURIComponent(`/api/content-reviews/${reviewId}/snapshots/${snapshotId}`)}`);
      assert.deepEqual(msg.notes[0].picture.region, { kind: 'image-region', x: 30, y: 40, width: 150, height: 48 });
      assert.equal(msg.notes[1].picture, undefined);

      // 2. Send a reply note with extra user text (notesOnly must be omitted).
      const replySendId = randomUUID();
      const sentReply = await post(`/v1/conversations/${THREAD}/messages`, {
        clientId: replySendId,
        text: '顺便看下这条追问',
        mentions: ['cat_demo_a'],
        notes: [{ reviewId, annotationId: picAnnId, replyId: 'rep-send-1' }],
      });
      assert.equal(sentReply.status, 202);
      const replyPost = upstream.posts.at(-1);
      assert.equal(replyPost.body.contextAttachments[0].id, 'work-annotation-reply-rep-send-1');
      assert.equal(replyPost.body.contextAttachments[0].comment, '补充：字体也放大一号');
      assert.equal(replyPost.body.contextAttachments[0].source.replyId, 'rep-send-1');

      const conv = await get(`/v1/conversations/${THREAD}`);
      const storedReplyMsg = conv.body.messages.find((m: any) => m.id === sentReply.body.messageId);
      assert.equal(storedReplyMsg.text, '顺便看下这条追问');
      assert.equal(storedReplyMsg.notesOnly, undefined);
      assert.equal(storedReplyMsg.notes.length, 1);
      assert.equal(storedReplyMsg.notes[0].replyId, 'rep-send-1');

      // 2b. Send batched notes with per-note edited `body` and distinct `catId` recipients.
      const editedSend = await post(`/v1/conversations/${THREAD}/messages`, {
        clientId: randomUUID(),
        text: '',
        mentions: ['cat_demo_a', 'cat_demo_b'],
        notes: [
          { reviewId, annotationId: picAnnId, body: '改成红色高亮', catId: 'cat_demo_a' },
          { reviewId, annotationId: textAnnId, catId: 'cat_demo_b' },
        ],
      });
      assert.equal(editedSend.status, 202);
      const editedPost = upstream.posts.at(-1);
      assert.equal(editedPost.body.contextAttachments.length, 2);
      assert.equal(editedPost.body.contextAttachments[0].comment, '改成红色高亮');
      assert.equal(editedPost.body.contextAttachments[0].source.recipientCatId, 'cat_demo_a');
      assert.equal(editedPost.body.contextAttachments[1].comment, '这里换个更口语的词');
      assert.equal(editedPost.body.contextAttachments[1].source.recipientCatId, 'cat_demo_b');

      // 3. Retry semantics match quote: transient 503 then retry: true succeeds once and preserves idempotencyKey.
      let failOnce = true;
      upstream.state.refuseSend = () => (failOnce ? ((failOnce = false), { status: 503, body: { error: 'busy' } }) : undefined);
      const retryClientId = randomUUID();
      const retryBody = {
        clientId: retryClientId,
        text: '',
        mentions: ['cat_demo_a'],
        notes: [{ reviewId, annotationId: picAnnId }],
      };
      const firstTry = await post(`/v1/conversations/${THREAD}/messages`, retryBody);
      assert.deepEqual([firstTry.status, firstTry.body.code], [502, 'upstream_error']);
      const secondTry = await post(`/v1/conversations/${THREAD}/messages`, { ...retryBody, retry: true });
      assert.equal(secondTry.status, 202);
      // Plain resend after settled returns same messageId without re-posting to host.
      const beforePosts = upstream.posts.length;
      const thirdTry = await post(`/v1/conversations/${THREAD}/messages`, retryBody);
      assert.equal(thirdTry.status, 202);
      assert.equal(thirdTry.body.messageId, secondTry.body.messageId);
      assert.equal(upstream.posts.length, beforePosts);

      // 4. Validation & missing ledger/annotation/reply fail cleanly.
      for (const badNotes of [
        [],
        'nope',
        [{}],
        [{ reviewId: '../bad', annotationId: picAnnId }],
        [{ reviewId, annotationId: picAnnId }, { reviewId, annotationId: picAnnId }],
        [{ reviewId, annotationId: picAnnId, body: '   ' }],
        [{ reviewId, annotationId: picAnnId, body: 123 }],
        [{ reviewId, annotationId: picAnnId, body: 'a'.repeat(10_001) }],
        [{ reviewId, annotationId: picAnnId, catId: '../cat' }],
        [{ reviewId, annotationId: picAnnId, catId: '   ' }],
      ]) {
        const res = await post(`/v1/conversations/${THREAD}/messages`, { clientId: randomUUID(), text: '', notes: badNotes });
        assert.deepEqual([res.status, res.body.code], [400, 'bad_notes'], JSON.stringify(badNotes));
      }
      const missingRev = await post(`/v1/conversations/${THREAD}/messages`, {
        clientId: randomUUID(),
        text: '',
        notes: [{ reviewId: 'rev_does_not_exist', annotationId: picAnnId }],
      });
      assert.deepEqual([missingRev.status, missingRev.body.code], [404, 'note_not_found']);

      const missingRep = await post(`/v1/conversations/${THREAD}/messages`, {
        clientId: randomUUID(),
        text: '',
        notes: [{ reviewId, annotationId: picAnnId, replyId: 'rep_missing' }],
      });
      assert.deepEqual([missingRep.status, missingRep.body.code], [404, 'note_not_found']);

      const whisperWithNotes = await post(`/v1/conversations/${THREAD}/messages`, {
        clientId: randomUUID(),
        text: '',
        whisperTo: ['cat_demo_a'],
        notes: [{ reviewId, annotationId: picAnnId }],
      });
      assert.deepEqual([whisperWithNotes.status, whisperWithNotes.body.code], [400, 'bad_request']);
    } finally {
      stream.close();
    }
  });
});

test('/v1/media allows /api/content-reviews/<id>/snapshots/<64-hex> and rejects traversal or other review paths', async () => {
  const snapId = 'a'.repeat(64);
  const reviewId = 'workspace-review-' + '12'.repeat(32);
  const validPath = `/api/content-reviews/${reviewId}/snapshots/${snapId}`;
  await withGateway(
    {
      media: new Map([[validPath, { type: 'image/png', body: PNG_A, cache: 'private, no-store' }]]),
    },
    async ({ get, upstream }) => {
      const ok = await get(`/v1/media?u=${encodeURIComponent(validPath)}`);
      assert.equal(ok.status, 200);
      assert.equal(ok.headers['content-type'], 'image/png');
      assert.equal(ok.headers['cache-control'], 'private, no-store');
      assert.ok(Buffer.from(ok.body).equals(PNG_A));

      const badPaths = [
        `/api/content-reviews/../snapshots/${snapId}`,
        `/api/content-reviews/./snapshots/${snapId}`,
        `/api/content-reviews/a/b/snapshots/${snapId}`,
        `/api/content-reviews/${reviewId}/snapshots/${'a'.repeat(63)}`,
        `/api/content-reviews/${reviewId}/snapshots/${'A'.repeat(64)}`,
        `/api/content-reviews/${reviewId}/snapshots/${snapId}?x=1`,
        `/api/workspace/content-reviews/${reviewId}/snapshots/${snapId}`,
        `/api/content-reviews/${reviewId}/media?expectedSourceRevision=sha256:${snapId}`,
      ];
      const beforeReads = upstream.mediaReads.length;
      for (const bad of badPaths) {
        const res = await get(`/v1/media?u=${encodeURIComponent(bad)}`);
        assert.deepEqual([res.status, res.body.code], [400, 'bad_media_path'], bad);
      }
      assert.equal(upstream.mediaReads.length, beforeReads, 'invalid snapshot paths never reach host');
    },
  );
});

test('mapMessage preserves cat annotation reply notes without setting notesOnly and omits snapshotSrc for non-work file pictures', () => {
  const snapId = 'b'.repeat(64);
  const cats = (id: string) => ({ name: id === 'cat_demo_a' ? '示例猫甲' : id, model: 'Model A' });
  const catMsg = mapMessage(
    {
      id: 'msg_demo_cat_1',
      type: 'assistant',
      from: { kind: 'agent', catId: 'cat_demo_a' },
      catId: 'cat_demo_a',
      content: '已按圈出的位置修改完成。',
      timestamp: 1796000000000,
      contentBlocks: [
        { type: 'text', text: '已按圈出的位置修改完成。' },
        {
          type: 'context_attachment',
          attachment: {
            v: 1,
            id: 'work-annotation-reply-ann_1',
            kind: 'quote',
            text: '图 1 · 图上圈出的一处',
            source: {
              kind: 'work_annotation',
              contentRef: HTML_REF,
              ownerRevision: 6,
              title: '示例稿',
              reviewId: 'rev_demo_1',
              annotationId: 'ann_1',
              annotationNumber: 1,
              replyId: 'rep_1',
              picture: { name: '图 1', index: 0, snapshotId: snapId, width: 800, height: 600 },
            },
          },
        },
      ],
    },
    THREAD,
    cats,
  );
  assert.ok(catMsg);
  assert.equal(catMsg.text, '已按圈出的位置修改完成。');
  assert.equal(catMsg.notesOnly, undefined);
  assert.equal(catMsg.notes?.length, 1);
  assert.equal(catMsg.notes?.[0]?.picture?.snapshotSrc, `/v1/media?u=${encodeURIComponent(`/api/content-reviews/rev_demo_1/snapshots/${snapId}`)}`);

  const fileMsg = mapMessage(
    {
      id: 'msg_demo_file_1',
      type: 'user',
      from: { kind: 'user', userId: 'default-user' },
      catId: null,
      content: '',
      timestamp: 1796000001000,
      contentBlocks: [
        {
          type: 'context_attachment',
          attachment: {
            v: 1,
            id: 'work-annotation-ann_file',
            kind: 'quote',
            text: 'Diagram · 图上圈出的一处',
            comment: '修一下文档里的图',
            source: {
              kind: 'work_annotation',
              contentRef: `workspace-content:${'c'.repeat(64)}`,
              file: { worktreeId: 'wt_1', path: 'docs/arch.md', revision: `sha256:${'d'.repeat(64)}` },
              title: 'arch.md',
              reviewId: 'rev_file_1',
              annotationId: 'ann_file',
              picture: { name: 'Diagram', index: 0, snapshotId: snapId, width: 800, height: 600 },
            },
          },
        },
      ],
    },
    THREAD,
    cats,
  );
  assert.ok(fileMsg);
  assert.equal(fileMsg.notes?.[0]?.picture?.snapshotSrc, undefined, 'workspace file snapshot paths are not proxied under /api/content-reviews');
  assert.equal(fileMsg.notesOnly, true);
  assert.equal(fileMsg.text, '修一下文档里的图');
});

test('non-HTML work GET annotations stays compatible when no ledger exists', async () => {
  await withGateway(
    {
      publications: new Map([
        [
          IMG_REF,
          {
            asset: { contentRef: IMG_REF, ownerRevision: 1, mediaType: 'image/png' },
            currentOwnerRevision: 1,
            origin: { threadId: THREAD, title: '示例图片' },
          },
        ],
      ]),
    },
    async ({ get }) => {
      const res = await get(`/v1/works/${encodeURIComponent(IMG_REF)}/annotations?revision=1`);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { reviewId: null, revision: null, authorCatId: null, author: null, annotations: [] });
    },
  );
});
