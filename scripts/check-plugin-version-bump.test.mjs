import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_UNPUBLISHED_PLUGIN_PATHS,
  checkPluginVersionBumps,
  findUnbumpedChangedPlugins,
  formatUnbumpedPluginsError,
  isPackagedPluginFile,
  validateUnpublishedPluginPaths,
} from './check-plugin-version-bump.mjs';
import { ownPublishMembers } from './own-publish-members.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const scriptPath = new URL('./check-plugin-version-bump.mjs', import.meta.url).pathname;

function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim();
}

async function writePlugin(repoDir, dir, { pluginId, version, contractVersion = '0.1.0', extraFiles = {} }) {
  const pkgDir = join(repoDir, 'packages', dir);
  await mkdir(join(pkgDir, 'src'), { recursive: true });
  await writeFile(
    join(pkgDir, 'package.json'),
    JSON.stringify(
      {
        name: `@clowder-ai/${dir}`,
        version,
        type: 'module',
        main: './dist/index.js',
        files: ['dist', 'plugin.yaml', 'README.md', 'assets'],
      },
      null,
      2,
    ) + '\n',
  );
  await writeFile(
    join(pkgDir, 'plugin.yaml'),
    [
      `pluginId: ${pluginId}`,
      `version: ${version}`,
      `contractVersion: ${contractVersion}`,
      `name: ${dir}`,
      `description: Test plugin ${dir}`,
      'runtime:',
      '  kind: node',
      '  entrypoint: dist/index.js',
    ].join('\n') + '\n',
  );
  await writeFile(join(pkgDir, 'src', 'index.ts'), `export const version = ${JSON.stringify(version)};\n`);
  for (const [relPath, content] of Object.entries(extraFiles)) {
    const full = join(pkgDir, relPath);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content);
  }
}

async function initTempRepo(t) {
  const repoDir = await mkdtemp(join(tmpdir(), 'plugin-version-bump-test-'));
  t.after(() => rm(repoDir, { recursive: true, force: true }));
  git(['init', '-b', 'main'], repoDir);
  git(['config', 'user.email', 'test@example.com'], repoDir);
  git(['config', 'user.name', 'Test User'], repoDir);
  return repoDir;
}

const passThroughValidateManifest = (raw) => ({ valid: true, manifest: raw, errors: [] });

