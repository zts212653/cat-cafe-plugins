import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  buildSelfContainedPluginArchive,
  commitAndPushCatalogBranch,
  compareSemVer,
  detectUnchangedPluginDrift,
  discoverEligiblePlugins,
  dropDeletedPlugins,
  executeReleaseCatalog,
  formatDriftedPluginsError,
  isExcludedPluginDirectory,
  isPackagedPluginFile,
  isSupportedHostContractVersion,
  mergeReleasedArtifactsIntoCatalog,
  normalizeCatalogKeywords,
  readBaselineCatalog,
  releaseAssetFilename,
  releaseDownloadUrl,
  releaseTagForPlugin,
  selectPluginsToPublish,
  validateReleaseCatalog,
} from './release-catalog.mjs';

function makeIntegrity(text) {
  return `sha512-${createHash('sha512').update(text).digest('base64')}`;
}

function makeShasum(text) {
  return createHash('sha1').update(text).digest('hex');
}

test('SemVer comparison, agent-* exclusion, and Host contract ceiling filtering', () => {
  assert.equal(compareSemVer('0.1.0-alpha.10', '0.1.0-alpha.9'), 1);
  assert.equal(compareSemVer('0.1.0', '0.1.0-alpha.99'), 1);
  assert.equal(compareSemVer('0.4.0-candidate.2', '0.4.0-candidate.2'), 0);
  assert.equal(compareSemVer('0.4.0-candidate.2', '0.4.0-candidate.3'), -1);

  assert.equal(isExcludedPluginDirectory('agent-codex'), true);
  assert.equal(isExcludedPluginDirectory('agent-codeagent'), true);
  assert.equal(isExcludedPluginDirectory('cat-friends'), false);

  assert.equal(isSupportedHostContractVersion('0.1.0'), true);
  assert.equal(isSupportedHostContractVersion('0.4.0-candidate.2'), true);
  assert.equal(isSupportedHostContractVersion('0.4.0-candidate.3'), false);
  assert.equal(isSupportedHostContractVersion('0.0.9'), false);
});

test('validateReleaseCatalog accepts mixed github-release and historical npm artifacts and rejects unsafe coordinates', () => {
  const npmIntegrity = makeIntegrity('npm-bytes');
  const npmShasum = makeShasum('npm-bytes');
  const ghIntegrity = makeIntegrity('gh-bytes');
  const ghShasum = makeShasum('gh-bytes');

  const validCatalog = {
    schemaVersion: '1',
    plugins: [
      {
        pluginId: 'official.cat-friends',
        name: '猫猫好友',
        description: '端到端加密猫猫好友插件',
        icon: { type: 'svg', src: 'assets/icon.svg' },
        publisher: { id: 'clowder-ai', name: 'Clowder AI' },
        keywords: normalizeCatalogKeywords(['friends', 'cat', 'friends']),
        versions: [
          {
            version: '0.1.0-alpha.17',
            contractVersion: '0.1.0',
            manifestPath: 'plugin.yaml',
            artifact: {
              kind: 'github-release',
              packageName: '@clowder-ai/cat-friends',
              version: '0.1.0-alpha.17',
              tarballUrl: releaseDownloadUrl(
                'zts212653/cat-cafe-plugins',
                releaseTagForPlugin('cat-friends', '0.1.0-alpha.17'),
                releaseAssetFilename('@clowder-ai/cat-friends', '0.1.0-alpha.17', 'darwin', 'arm64'),
              ),
              integrity: ghIntegrity,
              shasum: ghShasum,
              provenance: {
                repository: 'https://github.com/zts212653/cat-cafe-plugins',
                sourceDirectory: 'packages/cat-friends',
              },
            },
          },
          {
            version: '0.1.0-alpha.16',
            contractVersion: '0.1.0',
            manifestPath: 'plugin.yaml',
            artifact: {
              kind: 'npm',
              packageName: '@clowder-ai/cat-friends',
              version: '0.1.0-alpha.16',
              tarballUrl: 'https://registry.npmjs.org/@clowder-ai/cat-friends/-/cat-friends-0.1.0-alpha.16.tgz',
              integrity: npmIntegrity,
              shasum: npmShasum,
              provenance: {
                repository: 'https://github.com/zts212653/clowder-ai-plugins',
                sourceDirectory: 'packages/cat-friends',
              },
            },
          },
        ],
      },
    ],
  };

  assert.equal(validateReleaseCatalog(validCatalog).valid, true);

  const untrustedRepo = structuredClone(validCatalog);
  untrustedRepo.plugins[0].versions[0].artifact.tarballUrl =
    'https://github.com/evil-org/cat-cafe-plugins/releases/download/v1/pkg.tgz';
  assert.equal(validateReleaseCatalog(untrustedRepo).valid, false);

  // Community-writable zts212653/clowder-ai-plugins must not be accepted as a github-release download source,
  // while historical npm entries retaining provenance.repository there remain valid.
  const communityReleaseUrl = structuredClone(validCatalog);
  communityReleaseUrl.plugins[0].versions[0].artifact.tarballUrl =
    'https://github.com/zts212653/clowder-ai-plugins/releases/download/plugin-cat-friends-v0.1.0-alpha.17/clowder-ai-cat-friends-0.1.0-alpha.17-darwin-arm64.tgz';
  assert.equal(validateReleaseCatalog(communityReleaseUrl).valid, false);

  const wrongOrder = structuredClone(validCatalog);
  wrongOrder.plugins[0].versions.reverse();
  assert.equal(validateReleaseCatalog(wrongOrder).valid, false);
});

