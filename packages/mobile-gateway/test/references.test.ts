// Task 640 ⑨: workspace file reference resolution and read-only preview (protocol "Workspace file references in a message").
// All ids, paths and file contents here are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTextPreview,
  isAllowedMessageReference,
  isChatPathCandidate,
  splitRepoRelativePath,
} from '../src/http/reference-routes.ts';
import { DeviceRegistry } from '../src/pairing/devices.ts';
import { call } from './https-client.ts';
import { boot, MAIN, msg, state } from './integration-world.ts';

async function paired(s = state()) {
  const g = await boot(s);
  const { code } = await new DeviceRegistry(g.storage).createPairCode();
  const key = (await call(g.port, 'POST', '/v1/pair', { body: { code, deviceName: 'Example Phone', platform: 'ios' } })).body.deviceKey as string;
  return { ...g, key };
}

function assertNoHostMetadata(body: unknown): void {
  const raw = JSON.stringify(body);
  for (const forbidden of ['absolutePath', 'worktreeId', 'sha256']) {
    assert.equal(raw.includes(`"${forbidden}"`), false, `response must never expose ${forbidden}: ${raw}`);
  }
}

test('candidate filtering, trailing :line/:line:col stripping, and repo path splitting', () => {
  assert.equal(isChatPathCandidate('docs/x.md'), true);
  assert.equal(isChatPathCandidate('docs/x.md:12'), true);
  assert.equal(isChatPathCandidate('docs/x.md:12:4'), true);
  assert.equal(isChatPathCandidate('README.md'), true);
  assert.equal(isChatPathCandidate('https://example.com/docs/x.md'), false);
  assert.equal(isChatPathCandidate('file:///etc/passwd'), false);
  assert.equal(isChatPathCandidate('//network/share'), false);
  assert.equal(isChatPathCandidate('#heading'), false);
  assert.equal(isChatPathCandidate('docs/x.md\nsecret'), false);

  // Markdown link `[label](docs/x.md#L12)` allows `docs/x.md:12` and `docs/x.md:12:4`; missing path stays blocked.
  const linkMsg = '请看 [这个文件](docs/x.md#L12)、[说明](docs/My%20Guide.md#L3) 和 deadbeef1234。';
  assert.equal(isAllowedMessageReference('docs/x.md:12', linkMsg), true);
  assert.equal(isAllowedMessageReference('docs/x.md:12:4', linkMsg), true);
  assert.equal(isAllowedMessageReference('docs/My Guide.md:3', linkMsg), true, 'decoded reference matches percent-encoded Markdown link');
  assert.equal(isAllowedMessageReference('docs/My Guide.md:3', '这里没有这个文件'), false);
  assert.equal(isAllowedMessageReference('docs/x.md:12', '这条消息里没有提到那个路径'), false);
  assert.equal(isAllowedMessageReference('docs/other.md:12', linkMsg), false);
  assert.equal(isAllowedMessageReference('deadbeef1234', linkMsg), false, 'pure 7-40 hex commit SHA is not forwarded');
  assert.equal(isAllowedMessageReference('docs/x.md [wt:other]', linkMsg), false, 'cannot inject worktree selector');

  assert.deepEqual(splitRepoRelativePath('README.md'), { name: 'README.md', directory: '' });
  assert.deepEqual(splitRepoRelativePath('docs/x.md'), { name: 'x.md', directory: 'docs/' });
  assert.deepEqual(splitRepoRelativePath('packages/mobile-gateway/'), { name: 'mobile-gateway', directory: 'packages/' });
});