test('isPackagedPluginFile fails closed: excludes only tests, .gitignore, and declared unpublished paths', () => {
  // Always excluded test directories, test/spec files, and .gitignore
  assert.equal(isPackagedPluginFile('companion', 'test/gang.browser.mjs'), false);
  assert.equal(isPackagedPluginFile('companion', 'tests/integration/walk.ts'), false);
  assert.equal(isPackagedPluginFile('companion', 'src/__tests__/foo.ts'), false);
  assert.equal(isPackagedPluginFile('companion', 'src/test/fixture.json'), false);
  assert.equal(isPackagedPluginFile('github-operations', 'src/notification-filter.test.ts'), false);
  assert.equal(isPackagedPluginFile('github-operations', 'src/notification-filter.spec.mjs'), false);
  assert.equal(isPackagedPluginFile('cat-friends', 'page/main.test.browser.ts'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'tsconfig.test.json'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', '.gitignore'), false);

  // Explicit entries declared in scripts/release-catalog-unpublished.json
  assert.equal(isPackagedPluginFile('mobile-gateway', 'ios/CatCafe/AppModel.swift'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'ios/DevMock/mock_gateway.py'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'protocol/PROTOCOL.md'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/sync-shell-copy.mjs'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/sync-shell-copy.d.mts'), false);
  assert.equal(isPackagedPluginFile('companion', 'archive/old/README.md'), false);
  assert.equal(isPackagedPluginFile('companion', 'preview/index.html'), false);
  assert.equal(isPackagedPluginFile('companion', 'scripts/preview.mjs'), false);
  assert.equal(isPackagedPluginFile('storage-governance', 'scripts/preview.mjs'), false);
  assert.equal(isPackagedPluginFile('xiangqi', 'scripts/host-interaction-preview.mjs'), false);

  // Prefix boundaries and plugin scoping must not over-match
  assert.equal(isPackagedPluginFile('mobile-gateway', 'ios-extra/helper.ts'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/ios/helper.ts'), true);
  assert.equal(isPackagedPluginFile('cat-friends', 'ios/helper.ts'), true);
  assert.equal(isPackagedPluginFile('genoffice-docx', 'preview/main.ts'), true);

  // Anything unlisted ALWAYS counts as packaged (fail-closed regardless of how build scripts are written)
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/model/messages.ts'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/build.mjs'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'templates/dynamic.hbs'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'locales/zh.json'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'README.md'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'plugin.yaml'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'package.json'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'npm-shrinkwrap.json'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'assets/icon.svg'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/test-utils.ts'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/testing/helper.ts'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/contest.ts'), true);
  assert.equal(isPackagedPluginFile('companion', 'assets/skins/naigai/world.json'), true);
  assert.equal(isPackagedPluginFile('companion', 'scripts/build.mjs'), true);
});

test('validateUnpublishedPluginPaths rejects unsafe entries and required package files', () => {
  assert.deepEqual(
    validateUnpublishedPluginPaths({ 'mobile-gateway': ['ios/', 'scripts/sync-shell-copy.mjs'] }),
    { 'mobile-gateway': ['ios/', 'scripts/sync-shell-copy.mjs'] },
  );
  for (const invalid of [
    { '../escape': ['foo'] },
    { 'mobile-gateway': ['/abs/path'] },
    { 'mobile-gateway': ['../outside'] },
    { 'mobile-gateway': ['scripts/*.mjs'] },
    { 'mobile-gateway': ['package.json'] },
    { 'mobile-gateway': ['plugin.yaml'] },
    { 'mobile-gateway': ['npm-shrinkwrap.json'] },
    { 'mobile-gateway': ['.npmignore'] },
  ]) {
    assert.throws(() => validateUnpublishedPluginPaths(invalid));
  }
});

test('findUnbumpedChangedPlugins flags unchanged/downgraded versions and allows bumped, test-only, unpublished, new, or ineligible changes', () => {
  const eligiblePlugins = [
    { dir: 'mobile-gateway', pluginId: 'official.mobile-gateway', version: '0.1.0-alpha.0', hasShrinkwrap: true },
    { dir: 'cat-friends', pluginId: 'official.cat-friends', version: '0.1.0-alpha.33', hasShrinkwrap: true },
    { dir: 'companion', pluginId: 'official.companion', version: '0.1.0-alpha.63', hasShrinkwrap: false },
    { dir: 'brand-new', pluginId: 'official.brand-new', version: '0.1.0-alpha.0', hasShrinkwrap: false },
    { dir: 'downgraded', pluginId: 'official.downgraded', version: '0.1.0-alpha.1', hasShrinkwrap: false },
  ];
  const baseVersions = new Map([
    ['mobile-gateway', '0.1.0-alpha.0'],
    ['cat-friends', '0.1.0-alpha.32'],
    ['companion', '0.1.0-alpha.63'],
    ['brand-new', null],
    ['downgraded', '0.1.0-alpha.2'],
  ]);

  const violations = findUnbumpedChangedPlugins({
    eligiblePlugins,
    changedFiles: [
      'packages/mobile-gateway/src/model/messages.ts',
      'packages/mobile-gateway/ios/CatCafe/AppModel.swift',
      'packages/mobile-gateway/scripts/sync-shell-copy.mjs',
      'packages/mobile-gateway/test/messages.test.ts',
      'packages/cat-friends/src/post.ts',
      'packages/cat-friends/package.json',
      'packages/cat-friends/plugin.yaml',
      'packages/companion/test/gang.browser.mjs',
      'packages/companion/preview/index.html',
      'packages/brand-new/src/index.ts',
      'packages/downgraded/src/index.ts',
      'packages/agent-codex/src/adapter.mjs',
      'packages/memory-plugin/src/index.ts',
      'packages/plugin-sdk/src/index.ts',
      'scripts/release-catalog.mjs',
    ],
    readBaseVersion: (dir) => baseVersions.get(dir) ?? null,
  });

  assert.deepEqual(
    violations.map((v) => ({
      dir: v.dir,
      pluginId: v.pluginId,
      baseVersion: v.baseVersion,
      headVersion: v.headVersion,
      packagedFiles: v.packagedFiles,
    })),
    [
      {
        dir: 'downgraded',
        pluginId: 'official.downgraded',
        baseVersion: '0.1.0-alpha.2',
        headVersion: '0.1.0-alpha.1',
        packagedFiles: ['packages/downgraded/src/index.ts'],
      },
      {
        dir: 'mobile-gateway',
        pluginId: 'official.mobile-gateway',
        baseVersion: '0.1.0-alpha.0',
        headVersion: '0.1.0-alpha.0',
        packagedFiles: ['packages/mobile-gateway/src/model/messages.ts'],
      },
    ],
  );

  const errorText = formatUnbumpedPluginsError(violations);
  assert.match(errorText, /official\.mobile-gateway/);
  assert.match(errorText, /packages\/mobile-gateway\/package\.json/);
  assert.match(errorText, /packages\/mobile-gateway\/plugin\.yaml/);
  assert.match(errorText, /npm-shrinkwrap\.json/);
});

test('checkPluginVersionBumps enforces merge-base diff with committed unpublished-paths manifest in a real git repo', async (t) => {
  const repoDir = await initTempRepo(t);
  await mkdir(join(repoDir, 'scripts'), { recursive: true });
  await writeFile(
    join(repoDir, 'scripts/release-catalog-unpublished.json'),
    JSON.stringify(
      {
        'mobile-gateway': ['ios/', 'protocol/', 'scripts/sync-shell-copy.mjs'],
      },
      null,
      2,
    ) + '\n',
  );
  await writePlugin(repoDir, 'mobile-gateway', {
    pluginId: 'official.mobile-gateway',
    version: '0.1.0-alpha.0',
    extraFiles: {
      'scripts/build.mjs': "const SRC_DIR = 'src'; void SRC_DIR;\n",
      'scripts/sync-shell-copy.mjs': 'export const v = 1;\n',
      'protocol/PROTOCOL.md': '# Protocol v1\n',
      'ios/App.swift': 'let v = 1\n',
      'assets/icon.svg': '<svg/>\n',
      'test/basic.test.ts': 'export const ok = true;\n',
      '.gitignore': 'dist/\n',
    },
  });
  await writePlugin(repoDir, 'companion', {
    pluginId: 'official.companion',
    version: '0.1.0-alpha.63',
    extraFiles: {
      'test/gang.browser.mjs': 'export const steps = 1500;\n',
    },
  });
  await writePlugin(repoDir, 'agent-codex', {
    pluginId: 'official.agent-codex',
    version: '0.1.0-alpha.1',
  });
  git(['add', '.'], repoDir);
  git(['commit', '-m', 'base'], repoDir);
  const baseSha = git(['rev-parse', 'HEAD'], repoDir);

  // Branch from base, then advance main with an unrelated plugin change to verify true merge-base behavior.
  git(['checkout', '-b', 'pr-branch'], repoDir);
  git(['checkout', 'main'], repoDir);
  await writePlugin(repoDir, 'companion', {
    pluginId: 'official.companion',
    version: '0.1.0-alpha.63',
    extraFiles: { 'src/unrelated-on-main.ts': 'export const m = 1;\n' },
  });
  git(['add', '.'], repoDir);
  git(['commit', '-m', 'main advances after branch point'], repoDir);
  const advancedMainSha = git(['rev-parse', 'HEAD'], repoDir);

  // Case 1: Only declared unpublished paths + tests + .gitignore change -> PASS.
  git(['checkout', 'pr-branch'], repoDir);
  await writeFile(join(repoDir, 'packages/mobile-gateway/ios/App.swift'), 'let v = 2\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/scripts/sync-shell-copy.mjs'), 'export const v = 2;\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/protocol/PROTOCOL.md'), '# Protocol v2\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/test/basic.test.ts'), 'export const ok = 2;\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/.gitignore'), 'dist/\ncoverage/\n');
  await writeFile(join(repoDir, 'packages/agent-codex/src/index.ts'), 'export const x = 2;\n');
  git(['add', '.'], repoDir);
  git(['commit', '-m', 'unpublished ios + sync script + protocol + tests only'], repoDir);
  const unpublishedOnlySha = git(['rev-parse', 'HEAD'], repoDir);

  const nonPackagedResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: advancedMainSha,
    head: 'HEAD',
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(nonPackagedResult.mergeBase, baseSha);
  assert.deepEqual(nonPackagedResult.violations, []);

  // Case 2: Deleting a packaged asset without bumping -> FAIL.
  await rm(join(repoDir, 'packages/mobile-gateway/assets/icon.svg'));
  git(['add', '-A'], repoDir);
  git(['commit', '-m', 'delete packaged asset without bump'], repoDir);
  const deletedAssetResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: advancedMainSha,
    head: 'HEAD',
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(deletedAssetResult.violations.length, 1);
  assert.deepEqual(deletedAssetResult.violations[0].packagedFiles, ['packages/mobile-gateway/assets/icon.svg']);

  // Restore asset, then Case 3: Changing src/ (even with dynamic SRC_DIR build script) without bumping -> FAIL.
  git(['checkout', unpublishedOnlySha, '--', 'packages/mobile-gateway/assets/icon.svg'], repoDir);
  await writeFile(join(repoDir, 'packages/mobile-gateway/src/index.ts'), 'export const version = "changed";\n');
  git(['add', '-A'], repoDir);
  git(['commit', '-m', 'change src without bump'], repoDir);
  const unbumpedSha = git(['rev-parse', 'HEAD'], repoDir);

  const unbumpedResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: advancedMainSha,
    head: unbumpedSha,
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(unbumpedResult.violations.length, 1);
  assert.equal(unbumpedResult.violations[0].pluginId, 'official.mobile-gateway');
  assert.deepEqual(unbumpedResult.violations[0].packagedFiles, ['packages/mobile-gateway/src/index.ts']);

  // Case 4: Bump both package.json and plugin.yaml -> PASS.
  await writePlugin(repoDir, 'mobile-gateway', {
    pluginId: 'official.mobile-gateway',
    version: '0.1.0-alpha.1',
  });
  git(['add', '.'], repoDir);
  git(['commit', '-m', 'bump mobile-gateway to 0.1.0-alpha.1'], repoDir);

  const bumpedResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: advancedMainSha,
    head: 'HEAD',
    validateManifestFn: passThroughValidateManifest,
  });
  assert.deepEqual(bumpedResult.violations, []);

  // Case 5: Historical commit inspection (--head pointing at older commit unbumpedSha) -> still FAIL.
  const historicalResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: baseSha,
    head: unbumpedSha,
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(historicalResult.violations.length, 1);
  assert.equal(historicalResult.violations[0].pluginId, 'official.mobile-gateway');

  // Case 6: Adding a file to release-catalog-unpublished.json and editing it in the SAME PR -> still FAIL (requires base ∩ head).
  git(['checkout', '-b', 'self-exempt-branch', baseSha], repoDir);
  await writeFile(
    join(repoDir, 'scripts/release-catalog-unpublished.json'),
    JSON.stringify(
      {
        'mobile-gateway': ['ios/', 'protocol/', 'scripts/sync-shell-copy.mjs', 'scripts/build.mjs'],
      },
      null,
      2,
    ) + '\n',
  );
  await writeFile(join(repoDir, 'packages/mobile-gateway/scripts/build.mjs'), 'export const bypassed = true;\n');
  git(['add', '-A'], repoDir);
  git(['commit', '-m', 'attempt same-PR self-exemption'], repoDir);

  const selfExemptResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: advancedMainSha,
    head: 'HEAD',
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(selfExemptResult.violations.length, 1);
  assert.deepEqual(selfExemptResult.violations[0].packagedFiles, ['packages/mobile-gateway/scripts/build.mjs']);
});