test('selectPluginsToPublish and mergeReleasedArtifactsIntoCatalog retain historical versions and stay idempotent', () => {
  const baseline = {
    schemaVersion: '1',
    plugins: [
      {
        pluginId: 'official.companion',
        name: 'Companion',
        description: 'Desktop companion',
        icon: { type: 'svg', src: 'assets/icon.svg' },
        publisher: { id: 'clowder-ai', name: 'Clowder AI' },
        versions: [
          {
            version: '0.1.0-alpha.52',
            contractVersion: '0.1.0',
            manifestPath: 'plugin.yaml',
            artifact: {
              kind: 'npm',
              packageName: '@clowder-ai/companion',
              version: '0.1.0-alpha.52',
              tarballUrl: 'https://registry.npmjs.org/@clowder-ai/companion/-/companion-0.1.0-alpha.52.tgz',
              integrity: makeIntegrity('old-companion'),
              shasum: makeShasum('old-companion'),
              provenance: {
                repository: 'https://github.com/zts212653/clowder-ai-plugins',
                sourceDirectory: 'packages/companion',
              },
            },
          },
        ],
      },
    ],
  };

  const companionNext = {
    dir: 'companion',
    sourceDirectory: 'packages/companion',
    pluginId: 'official.companion',
    version: '0.1.0-alpha.57',
    contractVersion: '0.1.0',
    name: 'Companion Next',
    description: 'Desktop companion updated',
    icon: { type: 'svg', src: 'assets/icon.svg' },
    packageName: '@clowder-ai/companion',
  };
  const catFriendsNew = {
    dir: 'cat-friends',
    sourceDirectory: 'packages/cat-friends',
    pluginId: 'official.cat-friends',
    version: '0.1.0-alpha.17',
    contractVersion: '0.1.0',
    name: '猫猫好友',
    description: '好友通信',
    icon: { type: 'svg', src: 'assets/icon.svg' },
    packageName: '@clowder-ai/cat-friends',
  };

  const firstPlan = selectPluginsToPublish([companionNext, catFriendsNew], baseline);
  assert.equal(firstPlan.toPublish.length, 2);
  assert.equal(firstPlan.unchanged.length, 0);

  const merged = mergeReleasedArtifactsIntoCatalog(baseline, [
    {
      plugin: companionNext,
      tarballUrl:
        'https://github.com/zts212653/cat-cafe-plugins/releases/download/plugin-companion-v0.1.0-alpha.57/clowder-ai-companion-0.1.0-alpha.57-darwin-arm64.tgz',
      integrity: makeIntegrity('companion-57'),
      shasum: makeShasum('companion-57'),
    },
    {
      plugin: catFriendsNew,
      tarballUrl:
        'https://github.com/zts212653/cat-cafe-plugins/releases/download/plugin-cat-friends-v0.1.0-alpha.17/clowder-ai-cat-friends-0.1.0-alpha.17-darwin-arm64.tgz',
      integrity: makeIntegrity('cat-friends-17'),
      shasum: makeShasum('cat-friends-17'),
    },
  ]);

  assert.deepEqual(
    merged.plugins.map((p) => p.pluginId),
    ['official.cat-friends', 'official.companion'],
  );
  const companionEntry = merged.plugins.find((p) => p.pluginId === 'official.companion');
  assert.deepEqual(
    companionEntry.versions.map((v) => v.version),
    ['0.1.0-alpha.57', '0.1.0-alpha.52'],
  );
  assert.equal(companionEntry.versions[0].artifact.kind, 'github-release');
  assert.equal(companionEntry.versions[1].artifact.kind, 'npm');

  const secondPlan = selectPluginsToPublish([companionNext, catFriendsNew], merged);
  assert.equal(secondPlan.toPublish.length, 0);
  assert.equal(secondPlan.unchanged.length, 2);
});