test('buildTextPreview enforces line windows, 24 KB UTF-8 line boundaries, and host truncation', () => {
  const lines200 = Array.from({ length: 200 }, (_, i) => `line-${i + 1}`).join('\n') + '\n';

  // No line: first 120 lines.
  const head = buildTextPreview(lines200, null, false);
  assert.equal(head.lineCount, 200);
  assert.equal(head.preview.startLine, 1);
  assert.equal(head.preview.lines.length, 120);
  assert.equal(head.preview.lines[0], 'line-1');
  assert.equal(head.preview.lines[119], 'line-120');
  assert.equal(head.preview.truncated, true);

  // With line=50: lines 30..130 (101 lines).
  const around50 = buildTextPreview(lines200, 50, false);
  assert.equal(around50.lineCount, 200);
  assert.equal(around50.preview.startLine, 30);
  assert.equal(around50.preview.lines.length, 101);
  assert.equal(around50.preview.lines[0], 'line-30');
  assert.equal(around50.preview.lines[100], 'line-130');
  assert.equal(around50.preview.truncated, true);

  // With line=10 on a short 50-line file: max(1, 10-20)=1 through 50, not truncated.
  const lines50 = Array.from({ length: 50 }, (_, i) => `row-${i + 1}`).join('\n');
  const short = buildTextPreview(lines50, 10, false);
  assert.equal(short.lineCount, 50);
  assert.equal(short.preview.startLine, 1);
  assert.equal(short.preview.lines.length, 50);
  assert.equal(short.preview.truncated, false);

  // Host-truncated file: lineCount is null and preview.truncated is true even for few lines.
  const hostCut = buildTextPreview('a\nb\nc\n', null, true);
  assert.equal(hostCut.lineCount, null);
  assert.equal(hostCut.preview.lines.length, 3);
  assert.equal(hostCut.preview.truncated, true);

  // 24 KB UTF-8 ceiling cuts cleanly at line boundary (multi-byte CJK chars = 3 bytes each).
  const wideLine = '猫'.repeat(1000); // 3000 UTF-8 bytes per line
  const wideContent = Array.from({ length: 20 }, () => wideLine).join('\n');
  const capped = buildTextPreview(wideContent, null, false);
  assert.equal(capped.lineCount, 20);
  assert.equal(capped.preview.truncated, true);
  assert.equal(capped.preview.lines.length, 8); // 8 * 3000 + 7 = 24007 <= 24576; 9th would be 27008
  assert.ok(Buffer.byteLength(capped.preview.lines.join('\n'), 'utf8') <= 24 * 1024);
  assert.ok(capped.preview.lines.every((l) => l === wideLine), 'cut only on line boundary');
});

