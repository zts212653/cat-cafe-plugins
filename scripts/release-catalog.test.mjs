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
  discoverEligiblePlugins,
  isExcludedPluginDirectory,
  isSupportedHostContractVersion,
  mergeReleasedArtifactsIntoCatalog,
  normalizeCatalogKeywords,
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
  assert.equal(skipped.length, 2);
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
  assert.equal(
    git(remoteDir, 'show', 'refs/heads/catalog:catalog/catalog.json'),
    '{"schemaVersion":"1","plugins":[{"pluginId":"official.demo","v":2}]}',
  );
  assert.equal(git(remoteDir, 'rev-parse', 'refs/heads/catalog^'), firstSha);
});

test('buildSelfContainedPluginArchive produces deterministic archive bytes across runs', async (t) => {
  const outA = await mkdtemp(join(tmpdir(), 'release-catalog-pack-a-'));
  const outB = await mkdtemp(join(tmpdir(), 'release-catalog-pack-b-'));
  t.after(async () => {
    await rm(outA, { recursive: true, force: true });
    await rm(outB, { recursive: true, force: true });
  });

  const descriptor = {
    dir: 'mobile-gateway',
    sourceDirectory: 'packages/mobile-gateway',
    pluginId: 'official.mobile-gateway',
    version: '0.1.0-alpha.0',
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