test('discoverEligiblePlugins skips retired agent-* packages and above-ceiling contractVersion plugins', async (t) => {
  const fixtureRoot = await mkdtemp(join(tmpdir(), 'release-catalog-discover-'));
  t.after(() => rm(fixtureRoot, { recursive: true, force: true }));

  const writePlugin = async (dir, manifestYaml, pkgObj) => {
    const pkgDir = join(fixtureRoot, 'packages', dir);
    await mkdir(pkgDir, { recursive: true });
    await writeFile(join(pkgDir, 'plugin.yaml'), manifestYaml);
    await writeFile(join(pkgDir, 'package.json'), JSON.stringify(pkgObj, null, 2));
  };

  await writePlugin(
    'agent-codex',
    'pluginId: official.agent-codex\nversion: 0.2.0-alpha.16\ncontractVersion: 0.4.0-candidate.2\nname: Codex\ndescription: retired\nicon: github\n',
    { name: '@clowder-ai/agent-codex', version: '0.2.0-alpha.16' },
  );
  await writePlugin(
    'memory-future',
    'pluginId: official.memory\nversion: 0.1.0-candidate.67\ncontractVersion: 0.4.0-candidate.3\nname: Memory\ndescription: future\nicon: github\n',
    { name: '@clowder-ai/memory-plugin', version: '0.1.0-candidate.67' },
  );
  await writePlugin(
    'sample-home',
    'pluginId: official.sample-home\nversion: 0.1.0-alpha.1\ncontractVersion: 0.4.0-candidate.0\nname: Sample\ndescription: home plugin\nicon: { type: svg, src: assets/icon.svg }\n',
    {
      name: '@clowder-ai/sample-home',
      version: '0.1.0-alpha.1',
      private: true,
      scripts: { build: 'echo ok' },
    },
  );

  const { eligible, skipped } = await discoverEligiblePlugins(fixtureRoot, {
    maxContractVersion: '0.4.0-candidate.2',
    validateManifestFn: (manifest) => ({ valid: true, manifest, errors: [] }),
  });

  assert.deepEqual(
    eligible.map((item) => item.pluginId),
    ['official.sample-home'],
  );
  assert.deepEqual(
    skipped.map((item) => item.pluginId),
    ['official.agent-codex', 'official.memory'],
    'a package that is not published still has its source here, so its catalog entry stays',
  );
});

test('dropDeletedPlugins takes only the plugins whose package is gone out of the catalog', () => {
  const entry = (pluginId) => ({ pluginId, versions: [{ version: '0.1.0' }] });
  const baseline = {
    schemaVersion: '1',
    plugins: [entry('official.agent-codex'), entry('official.companion'), entry('official.connector.feishu')],
  };
  const before = structuredClone(baseline);

  const { catalog, dropped } = dropDeletedPlugins(baseline, ['official.companion', 'official.agent-codex']);
  assert.deepEqual(dropped, ['official.connector.feishu']);
  assert.deepEqual(catalog.plugins, [entry('official.agent-codex'), entry('official.companion')]);
  assert.deepEqual(baseline, before);

  assert.deepEqual(dropDeletedPlugins(catalog, ['official.companion', 'official.agent-codex']).dropped, []);
  assert.throws(() => dropDeletedPlugins(baseline, []), /no plugin packages/u);
});

test('commitAndPushCatalogBranch creates a clean catalog commit without touching the checked-out working tree', async (t) => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'release-catalog-git-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const remoteDir = join(tempRoot, 'remote.git');
  const workDir = join(tempRoot, 'work');
  await mkdir(remoteDir);
  await mkdir(workDir);

  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'test-bot',
    GIT_AUTHOR_EMAIL: 'test-bot@example.invalid',
    GIT_COMMITTER_NAME: 'test-bot',
    GIT_COMMITTER_EMAIL: 'test-bot@example.invalid',
  };
  const git = (cwd, ...args) => {
    const res = spawnSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout.trim();
  };

  git(remoteDir, 'init', '--bare', '--quiet');
  git(workDir, 'init', '--quiet', '--initial-branch', 'main');
  git(workDir, 'remote', 'add', 'origin', remoteDir);
  await mkdir(join(workDir, 'catalog'), { recursive: true });
  await writeFile(join(workDir, 'catalog/catalog.json'), '{"schemaVersion":"1","plugins":[]}\n');
  git(workDir, 'add', '-A');
  git(workDir, 'commit', '--quiet', '-m', 'init main');
  const mainHeadBefore = git(workDir, 'rev-parse', 'HEAD');

  const firstSha = commitAndPushCatalogBranch(
    workDir,
    '{"schemaVersion":"1","plugins":[{"pluginId":"official.demo"}]}\n',
    {
      parentCommitSha: null,
      remoteName: 'origin',
      catalogBranch: 'catalog',
      commitMessage: 'chore(catalog): bootstrap',
      push: true,
    },
  );
  assert.match(firstSha, /^[0-9a-f]{40}$/u);

  const secondSha = commitAndPushCatalogBranch(
    workDir,
    '{"schemaVersion":"1","plugins":[{"pluginId":"official.demo","v":2}]}\n',
    {
      parentCommitSha: firstSha,
      remoteName: 'origin',
      catalogBranch: 'catalog',
      commitMessage: 'chore(catalog): second release',
      push: true,
    },
  );
  assert.notEqual(secondSha, firstSha);

  // Working tree on main remains untouched.
  assert.equal(git(workDir, 'rev-parse', 'HEAD'), mainHeadBefore);
  assert.equal(await readFile(join(workDir, 'catalog/catalog.json'), 'utf8'), '{"schemaVersion":"1","plugins":[]}\n');
  assert.equal(git(remoteDir, 'show', 'refs/heads/catalog:catalog/catalog.json'), '{"schemaVersion":"1","plugins":[{"pluginId":"official.demo","v":2}]}');
  assert.equal(git(remoteDir, 'rev-parse', 'refs/heads/catalog^'), firstSha);
});