test('POST …/references filters non-message, non-candidate, and commit hex refs; transforms targets without host metadata', async () => {
  const s = state();
  const messageText = [
    '看看 README.md、src/app.ts:42、packages/mobile-gateway/、docs/gone.md，',
    '还有 [这个文件](docs/x.md#L12)、[说明](docs/My%20Guide.md#L3)，提交 deadbeef1234，链接 https://example.com/a/b，',
    '以及 fake-commit-ref、fake-gh-ref 和 /outside/unlinked.ts。',
  ].join('\n');
  const m1 = msg(MAIN, 'opus55', 1_800_000_000_000, { id: 'msg_demo_refs', content: messageText });
  const mNoLink = msg(MAIN, 'opus55', 1_800_000_000_100, { id: 'msg_demo_nolink', content: '这里什么路径都没写' });
  s.messages.set(MAIN, [...(s.messages.get(MAIN) ?? []), m1, mNoLink]);

  const hostBatches: any[] = [];
  s.todoRoute = ({ method, path, body }) => {
    if (method === 'POST' && path === '/api/workspace/chat-references') {
      hostBatches.push(body);
      const refs: string[] = body.groups[0].references;
      return {
        status: 200,
        body: {
          groups: [
            {
              threadId: body.groups[0].threadId,
              results: refs.map((reference) => {
                if (reference === 'README.md') {
                  return {
                    reference,
                    target: {
                      kind: 'file',
                      entryType: 'file',
                      worktreeId: 'wt-main',
                      path: 'README.md',
                      absolutePath: '/Users/example/repo/README.md',
                      line: null,
                      mime: 'text/markdown',
                      size: 512,
                      modifiedAt: '2027-01-01T00:00:00.000Z',
                    },
                  };
                }
                if (reference === 'src/app.ts:42') {
                  return {
                    reference,
                    target: {
                      kind: 'file',
                      entryType: 'file',
                      worktreeId: 'wt-main',
                      path: 'src/app.ts',
                      absolutePath: '/Users/example/repo/src/app.ts',
                      line: 42,
                      mime: 'text/typescript',
                      size: 2048,
                      modifiedAt: '2027-01-01T01:00:00.000Z',
                    },
                  };
                }
                if (reference === 'docs/x.md:12') {
                  return {
                    reference,
                    target: {
                      kind: 'file',
                      entryType: 'file',
                      worktreeId: 'wt-main',
                      path: 'docs/x.md',
                      absolutePath: '/Users/example/repo/docs/x.md',
                      line: 12,
                      mime: 'text/markdown',
                      size: 900,
                      modifiedAt: '2027-01-01T02:00:00.000Z',
                    },
                  };
                }
                if (reference === 'docs/My Guide.md:3') {
                  return {
                    reference,
                    target: {
                      kind: 'file',
                      entryType: 'file',
                      worktreeId: 'wt-main',
                      path: 'docs/My Guide.md',
                      absolutePath: '/Users/example/repo/docs/My Guide.md',
                      line: 3,
                      mime: 'text/markdown',
                      size: 320,
                      modifiedAt: '2027-01-01T02:30:00.000Z',
                    },
                  };
                }
                if (reference === 'packages/mobile-gateway/') {
                  return {
                    reference,
                    target: {
                      kind: 'file',
                      entryType: 'directory',
                      worktreeId: 'wt-main',
                      path: 'packages/mobile-gateway',
                      absolutePath: '/Users/example/repo/packages/mobile-gateway',
                      line: null,
                      mime: 'inode/directory',
                      size: 0,
                      modifiedAt: '2027-01-01T03:00:00.000Z',
                    },
                  };
                }
                if (reference === 'docs/gone.md') {
                  return { reference, target: { kind: 'missing' } };
                }
                if (reference === '/outside/unlinked.ts') {
                  return { reference, target: null, canConnectDirectory: true };
                }
                if (reference === 'fake-commit-ref') {
                  return { reference, target: { kind: 'commit', worktreeId: 'wt-main', sha: 'a'.repeat(40), title: 'example commit' } };
                }
                return { reference, target: { kind: 'github', repo: 'example/repo', number: 9, objectType: 'pull', url: 'https://github.com/example/repo/pull/9' } };
              }),
            },
          ],
        },
      };
    }
    return undefined;
  };

  const g = await paired(s);
  try {
    const refsPath = (conv: string, mid: string) =>
      `/v1/conversations/${encodeURIComponent(conv)}/messages/${encodeURIComponent(mid)}/references`;

    const requested = [
      'README.md',
      'secret/not-in-message.ts',
      'src/app.ts:42',
      'docs/x.md:12',
      'docs/My Guide.md:3',
      'deadbeef1234',
      'https://example.com/a/b',
      'packages/mobile-gateway/',
      'docs/gone.md',
      '/outside/unlinked.ts',
      'fake-commit-ref',
      'fake-gh-ref',
      'README.md', // duplicate to verify dedup on host + original order on reply
    ];

    const res = await call(g.port, 'POST', refsPath(MAIN, 'msg_demo_refs'), { key: g.key, body: { references: requested } });
    assert.equal(res.status, 200);
    assertNoHostMetadata(res.body);

    // Host only received allowed & deduplicated candidates.
    assert.equal(hostBatches.length, 1);
    assert.deepEqual(hostBatches[0], {
      groups: [
        {
          threadId: MAIN,
          references: ['README.md', 'src/app.ts:42', 'docs/x.md:12', 'docs/My Guide.md:3', 'packages/mobile-gateway/', 'docs/gone.md', '/outside/unlinked.ts', 'fake-commit-ref', 'fake-gh-ref'],
        },
      ],
    });

    assert.deepEqual(res.body.results, [
      {
        reference: 'README.md',
        target: { kind: 'file', name: 'README.md', directory: '', line: null, mime: 'text/markdown', size: 512, modifiedAt: '2027-01-01T00:00:00.000Z' },
      },
      { reference: 'secret/not-in-message.ts', target: null },
      {
        reference: 'src/app.ts:42',
        target: { kind: 'file', name: 'app.ts', directory: 'src/', line: 42, mime: 'text/typescript', size: 2048, modifiedAt: '2027-01-01T01:00:00.000Z' },
      },
      {
        reference: 'docs/x.md:12',
        target: { kind: 'file', name: 'x.md', directory: 'docs/', line: 12, mime: 'text/markdown', size: 900, modifiedAt: '2027-01-01T02:00:00.000Z' },
      },
      {
        reference: 'docs/My Guide.md:3',
        target: { kind: 'file', name: 'My Guide.md', directory: 'docs/', line: 3, mime: 'text/markdown', size: 320, modifiedAt: '2027-01-01T02:30:00.000Z' },
      },
      { reference: 'deadbeef1234', target: null },
      { reference: 'https://example.com/a/b', target: null },
      {
        reference: 'packages/mobile-gateway/',
        target: { kind: 'directory', name: 'mobile-gateway', directory: 'packages/', line: null, mime: 'inode/directory', size: 0, modifiedAt: '2027-01-01T03:00:00.000Z' },
      },
      { reference: 'docs/gone.md', target: { kind: 'missing' } },
      { reference: '/outside/unlinked.ts', target: null },
      { reference: 'fake-commit-ref', target: null },
      { reference: 'fake-gh-ref', target: null },
      {
        reference: 'README.md',
        target: { kind: 'file', name: 'README.md', directory: '', line: null, mime: 'text/markdown', size: 512, modifiedAt: '2027-01-01T00:00:00.000Z' },
      },
    ]);

    // When message does NOT contain `docs/x.md`, `docs/x.md:12` is rejected without calling the host.
    const noLinkRes = await call(g.port, 'POST', refsPath(MAIN, 'msg_demo_nolink'), {
      key: g.key,
      body: { references: ['docs/x.md:12', 'deadbeef'] },
    });
    assert.equal(noLinkRes.status, 200);
    assert.deepEqual(noLinkRes.body.results, [
      { reference: 'docs/x.md:12', target: null },
      { reference: 'deadbeef', target: null },
    ]);
    assert.equal(hostBatches.length, 1, 'all-rejected batch never contacts host');
  } finally {
    await g.close();
  }
});

