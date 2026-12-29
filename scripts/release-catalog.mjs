import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse as parseYaml } from 'yaml';

import { materializeLockedDependencies } from './materialize-locked-dependencies.mjs';
import { ownPublishMembers } from './own-publish-members.mjs';
import {
  createDeterministicArchive,
  installProductionDependencies,
  projectRuntimeDependencies,
} from './pack-self-contained-artifact.mjs';
import {
  assertPackageArchiveLayout,
  verifySelfContainedArchive,
} from './verify-self-contained-artifact.mjs';

const defaultRepoRoot = fileURLToPath(new URL('../', import.meta.url));

export const DEFAULT_REPOSITORY_SLUG = 'zts212653/cat-cafe-plugins';
export const DEFAULT_MIN_HOST_CONTRACT_VERSION = '0.1.0-beta.13';
export const DEFAULT_MAX_HOST_CONTRACT_VERSION = '0.4.0-candidate.2';
export const DEFAULT_CATALOG_BRANCH = 'catalog';
/** The same number as the Host's MAX_PLUGIN_PACKAGE_BYTES. */
export const DEFAULT_MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;

const SEMVER_PATTERN =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-((?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u;
const SCOPED_PACKAGE_NAME_PATTERN = /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u;
const SOURCE_DIRECTORY_PATTERN = /^packages\/[a-z0-9-]+$/u;
const SHA1_HEX_PATTERN = /^[0-9a-f]{40}$/u;
const EXCLUDED_PACKAGED_DIR_NAMES = new Set(['test', 'tests', '__tests__']);
const EXCLUDED_PACKAGED_FILE_PATTERN = /^.+\.(?:test|spec)\..+$/u;
const UNPUBLISHED_PATHS_FILENAME = 'scripts/release-catalog-unpublished.json';
const NEVER_EXCLUDABLE_FILES = new Set([
  'package.json',
  'plugin.yaml',
  'npm-shrinkwrap.json',
  '.npmignore',
]);

function normalizePackageRelPath(relativePath) {
  if (typeof relativePath !== 'string') return '';
  return relativePath.replaceAll('\\', '/').replace(/^\.\//u, '');
}

export function validateUnpublishedPluginPaths(raw) {
  assert.ok(raw && typeof raw === 'object' && !Array.isArray(raw), 'unpublished paths must be an object');
  const normalized = {};
  for (const [pluginDir, entries] of Object.entries(raw)) {
    assert.match(pluginDir, /^[a-z0-9-]+$/u, `Invalid plugin directory in unpublished paths: ${pluginDir}`);
    assert.ok(Array.isArray(entries), `unpublished paths for ${pluginDir} must be an array`);
    const cleaned = [];
    for (const entry of entries) {
      assert.equal(typeof entry, 'string', `unpublished path entry for ${pluginDir} must be a string`);
      assert.ok(
        entry.length > 0 && !entry.startsWith('/') && !entry.includes('\\'),
        `Invalid unpublished path: ${entry}`,
      );
      assert.ok(!/[*?[\]]/u.test(entry), `Wildcards are not allowed in unpublished paths: ${entry}`);
      const bare = entry.replace(/\/+$/u, '');
      const segments = bare.split('/');
      assert.ok(
        segments.length > 0 && segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..'),
        `Invalid unpublished path segments: ${entry}`,
      );
      assert.ok(!NEVER_EXCLUDABLE_FILES.has(bare), `Cannot exclude required package file: ${entry}`);
      cleaned.push(entry.endsWith('/') ? `${bare}/` : bare);
    }
    normalized[pluginDir] = cleaned;
  }
  return normalized;
}

export const DEFAULT_UNPUBLISHED_PLUGIN_PATHS = validateUnpublishedPluginPaths(
  JSON.parse(readFileSync(join(defaultRepoRoot, UNPUBLISHED_PATHS_FILENAME), 'utf8')),
);

export function loadUnpublishedPluginPathsAtCommit(repoRoot, commitSha) {
  const show = spawnSync('git', ['show', `${commitSha}:${UNPUBLISHED_PATHS_FILENAME}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  if (show.status === 0) {
    return validateUnpublishedPluginPaths(JSON.parse(show.stdout));
  }
  const localPath = join(repoRoot, UNPUBLISHED_PATHS_FILENAME);
  if (existsSync(localPath)) {
    return validateUnpublishedPluginPaths(JSON.parse(readFileSync(localPath, 'utf8')));
  }
  return {};
}

function matchesUnpublishedEntry(normalizedPath, entry) {
  if (entry.endsWith('/')) {
    const dirPrefix = entry.slice(0, -1);
    return normalizedPath === dirPrefix || normalizedPath.startsWith(entry);
  }
  return normalizedPath === entry;
}

/**
 * Returns true if a file under `packages/<pluginDir>/<relativePath>` should be
 * treated as affecting the published package archive.
 *
 * Fail-closed single source of truth shared by PR version-bump checks and
 * Release Catalog drift detection: everything counts as packaged EXCEPT
 * universal test paths (`test/`, `tests/`, `__tests__/`, `*.test.*`, `*.spec.*`),
 * `.gitignore`, and explicit entries declared in `scripts/release-catalog-unpublished.json`.
 */
export function isPackagedPluginFile(
  pluginDir,
  relativePath,
  unpublishedPathsByPlugin = DEFAULT_UNPUBLISHED_PLUGIN_PATHS,
) {
  const normalized = normalizePackageRelPath(relativePath);
  if (!normalized) return false;
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return false;

  const directories = segments.slice(0, -1);
  const fileName = segments.at(-1) ?? '';

  if (directories.some((segment) => EXCLUDED_PACKAGED_DIR_NAMES.has(segment))) return false;
  if (EXCLUDED_PACKAGED_FILE_PATTERN.test(fileName)) return false;
  if (fileName === '.gitignore') return false;

  const entries = unpublishedPathsByPlugin?.[pluginDir];
  if (Array.isArray(entries) && entries.some((entry) => matchesUnpublishedEntry(normalized, entry))) {
    return false;
  }

  return true;
}

function run(command, args, cwd, options = {}) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.status !== 0) {
    throw new Error([command, ...args, result.stdout, result.stderr].filter(Boolean).join('\n'));
  }
  return result.stdout;
}

function isContained(root, candidate) {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

function compareAscii(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareNumericIdentifier(left, right) {
  const delta = left.length - right.length;
  return delta === 0 ? compareAscii(left, right) : delta;
}

export function isValidSemVer(value) {
  return typeof value === 'string' && SEMVER_PATTERN.test(value);
}

export function compareSemVer(left, right) {
  assert.ok(isValidSemVer(left), `Invalid SemVer: ${left}`);
  assert.ok(isValidSemVer(right), `Invalid SemVer: ${right}`);
  const parsePart = (value) => {
    const withoutBuild = value.split('+', 1)[0];
    const dashIndex = withoutBuild.indexOf('-');
    const core = dashIndex === -1 ? withoutBuild : withoutBuild.slice(0, dashIndex);
    const prerelease = dashIndex === -1 ? [] : withoutBuild.slice(dashIndex + 1).split('.');
    return { numbers: core.split('.'), prerelease };
  };
  const a = parsePart(left);
  const b = parsePart(right);
  for (let i = 0; i < 3; i += 1) {
    const delta = compareNumericIdentifier(a.numbers[i], b.numbers[i]);
    if (delta !== 0) return delta;
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length === 0 ? 1 : -1;
  }
  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const aId = a.prerelease[i];
    const bId = b.prerelease[i];
    if (aId === undefined || bId === undefined) return aId === undefined ? -1 : 1;
    if (aId === bId) continue;
    const aNum = /^[0-9]+$/u.test(aId);
    const bNum = /^[0-9]+$/u.test(bId);
    if (aNum && bNum) return compareNumericIdentifier(aId, bId);
    if (aNum !== bNum) return aNum ? -1 : 1;
    return compareAscii(aId, bId);
  }
  return 0;
}

export function isExcludedPluginDirectory(directoryName) {
  return directoryName.startsWith('agent-');
}

export function isSupportedHostContractVersion(
  contractVersion,
  {
    minContractVersion = DEFAULT_MIN_HOST_CONTRACT_VERSION,
    maxContractVersion = DEFAULT_MAX_HOST_CONTRACT_VERSION,
  } = {},
) {
  if (!isValidSemVer(contractVersion)) return false;
  return (
    compareSemVer(contractVersion, minContractVersion) >= 0 &&
    compareSemVer(contractVersion, maxContractVersion) <= 0
  );
}

export function isCanonicalSha512Integrity(value) {
  if (typeof value !== 'string' || !value.startsWith('sha512-')) return false;
  const body = value.slice('sha512-'.length);
  if (!/^[A-Za-z0-9+/]{86}==$/u.test(body)) return false;
  const decoded = Buffer.from(body, 'base64');
  return decoded.byteLength === 64 && decoded.toString('base64') === body;
}

export function releaseTagForPlugin(directoryName, version) {
  assert.match(directoryName, /^[a-z0-9-]+$/u, `Invalid plugin directory: ${directoryName}`);
  assert.ok(isValidSemVer(version) && !version.includes('+'), `Unsupported release version: ${version}`);
  return `plugin-${directoryName}-v${version}`;
}

export function releaseAssetFilename(packageName, version, platform = process.platform, arch = process.arch) {
  assert.match(packageName, SCOPED_PACKAGE_NAME_PATTERN, `Invalid scoped package name: ${packageName}`);
  assert.ok(isValidSemVer(version) && !version.includes('+'), `Unsupported release version: ${version}`);
  const slug = packageName.slice(1).replace('/', '-');
  return `${slug}-${version}-${platform}-${arch}.tgz`;
}

export function releaseDownloadUrl(repositorySlug, tag, assetFilename) {
  assert.match(repositorySlug, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u, `Invalid repository slug: ${repositorySlug}`);
  assert.match(tag, /^[A-Za-z0-9._-]+$/u, `Invalid release tag: ${tag}`);
  assert.match(assetFilename, /^[A-Za-z0-9._-]+\.tgz$/u, `Invalid release asset filename: ${assetFilename}`);
  return `https://github.com/${repositorySlug}/releases/download/${tag}/${assetFilename}`;
}

function isValidGithubReleaseUrl(urlValue, allowedRepositorySlugs) {
  let parsed;
  try {
    parsed = new URL(urlValue);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return false;
  if (parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') {
    return false;
  }
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length !== 6) return false;
  const [owner, repo, releasesLiteral, downloadLiteral, tag, filename] = segments;
  if (releasesLiteral !== 'releases' || downloadLiteral !== 'download') return false;
  const slug = `${owner}/${repo}`;
  if (!allowedRepositorySlugs.has(slug)) return false;
  return /^[A-Za-z0-9._-]+$/u.test(tag) && /^[A-Za-z0-9._-]+\.tgz$/u.test(filename);
}

export function validateReleaseCatalog(
  value,
  { allowedRepositories = [DEFAULT_REPOSITORY_SLUG] } = {},
) {
  const fail = (instancePath, message) => ({
    valid: false,
    errors: [{ instancePath, message }],
  });
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return fail('', 'catalog must be an object');
  }
  if (value.schemaVersion !== '1') {
    return fail('/schemaVersion', 'schemaVersion must be "1"');
  }
  if (!Array.isArray(value.plugins)) {
    return fail('/plugins', 'plugins must be an array');
  }
  const allowedRepoSet = new Set(allowedRepositories);
  const seenPluginIds = new Set();
  let priorPluginId;

  for (const [pluginIndex, plugin] of value.plugins.entries()) {
    const basePath = `/plugins/${pluginIndex}`;
    if (!plugin || typeof plugin !== 'object' || Array.isArray(plugin)) {
      return fail(basePath, 'plugin entry must be an object');
    }
    if (typeof plugin.pluginId !== 'string' || plugin.pluginId.length === 0) {
      return fail(`${basePath}/pluginId`, 'pluginId must be a non-empty string');
    }
    if (seenPluginIds.has(plugin.pluginId)) {
      return fail(`${basePath}/pluginId`, `duplicate pluginId: ${plugin.pluginId}`);
    }
    if (priorPluginId !== undefined && compareAscii(priorPluginId, plugin.pluginId) >= 0) {
      return fail(`${basePath}/pluginId`, 'catalog plugins must be sorted by pluginId');
    }
    seenPluginIds.add(plugin.pluginId);
    priorPluginId = plugin.pluginId;

    if (typeof plugin.name !== 'string' || plugin.name.length === 0) {
      return fail(`${basePath}/name`, 'name must be a non-empty string');
    }
    if (
      typeof plugin.description !== 'string' &&
      (!plugin.description ||
        typeof plugin.description !== 'object' ||
        Array.isArray(plugin.description) ||
        typeof plugin.description.default !== 'string' ||
        plugin.description.default.length === 0)
    ) {
      return fail(`${basePath}/description`, 'description must be a string or localized description');
    }
    if (
      typeof plugin.icon !== 'string' &&
      (!plugin.icon ||
        typeof plugin.icon !== 'object' ||
        Array.isArray(plugin.icon) ||
        typeof plugin.icon.type !== 'string' ||
        typeof plugin.icon.src !== 'string')
    ) {
      return fail(`${basePath}/icon`, 'icon must be a valid icon specification');
    }
    if (
      !plugin.publisher ||
      typeof plugin.publisher !== 'object' ||
      typeof plugin.publisher.id !== 'string' ||
      plugin.publisher.id.length === 0 ||
      typeof plugin.publisher.name !== 'string' ||
      plugin.publisher.name.length === 0
    ) {
      return fail(`${basePath}/publisher`, 'publisher must provide id and name');
    }
    if (plugin.keywords !== undefined) {
      if (!Array.isArray(plugin.keywords)) {
        return fail(`${basePath}/keywords`, 'keywords must be an array');
      }
      let priorKeyword;
      for (const [kwIndex, kw] of plugin.keywords.entries()) {
        if (typeof kw !== 'string' || kw.length === 0) {
          return fail(`${basePath}/keywords/${kwIndex}`, 'keyword must be a non-empty string');
        }
        if (priorKeyword !== undefined && compareAscii(priorKeyword, kw) >= 0) {
          return fail(`${basePath}/keywords/${kwIndex}`, 'keywords must be unique and sorted by ASCII');
        }
        priorKeyword = kw;
      }
    }
    if (!Array.isArray(plugin.versions) || plugin.versions.length === 0) {
      return fail(`${basePath}/versions`, 'versions must be a non-empty array');
    }

    const seenVersions = new Set();
    let priorVersion;
    for (const [verIndex, release] of plugin.versions.entries()) {
      const verPath = `${basePath}/versions/${verIndex}`;
      if (!release || typeof release !== 'object' || Array.isArray(release)) {
        return fail(verPath, 'version entry must be an object');
      }
      if (!isValidSemVer(release.version)) {
        return fail(`${verPath}/version`, `invalid version: ${release.version}`);
      }
      if (seenVersions.has(release.version)) {
        return fail(`${verPath}/version`, `duplicate version: ${release.version}`);
      }
      if (priorVersion !== undefined && compareSemVer(priorVersion, release.version) <= 0) {
        return fail(`${verPath}/version`, 'versions must be in descending SemVer order');
      }
      seenVersions.add(release.version);
      priorVersion = release.version;

      if (!isValidSemVer(release.contractVersion)) {
        return fail(`${verPath}/contractVersion`, 'invalid contractVersion');
      }
      if (release.manifestPath !== 'plugin.yaml') {
        return fail(`${verPath}/manifestPath`, 'manifestPath must be "plugin.yaml"');
      }
      const artifact = release.artifact;
      if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) {
        return fail(`${verPath}/artifact`, 'artifact must be an object');
      }
      if (!SCOPED_PACKAGE_NAME_PATTERN.test(artifact.packageName ?? '')) {
        return fail(`${verPath}/artifact/packageName`, 'invalid scoped packageName');
      }
      if (artifact.version !== release.version) {
        return fail(`${verPath}/artifact/version`, 'artifact.version must match release.version');
      }
      if (!isCanonicalSha512Integrity(artifact.integrity)) {
        return fail(`${verPath}/artifact/integrity`, 'artifact.integrity must be canonical sha512 SRI');
      }
      if (!SHA1_HEX_PATTERN.test(artifact.shasum ?? '')) {
        return fail(`${verPath}/artifact/shasum`, 'artifact.shasum must be 40-char lowercase hex');
      }
      if (
        !artifact.provenance ||
        typeof artifact.provenance !== 'object' ||
        typeof artifact.provenance.repository !== 'string' ||
        !artifact.provenance.repository.startsWith('https://') ||
        !SOURCE_DIRECTORY_PATTERN.test(artifact.provenance.sourceDirectory ?? '')
      ) {
        return fail(`${verPath}/artifact/provenance`, 'invalid artifact provenance');
      }
      if (artifact.kind === 'npm') {
        const unscoped = artifact.packageName.slice(artifact.packageName.indexOf('/') + 1);
        const expectedNpmUrl = `https://registry.npmjs.org/${artifact.packageName}/-/${unscoped}-${release.version}.tgz`;
        if (artifact.tarballUrl !== expectedNpmUrl) {
          return fail(`${verPath}/artifact/tarballUrl`, 'npm tarballUrl must match canonical npm registry URL');
        }
      } else if (artifact.kind === 'github-release') {
        if (!isValidGithubReleaseUrl(artifact.tarballUrl, allowedRepoSet)) {
          return fail(`${verPath}/artifact/tarballUrl`, 'github-release tarballUrl must target an allowed repository release asset');
        }
      } else {
        return fail(`${verPath}/artifact/kind`, `unsupported artifact kind: ${artifact.kind}`);
      }
    }
  }

  return { valid: true, catalog: value, errors: [] };
}

export function normalizeCatalogKeywords(keywords) {
  if (!Array.isArray(keywords)) return undefined;
  const cleaned = [...new Set(keywords.filter((item) => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()))]
    .sort(compareAscii);
  return cleaned.length > 0 ? cleaned : undefined;
}

async function loadManifestValidator(repoRoot) {
  const contractEntry = join(repoRoot, 'packages/plugin-contract/dist/index.js');
  if (existsSync(contractEntry)) {
    const mod = await import(contractEntry);
    return mod.validateManifest;
  }
  if (existsSync(join(repoRoot, 'packages/plugin-contract/package.json'))) {
    run('pnpm', ['--filter', '@clowder-ai/plugin-contract', 'build'], repoRoot);
    const mod = await import(contractEntry);
    return mod.validateManifest;
  }
  const fallbackEntry = join(defaultRepoRoot, 'packages/plugin-contract/dist/index.js');
  if (!existsSync(fallbackEntry)) {
    run('pnpm', ['--filter', '@clowder-ai/plugin-contract', 'build'], defaultRepoRoot);
  }
  const mod = await import(fallbackEntry);
  return mod.validateManifest;
}

function selectBuildScript(scripts = {}) {
  if (typeof scripts['build:renderer'] === 'string') return 'build:renderer';
  if (typeof scripts['build:release'] === 'string') return 'build:release';
  if (typeof scripts.build === 'string') return 'build';
  return null;
}

export async function discoverEligiblePlugins(
  repoRoot = defaultRepoRoot,
  {
    minContractVersion = DEFAULT_MIN_HOST_CONTRACT_VERSION,
    maxContractVersion = DEFAULT_MAX_HOST_CONTRACT_VERSION,
    validateManifestFn,
  } = {},
) {
  const validateManifest = validateManifestFn ?? (await loadManifestValidator(repoRoot));
  const packagesDir = join(repoRoot, 'packages');
  const entries = (await readdir(packagesDir)).sort(compareAscii);
  const eligible = [];
  const skipped = [];

  for (const dir of entries) {
    const packageRoot = join(packagesDir, dir);
    const manifestFile = join(packageRoot, 'plugin.yaml');
    if (!existsSync(manifestFile)) continue;

    const rawManifest = parseYaml(await readFile(manifestFile, 'utf8'));
    if (isExcludedPluginDirectory(dir)) {
      skipped.push({ dir, pluginId: rawManifest.pluginId, reason: 'retired-agent-adapter' });
      continue;
    }

    const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
    const validation = validateManifest(rawManifest);
    assert.equal(
      validation.valid,
      true,
      `packages/${dir}/plugin.yaml failed contract validation: ${JSON.stringify(validation.errors)}`,
    );
    const manifest = validation.manifest;
    assert.equal(
      pkg.version,
      manifest.version,
      `packages/${dir}: package.json version (${pkg.version}) !== plugin.yaml version (${manifest.version})`,
    );

    if (!isSupportedHostContractVersion(manifest.contractVersion, { minContractVersion, maxContractVersion })) {
      skipped.push({
        dir,
        pluginId: manifest.pluginId,
        version: manifest.version,
        contractVersion: manifest.contractVersion,
        reason: 'unsupported-host-contract-version',
      });
      continue;
    }

    const runtimeDeps = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.optionalDependencies ?? {}),
    };
    const bundled = Array.isArray(pkg.bundledDependencies)
      ? pkg.bundledDependencies
      : Array.isArray(pkg.bundleDependencies)
        ? pkg.bundleDependencies
        : [];

    eligible.push({
      dir,
      sourceDirectory: `packages/${dir}`,
      pluginId: manifest.pluginId,
      version: manifest.version,
      contractVersion: manifest.contractVersion,
      name: manifest.name,
      description: manifest.description,
      icon: manifest.icon ?? 'github',
      keywords: normalizeCatalogKeywords(pkg.keywords),
      packageName: pkg.name,
      hasRuntimeDependencies: Object.keys(runtimeDeps).length > 0,
      hasBundledDependencies: bundled.length > 0,
      hasShrinkwrap: existsSync(join(packageRoot, 'npm-shrinkwrap.json')),
      buildScript: selectBuildScript(pkg.scripts),
    });
  }

  eligible.sort((a, b) => compareAscii(a.pluginId, b.pluginId));
  return { eligible, skipped };
}

export function selectPluginsToPublish(eligiblePlugins, baselineCatalog) {
  const existingById = new Map((baselineCatalog?.plugins ?? []).map((entry) => [entry.pluginId, entry]));
  const toPublish = [];
  const unchanged = [];

  for (const plugin of eligiblePlugins) {
    const existing = existingById.get(plugin.pluginId);
    if (!existing || existing.versions.length === 0) {
      toPublish.push(plugin);
      continue;
    }
    if (existing.versions.some((release) => release.version === plugin.version)) {
      unchanged.push(plugin);
      continue;
    }
    const latestVersion = existing.versions[0].version;
    const comparison = compareSemVer(plugin.version, latestVersion);
    assert.ok(
      comparison > 0,
      `${plugin.pluginId}: workspace version ${plugin.version} is older than catalog latest ${latestVersion}`,
    );
    toPublish.push(plugin);
  }

  return { toPublish, unchanged };
}

/**
 * Checks every unchanged (already-published) plugin for packaged file changes
 * between its release tag (`plugin-<dir>-v<version>`) and `head`.
 *
 * Catches concurrent-PR collisions where two PRs both bump to the same next
 * version and merge cleanly, leaving the second PR's code unshipped.
 */
export function detectUnchangedPluginDrift({
  repoRoot = defaultRepoRoot,
  unchangedPlugins,
  baselineCatalog,
  head = 'HEAD',
}) {
  const headSha = run('git', ['rev-parse', '--verify', `${head}^{commit}`], repoRoot).trim();
  const unpublishedPathsByPlugin = loadUnpublishedPluginPathsAtCommit(repoRoot, headSha);
  const existingById = new Map((baselineCatalog?.plugins ?? []).map((entry) => [entry.pluginId, entry]));
  const drifted = [];

  for (const plugin of [...unchangedPlugins].sort((a, b) => compareAscii(a.dir, b.dir))) {
    const existing = existingById.get(plugin.pluginId);
    const matchedRelease = existing?.versions?.find((release) => release.version === plugin.version);
    if (matchedRelease && matchedRelease.artifact?.kind !== 'github-release') {
      continue;
    }

    const tag = releaseTagForPlugin(plugin.dir, plugin.version);
    const tagLookup = spawnSync('git', ['rev-parse', '--verify', `${tag}^{commit}`], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    if (tagLookup.status !== 0) {
      throw new Error(
        `Missing release tag ${tag} for ${plugin.pluginId}@${plugin.version}; ` +
          'fetch full history and tags (fetch-depth: 0) before running release-catalog.',
      );
    }
    const tagSha = tagLookup.stdout.trim();
    if (tagSha === headSha) continue;

    const diffOutput = run(
      'git',
      ['diff', '--no-renames', '--name-only', '-z', tagSha, headSha, '--', `packages/${plugin.dir}`],
      repoRoot,
    );
    const changedPaths = diffOutput.split('\0').filter(Boolean);
    if (changedPaths.length === 0) continue;

    const prefix = `packages/${plugin.dir}/`;
    const packagedFiles = [];
    for (const rawPath of changedPaths) {
      const normalized = rawPath.replaceAll('\\', '/');
      if (!normalized.startsWith(prefix)) continue;
      const relPath = normalized.slice(prefix.length);
      if (isPackagedPluginFile(plugin.dir, relPath, unpublishedPathsByPlugin)) {
        packagedFiles.push(normalized);
      }
    }

    if (packagedFiles.length > 0) {
      drifted.push({
        dir: plugin.dir,
        pluginId: plugin.pluginId,
        version: plugin.version,
        tag,
        tagSha,
        hasShrinkwrap: Boolean(plugin.hasShrinkwrap),
        packagedFiles: [...new Set(packagedFiles)].sort(compareAscii),
      });
    }
  }

  return { headSha, drifted };
}

export function formatDriftedPluginsError(drifted) {
  const lines = [
    'Unpublished packaged changes detected on already-released plugin version(s):',
    '',
  ];
  for (const item of drifted) {
    const shrinkwrapHint = item.hasShrinkwrap
      ? ` (and root version in packages/${item.dir}/npm-shrinkwrap.json)`
      : '';
    lines.push(`- ${item.pluginId} (packages/${item.dir}@${item.version}, tag ${item.tag} -> ${item.tagSha.slice(0, 8)}):`);
    lines.push('  Changed packaged files since release tag:');
    for (const file of item.packagedFiles) {
      lines.push(`    - ${file}`);
    }
    lines.push(
      `  Bump the version in both packages/${item.dir}/package.json and packages/${item.dir}/plugin.yaml${shrinkwrapHint} so Release Catalog publishes these changes.`,
    );
  }
  return lines.join('\n');
}

/**
 * Deleting a plugin's package from this repository takes the plugin off the
 * market: its catalog entry goes with the next publish. Packages that are only
 * skipped still count as present. Release archives and npm versions stay up.
 */
export function dropDeletedPlugins(catalog, workspacePluginIds) {
  const present = new Set(workspacePluginIds);
  assert.ok(present.size > 0, 'no plugin packages found; refusing to empty the catalog');
  const dropped = catalog.plugins.filter((entry) => !present.has(entry.pluginId)).map((entry) => entry.pluginId);
  return {
    catalog: { ...catalog, plugins: catalog.plugins.filter((entry) => present.has(entry.pluginId)) },
    dropped,
  };
}

export function mergeReleasedArtifactsIntoCatalog(
  baselineCatalog,
  releasedItems,
  { repositorySlug = DEFAULT_REPOSITORY_SLUG } = {},
) {
  const next = structuredClone(baselineCatalog ?? { schemaVersion: '1', plugins: [] });
  const byId = new Map(next.plugins.map((entry) => [entry.pluginId, entry]));
  const repositoryUrl = `https://github.com/${repositorySlug}`;

  for (const item of releasedItems) {
    const { plugin, tarballUrl, integrity, shasum } = item;
    const versionEntry = {
      version: plugin.version,
      contractVersion: plugin.contractVersion,
      manifestPath: 'plugin.yaml',
      artifact: {
        kind: 'github-release',
        packageName: plugin.packageName,
        version: plugin.version,
        tarballUrl,
        integrity,
        shasum,
        provenance: {
          repository: repositoryUrl,
          sourceDirectory: plugin.sourceDirectory,
        },
      },
    };

    const existing = byId.get(plugin.pluginId);
    if (!existing) {
      const created = {
        pluginId: plugin.pluginId,
        name: plugin.name,
        description: plugin.description,
        icon: plugin.icon,
        publisher: {
          id: 'clowder-ai',
          name: 'Clowder AI',
        },
        ...(plugin.keywords ? { keywords: plugin.keywords } : {}),
        versions: [versionEntry],
      };
      next.plugins.push(created);
      byId.set(plugin.pluginId, created);
    } else {
      const priorMatch = existing.versions.find((v) => v.version === plugin.version);
      if (priorMatch) {
        assert.deepEqual(priorMatch, versionEntry, `${plugin.pluginId}@${plugin.version}: immutable release entry mismatch`);
      } else {
        assert.ok(
          compareSemVer(plugin.version, existing.versions[0].version) > 0,
          `${plugin.pluginId}@${plugin.version}: must be newer than ${existing.versions[0].version}`,
        );
        existing.versions.unshift(versionEntry);
      }
      existing.name = plugin.name;
      existing.description = plugin.description;
      existing.icon = plugin.icon;
      if (plugin.keywords && !existing.keywords) {
        existing.keywords = plugin.keywords;
      }
    }
  }

  next.plugins.sort((a, b) => compareAscii(a.pluginId, b.pluginId));

  // Verify every historical version in baselineCatalog is retained unmodified.
  for (const prevPlugin of baselineCatalog?.plugins ?? []) {
    const updatedPlugin = byId.get(prevPlugin.pluginId);
    assert.ok(updatedPlugin, `historical plugin missing from merged catalog: ${prevPlugin.pluginId}`);
    for (const prevVer of prevPlugin.versions) {
      const retained = updatedPlugin.versions.find((v) => v.version === prevVer.version);
      assert.deepEqual(
        retained,
        prevVer,
        `historical version altered in merged catalog: ${prevPlugin.pluginId}@${prevVer.version}`,
      );
    }
  }

  const validation = validateReleaseCatalog(next, {
    allowedRepositories: [repositorySlug],
  });
  assert.equal(validation.valid, true, `Merged catalog failed validation: ${JSON.stringify(validation.errors)}`);
  return next;
}

function packWorkspaceLibrary(repoRoot, directory, destination) {
  const output = run(
    'npm',
    ['pack', '--json', '--ignore-scripts', '--pack-destination', destination, join(repoRoot, 'packages', directory)],
    destination,
  );
  const [artifact] = JSON.parse(output);
  assert.equal(typeof artifact?.filename, 'string');
  return join(destination, artifact.filename);
}

export async function prepareLocalWorkspacePacks(repoRoot, destination) {
  await mkdir(destination, { recursive: true });
  const packs = new Map();
  for (const [pkgName, dir] of [
    ['@clowder-ai/plugin-contract', 'plugin-contract'],
    ['@clowder-ai/plugin-sdk', 'plugin-sdk'],
    ['@clowder-ai/plugin-memory-contract', 'plugin-memory-contract'],
  ]) {
    if (!existsSync(join(repoRoot, 'packages', dir, 'package.json'))) continue;
    run('pnpm', ['--filter', pkgName, 'build'], repoRoot);
    packs.set(pkgName, packWorkspaceLibrary(repoRoot, dir, destination));
  }
  return packs;
}

async function copyPublishPackageFiles(packageRoot, targetRoot, cache) {
  let members = cache.get(packageRoot);
  if (!members) {
    members = (
      await ownPublishMembers(packageRoot, {
        runNpm: (args, cwd) => run('npm', args, cwd),
      })
    ).filter((member) => isContained(packageRoot, resolve(packageRoot, member)));
    cache.set(packageRoot, members);
  }
  for (const member of members) {
    const from = join(packageRoot, member);
    if (!(await lstat(from)).isFile()) {
      throw new Error(`non-regular publish member: ${member}`);
    }
    const to = join(targetRoot, member);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
  }
}

export async function buildSelfContainedPluginArchive(
  plugin,
  {
    repoRoot = defaultRepoRoot,
    outputDirectory,
    localWorkspacePacks,
    skipBuild = false,
    platform = process.platform,
    arch = process.arch,
    maxArchiveBytes = DEFAULT_MAX_ARCHIVE_BYTES,
  },
) {
  await mkdir(outputDirectory, { recursive: true });
  if (!skipBuild && plugin.buildScript) {
    run('pnpm', ['--filter', plugin.packageName, 'run', plugin.buildScript], repoRoot);
  }

  const assetFilename = releaseAssetFilename(plugin.packageName, plugin.version, platform, arch);
  const destinationArchive = join(outputDirectory, assetFilename);
  const tempRoot = await mkdtemp(join(tmpdir(), 'clowder-release-catalog-'));

  try {
    const stageRoot = join(tempRoot, 'stage');
    const stagedPackage = join(stageRoot, 'package');
    await mkdir(stageRoot, { recursive: true });

    if (plugin.hasRuntimeDependencies && !plugin.hasBundledDependencies && !plugin.hasShrinkwrap) {
      await mkdir(stagedPackage, { recursive: true });
      const packageRoot = join(repoRoot, plugin.sourceDirectory);
      const memberCache = new Map();
      await copyPublishPackageFiles(packageRoot, stagedPackage, memberCache);
      await materializeLockedDependencies({
        repoRoot,
        packageRoot,
        destination: stagedPackage,
        copyPublishPackage: (src, dest) => copyPublishPackageFiles(src, dest, memberCache),
      });
      if (existsSync(join(stagedPackage, 'node_modules'))) {
        await projectRuntimeDependencies(stagedPackage);
      }
      await createDeterministicArchive(stageRoot, destinationArchive);
      assertPackageArchiveLayout(destinationArchive);
    } else {
      const canonicalDir = join(tempRoot, 'canonical');
      await mkdir(canonicalDir, { recursive: true });
      const packedStdout = run(
        process.execPath,
        [join(repoRoot, 'scripts/pack-publish-artifact.mjs'), plugin.sourceDirectory, canonicalDir],
        repoRoot,
      );
      const [packedMeta] = JSON.parse(packedStdout);
      const canonicalArchive = join(canonicalDir, packedMeta.filename);
      assertPackageArchiveLayout(canonicalArchive);
      run('tar', ['-xzf', canonicalArchive, '-C', stageRoot], tempRoot);

      if (plugin.hasBundledDependencies) {
        if (existsSync(join(stagedPackage, 'node_modules'))) {
          await projectRuntimeDependencies(stagedPackage);
        }
        await createDeterministicArchive(stageRoot, destinationArchive);
        assertPackageArchiveLayout(destinationArchive);
      } else if (plugin.hasRuntimeDependencies) {
        const shrinkwrap = JSON.parse(await readFile(join(stagedPackage, 'npm-shrinkwrap.json'), 'utf8'));
        const filteredPacks = new Map();
        for (const [pkgName, archivePath] of localWorkspacePacks ?? []) {
          if (shrinkwrap.packages?.[`node_modules/${pkgName}`]) {
            filteredPacks.set(pkgName, archivePath);
          }
        }
        await installProductionDependencies({
          packageRoot: stagedPackage,
          localPacks: filteredPacks,
        });
        await rm(join(stagedPackage, 'node_modules/.package-lock.json'), { force: true });
        if (existsSync(join(stagedPackage, 'node_modules'))) {
          await projectRuntimeDependencies(stagedPackage);
        }
        await createDeterministicArchive(stageRoot, destinationArchive);
        await verifySelfContainedArchive(destinationArchive);
      } else {
        await createDeterministicArchive(stageRoot, destinationArchive);
        assertPackageArchiveLayout(destinationArchive);
      }
    }

    const bytes = await readFile(destinationArchive);
    assert.ok(
      bytes.byteLength <= maxArchiveBytes,
      `${plugin.packageName}@${plugin.version}: archive size ${bytes.byteLength} exceeds Host limit (${maxArchiveBytes} bytes)`,
    );
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    const shasum = createHash('sha1').update(bytes).digest('hex');

    // Final sanity check on packed manifest & package.json identity.
    const packedPkg = JSON.parse(run('tar', ['-xOzf', destinationArchive, 'package/package.json'], tempRoot));
    const packedManifest = parseYaml(run('tar', ['-xOzf', destinationArchive, 'package/plugin.yaml'], tempRoot));
    assert.equal(packedPkg.name, plugin.packageName);
    assert.equal(packedPkg.version, plugin.version);
    assert.equal(packedManifest.pluginId, plugin.pluginId);
    assert.equal(packedManifest.version, plugin.version);

    return {
      archivePath: destinationArchive,
      assetFilename,
      size: bytes.byteLength,
      integrity,
      shasum,
    };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

function ensureGitHubReleaseAsset({
  plugin,
  packed,
  repositorySlug,
  targetSha,
  cwd,
  maxArchiveBytes = DEFAULT_MAX_ARCHIVE_BYTES,
}) {
  const tag = releaseTagForPlugin(plugin.dir, plugin.version);
  const expectedUrl = releaseDownloadUrl(repositorySlug, tag, packed.assetFilename);
  const viewResult = spawnSync(
    'gh',
    ['release', 'view', tag, '--repo', repositorySlug, '--json', 'assets'],
    { cwd, encoding: 'utf8' },
  );

  if (viewResult.status !== 0) {
    const createArgs = [
      'release',
      'create',
      tag,
      packed.archivePath,
      '--repo',
      repositorySlug,
      '--title',
      `${plugin.packageName}@${plugin.version}`,
      '--notes',
      `Self-contained plugin archive for ${plugin.pluginId}@${plugin.version}.`,
      '--latest=false',
    ];
    if (targetSha) createArgs.push('--target', targetSha);
    if (plugin.version.includes('-')) createArgs.push('--prerelease');
    run('gh', createArgs, cwd);
    return {
      tag,
      tarballUrl: expectedUrl,
      integrity: packed.integrity,
      shasum: packed.shasum,
      size: packed.size,
      reusedExistingAsset: false,
    };
  }

  const releaseData = JSON.parse(viewResult.stdout);
  const existingAsset = (releaseData.assets ?? []).find((asset) => asset.name === packed.assetFilename);
  if (!existingAsset) {
    run('gh', ['release', 'upload', tag, packed.archivePath, '--repo', repositorySlug], cwd);
    return {
      tag,
      tarballUrl: expectedUrl,
      integrity: packed.integrity,
      shasum: packed.shasum,
      size: packed.size,
      reusedExistingAsset: false,
    };
  }

  // Immutable release coordinates: if the asset was already uploaded on a prior run,
  // verify its identity and reuse its exact digest rather than clobbering bytes.
  const verifyDir = dirname(packed.archivePath);
  const downloadedDir = join(verifyDir, `.existing-${tag}`);
  run(
    'gh',
    ['release', 'download', tag, '--repo', repositorySlug, '--pattern', packed.assetFilename, '--dir', downloadedDir, '--clobber'],
    cwd,
  );
  try {
    const existingPath = join(downloadedDir, packed.assetFilename);
    assertPackageArchiveLayout(existingPath);
    const existingPkg = JSON.parse(run('tar', ['-xOzf', existingPath, 'package/package.json'], cwd));
    assert.equal(existingPkg.name, plugin.packageName);
    assert.equal(existingPkg.version, plugin.version);
    const existingBytes = readFileSync(existingPath);
    assert.ok(
      existingBytes.byteLength <= maxArchiveBytes,
      `${plugin.packageName}@${plugin.version}: existing release asset size ${existingBytes.byteLength} exceeds Host limit (${maxArchiveBytes} bytes)`,
    );
    return {
      tag,
      tarballUrl: expectedUrl,
      integrity: `sha512-${createHash('sha512').update(existingBytes).digest('base64')}`,
      shasum: createHash('sha1').update(existingBytes).digest('hex'),
      size: existingBytes.byteLength,
      reusedExistingAsset: true,
    };
  } finally {
    rmSync(downloadedDir, { recursive: true, force: true });
  }
}

export async function readBaselineCatalog(repoRoot, { catalogBranch, remoteName, baselinePath }) {
  if (baselinePath) {
    return {
      catalog: JSON.parse(await readFile(resolve(baselinePath), 'utf8')),
      parentCommitSha: null,
      source: baselinePath,
    };
  }
  const lsRemote = spawnSync(
    'git',
    ['ls-remote', '--exit-code', '--heads', remoteName, catalogBranch],
    {
      cwd: repoRoot,
      encoding: 'utf8',
    },
  );
  if (lsRemote.status === 2) {
    // Exit code 2 from `git ls-remote --exit-code --heads` means the remote
    // responded cleanly and no matching branch head exists yet (first bootstrap).
    return {
      catalog: JSON.parse(await readFile(join(repoRoot, 'catalog/catalog.json'), 'utf8')),
      parentCommitSha: null,
      source: 'local:catalog/catalog.json',
    };
  }
  if (lsRemote.status !== 0) {
    throw new Error(
      [
        `Failed to query ${remoteName}/${catalogBranch} (exit ${lsRemote.status ?? 'signal'})`,
        lsRemote.stdout,
        lsRemote.stderr,
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }

  run('git', ['fetch', '--quiet', remoteName, catalogBranch], repoRoot);
  const parentSha = run('git', ['rev-parse', 'FETCH_HEAD'], repoRoot).trim();
  const catalogJson = run('git', ['show', `${parentSha}:catalog/catalog.json`], repoRoot, {
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    catalog: JSON.parse(catalogJson),
    parentCommitSha: parentSha,
    source: `${remoteName}/${catalogBranch}`,
  };
}

export function commitAndPushCatalogBranch(
  repoRoot,
  catalogJsonText,
  {
    parentCommitSha = null,
    remoteName = 'origin',
    catalogBranch = DEFAULT_CATALOG_BRANCH,
    commitMessage,
    push = true,
  },
) {
  const blobSha = run('git', ['hash-object', '-w', '--stdin'], repoRoot, {
    input: catalogJsonText,
  }).trim();
  const catalogSubtreeSha = run('git', ['mktree'], repoRoot, {
    input: `100644 blob ${blobSha}\tcatalog.json\n`,
  }).trim();
  const rootTreeSha = run('git', ['mktree'], repoRoot, {
    input: `040000 tree ${catalogSubtreeSha}\tcatalog\n`,
  }).trim();

  const commitArgs = ['commit-tree', rootTreeSha];
  if (parentCommitSha) {
    commitArgs.push('-p', parentCommitSha);
  }
  commitArgs.push('-m', commitMessage);
  const commitSha = run('git', commitArgs, repoRoot, {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME ?? 'github-actions[bot]',
      GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL ?? '41898282+github-actions[bot]@users.noreply.github.com',
      GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? 'github-actions[bot]',
      GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL ?? '41898282+github-actions[bot]@users.noreply.github.com',
    },
  }).trim();

  if (push) {
    run('git', ['push', remoteName, `${commitSha}:refs/heads/${catalogBranch}`], repoRoot);
  }
  return commitSha;
}

export async function executeReleaseCatalog({
  repoRoot = defaultRepoRoot,
  repositorySlug = DEFAULT_REPOSITORY_SLUG,
  catalogBranch = DEFAULT_CATALOG_BRANCH,
  remoteName = 'origin',
  baselinePath,
  outputDir,
  outputCatalog,
  only,
  maxContractVersion = DEFAULT_MAX_HOST_CONTRACT_VERSION,
  publish = false,
  skipBuild = false,
  head = 'HEAD',
  buildArchiveFn = buildSelfContainedPluginArchive,
  ensureAssetFn = ensureGitHubReleaseAsset,
  validateManifestFn,
} = {}) {
  const { catalog: publishedCatalog, parentCommitSha, source: baselineSource } = await readBaselineCatalog(repoRoot, {
    catalogBranch,
    remoteName,
    baselinePath,
  });

  const { eligible, skipped } = await discoverEligiblePlugins(repoRoot, {
    maxContractVersion,
    validateManifestFn,
  });
  const { catalog: baselineCatalog, dropped } = dropDeletedPlugins(
    publishedCatalog,
    [...eligible, ...skipped].map((plugin) => plugin.pluginId),
  );
  const onlyFilter = only
    ? new Set(only.split(',').map((item) => item.trim()).filter(Boolean))
    : null;
  const filteredEligible = onlyFilter
    ? eligible.filter((plugin) => onlyFilter.has(plugin.dir) || onlyFilter.has(plugin.pluginId))
    : eligible;

  const { toPublish, unchanged } = selectPluginsToPublish(filteredEligible, baselineCatalog);
  const { headSha, drifted } = detectUnchangedPluginDrift({
    repoRoot,
    unchangedPlugins: unchanged,
    baselineCatalog,
    head,
  });

  if (toPublish.length === 0 && dropped.length === 0 && parentCommitSha !== null) {
    return {
      exitCode: drifted.length > 0 ? 1 : 0,
      drifted,
      summary: {
        status: 'up-to-date',
        baselineSource,
        eligibleCount: filteredEligible.length,
        unchangedCount: unchanged.length,
        skippedCount: skipped.length,
        driftedCount: drifted.length,
        drifted,
      },
    };
  }

  const tempWorkDir = outputDir
    ? resolve(outputDir)
    : await mkdtemp(join(tmpdir(), 'clowder-release-out-'));
  const ownsTempWorkDir = !outputDir;

  try {
    await mkdir(tempWorkDir, { recursive: true });
    const localPacksDir = join(tempWorkDir, '.workspace-packs');
    const needsWorkspacePacks = toPublish.some(
      (plugin) => plugin.hasRuntimeDependencies && !plugin.hasBundledDependencies && plugin.hasShrinkwrap,
    );
    const localWorkspacePacks = needsWorkspacePacks
      ? await prepareLocalWorkspacePacks(repoRoot, localPacksDir)
      : new Map();

    const releasedItems = [];

    for (const plugin of toPublish) {
      process.stderr.write(`[release-catalog] packing ${plugin.pluginId}@${plugin.version} (${plugin.sourceDirectory})...\n`);
      const packed = await buildArchiveFn(plugin, {
        repoRoot,
        outputDirectory: tempWorkDir,
        localWorkspacePacks,
        skipBuild,
      });

      if (publish) {
        const uploaded = await ensureAssetFn({
          plugin,
          packed,
          repositorySlug,
          targetSha: headSha,
          cwd: repoRoot,
        });
        releasedItems.push({
          plugin,
          tag: uploaded.tag,
          tarballUrl: uploaded.tarballUrl,
          integrity: uploaded.integrity,
          shasum: uploaded.shasum,
          size: uploaded.size,
          reusedExistingAsset: uploaded.reusedExistingAsset,
        });
      } else {
        const tag = releaseTagForPlugin(plugin.dir, plugin.version);
        releasedItems.push({
          plugin,
          tag,
          tarballUrl: releaseDownloadUrl(repositorySlug, tag, packed.assetFilename),
          integrity: packed.integrity,
          shasum: packed.shasum,
          size: packed.size,
          reusedExistingAsset: false,
        });
      }
    }

    const mergedCatalog = mergeReleasedArtifactsIntoCatalog(baselineCatalog, releasedItems, {
      repositorySlug,
    });
    const catalogJsonText = `${JSON.stringify(mergedCatalog, null, 2)}\n`;

    if (outputCatalog) {
      const outPath = resolve(outputCatalog);
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, catalogJsonText);
    }

    let catalogCommitSha = null;
    if (publish) {
      const summary = [
        ...(releasedItems.length > 0
          ? [`Releases: ${releasedItems.map((item) => `${item.plugin.pluginId}@${item.plugin.version}`).join(', ')}`]
          : []),
        ...(dropped.length > 0 ? [`Dropped, package deleted: ${dropped.join(', ')}`] : []),
      ];
      const commitMessage = [
        `chore(catalog): publish ${releasedItems.length} release(s), drop ${dropped.length} plugin(s) from ${headSha.slice(0, 12)}`,
        summary.length > 0 ? summary.join('\n') : 'Bootstrap catalog branch from baseline',
      ].join('\n\n');
      catalogCommitSha = commitAndPushCatalogBranch(repoRoot, catalogJsonText, {
        parentCommitSha,
        remoteName,
        catalogBranch,
        commitMessage,
        push: true,
      });
    }

    return {
      exitCode: drifted.length > 0 ? 1 : 0,
      drifted,
      summary: {
        status: publish ? 'published' : 'dry-run',
        baselineSource,
        catalogBranch,
        catalogCommitSha,
        publishedCount: releasedItems.length,
        unchangedCount: unchanged.length,
        skippedCount: skipped.length,
        dropped,
        driftedCount: drifted.length,
        drifted,
        releases: releasedItems.map((item) => ({
          pluginId: item.plugin.pluginId,
          version: item.plugin.version,
          tag: item.tag,
          size: item.size,
          integrity: item.integrity,
          tarballUrl: item.tarballUrl,
          reusedExistingAsset: item.reusedExistingAsset,
        })),
      },
    };
  } finally {
    if (ownsTempWorkDir) {
      await rm(tempWorkDir, { recursive: true, force: true });
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string', default: process.env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY_SLUG },
      'repo-root': { type: 'string' },
      'catalog-branch': { type: 'string', default: DEFAULT_CATALOG_BRANCH },
      remote: { type: 'string', default: 'origin' },
      baseline: { type: 'string' },
      'output-dir': { type: 'string' },
      'output-catalog': { type: 'string' },
      only: { type: 'string' },
      'max-contract-version': { type: 'string', default: DEFAULT_MAX_HOST_CONTRACT_VERSION },
      'dry-run': { type: 'boolean', default: false },
      publish: { type: 'boolean', default: false },
      'skip-build': { type: 'boolean', default: false },
    },
  });

  if (!values['dry-run'] && !values.publish) {
    throw new Error('Specify either --dry-run (local build & catalog preview) or --publish (upload GitHub Releases & push catalog branch)');
  }

  const result = await executeReleaseCatalog({
    repoRoot: values['repo-root'] ? resolve(values['repo-root']) : defaultRepoRoot,
    repositorySlug: values.repo,
    catalogBranch: values['catalog-branch'],
    remoteName: values.remote,
    baselinePath: values.baseline,
    outputDir: values['output-dir'],
    outputCatalog: values['output-catalog'],
    only: values.only,
    maxContractVersion: values['max-contract-version'],
    publish: values.publish,
    skipBuild: values['skip-build'],
  });

  process.stdout.write(`${JSON.stringify(result.summary, null, 2)}\n`);
  if (result.drifted.length > 0) {
    process.stderr.write(`${formatDriftedPluginsError(result.drifted)}\n`);
    process.exit(result.exitCode);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