test('readBaselineCatalog distinguishes missing remote branch bootstrap from existing branch and fails closed on remote errors', async (t) => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'release-catalog-baseline-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const remoteDir = join(tempRoot, 'remote.git');
  const workDir = join(tempRoot, 'work');
  await mkdir(remoteDir);
  await mkdir(workDir);

  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'test-bot',
    GIT_AUTHOR_EMAIL: 'test-bot@example.invalid',
    GIT_COMMITTER_NAME: 'test-bot',
    GIT_COMMITTER_EMAIL: 'test-bot@example.invalid',
  };
  const git = (cwd, ...args) => {
    const res = spawnSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout.trim();
  };

  git(remoteDir, 'init', '--bare', '--quiet');
  git(workDir, 'init', '--quiet', '--initial-branch', 'main');
  git(workDir, 'remote', 'add', 'origin', remoteDir);
  await mkdir(join(workDir, 'catalog'), { recursive: true });
  await writeFile(join(workDir, 'catalog/catalog.json'), '{"schemaVersion":"1","plugins":[{"from":"local-main"}]}\n');
  git(workDir, 'add', '-A');
  git(workDir, 'commit', '--quiet', '-m', 'init main');

  // State 1: remote exists and has no `catalog` branch yet -> bootstrap from local catalog.json.
  const bootstrap = await readBaselineCatalog(workDir, {
    catalogBranch: 'catalog',
    remoteName: 'origin',
  });
  assert.equal(bootstrap.source, 'local:catalog/catalog.json');
  assert.equal(bootstrap.parentCommitSha, null);
  assert.deepEqual(bootstrap.catalog.plugins, [{ from: 'local-main' }]);

  // State 2: remote `catalog` branch exists -> read remote branch head and parentCommitSha.
  const catalogSha = commitAndPushCatalogBranch(
    workDir,
    '{"schemaVersion":"1","plugins":[{"from":"remote-catalog"}]}\n',
    {
      parentCommitSha: null,
      remoteName: 'origin',
      catalogBranch: 'catalog',
      commitMessage: 'chore(catalog): seed remote catalog',
      push: true,
    },
  );
  const fromRemote = await readBaselineCatalog(workDir, {
    catalogBranch: 'catalog',
    remoteName: 'origin',
  });
  assert.equal(fromRemote.source, 'origin/catalog');
  assert.equal(fromRemote.parentCommitSha, catalogSha);
  assert.deepEqual(fromRemote.catalog.plugins, [{ from: 'remote-catalog' }]);

  // State 3: remote query fails (missing/broken remote) -> fail closed, never fall back to local catalog.json.
  await assert.rejects(
    readBaselineCatalog(workDir, {
      catalogBranch: 'catalog',
      remoteName: 'nonexistent-remote',
    }),
    /Failed to query nonexistent-remote\/catalog/u,
  );
});