test('checkPluginVersionBumps treats all non-test files as packaged when base commit has no unpublished-paths manifest', async (t) => {
  const repoDir = await initTempRepo(t);
  await writePlugin(repoDir, 'mobile-gateway', {
    pluginId: 'official.mobile-gateway',
    version: '0.1.0-alpha.0',
    extraFiles: {
      'ios/App.swift': 'let v = 1\n',
      'test/basic.test.ts': 'export const ok = true;\n',
    },
  });
  git(['add', '.'], repoDir);
  git(['commit', '-m', 'base without unpublished manifest'], repoDir);
  const baseSha = git(['rev-parse', 'HEAD'], repoDir);

  // Even if HEAD adds scripts/release-catalog-unpublished.json excluding ios/, base had no manifest -> fail closed.
  git(['checkout', '-b', 'pr-branch'], repoDir);
  await mkdir(join(repoDir, 'scripts'), { recursive: true });
  await writeFile(
    join(repoDir, 'scripts/release-catalog-unpublished.json'),
    JSON.stringify({ 'mobile-gateway': ['ios/'] }, null, 2) + '\n',
  );
  await writeFile(join(repoDir, 'packages/mobile-gateway/ios/App.swift'), 'let v = 2\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/test/basic.test.ts'), 'export const ok = 2;\n');
  git(['add', '-A'], repoDir);
  git(['commit', '-m', 'add manifest and edit ios in same PR'], repoDir);

  const result = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: baseSha,
    head: 'HEAD',
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(result.baseHasUnpublishedManifest, false);
  assert.equal(result.violations.length, 1);
  assert.deepEqual(result.violations[0].packagedFiles, ['packages/mobile-gateway/ios/App.swift']);

  const withHint = formatUnbumpedPluginsError(result.violations, {
    baseMissingUnpublishedManifest: !result.baseHasUnpublishedManifest,
  });
  assert.match(withHint, /predates scripts\/release-catalog-unpublished\.json; merge origin\/main first/i);
  const withoutHint = formatUnbumpedPluginsError(result.violations, {
    baseMissingUnpublishedManifest: false,
  });
  assert.doesNotMatch(withoutHint, /predates scripts\/release-catalog-unpublished\.json/i);
});

