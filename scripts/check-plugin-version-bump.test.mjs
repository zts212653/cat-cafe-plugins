import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  checkPluginVersionBumps,
  createPluginPackagedFileMatcher,
  findUnbumpedChangedPlugins,
  formatUnbumpedPluginsError,
  isPackagedPluginFile,
  loadPluginPackagedFileMatcherAtCommit,
} from './check-plugin-version-bump.mjs';
import { ownPublishMembers } from './own-publish-members.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const scriptPath = new URL('./check-plugin-version-bump.mjs', import.meta.url).pathname;

function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim();
}

async function writePlugin(
  repoDir,
  dir,
  {
    pluginId,
    version,
    contractVersion = '0.1.0',
    files,
    scripts,
    extraFiles = {},
  },
) {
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
        ...(files !== undefined ? { files } : {}),
        ...(scripts !== undefined ? { scripts } : {}),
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

test('createPluginPackagedFileMatcher classifies files from package.json files + build inputs', () => {
  const virtualFiles = {
    'tsconfig.json': JSON.stringify({ include: ['src/**/*.ts', 'test/**/*.ts'] }),
    'scripts/build.mjs': [
      "import { helper } from './build-helper.mjs';",
      "const entry = new URL('src/index.ts', root);",
      'void helper; void entry;',
    ].join('\n'),
    'scripts/build-helper.mjs': 'export const helper = true;\n',
    'scripts/sync-shell-copy.mjs': '// iOS-only copy generator\n',
    'scripts/sync-shell-copy.d.mts': 'export {};\n',
    'ios/CatCafe/AppModel.swift': 'struct AppModel {}\n',
    'protocol/PROTOCOL.md': '# Protocol\n',
    'assets/icon.svg': '<svg/>\n',
    'src/model/messages.ts': 'export const m = 1;\n',
    'src/test-utils.ts': 'export const u = 1;\n',
    'src/testing/helper.ts': 'export const h = 1;\n',
    'src/contest.ts': 'export const c = 1;\n',
    'test/basic.test.ts': 'export const t = 1;\n',
    'tsconfig.test.json': '{}\n',
    '.gitignore': 'dist/\n',
  };
  const pkg = {
    name: '@clowder-ai/mobile-gateway',
    version: '0.1.0-alpha.2',
    main: './dist/index.js',
    files: ['dist', 'plugin.yaml', 'README.md', 'README.en.md', 'npm-shrinkwrap.json', 'assets', '!assets/raw/**'],
    scripts: {
      build: 'tsc -p tsconfig.json --noEmit && node scripts/build.mjs',
      prepack: 'pnpm build',
    },
  };
  const matcher = createPluginPackagedFileMatcher({
    pkg,
    files: Object.keys(virtualFiles),
    readFile: (relPath) => virtualFiles[relPath] ?? null,
  });

  // Always excluded test directories and test/spec files
  assert.equal(isPackagedPluginFile('mobile-gateway', 'test/basic.test.ts', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'tests/integration/walk.ts', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/__tests__/foo.ts', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/notification-filter.test.ts', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/notification-filter.spec.mjs', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'tsconfig.test.json', matcher), false);

  // Non-packaged paths NOT in package.json#files and NOT referenced by build
  assert.equal(isPackagedPluginFile('mobile-gateway', 'ios/CatCafe/AppModel.swift', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'ios/DevMock/mock_gateway.py', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'protocol/PROTOCOL.md', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/sync-shell-copy.mjs', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/sync-shell-copy.d.mts', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', '.gitignore', matcher), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'assets/raw/sketch.png', matcher), false);

  // Direct packaged files (files + npm always-included)
  assert.equal(isPackagedPluginFile('mobile-gateway', 'package.json', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'plugin.yaml', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'README.md', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'README.en.md', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'LICENSE', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'npm-shrinkwrap.json', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'assets/icon.svg', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'dist/index.js', matcher), true);

  // Build inputs (tsconfig, src, build script and its local imports)
  assert.equal(isPackagedPluginFile('mobile-gateway', 'tsconfig.json', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/model/messages.ts', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/test-utils.ts', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/testing/helper.ts', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'src/contest.ts', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/build.mjs', matcher), true);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/build-helper.mjs', matcher), true);

  // No-build package only packages files + npm always-included
  const noBuildMatcher = createPluginPackagedFileMatcher({
    pkg: { name: '@clowder-ai/no-build', files: ['src', 'plugin.yaml', 'README*.md'] },
    files: ['src/index.js', 'plugin.yaml', 'README.en.md', 'scripts/dev.mjs', 'notes/design.md'],
    readFile: () => null,
  });
  assert.equal(noBuildMatcher('src/index.js'), true);
  assert.equal(noBuildMatcher('README.en.md'), true);
  assert.equal(noBuildMatcher('scripts/dev.mjs'), false);
  assert.equal(noBuildMatcher('notes/design.md'), false);

  // Unrecognized build runner fails safe (counts non-test files as packaged)
  const opaqueBuildMatcher = createPluginPackagedFileMatcher({
    pkg: { name: '@clowder-ai/opaque', files: ['dist', 'plugin.yaml'], scripts: { build: 'vite build' } },
    files: ['web/app.ts', 'test/app.test.ts'],
    readFile: () => null,
  });
  assert.equal(opaqueBuildMatcher('web/app.ts'), true);
  assert.equal(opaqueBuildMatcher('test/app.test.ts'), false);

  // Missing files field uses npm default (everything non-test is packaged)
  const defaultFilesMatcher = createPluginPackagedFileMatcher({
    pkg: { name: '@clowder-ai/default-files' },
    files: ['scripts/helper.mjs', 'test/a.test.ts'],
    readFile: () => null,
  });
  assert.equal(defaultFilesMatcher('scripts/helper.mjs'), true);
  assert.equal(defaultFilesMatcher('test/a.test.ts'), false);

  // tsconfig exclude only filters tsc inputs, never overriding a custom build script's own input dir
  const mixedTsAndScriptMatcher = createPluginPackagedFileMatcher({
    pkg: {
      name: '@clowder-ai/mixed-build',
      files: ['dist', 'renderer', 'plugin.yaml'],
      scripts: { build: 'tsc -p tsconfig.build.json && node scripts/build-ui.mjs' },
    },
    files: ['tsconfig.build.json', 'src/index.ts', 'src/test-fixtures/a.ts', 'ui/app.js', 'scripts/build-ui.mjs'],
    readFile: (relPath) => {
      if (relPath === 'tsconfig.build.json') {
        return JSON.stringify({ include: ['src'], exclude: ['ui', 'src/test-fixtures'] });
      }
      if (relPath === 'scripts/build-ui.mjs') {
        return "join(\n  root,\n  'ui',\n  'app.js'\n);\n";
      }
      return null;
    },
  });
  assert.equal(mixedTsAndScriptMatcher('ui/app.js'), true);
  assert.equal(mixedTsAndScriptMatcher('src/index.ts'), true);
  assert.equal(mixedTsAndScriptMatcher('src/test-fixtures/a.ts'), false);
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
  const mobileMatcher = createPluginPackagedFileMatcher({
    pkg: {
      name: '@clowder-ai/mobile-gateway',
      files: ['dist', 'plugin.yaml', 'README.md', 'assets'],
      scripts: { build: 'node scripts/build.mjs' },
    },
    files: ['src/model/messages.ts', 'scripts/build.mjs', 'scripts/sync-shell-copy.mjs', 'ios/CatCafe/AppModel.swift'],
    readFile: (relPath) => (relPath === 'scripts/build.mjs' ? "new URL('src/index.ts', root)" : null),
  });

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
      'packages/brand-new/src/index.ts',
      'packages/downgraded/src/index.ts',
      'packages/agent-codex/src/adapter.mjs',
      'packages/memory-plugin/src/index.ts',
      'packages/plugin-sdk/src/index.ts',
      'scripts/release-catalog.mjs',
    ],
    readBaseVersion: (dir) => baseVersions.get(dir) ?? null,
    isPackagedFile: (dir, relPath) =>
      dir === 'mobile-gateway' ? mobileMatcher(relPath) : isPackagedPluginFile(dir, relPath),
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

test('checkPluginVersionBumps enforces merge-base diff using package.json files and build inputs in a real git repository', async (t) => {
  const repoDir = await initTempRepo(t);
  const mobileFiles = ['dist', 'plugin.yaml', 'README.md', 'assets'];
  const mobileScripts = { build: 'tsc -p tsconfig.json --noEmit && node scripts/build.mjs' };
  const mobileExtra = {
    'tsconfig.json': JSON.stringify({ include: ['src/**/*.ts', 'test/**/*.ts'] }, null, 2) + '\n',
    'tsconfig.test.json': JSON.stringify({ include: ['test/**/*.ts'] }, null, 2) + '\n',
    'scripts/build.mjs': "const entry = new URL('src/index.ts', import.meta.url);\nvoid entry;\n",
    'scripts/sync-shell-copy.mjs': '// non-packaged iOS copy helper\nexport const v = 1;\n',
    'protocol/PROTOCOL.md': '# Protocol v1\n',
    'ios/App.swift': 'let v = 1\n',
    'assets/icon.svg': '<svg/>\n',
    'test/basic.test.ts': 'export const ok = true;\n',
  };
  await writePlugin(repoDir, 'mobile-gateway', {
    pluginId: 'official.mobile-gateway',
    version: '0.1.0-alpha.0',
    files: mobileFiles,
    scripts: mobileScripts,
    extraFiles: mobileExtra,
  });
  await writePlugin(repoDir, 'companion', {
    pluginId: 'official.companion',
    version: '0.1.0-alpha.63',
    files: ['renderer', 'plugin.yaml'],
    scripts: { build: 'node scripts/build.mjs' },
    extraFiles: {
      'scripts/build.mjs': "const src = new URL('src/', import.meta.url);\nvoid src;\n",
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
    files: ['renderer', 'plugin.yaml'],
    scripts: { build: 'node scripts/build.mjs' },
    extraFiles: {
      'scripts/build.mjs': "const src = new URL('src/', import.meta.url);\nvoid src;\n",
      'src/unrelated-on-main.ts': 'export const m = 1;\n',
    },
  });
  git(['add', '.'], repoDir);
  git(['commit', '-m', 'main advances after branch point'], repoDir);
  const advancedMainSha = git(['rev-parse', 'HEAD'], repoDir);

  // Case 1: Only non-packaged files (ios/, scripts/sync-shell-copy.mjs, protocol/, test/, tsconfig.test.json) change -> PASS.
  git(['checkout', 'pr-branch'], repoDir);
  await writeFile(join(repoDir, 'packages/mobile-gateway/ios/App.swift'), 'let v = 2\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/scripts/sync-shell-copy.mjs'), 'export const v = 2;\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/protocol/PROTOCOL.md'), '# Protocol v2\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/tsconfig.test.json'), '{"include":["test/*.ts"]}\n');
  await writeFile(join(repoDir, 'packages/mobile-gateway/test/basic.test.ts'), 'export const ok = 2;\n');
  await writeFile(join(repoDir, 'packages/agent-codex/src/index.ts'), 'export const x = 2;\n');
  git(['add', '.'], repoDir);
  git(['commit', '-m', 'non-packaged ios + sync script + protocol + tests only'], repoDir);
  const nonPackagedSha = git(['rev-parse', 'HEAD'], repoDir);

  const nonPackagedResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: advancedMainSha,
    head: 'HEAD',
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(nonPackagedResult.mergeBase, baseSha);
  assert.deepEqual(nonPackagedResult.violations, []);

  // Case 2: Deleting a directly packaged asset without bumping -> FAIL.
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

  // Restore asset, then Case 3: Editing build script without bumping -> FAIL.
  git(['checkout', nonPackagedSha, '--', 'packages/mobile-gateway/assets/icon.svg'], repoDir);
  await writeFile(
    join(repoDir, 'packages/mobile-gateway/scripts/build.mjs'),
    "const entry = new URL('src/index.ts', import.meta.url);\nconsole.log(entry);\n",
  );
  git(['add', '-A'], repoDir);
  git(['commit', '-m', 'change build script without bump'], repoDir);
  const buildScriptResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: advancedMainSha,
    head: 'HEAD',
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(buildScriptResult.violations.length, 1);
  assert.deepEqual(buildScriptResult.violations[0].packagedFiles, ['packages/mobile-gateway/scripts/build.mjs']);

  // Case 4: Packaged src file changed without bumping version -> FAIL.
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
  assert.deepEqual(unbumpedResult.violations[0].packagedFiles, [
    'packages/mobile-gateway/scripts/build.mjs',
    'packages/mobile-gateway/src/index.ts',
  ]);

  // Case 5: Bump both package.json and plugin.yaml -> PASS.
  await writePlugin(repoDir, 'mobile-gateway', {
    pluginId: 'official.mobile-gateway',
    version: '0.1.0-alpha.1',
    files: mobileFiles,
    scripts: mobileScripts,
    extraFiles: mobileExtra,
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

  // Case 6: Historical commit inspection (--head pointing at older commit unbumpedSha) -> still FAIL.
  const historicalResult = await checkPluginVersionBumps({
    repoRoot: repoDir,
    base: baseSha,
    head: unbumpedSha,
    validateManifestFn: passThroughValidateManifest,
  });
  assert.equal(historicalResult.violations.length, 1);
  assert.equal(historicalResult.violations[0].pluginId, 'official.mobile-gateway');
});

test('real repo packaged-file matchers agree with npm pack (ownPublishMembers) and real build layouts', async () => {
  const runNpm = (args, cwd) => {
    const res = spawnSync('npm', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    assert.equal(res.status, 0, `npm ${args.join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
    return res.stdout;
  };

  for (const dir of ['mobile-gateway', 'tripo-studio', 'feishu-meeting-intake', 'heinote', 'storage-governance', 'xiangqi']) {
    const matcher = loadPluginPackagedFileMatcherAtCommit(repoRoot, dir, 'HEAD');
    const packedMembers = await ownPublishMembers(join(repoRoot, 'packages', dir), { runNpm });
    assert.ok(packedMembers.length > 0, `${dir} must have npm pack members`);
    for (const member of packedMembers) {
      assert.equal(
        matcher(member),
        true,
        `real npm pack member packages/${dir}/${member} must be classified as packaged`,
      );
    }
  }

  // Spot-check real build inputs vs non-packaged tools across distinct plugin layouts.
  const mobile = loadPluginPackagedFileMatcherAtCommit(repoRoot, 'mobile-gateway', 'HEAD');
  assert.equal(mobile('ios/CatCafe/AppModel.swift'), false);
  assert.equal(mobile('protocol/PROTOCOL.md'), false);
  assert.equal(mobile('scripts/sync-shell-copy.mjs'), false);
  assert.equal(mobile('scripts/sync-shell-copy.d.mts'), false);
  assert.equal(mobile('src/index.ts'), true);
  assert.equal(mobile('scripts/build.mjs'), true);
  assert.equal(mobile('tsconfig.json'), true);
  assert.equal(mobile('plugin.yaml'), true);

  const companion = loadPluginPackagedFileMatcherAtCommit(repoRoot, 'companion', 'HEAD');
  assert.equal(companion('archive/looks-before-the-living-cat/README.md'), false);
  assert.equal(companion('preview/index.html'), false);
  assert.equal(companion('scripts/preview.mjs'), false);
  assert.equal(companion('scripts/check.mjs'), false);
  assert.equal(companion('src/index.html'), true);
  assert.equal(companion('assets/skins/naigai/world.json'), true);
  assert.equal(companion('scripts/build.mjs'), true);

  const storageGov = loadPluginPackagedFileMatcherAtCommit(repoRoot, 'storage-governance', 'HEAD');
  assert.equal(storageGov('scripts/preview.mjs'), false);
  assert.equal(storageGov('scripts/preview-fixture.mjs'), false);
  assert.equal(storageGov('scripts/interaction-check.mjs'), false);
  assert.equal(storageGov('scripts/build-ui.mjs'), true);
  assert.equal(storageGov('ui/app.js'), true);

  const xiangqi = loadPluginPackagedFileMatcherAtCommit(repoRoot, 'xiangqi', 'HEAD');
  assert.equal(xiangqi('scripts/host-interaction-preview.mjs'), false);
  assert.equal(xiangqi('scripts/build.mjs'), true);
  assert.equal(xiangqi('src/index.js'), true);

  const catFriends = loadPluginPackagedFileMatcherAtCommit(repoRoot, 'cat-friends', 'HEAD');
  assert.equal(catFriends('page/page.css'), true);
  assert.equal(catFriends('page/main.ts'), true);
  assert.equal(catFriends('scripts/build.mjs'), true);

  const collective = loadPluginPackagedFileMatcherAtCommit(repoRoot, 'collective-connector', 'HEAD');
  assert.equal(collective('client/ui/AppTooltip.tsx'), true);
  assert.equal(collective('client/contracts.ts'), true);
  assert.equal(collective('client/scripts/build.mjs'), true);

  const genoffice = loadPluginPackagedFileMatcherAtCommit(repoRoot, 'genoffice-docx', 'HEAD');
  assert.equal(genoffice('preview/main.ts'), true);
  assert.equal(genoffice('worker-source/worker.ts'), true);
  assert.equal(genoffice('licenses/core-js-3.49.0.txt'), true);
  assert.equal(genoffice('scripts/build-preview-renderer.mjs'), true);
  assert.equal(genoffice('scripts/semantic-artifact.test.mjs'), false);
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
