import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  checkPluginVersionBumps,
  findUnbumpedChangedPlugins,
  formatUnbumpedPluginsError,
  isPackagedPluginFile,
} from './check-plugin-version-bump.mjs';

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

test('isPackagedPluginFile excludes only test dirs, test/spec files, and mobile-gateway/ios/', () => {
  // Excluded test directories
  assert.equal(isPackagedPluginFile('companion', 'test/gang.browser.mjs'), false);
  assert.equal(isPackagedPluginFile('companion', 'tests/integration/walk.ts'), false);
  assert.equal(isPackagedPluginFile('companion', 'src/__tests__/foo.ts'), false);
  assert.equal(isPackagedPluginFile('companion', 'src/test/fixture.json'), false);

  // Excluded *.test.* and *.spec.* files anywhere
  assert.equal(isPackagedPluginFile('github-operations', 'src/notification-filter.test.ts'), false);
  assert.equal(isPackagedPluginFile('github-operations', 'src/notification-filter.spec.mjs'), false);
  assert.equal(isPackagedPluginFile('cat-friends', 'page/main.test.browser.ts'), false);

  // Excluded mobile-gateway/ios/ ONLY for mobile-gateway
  assert.equal(isPackagedPluginFile('mobile-gateway', 'ios/CatCafe/AppModel.swift'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'ios/DevMock/mock_gateway.py'), false);
  assert.equal(isPackagedPluginFile('cat-friends', 'ios/helper.ts'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/ios/helper.ts'), true);

  // Everything else counts as packaged (fail-safe: uncertain files count as packaged)
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/model/messages.ts'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'protocol/PROTOCOL.md'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/sync-shell-copy.mjs'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'README.md'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'plugin.yaml'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'package.json'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'npm-shrinkwrap.json'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'assets/icon.svg'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/test-utils.ts'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/testing/helper.ts'), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/contest.ts'), true);
});

test('findUnbumpedChangedPlugins flags unchanged/downgraded versions and allows bumped, test-only, new, or ineligible changes', () => {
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
      'packages/mobile-gateway/test/messages.test.ts',
      'packages/cat-friends/src/post.ts',
      'packages/cat-friends/package.json',
      'packages/cat-friends/plugin.yaml',
      'packages/companion/test/gang.browser.mjs',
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

test('checkPluginVersionBumps enforces merge-base diff in a real git repository', async (t) => {
  const repoDir = await initTempRepo(t);
  await writePlugin(repoDir, 'mobile-gateway', {
    pluginId: 'official.mobile-gateway',
    version: '0.1.0-alpha.0',
    extraFiles: {
      'ios/App.swift': 'let v = 1\n',
      'test/basic.test.ts': 'export const ok = true;\n',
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

  // Case 1: Only ios/ and test/ changed on pr-branch -> PASS (even though main moved ahead on companion).
  git(['checkout', 'pr-branch'], repoDir);
  await writeFile(join(repoDir, 'packages/mobile-gateway/ios/App.swift'), 'let v = 2\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/test/basic.test.ts'), 'export const ok = 2;\n');
  await writeFile(join(repoDir, 'packages/agent-codex/src/index.ts'), 'export const x = 2;\n');
  git(['add', '.'], repoDir);
  git(['commit', '-m', 'ios + tests + excluded agent-* only'], repoDir);

  const iosOnlyResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: advancedMainSha,
    head: 'HEAD',
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(iosOnlyResult.mergeBase, baseSha);
  assert.deepEqual(iosOnlyResult.violations, []);

  // Case 2: Packaged src file changed without bumping version -> FAIL.
  await writeFile(join(repoDir, 'packages/mobile-gateway/src/index.ts'), 'export const version = "changed";\n');
  git(['add', '.'], repoDir);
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

  // Case 3: Bump both package.json and plugin.yaml -> PASS.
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

  // Case 4: Historical commit inspection (--head pointing at older commit unbumpedSha) -> still FAIL.
  const historicalResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: baseSha,
    head: unbumpedSha,
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(historicalResult.violations.length, 1);
  assert.equal(historicalResult.violations[0].pluginId, 'official.mobile-gateway');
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