test('buildSelfContainedPluginArchive packs shrinkwrap-less workspace dependency closure (Branch 1) and enforces maxArchiveBytes', async (t) => {
  const wsRoot = await mkdtemp(join(tmpdir(), 'release-catalog-branch1-'));
  const outDir = await mkdtemp(join(tmpdir(), 'release-catalog-branch1-out-'));
  t.after(async () => {
    await rm(wsRoot, { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
  });

  // Minimal pnpm-locked workspace fixture for Branch 1 (dependencies without npm-shrinkwrap.json).
  const helperRoot = join(wsRoot, 'packages', 'helper-lib');
  const pluginRoot = join(wsRoot, 'packages', 'home-no-shrinkwrap');
  const optOnlyRoot = join(wsRoot, 'packages', 'home-optional-only');
  await mkdir(join(helperRoot, 'dist'), { recursive: true });
  await mkdir(join(pluginRoot, 'dist'), { recursive: true });
  await mkdir(join(optOnlyRoot, 'dist'), { recursive: true });

  await writeFile(
    join(helperRoot, 'package.json'),
    JSON.stringify({ name: '@clowder-ai/helper-lib', version: '1.0.0', files: ['dist'] }, null, 2),
  );
  await writeFile(join(helperRoot, 'dist/index.js'), 'export const answer = 42;\n');
  await writeFile(join(helperRoot, 'dist/index.d.ts'), 'export declare const answer: number;\n');

  await writeFile(
    join(pluginRoot, 'package.json'),
    JSON.stringify(
      {
        name: '@clowder-ai/home-no-shrinkwrap',
        version: '0.1.0-alpha.1',
        private: true,
        type: 'module',
        main: './dist/index.js',
        files: ['dist', 'plugin.yaml'],
        dependencies: {
          '@clowder-ai/helper-lib': '1.0.0',
        },
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(pluginRoot, 'plugin.yaml'),
    'pluginId: official.home-no-shrinkwrap\nversion: 0.1.0-alpha.1\ncontractVersion: 0.1.0\nname: Home No Shrinkwrap\ndescription: Branch 1 fixture\nicon: github\nruntime:\n  transport: builtin\n  entrypoint: dist/index.js\n',
  );
  await writeFile(join(pluginRoot, 'dist/index.js'), 'export default { create() {} };\n');

  // Installed node_modules symlink inside workspace pointing to packages/helper-lib
  const nmScopeDir = join(pluginRoot, 'node_modules', '@clowder-ai');
  await mkdir(nmScopeDir, { recursive: true });
  spawnSync('ln', ['-s', '../../../helper-lib', join(nmScopeDir, 'helper-lib')]);

  await writeFile(
    join(optOnlyRoot, 'package.json'),
    JSON.stringify(
      {
        name: '@clowder-ai/home-optional-only',
        version: '0.1.0-alpha.1',
        private: true,
        type: 'module',
        main: './dist/index.js',
        files: ['dist', 'plugin.yaml'],
        optionalDependencies: {
          '@clowder-ai/skipped-platform-dep': '1.0.0',
        },
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(optOnlyRoot, 'plugin.yaml'),
    'pluginId: official.home-optional-only\nversion: 0.1.0-alpha.1\ncontractVersion: 0.1.0\nname: Home Optional Only\ndescription: Optional dep skipped\nicon: github\nruntime:\n  transport: builtin\n  entrypoint: dist/index.js\n',
  );
  await writeFile(join(optOnlyRoot, 'dist/index.js'), 'export default { create() {} };\n');

  await writeFile(
    join(wsRoot, 'pnpm-lock.yaml'),
    [
      "lockfileVersion: '9.0'",
      'importers:',
      '  packages/helper-lib: {}',
      '  packages/home-no-shrinkwrap:',
      '    dependencies:',
      "      '@clowder-ai/helper-lib':",
      '        specifier: 1.0.0',
      '        version: link:../helper-lib',
      '  packages/home-optional-only:',
      '    optionalDependencies:',
      "      '@clowder-ai/skipped-platform-dep':",
      '        specifier: 1.0.0',
      '        version: 1.0.0',
      'snapshots: {}',
      '',
    ].join('\n'),
  );

  const branch1Descriptor = {
    dir: 'home-no-shrinkwrap',
    sourceDirectory: 'packages/home-no-shrinkwrap',
    pluginId: 'official.home-no-shrinkwrap',
    version: '0.1.0-alpha.1',
    contractVersion: '0.1.0',
    name: 'Home No Shrinkwrap',
    description: 'Branch 1 fixture',
    icon: 'github',
    packageName: '@clowder-ai/home-no-shrinkwrap',
    hasRuntimeDependencies: true,
    hasBundledDependencies: false,
    hasShrinkwrap: false,
    buildScript: null,
  };

  const packed = await buildSelfContainedPluginArchive(branch1Descriptor, {
    repoRoot: wsRoot,
    outputDirectory: outDir,
    skipBuild: true,
    platform: 'darwin',
    arch: 'arm64',
  });
  const tarList = spawnSync('tar', ['-tzf', packed.archivePath], { encoding: 'utf8' }).stdout.split('\n');
  assert.ok(tarList.includes('package/node_modules/@clowder-ai/helper-lib/dist/index.js'));
  assert.ok(!tarList.includes('package/node_modules/@clowder-ai/helper-lib/dist/index.d.ts'));

  // Exceeding maxArchiveBytes fails closed before any upload.
  await assert.rejects(
    buildSelfContainedPluginArchive(branch1Descriptor, {
      repoRoot: wsRoot,
      outputDirectory: outDir,
      skipBuild: true,
      platform: 'darwin',
      arch: 'arm64',
      maxArchiveBytes: 64,
    }),
    /exceeds Host limit/u,
  );

  // Skipped optionalDependencies (no node_modules directory created) also pack cleanly without ENOENT.
  const optPacked = await buildSelfContainedPluginArchive(
    {
      ...branch1Descriptor,
      dir: 'home-optional-only',
      sourceDirectory: 'packages/home-optional-only',
      pluginId: 'official.home-optional-only',
      name: 'Home Optional Only',
      packageName: '@clowder-ai/home-optional-only',
    },
    {
      repoRoot: wsRoot,
      outputDirectory: outDir,
      skipBuild: true,
      platform: 'darwin',
      arch: 'arm64',
    },
  );
  assert.ok(optPacked.size > 0);
});

test('buildSelfContainedPluginArchive produces deterministic archive bytes across runs', async (t) => {
  const outA = await mkdtemp(join(tmpdir(), 'release-catalog-pack-a-'));
  const outB = await mkdtemp(join(tmpdir(), 'release-catalog-pack-b-'));
  t.after(async () => {
    await rm(outA, { recursive: true, force: true });
    await rm(outB, { recursive: true, force: true });
  });

  const mobileGatewayPkg = JSON.parse(
    await readFile(new URL('../packages/mobile-gateway/package.json', import.meta.url), 'utf8'),
  );
  const descriptor = {
    dir: 'mobile-gateway',
    sourceDirectory: 'packages/mobile-gateway',
    pluginId: 'official.mobile-gateway',
    version: mobileGatewayPkg.version,
    contractVersion: '0.1.0',
    name: '手机网关',
    description: 'Mobile gateway',
    icon: { type: 'svg', src: 'assets/icon.svg' },
    packageName: '@clowder-ai/mobile-gateway',
    hasRuntimeDependencies: false,
    hasBundledDependencies: false,
    hasShrinkwrap: true,
    buildScript: 'build',
  };

  const first = await buildSelfContainedPluginArchive(descriptor, {
    outputDirectory: outA,
    platform: 'darwin',
    arch: 'arm64',
  });
  const second = await buildSelfContainedPluginArchive(descriptor, {
    outputDirectory: outB,
    skipBuild: true,
    platform: 'darwin',
    arch: 'arm64',
  });

  assert.equal(first.integrity, second.integrity);
  assert.equal(first.shasum, second.shasum);
  assert.equal(first.size, second.size);
});

test('release-catalog detects packaged drift on unchanged plugins, still publishes other plugins, and exits 1', async (t) => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'release-catalog-drift-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const remoteDir = join(tempRoot, 'remote.git');
  const workDir = join(tempRoot, 'work');
  await mkdir(remoteDir);
  await mkdir(workDir);

  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'test-bot',
    GIT_AUTHOR_EMAIL: 'test-bot@example.invalid',
    GIT_COMMITTER_NAME: 'test-bot',
    GIT_COMMITTER_EMAIL: 'test-bot@example.invalid',
  };
  const git = (cwd, ...args) => {
    const res = spawnSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });
    assert.equal(res.status, 0, `git ${args.join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
    return res.stdout.trim();
  };

  git(remoteDir, 'init', '--bare', '--quiet');
  git(workDir, 'init', '--quiet', '--initial-branch', 'main');
  git(workDir, 'remote', 'add', 'origin', remoteDir);

  const writeFixturePlugin = async (dir, { pluginId, version, srcBody, testBody = 'export const ok = true;\n' }) => {
    const pkgDir = join(workDir, 'packages', dir);
    await mkdir(join(pkgDir, 'dist'), { recursive: true });
    await mkdir(join(pkgDir, 'src'), { recursive: true });
    await mkdir(join(pkgDir, 'scripts'), { recursive: true });
    await mkdir(join(pkgDir, 'ios'), { recursive: true });
    await mkdir(join(pkgDir, 'test'), { recursive: true });
    await writeFile(
      join(pkgDir, 'package.json'),
      JSON.stringify(
        {
          name: `@clowder-ai/${dir}`,
          version,
          type: 'module',
          main: './dist/index.js',
          files: ['dist', 'plugin.yaml'],
          scripts: {
            build: 'node scripts/build.mjs',
          },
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
        'contractVersion: 0.1.0',
        `name: ${dir}`,
        `description: Fixture ${dir}`,
        'icon: github',
        'runtime:',
        '  transport: builtin',
        '  entrypoint: dist/index.js',
        'features:',
        '  - id: main',
        '    name: Main',
        '    resources: []',
        '    capabilities: []',
      ].join('\n') + '\n',
    );
    await writeFile(join(pkgDir, 'scripts/build.mjs'), "const src = new URL('src/index.js', import.meta.url);\nvoid src;\n");
    await writeFile(join(pkgDir, 'scripts/sync-dev.mjs'), 'export const helper = 1;\n');
    await writeFile(join(pkgDir, 'scripts/later-excluded.mjs'), 'export const later = 1;\n');
    await writeFile(join(pkgDir, 'ios/App.swift'), 'let v = 1\n');
    await writeFile(join(pkgDir, 'src/index.js'), srcBody);
    await writeFile(join(pkgDir, 'dist/index.js'), `export default { create() {} };\n${srcBody}`);
    await writeFile(join(pkgDir, 'test/basic.test.js'), testBody);
  };

  // Commit 1: three plugins at 0.1.0-alpha.0, tagged and published in baseline catalog branch.
  await mkdir(join(workDir, 'scripts'), { recursive: true });
  await writeFile(
    join(workDir, 'scripts/release-catalog-unpublished.json'),
    JSON.stringify({ 'gamma-testonly': ['ios/', 'scripts/sync-dev.mjs'] }, null, 2) + '\n',
  );
  await writeFixturePlugin('alpha-drift', {
    pluginId: 'official.alpha-drift',
    version: '0.1.0-alpha.0',
    srcBody: 'export const v = 1;\n',
  });
  await writeFixturePlugin('beta-bumped', {
    pluginId: 'official.beta-bumped',
    version: '0.1.0-alpha.0',
    srcBody: 'export const v = 1;\n',
  });
  await writeFixturePlugin('gamma-testonly', {
    pluginId: 'official.gamma-testonly',
    version: '0.1.0-alpha.0',
    srcBody: 'export const v = 1;\n',
  });
  git(workDir, 'add', '-A');
  git(workDir, 'commit', '--quiet', '-m', 'initial release commit');
  git(workDir, 'tag', releaseTagForPlugin('alpha-drift', '0.1.0-alpha.0'));
  git(workDir, 'tag', releaseTagForPlugin('beta-bumped', '0.1.0-alpha.0'));
  git(workDir, 'tag', releaseTagForPlugin('gamma-testonly', '0.1.0-alpha.0'));

  const makeEntry = (dir, pluginId, version) => {
    const tag = releaseTagForPlugin(dir, version);
    const asset = releaseAssetFilename(`@clowder-ai/${dir}`, version, 'darwin', 'arm64');
    return {
      pluginId,
      name: dir,
      description: `Fixture ${dir}`,
      icon: 'github',
      publisher: { id: 'clowder-ai', name: 'Clowder AI' },
      versions: [
        {
          version,
          contractVersion: '0.1.0',
          manifestPath: 'plugin.yaml',
          artifact: {
            kind: 'github-release',
            packageName: `@clowder-ai/${dir}`,
            version,
            tarballUrl: releaseDownloadUrl('zts212653/cat-cafe-plugins', tag, asset),
            integrity: makeIntegrity(`${dir}@${version}`),
            shasum: makeShasum(`${dir}@${version}`),
            provenance: {
              repository: 'https://github.com/zts212653/cat-cafe-plugins',
              sourceDirectory: `packages/${dir}`,
            },
          },
        },
      ],
    };
  };

  const baselineCatalog = {
    schemaVersion: '1',
    plugins: [
      makeEntry('alpha-drift', 'official.alpha-drift', '0.1.0-alpha.0'),
      makeEntry('beta-bumped', 'official.beta-bumped', '0.1.0-alpha.0'),
      makeEntry('gamma-testonly', 'official.gamma-testonly', '0.1.0-alpha.0'),
    ],
  };
  commitAndPushCatalogBranch(workDir, `${JSON.stringify(baselineCatalog, null, 2)}\n`, {
    parentCommitSha: null,
    remoteName: 'origin',
    catalogBranch: 'catalog',
    commitMessage: 'chore(catalog): seed baseline',
    push: true,
  });

  // Case A: Test + unpublished paths (including an entry added to the manifest on HEAD after the release tag)
  // change under gamma-testonly -> 0 drift, exit 0 (drift detection trusts merged HEAD's manifest).
  await writeFile(
    join(workDir, 'scripts/release-catalog-unpublished.json'),
    JSON.stringify(
      {
        'gamma-testonly': ['ios/', 'scripts/sync-dev.mjs', 'scripts/later-excluded.mjs'],
      },
      null,
      2,
    ) + '\n',
  );
  await writeFile(join(workDir, 'packages/gamma-testonly/test/basic.test.js'), 'export const ok = 2;\n');
  await writeFile(join(workDir, 'packages/gamma-testonly/scripts/sync-dev.mjs'), 'export const helper = 2;\n');
  await writeFile(join(workDir, 'packages/gamma-testonly/scripts/later-excluded.mjs'), 'export const later = 2;\n');
  await writeFile(join(workDir, 'packages/gamma-testonly/ios/App.swift'), 'let v = 2\n');
  git(workDir, 'add', '-A');
  git(workDir, 'commit', '--quiet', '-m', 'non-packaged-only change on gamma (incl. post-tag exclusion)');

  const testOnlyRun = await executeReleaseCatalog({
    repoRoot: workDir,
    publish: true,
    remoteName: 'origin',
    catalogBranch: 'catalog',
    skipBuild: true,
    ensureAssetFn: () => {
      throw new Error('no plugin should publish on test-only commit');
    },
  });
  assert.equal(testOnlyRun.exitCode, 0);
  assert.deepEqual(testOnlyRun.drifted, []);

  // Case B: Commit 2 modifies alpha-drift src WITHOUT bumping version, AND bumps beta-bumped to 0.1.0-alpha.1.
  await writeFile(join(workDir, 'packages/alpha-drift/src/index.js'), 'export const v = 2;\n');
  await writeFixturePlugin('beta-bumped', {
    pluginId: 'official.beta-bumped',
    version: '0.1.0-alpha.1',
    srcBody: 'export const v = 2;\n',
  });
  git(workDir, 'add', '-A');
  git(workDir, 'commit', '--quiet', '-m', 'drift alpha + bump beta');

  const uploadedPlugins = [];
  const driftRun = await executeReleaseCatalog({
    repoRoot: workDir,
    publish: true,
    remoteName: 'origin',
    catalogBranch: 'catalog',
    skipBuild: true,
    buildArchiveFn: async (plugin) => ({
      archivePath: join(workDir, `${plugin.dir}-${plugin.version}.tgz`),
      assetFilename: releaseAssetFilename(plugin.packageName, plugin.version, 'darwin', 'arm64'),
      integrity: makeIntegrity(`${plugin.dir}@${plugin.version}`),
      shasum: makeShasum(`${plugin.dir}@${plugin.version}`),
      size: 128,
    }),
    ensureAssetFn: ({ plugin, packed, repositorySlug }) => {
      uploadedPlugins.push(`${plugin.pluginId}@${plugin.version}`);
      const tag = releaseTagForPlugin(plugin.dir, plugin.version);
      // Mirror `gh release create <tag> --target <headSha>`, which creates the git tag on publish.
      git(workDir, 'tag', tag);
      return {
        tag,
        tarballUrl: releaseDownloadUrl(repositorySlug, tag, packed.assetFilename),
        integrity: packed.integrity,
        shasum: packed.shasum,
        size: packed.size,
        reusedExistingAsset: false,
      };
    },
  });

  // Other plugin published and catalog branch pushed despite drift!
  assert.deepEqual(uploadedPlugins, ['official.beta-bumped@0.1.0-alpha.1']);
  assert.equal(driftRun.summary.publishedCount, 1);
  assert.ok(driftRun.summary.catalogCommitSha, 'catalog branch must still be pushed');
  const pushedCatalog = JSON.parse(git(remoteDir, 'show', 'refs/heads/catalog:catalog/catalog.json'));
  const pushedBeta = pushedCatalog.plugins.find((p) => p.pluginId === 'official.beta-bumped');
  assert.equal(pushedBeta?.versions[0]?.version, '0.1.0-alpha.1');

  // Drift reported and exitCode is 1.
  assert.equal(driftRun.exitCode, 1);
  assert.equal(driftRun.drifted.length, 1);
  assert.equal(driftRun.drifted[0].pluginId, 'official.alpha-drift');
  assert.deepEqual(driftRun.drifted[0].packagedFiles, ['packages/alpha-drift/src/index.js']);
  assert.match(formatDriftedPluginsError(driftRun.drifted), /official\.alpha-drift/);
  assert.match(formatDriftedPluginsError(driftRun.drifted), /packages\/alpha-drift\/src\/index\.js/);

  // Direct CLI --dry-run must also exit 1 and print drift error to stderr.
  const cliScript = new URL('./release-catalog.mjs', import.meta.url).pathname;
  const cliResult = spawnSync(
    process.execPath,
    [cliScript, '--dry-run', '--skip-build', '--repo-root', workDir],
    { cwd: workDir, env: gitEnv, encoding: 'utf8' },
  );
  assert.equal(cliResult.status, 1);
  assert.match(cliResult.stderr, /official\.alpha-drift/);
  assert.match(cliResult.stderr, /packages\/alpha-drift\/src\/index\.js/);

  // Also verify release-catalog.yml fetches full history/tags and watches unpublished paths.
  const releaseWorkflow = await readFile(new URL('../.github/workflows/release-catalog.yml', import.meta.url), 'utf8');
  assert.match(releaseWorkflow, /fetch-depth:\s*0/u);
  assert.match(releaseWorkflow, /scripts\/release-catalog-unpublished\.json/u);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'ios/CatCafe/App.swift'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/sync-shell-copy.mjs'), false);
  assert.equal(isPackagedPluginFile('mobile-gateway', 'scripts/build.mjs'), true);
  assert.equal(typeof detectUnchangedPluginDrift, 'function');
});
