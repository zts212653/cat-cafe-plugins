import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getCatalogPlugin,
  listCatalogPlugins,
  searchCatalogPlugins,
  validateManifest,
  validatePluginCatalog,
} from '../packages/plugin-contract/dist/index.js';
import { parse } from 'yaml';
import {
  assertCatalogBuiltinDependencyLayout,
  assertPublisherShrinkwrap,
  canOmitCatalogPublisherShrinkwrap,
} from './catalog-package-shrinkwrap.mjs';
import { assertStaticPackageDependencies } from './catalog-static-package.mjs';
import { assertPackedRuntimeEntrypoints } from './catalog-runtime-entrypoints.mjs';
import { discoverEligiblePlugins } from './release-catalog.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

// 1. Validate the frozen fallback catalog on main that pre-restart Hosts still read.
const fallbackCatalog = JSON.parse(await readFile(new URL('../catalog/catalog.json', import.meta.url), 'utf8'));
const validation = validatePluginCatalog(fallbackCatalog);
assert.equal(validation.valid, true, validation.valid ? undefined : JSON.stringify(validation.errors));
if (!validation.valid) process.exit(1);

assert.ok(listCatalogPlugins(validation.catalog).length > 0);
assert.deepEqual(
  searchCatalogPlugins(validation.catalog, 'zhipu').map((entry) => entry.pluginId),
  ['dev.clowder.video-analysis'],
);
assert.equal(
  getCatalogPlugin(validation.catalog, 'dev.clowder.video-analysis')?.artifact.packageName,
  '@clowder-ai/video-analysis',
);

// 2. Pack and verify every eligible workspace plugin that Release Catalog publishes.
const { eligible } = await discoverEligiblePlugins(repoRoot);
assert.ok(eligible.length >= 32, `expected at least 32 eligible plugins, got ${eligible.length}`);

let videoAnalysisChecks = 0;
let videoGenerationChecks = 0;
let enterpriseWorkflowChecks = 0;
let wechatVisibleReaderChecks = 0;
let weixinMpChecks = 0;
let connectorChecks = 0;