test('scripts/release-catalog-unpublished.json entries exist and never overlap real npm pack members', async () => {
  const runNpm = (args, cwd) => {
    const res = spawnSync('npm', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    assert.equal(res.status, 0, `npm ${args.join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
    return res.stdout;
  };

  for (const [dir, entries] of Object.entries(DEFAULT_UNPUBLISHED_PLUGIN_PATHS)) {
    const pkgDir = join(repoRoot, 'packages', dir);
    assert.equal(existsSync(join(pkgDir, 'package.json')), true, `missing package packages/${dir}`);
    for (const entry of entries) {
      const target = join(pkgDir, entry.replace(/\/+$/u, ''));
      assert.equal(existsSync(target), true, `stale unpublished entry packages/${dir}/${entry}`);
    }
    const packedMembers = await ownPublishMembers(pkgDir, { runNpm });
    assert.ok(packedMembers.length > 0, `${dir} must have npm pack members`);
    for (const member of packedMembers) {
      assert.equal(
        isPackagedPluginFile(dir, member),
        true,
        `published npm pack member packages/${dir}/${member} must not be excluded by release-catalog-unpublished.json`,
      );
    }
  }
});

test('CLI fails closed on pull_request without base sha and skips cleanly on push events', () => {
  const prMissingBase = spawnSync(process.execPath, [scriptPath], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'pull_request',
      PLUGIN_VERSION_BUMP_BASE_SHA: '',
    },
  });
  assert.notEqual(prMissingBase.status, 0);
  assert.match(prMissingBase.stderr, /PLUGIN_VERSION_BUMP_BASE_SHA|--base/);

  const pushEvent = spawnSync(process.execPath, [scriptPath], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'push',
      PLUGIN_VERSION_BUMP_BASE_SHA: '',
    },
  });
  assert.equal(pushEvent.status, 0);
  assert.match(pushEvent.stdout, /skipped/i);
});