test('GET …/references/preview serves line windows, 24 KB truncation, binary, directory, missing, and error mappings', async () => {
  const s = state();
  const messageText =
    '文件：src/long.ts:50、src/wide.ts、assets/logo.png、packages/mobile-gateway/、docs/missing.md、docs/raced.md、docs/secret.md、docs/hostcut.txt、docs/unknown.md、[链接](docs/x.md#L12)、[说明](docs/My%20Guide.md#L3) 和 deadbeef12。';
  s.messages.set(MAIN, [
    ...(s.messages.get(MAIN) ?? []),
    msg(MAIN, 'opus55', 1_800_000_000_000, { id: 'msg_demo_preview', content: messageText }),
  ]);

  const longBody = Array.from({ length: 200 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n') + '\n';
  const wideBody = Array.from({ length: 20 }, (_, i) => `// ${i + 1} ` + 'x'.repeat(2000)).join('\n');
  let hostMode: 'ok' | 'refs_503' | 'file_503' = 'ok';
  const fileReads: string[] = [];

  s.todoRoute = ({ method, path, query, body }) => {
    if (method === 'POST' && path === '/api/workspace/chat-references') {
      if (hostMode === 'refs_503') return { status: 503, body: { error: 'workspace_unavailable' } };
      const ref: string = body.groups[0].references[0];
      const map: Record<string, any> = {
        'src/long.ts:50': { kind: 'file', entryType: 'file', worktreeId: 'wt-1', path: 'src/long.ts', absolutePath: '/abs/src/long.ts', line: 50, mime: 'text/typescript', size: longBody.length, modifiedAt: '2027-01-01T00:00:00.000Z' },
        'src/wide.ts': { kind: 'file', entryType: 'file', worktreeId: 'wt-1', path: 'src/wide.ts', absolutePath: '/abs/src/wide.ts', line: null, mime: 'text/typescript', size: wideBody.length, modifiedAt: '2027-01-01T00:00:00.000Z' },
        'assets/logo.png': { kind: 'file', entryType: 'file', worktreeId: 'wt-1', path: 'assets/logo.png', absolutePath: '/abs/assets/logo.png', line: null, mime: 'image/png', size: 1024, modifiedAt: '2027-01-01T00:00:00.000Z' },
        'packages/mobile-gateway/': { kind: 'file', entryType: 'directory', worktreeId: 'wt-1', path: 'packages/mobile-gateway', absolutePath: '/abs/packages/mobile-gateway', line: null, mime: 'inode/directory', size: 0, modifiedAt: '2027-01-01T00:00:00.000Z' },
        'docs/missing.md': { kind: 'missing' },
        'docs/raced.md': { kind: 'file', entryType: 'file', worktreeId: 'wt-1', path: 'docs/raced.md', absolutePath: '/abs/docs/raced.md', line: null, mime: 'text/markdown', size: 10, modifiedAt: '2027-01-01T00:00:00.000Z' },
        'docs/secret.md': { kind: 'file', entryType: 'file', worktreeId: 'wt-1', path: 'docs/secret.md', absolutePath: '/abs/docs/secret.md', line: null, mime: 'text/markdown', size: 10, modifiedAt: '2027-01-01T00:00:00.000Z' },
        'docs/hostcut.txt': { kind: 'file', entryType: 'file', worktreeId: 'wt-1', path: 'docs/hostcut.txt', absolutePath: '/abs/docs/hostcut.txt', line: null, mime: 'text/plain', size: 500_000, modifiedAt: '2027-01-01T00:00:00.000Z' },
        'docs/x.md:12': { kind: 'file', entryType: 'file', worktreeId: 'wt-1', path: 'docs/x.md', absolutePath: '/abs/docs/x.md', line: 12, mime: 'text/markdown', size: 30, modifiedAt: '2027-01-01T00:00:00.000Z' },
        'docs/My Guide.md:3': { kind: 'file', entryType: 'file', worktreeId: 'wt-1', path: 'docs/My Guide.md', absolutePath: '/abs/docs/My Guide.md', line: 3, mime: 'text/markdown', size: 24, modifiedAt: '2027-01-01T00:00:00.000Z' },
      };
      return { status: 200, body: { groups: [{ threadId: MAIN, results: [{ reference: ref, target: map[ref] ?? null }] }] } };
    }
    if (method === 'GET' && path === '/api/workspace/file') {
      const p = query.get('path') ?? '';
      fileReads.push(`${query.get('worktreeId')}:${p}`);
      if (hostMode === 'file_503') return { status: 503, body: { error: 'unavailable' } };
      if (p === 'src/long.ts') {
        return { status: 200, body: { path: p, absolutePath: `/abs/${p}`, content: longBody, sha256: 'deadbeef', size: longBody.length, mime: 'text/typescript', truncated: false, binary: false } };
      }
      if (p === 'src/wide.ts') {
        return { status: 200, body: { path: p, absolutePath: `/abs/${p}`, content: wideBody, sha256: 'deadbeef', size: wideBody.length, mime: 'text/typescript', truncated: false, binary: false } };
      }
      if (p === 'assets/logo.png') {
        return { status: 200, body: { path: p, absolutePath: `/abs/${p}`, content: '', sha256: 'deadbeef', size: 1024, mime: 'image/png', truncated: false, binary: true } };
      }
      if (p === 'docs/hostcut.txt') {
        return { status: 200, body: { path: p, absolutePath: `/abs/${p}`, content: 'first\nsecond\n', sha256: 'deadbeef', size: 500_000, mime: 'text/plain', truncated: true, binary: false } };
      }
      if (p === 'docs/x.md') {
        return { status: 200, body: { path: p, absolutePath: `/abs/${p}`, content: 'hello\nworld\n', sha256: 'deadbeef', size: 12, mime: 'text/markdown', truncated: false, binary: false } };
      }
      if (p === 'docs/My Guide.md') {
        return { status: 200, body: { path: p, absolutePath: `/abs/${p}`, content: '# Guide\n\nline 3\n', sha256: 'deadbeef', size: 16, mime: 'text/markdown', truncated: false, binary: false } };
      }
      if (p === 'docs/raced.md') return { status: 404, body: { error: 'File not found' } };
      if (p === 'docs/secret.md') return { status: 403, body: { error: 'Access denied' } };
    }
    return undefined;
  };

  const g = await paired(s);
  try {
    const previewUrl = (ref: string, conv = MAIN, mid = 'msg_demo_preview') =>
      `/v1/conversations/${encodeURIComponent(conv)}/messages/${encodeURIComponent(mid)}/references/preview?reference=${encodeURIComponent(ref)}`;

    // 1. Line window (line=50 -> 30..130) & no host metadata.
    const longRes = await call(g.port, 'GET', previewUrl('src/long.ts:50'), { key: g.key });
    assert.equal(longRes.status, 200);
    assertNoHostMetadata(longRes.body);
    assert.equal(longRes.body.kind, 'file');
    assert.equal(longRes.body.name, 'long.ts');
    assert.equal(longRes.body.directory, 'src/');
    assert.equal(longRes.body.line, 50);
    assert.equal(longRes.body.lineCount, 200);
    assert.equal(longRes.body.preview.startLine, 30);
    assert.equal(longRes.body.preview.lines.length, 101);
    assert.equal(longRes.body.preview.lines[0], 'const line30 = 30;');
    assert.equal(longRes.body.preview.lines[100], 'const line130 = 130;');
    assert.equal(longRes.body.preview.truncated, true);

    // 2. 24 KB line-boundary truncation.
    const wideRes = await call(g.port, 'GET', previewUrl('src/wide.ts'), { key: g.key });
    assert.equal(wideRes.status, 200);
    assertNoHostMetadata(wideRes.body);
    assert.equal(wideRes.body.lineCount, 20);
    assert.equal(wideRes.body.preview.truncated, true);
    assert.ok(wideRes.body.preview.lines.length < 20);
    assert.ok(Buffer.byteLength(wideRes.body.preview.lines.join('\n'), 'utf8') <= 24 * 1024);

    // 3. Binary file.
    const binRes = await call(g.port, 'GET', previewUrl('assets/logo.png'), { key: g.key });
    assert.equal(binRes.status, 200);
    assertNoHostMetadata(binRes.body);
    assert.deepEqual(binRes.body, {
      kind: 'file',
      name: 'logo.png',
      directory: 'assets/',
      line: null,
      mime: 'image/png',
      size: 1024,
      modifiedAt: '2027-01-01T00:00:00.000Z',
      lineCount: null,
      preview: null,
      reason: 'binary',
    });

    // 4. Host-truncated file -> lineCount: null, preview.truncated: true.
    const cutRes = await call(g.port, 'GET', previewUrl('docs/hostcut.txt'), { key: g.key });
    assert.equal(cutRes.status, 200);
    assert.equal(cutRes.body.lineCount, null);
    assert.equal(cutRes.body.preview.truncated, true);

    // 5. Markdown link `#L12` -> `docs/x.md:12` and encoded link `docs/My%20Guide.md#L3` -> `docs/My Guide.md:3` allowed on preview too.
    const linkRes = await call(g.port, 'GET', previewUrl('docs/x.md:12'), { key: g.key });
    assert.equal(linkRes.status, 200);
    assert.equal(linkRes.body.name, 'x.md');
    assert.equal(linkRes.body.directory, 'docs/');
    assert.equal(linkRes.body.line, 12);

    const encodedLinkRes = await call(g.port, 'GET', previewUrl('docs/My Guide.md:3'), { key: g.key });
    assert.equal(encodedLinkRes.status, 200);
    assert.equal(encodedLinkRes.body.name, 'My Guide.md');
    assert.equal(encodedLinkRes.body.directory, 'docs/');
    assert.equal(encodedLinkRes.body.line, 3);

    // 6. Directory -> does not call /api/workspace/file.
    const readsBeforeDir = fileReads.length;
    const dirRes = await call(g.port, 'GET', previewUrl('packages/mobile-gateway/'), { key: g.key });
    assert.equal(dirRes.status, 200);
    assertNoHostMetadata(dirRes.body);
    assert.deepEqual(dirRes.body, { kind: 'directory', name: 'mobile-gateway', directory: 'packages/' });
    assert.equal(fileReads.length, readsBeforeDir);

    // 7. Missing from chat-references and 404 from /api/workspace/file -> both {kind: 'missing'}.
    const missingRes = await call(g.port, 'GET', previewUrl('docs/missing.md'), { key: g.key });
    assert.equal(missingRes.status, 200);
    assert.deepEqual(missingRes.body, { kind: 'missing' });

    const racedRes = await call(g.port, 'GET', previewUrl('docs/raced.md'), { key: g.key });
    assert.equal(racedRes.status, 200);
    assert.deepEqual(racedRes.body, { kind: 'missing' });

    // 8. 403 from /api/workspace/file -> 403 file_access_denied.
    const deniedRes = await call(g.port, 'GET', previewUrl('docs/secret.md'), { key: g.key });
    assert.equal(deniedRes.status, 403);
    assert.equal(deniedRes.body.code, 'file_access_denied');

    // 9. Not in message / commit hex -> 404 reference_not_found without touching host.
    const callsBeforeBlocked = g.upstream.todoCalls.length;
    for (const bad of ['src/not-in-msg.ts', 'deadbeef12', 'https://example.com/a']) {
      const blocked = await call(g.port, 'GET', previewUrl(bad), { key: g.key });
      assert.equal(blocked.status, 404, bad);
      assert.equal(blocked.body.code, 'reference_not_found', bad);
    }
    assert.equal(g.upstream.todoCalls.length, callsBeforeBlocked);

    // 10. Host 503 on chat-references and on /api/workspace/file -> 503 workspace_unavailable.
    hostMode = 'refs_503';
    const ref503 = await call(g.port, 'GET', previewUrl('src/long.ts:50'), { key: g.key });
    assert.equal(ref503.status, 503);
    assert.equal(ref503.body.code, 'workspace_unavailable');

    const batch503 = await call(g.port, 'POST', `/v1/conversations/${MAIN}/messages/msg_demo_preview/references`, {
      key: g.key,
      body: { references: ['src/long.ts:50'] },
    });
    assert.equal(batch503.status, 503);
    assert.equal(batch503.body.code, 'workspace_unavailable');

    hostMode = 'file_503';
    const file503 = await call(g.port, 'GET', previewUrl('src/long.ts:50'), { key: g.key });
    assert.equal(file503.status, 503);
    assert.equal(file503.body.code, 'workspace_unavailable');

    // 11. Host returns null for an in-message reference -> 404 reference_not_found.
    hostMode = 'ok';
    const unresolved = await call(g.port, 'GET', previewUrl('docs/unknown.md'), { key: g.key });
    assert.equal(unresolved.status, 404);
    assert.equal(unresolved.body.code, 'reference_not_found');

    // 12. Host drops socket on /api/workspace/file -> 503 workspace_unavailable.
    s.heldRoute = ({ method, path, raw }) => {
      if (method === 'GET' && path === '/api/workspace/file') {
        raw.socket.destroy();
        return true;
      }
      return false;
    };
    const dropped = await call(g.port, 'GET', previewUrl('src/long.ts:50'), { key: g.key });
    assert.equal(dropped.status, 503);
    assert.equal(dropped.body.code, 'workspace_unavailable');
  } finally {
    await g.close();
  }
});

test('reference routes enforce auth, methods, message/conversation existence, and input limits', async () => {
  const s = state();
  s.messages.set(MAIN, [
    ...(s.messages.get(MAIN) ?? []),
    msg(MAIN, 'opus55', 1_800_000_000_000, { id: 'msg_demo_valid', content: 'README.md' }),
  ]);
  const g = await paired(s);
  try {
    const refs = (conv: string, mid: string) =>
      `/v1/conversations/${encodeURIComponent(conv)}/messages/${encodeURIComponent(mid)}/references`;
    const preview = (conv: string, mid: string, qs: string) =>
      `/v1/conversations/${encodeURIComponent(conv)}/messages/${encodeURIComponent(mid)}/references/preview${qs}`;

    // Auth required.
    assert.equal((await call(g.port, 'POST', refs(MAIN, 'msg_demo_valid'), { body: { references: ['README.md'] } })).status, 401);
    assert.equal((await call(g.port, 'GET', preview(MAIN, 'msg_demo_valid', '?reference=README.md'))).status, 401);

    // Methods enforced.
    assert.equal((await call(g.port, 'GET', refs(MAIN, 'msg_demo_valid'), { key: g.key })).status, 405);
    assert.equal((await call(g.port, 'POST', preview(MAIN, 'msg_demo_valid', '?reference=README.md'), { key: g.key, body: {} })).status, 405);

    // Bad input rejected 400 before hitting upstream.
    for (const body of [{}, { references: [] }, { references: [''] }, { references: ['x'.repeat(2049)] }, { references: Array.from({ length: 65 }, (_, i) => `a${i}.ts`) }]) {
      assert.equal((await call(g.port, 'POST', refs(MAIN, 'msg_demo_valid'), { key: g.key, body })).status, 400, JSON.stringify(body));
    }
    for (const qs of ['', '?reference=', '?reference=a&extra=1', `?reference=${'x'.repeat(2049)}`]) {
      assert.equal((await call(g.port, 'GET', preview(MAIN, 'msg_demo_valid', qs), { key: g.key })).status, 400, qs);
    }

    // Missing message -> 404 message_not_found; missing conversation -> 404 conversation_not_found.
    const goneMsg = await call(g.port, 'POST', refs(MAIN, 'msg_demo_missing'), { key: g.key, body: { references: ['README.md'] } });
    assert.equal(goneMsg.status, 404);
    assert.equal(goneMsg.body.code, 'message_not_found');

    const gonePreviewMsg = await call(g.port, 'GET', preview(MAIN, 'msg_demo_missing', '?reference=README.md'), { key: g.key });
    assert.equal(gonePreviewMsg.status, 404);
    assert.equal(gonePreviewMsg.body.code, 'message_not_found');

    const goneConv = await call(g.port, 'POST', refs('thread_demo_missing', 'msg_demo_valid'), { key: g.key, body: { references: ['README.md'] } });
    assert.equal(goneConv.status, 404);
    assert.equal(goneConv.body.code, 'conversation_not_found');
  } finally {
    await g.close();
  }
});