async function verifyEligiblePlugin(plugin) {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'clowder-catalog-pack-'));
  try {
    const packed = spawnSync(
      process.execPath,
      ['scripts/pack-publish-artifact.mjs', plugin.sourceDirectory, temporaryDirectory],
      { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(
      packed.status,
      0,
      [packed.stdout, packed.stderr].filter(Boolean).join('\n'),
    );
    const [artifact] = JSON.parse(packed.stdout);
    assert.equal(artifact.name, plugin.packageName);
    assert.equal(artifact.version, plugin.version);

    const unpackedDirectory = join(temporaryDirectory, 'unpacked');
    await mkdir(unpackedDirectory);
    const unpacked = spawnSync(
      'tar',
      ['-xzf', join(temporaryDirectory, artifact.filename), '-C', unpackedDirectory],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(unpacked.status, 0, [unpacked.stdout, unpacked.stderr].filter(Boolean).join('\n'));
    const rawManifestText = await readFile(join(unpackedDirectory, 'package', 'plugin.yaml'), 'utf8');
    const manifest = parse(rawManifestText);
    const manifestValidation = validateManifest(manifest);
    assert.equal(
      manifestValidation.valid,
      true,
      manifestValidation.valid ? undefined : JSON.stringify(manifestValidation.errors),
    );
    if (!manifestValidation.valid) process.exit(1);
    assert.equal(manifestValidation.manifest.pluginId, plugin.pluginId);
    assert.equal(manifestValidation.manifest.version, plugin.version);
    assert.equal(manifestValidation.manifest.contractVersion, plugin.contractVersion);
    assert.equal(manifestValidation.manifest.name, plugin.name);
    assert.deepEqual(manifestValidation.manifest.description, plugin.description);
    assert.deepEqual(manifestValidation.manifest.icon ?? 'github', plugin.icon);

    assertPackedRuntimeEntrypoints(manifestValidation.manifest, artifact.files);
    if (!plugin.hasBundledDependencies) {
      assertCatalogBuiltinDependencyLayout(manifestValidation.manifest, artifact.files);
    }

    if (plugin.pluginId.startsWith('official.connector.')) {
      connectorChecks += 1;
      const descriptions = typeof plugin.description === 'string'
        ? [plugin.description]
        : [plugin.description.default, ...Object.values(plugin.description.translations)];
      assert.ok(
        descriptions.every(description => [...description].length <= 100),
        `${plugin.pluginId} Agent introductions must not exceed 100 characters per locale`,
      );
      assert.equal(manifestValidation.manifest.runtime.transport, 'builtin');
      assert.equal(
        manifestValidation.manifest.runtime.entrypoint,
        'dist/plugin-entrypoint.js',
      );
      assert.ok(
        artifact.files.some((file) => file.path === 'README.md'),
        `packed ${plugin.pluginId} artifact is missing README.md`,
      );
      const connectorReadme = await readFile(
        join(unpackedDirectory, 'package', 'README.en.md'),
        'utf8',
      );
      assert.match(
        connectorReadme,
        /The Host-loadable builtin runtime is implemented in this package/u,
        `packed ${plugin.pluginId} README must describe its completed builtin runtime`,
      );
      assert.doesNotMatch(
        connectorReadme,
        /standalone runtime|implementation work in C1/iu,
        `packed ${plugin.pluginId} README contains stale runtime status`,
      );
    }

    if (plugin.pluginId === 'dev.clowder.video-analysis') {
      videoAnalysisChecks += 1;
      const descriptions = typeof plugin.description === 'string'
        ? [plugin.description]
        : [plugin.description.default, ...Object.values(plugin.description.translations)];
      assert.ok(
        descriptions.every(description => [...description].length <= 100),
        'video-analysis Agent introductions must not exceed 100 characters per locale',
      );
      assert.ok(
        artifact.files.some((file) => file.path === 'README.md'),
        'packed video-analysis artifact is missing README.md',
      );
      for (const member of ['protocols/gemini.yaml', 'protocols/zhipu.yaml']) {
        assert.ok(
          artifact.files.some((file) => file.path === member),
          `packed video-analysis artifact is missing ${member}`,
        );
      }
      assert.match(
        await readFile(join(unpackedDirectory, 'package', 'README.md'), 'utf8'),
        /^# 视频分析\n/m,
      );
    }

    if (plugin.pluginId === 'dev.clowder.video-generation') {
      videoGenerationChecks += 1;
      const descriptions = typeof plugin.description === 'string'
        ? [plugin.description]
        : [plugin.description.default, ...Object.values(plugin.description.translations)];
      assert.ok(
        descriptions.every(description => [...description].length <= 100),
        'video-generation Agent introductions must not exceed 100 characters per locale',
      );
      for (const member of ['README.md', 'protocols/jimeng.yaml', 'protocols/kling.yaml', 'protocols/zhipu.yaml']) {
        assert.ok(
          artifact.files.some((file) => file.path === member),
          `packed video-generation artifact is missing ${member}`,
        );
      }
      assert.match(
        await readFile(join(unpackedDirectory, 'package', 'README.md'), 'utf8'),
        /^# 视频与图片生成\n/m,
      );
    }

    if (plugin.pluginId === 'official.weixin-mp') {
      weixinMpChecks += 1;
      const descriptions = typeof plugin.description === 'string'
        ? [plugin.description]
        : [plugin.description.default, ...Object.values(plugin.description.translations)];
      assert.ok(
        descriptions.every(description => [...description].length <= 100),
        'weixin-mp Agent introductions must not exceed 100 characters per locale',
      );
      for (const member of [
        'README.md',
        'dist/plugin-entrypoint.js',
        'limbs/weixin-mp.yml',
        'skills/weixin-mp/SKILL.md',
      ]) {
        assert.ok(
          artifact.files.some((file) => file.path === member),
          `packed weixin-mp artifact is missing ${member}`,
        );
      }
      assert.match(
        await readFile(join(unpackedDirectory, 'package', 'README.md'), 'utf8'),
        /^# 微信公众号\n/m,
      );
    }

    if (plugin.pluginId === 'official.enterprise-workflow') {
      enterpriseWorkflowChecks += 1;
      const descriptions = typeof plugin.description === 'string'
        ? [plugin.description]
        : [plugin.description.default, ...Object.values(plugin.description.translations)];
      assert.ok(
        descriptions.every(description => [...description].length <= 100),
        'enterprise-workflow Agent introductions must not exceed 100 characters per locale',
      );
      for (const member of [
        'README.md',
        'dist/plugin-entrypoint.js',
        'skills/enterprise-workflow/SKILL.md',
      ]) {
        assert.ok(
          artifact.files.some((file) => file.path === member),
          `packed enterprise-workflow artifact is missing ${member}`,
        );
      }
      assert.match(
        await readFile(join(unpackedDirectory, 'package', 'README.md'), 'utf8'),
        /^# 企业工作流\n/m,
      );
    }

    if (plugin.pluginId === 'official.wechat-visible-reader') {
      wechatVisibleReaderChecks += 1;
      const descriptions = typeof plugin.description === 'string'
        ? [plugin.description]
        : [plugin.description.default, ...Object.values(plugin.description.translations)];
      assert.ok(
        descriptions.every(description => [...description].length <= 100),
        'wechat-visible-reader Agent introductions must not exceed 100 characters per locale',
      );
      for (const member of [
        'README.md',
        'dist/plugin-entrypoint.js',
        'limbs/wechat-visible-reader.yml',
        'native/WeChatReaderModels.swift',
        'native/WeChatReaderCore.swift',
        'native/WeChatVisibleReader.swift',
      ]) {
        assert.ok(
          artifact.files.some((file) => file.path === member),
          `packed wechat-visible-reader artifact is missing ${member}`,
        );
      }
      assert.match(
        await readFile(join(unpackedDirectory, 'package', 'README.md'), 'utf8'),
        /^# 微信可见内容读取\n/m,
      );
    }

    for (const [filename, other] of [
      ['README.md', 'README.en.md'], ['README.en.md', 'README.md'],
    ]) {
      assert.ok(artifact.files.some(file => file.path === filename),
        `packed ${plugin.pluginId} is missing ${filename}`);
      const packedReadme = await readFile(join(unpackedDirectory, 'package', filename), 'utf8');
      const sourceReadme = await readFile(new URL(`../${plugin.sourceDirectory}/${filename}`, import.meta.url), 'utf8');
      assert.equal(packedReadme, sourceReadme, `${plugin.pluginId} ${filename} must match source bytes`);
      assert.ok(!packedReadme.startsWith('---\n'), `${filename} must not expose internal frontmatter`);
      assert.ok(packedReadme.includes(`](${other})`), `${filename} must link its parallel document`);
    }

    const contributions = manifestValidation.manifest.contributions ?? [];
    const packageJson = JSON.parse(
      await readFile(join(unpackedDirectory, 'package', 'package.json'), 'utf8'),
    );
    const staticSurfaces = contributions.length > 0 &&
      contributions.every(entry => ['content-editor-provider', 'content-preview-provider', 'desktop-window'].includes(entry.type));
    const runtimeDependencies = Object.keys({
      ...packageJson.dependencies, ...packageJson.optionalDependencies,
    }).length > 0;
    const bundledDependencies = packageJson.bundledDependencies;
    const builtin = manifestValidation.manifest.runtime.transport === 'builtin';
    if (Array.isArray(bundledDependencies) && bundledDependencies.length > 0) {
      const declaredDependencies = Object.keys(packageJson.dependencies ?? {}).sort();
      assert.deepEqual(
        [...bundledDependencies].sort(),
        declaredDependencies,
        'bundled runtime must name every declared direct dependency exactly once',
      );
      if (!builtin) assert.equal(
        artifact.files.some(file => file.path === 'npm-shrinkwrap.json'), false,
        'materialized bundled archives must not expose workspace install metadata',
      );
      for (const dependency of declaredDependencies) {
        const dependencyManifest = `node_modules/${dependency}/package.json`;
        assert.ok(
          artifact.files.some(file => file.path === dependencyManifest),
          `packed bundled runtime is missing ${dependencyManifest}`,
        );
        const installed = JSON.parse(
          await readFile(join(unpackedDirectory, 'package', dependencyManifest), 'utf8'),
        );
        assert.equal(installed.name, dependency);
        assert.equal(
          installed.version,
          packageJson.dependencies[dependency],
          `${dependency} must retain its exact declared identity in the bundled archive`,
        );
      }
      const installedTree = spawnSync('npm', ['ls', '--omit=dev', '--all', '--depth=100'], {
        cwd: join(unpackedDirectory, 'package'),
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      });
      assert.equal(
        installedTree.status,
        0,
        [installedTree.stdout, installedTree.stderr].filter(Boolean).join('\n'),
      );
    }

    const bundled = Array.isArray(bundledDependencies) && bundledDependencies.length > 0;
    const hasShrinkwrap = artifact.files.some(file => file.path === 'npm-shrinkwrap.json');
    const dependencyFreeBuiltin = !hasShrinkwrap && canOmitCatalogPublisherShrinkwrap(manifest, packageJson);
    assert.doesNotMatch(JSON.stringify(packageJson), /"workspace:/u);
    if (hasShrinkwrap && ((!bundled && (!staticSurfaces || runtimeDependencies) && !dependencyFreeBuiltin) || (builtin && runtimeDependencies))) {
      const shrinkwrap = JSON.parse(
        await readFile(join(unpackedDirectory, 'package', 'npm-shrinkwrap.json'), 'utf8'),
      );
      assertPublisherShrinkwrap(packageJson, shrinkwrap, { builtin });
    } else if (!bundled && staticSurfaces) {
      assertStaticPackageDependencies(packageJson, contributions);
      assert.equal(manifestValidation.manifest.runtime.transport, 'builtin');
      for (const entry of contributions) {
        const bytes = await readFile(join(unpackedDirectory, 'package', entry.surface.entrypoint));
        assert.equal(entry.surface.integrity, 'sha256-' + createHash('sha256').update(bytes).digest('base64'));
      }
    }

    if (typeof plugin.icon !== 'string') {
      assert.ok(
        artifact.files.some((file) => file.path === plugin.icon.src),
        `packed artifact is missing declared icon ${plugin.icon.src}`,
      );
      const icon = await readFile(
        join(unpackedDirectory, 'package', plugin.icon.src),
        'utf8',
      );
      if (plugin.icon.type === 'svg') {
        assert.match(icon, /^<svg\b/);
        assert.doesNotMatch(
          icon,
          /<script\b|<foreignObject\b|\bon[a-z]+\s*=|(?:href|src)\s*=\s*["']https?:/i,
        );
      }
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

const entryFailures = [];
for (const plugin of eligible) {
  try {
    await verifyEligiblePlugin(plugin);
  } catch (error) {
    entryFailures.push(`[${plugin.pluginId}] ${error.message}`);
  }
}
if (entryFailures.length > 0) {
  assert.fail(
    `catalog verification failed for ${entryFailures.length} plugin(s):\n\n${entryFailures.join('\n\n---\n\n')}`,
  );
}
assert.equal(videoAnalysisChecks, 1, 'video-analysis package-owned metadata checks must run exactly once');
assert.equal(videoGenerationChecks, 1, 'video-generation package-owned metadata checks must run exactly once');
assert.equal(
  enterpriseWorkflowChecks,
  1,
  'enterprise-workflow package-owned metadata checks must run exactly once',
);
assert.equal(
  wechatVisibleReaderChecks,
  1,
  'wechat-visible-reader package-owned metadata checks must run exactly once',
);
assert.equal(weixinMpChecks, 1, 'weixin-mp package-owned metadata checks must run exactly once');
assert.equal(connectorChecks, 7, 'connector package-owned metadata checks must run exactly once');

console.log('fallback catalog validation and eligible packed plugins verification: ok');
