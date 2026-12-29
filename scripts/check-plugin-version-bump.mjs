import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse as parseYaml } from 'yaml';

import {
  compareSemVer,
  discoverEligiblePlugins,
  isExcludedPluginDirectory,
  isSupportedHostContractVersion,
  isValidSemVer,
} from './release-catalog.mjs';

const defaultRepoRoot = fileURLToPath(new URL('../', import.meta.url));
const EXCLUDED_DIR_NAMES = new Set(['test', 'tests', '__tests__']);
const EXCLUDED_FILE_PATTERN = /^.+\.(?:test|spec)\..+$/u;

function runGit(args, cwd, { allowFailure = false } = {}) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    if (allowFailure) return null;
    throw new Error([`git ${args.join(' ')}`, result.stdout, result.stderr].filter(Boolean).join('\n'));
  }
  return result.stdout;
}

function gitShowOptional(repoRoot, spec) {
  return runGit(['show', spec], repoRoot, { allowFailure: true });
}

function gitObjectExists(repoRoot, spec) {
  return runGit(['cat-file', '-e', spec], repoRoot, { allowFailure: true }) !== null;
}

async function loadManifestValidator(repoRoot) {
  const contractEntry = join(repoRoot, 'packages/plugin-contract/dist/index.js');
  if (!existsSync(contractEntry)) {
    const built = spawnSync('pnpm', ['--filter', '@clowder-ai/plugin-contract', 'build'], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (built.status !== 0) {
      throw new Error([built.stdout, built.stderr].filter(Boolean).join('\n'));
    }
  }
  const mod = await import(contractEntry);
  return mod.validateManifest;
}

/**
 * Returns true if a file under `packages/<pluginDir>/<relativePath>` should be
 * treated as affecting the published package archive.
 *
 * Only explicit non-packaged paths are excluded (`test/`, `tests/`, `__tests__/`,
 * `*.test.*`, `*.spec.*`, and `packages/mobile-gateway/ios/`). Anything uncertain
 * counts as packaged so a real release change cannot slip through silently.
 */
export function isPackagedPluginFile(pluginDir, relativePath) {
  const normalized = relativePath.replaceAll('\\', '/').replace(/^\.\//u, '');
  if (!normalized) return false;
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return false;

  const directories = segments.slice(0, -1);
  const fileName = segments.at(-1) ?? '';

  if (directories.some((segment) => EXCLUDED_DIR_NAMES.has(segment))) return false;
  if (EXCLUDED_FILE_PATTERN.test(fileName)) return false;
  if (pluginDir === 'mobile-gateway' && (directories[0] === 'ios' || normalized === 'ios')) return false;

  return true;
}

/**
 * Pure check over changed file paths against the set of publishable plugins.
 */
export function findUnbumpedChangedPlugins({ eligiblePlugins, changedFiles, readBaseVersion }) {
  const eligibleByDir = new Map(eligiblePlugins.map((plugin) => [plugin.dir, plugin]));
  const packagedByDir = new Map();

  for (const rawPath of changedFiles) {
    const filePath = rawPath.replaceAll('\\', '/');
    if (!filePath.startsWith('packages/')) continue;
    const rest = filePath.slice('packages/'.length);
    const slashIndex = rest.indexOf('/');
    if (slashIndex <= 0) continue;
    const dir = rest.slice(0, slashIndex);
    const relPath = rest.slice(slashIndex + 1);
    if (!eligibleByDir.has(dir)) continue;
    if (!isPackagedPluginFile(dir, relPath)) continue;

    let list = packagedByDir.get(dir);
    if (!list) {
      list = [];
      packagedByDir.set(dir, list);
    }
    list.push(filePath);
  }

  const violations = [];
  for (const [dir, packagedFiles] of [...packagedByDir.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const plugin = eligibleByDir.get(dir);
    const baseVersion = readBaseVersion(dir);
    if (baseVersion === null) continue;

    const headVersion = plugin.version;
    const isBumped =
      isValidSemVer(baseVersion) && isValidSemVer(headVersion)
        ? compareSemVer(headVersion, baseVersion) > 0
        : headVersion !== baseVersion;

    if (!isBumped) {
      violations.push({
        dir,
        pluginId: plugin.pluginId,
        baseVersion,
        headVersion,
        hasShrinkwrap: Boolean(plugin.hasShrinkwrap),
        packagedFiles: [...new Set(packagedFiles)].sort(),
      });
    }
  }

  return violations;
}

export function formatUnbumpedPluginsError(violations) {
  const lines = [
    'Publishable plugin(s) modified packaged files without bumping their version:',
    '',
  ];
  for (const violation of violations) {
    const reason =
      violation.headVersion === violation.baseVersion
        ? `version stayed at ${violation.headVersion}`
        : `version ${violation.headVersion} is not newer than base ${violation.baseVersion}`;
    const shrinkwrapHint = violation.hasShrinkwrap
      ? ` (and root version in packages/${violation.dir}/npm-shrinkwrap.json)`
      : '';
    lines.push(`- ${violation.pluginId} (packages/${violation.dir}): ${reason}`);
    lines.push('  Changed packaged files:');
    for (const file of violation.packagedFiles) {
      lines.push(`    - ${file}`);
    }
    lines.push(
      `  Bump the version in both packages/${violation.dir}/package.json and packages/${violation.dir}/plugin.yaml${shrinkwrapHint}.`,
    );
  }
  return lines.join('\n');
}

async function discoverEligiblePluginsAtCommit(repoRoot, commitSha, touchedDirs, { validateManifestFn } = {}) {
  const validateManifest = validateManifestFn ?? (await loadManifestValidator(repoRoot));
  const eligible = [];

  for (const dir of [...touchedDirs].sort()) {
    if (isExcludedPluginDirectory(dir)) continue;
    const manifestText = gitShowOptional(repoRoot, `${commitSha}:packages/${dir}/plugin.yaml`);
    if (manifestText === null) continue;
    const pkgText = gitShowOptional(repoRoot, `${commitSha}:packages/${dir}/package.json`);
    if (pkgText === null) continue;

    const rawManifest = parseYaml(manifestText);
    const pkg = JSON.parse(pkgText);
    const validation = validateManifest(rawManifest);
    assert.equal(
      validation.valid,
      true,
      `packages/${dir}/plugin.yaml at ${commitSha} failed contract validation: ${JSON.stringify(validation.errors)}`,
    );
    const manifest = validation.manifest;
    assert.equal(
      pkg.version,
      manifest.version,
      `packages/${dir} at ${commitSha}: package.json version (${pkg.version}) !== plugin.yaml version (${manifest.version})`,
    );
    if (!isSupportedHostContractVersion(manifest.contractVersion)) continue;

    eligible.push({
      dir,
      pluginId: manifest.pluginId,
      version: pkg.version,
      hasShrinkwrap: gitObjectExists(repoRoot, `${commitSha}:packages/${dir}/npm-shrinkwrap.json`),
    });
  }

  return eligible;
}

export async function checkPluginVersionBumps({
  repoRoot = defaultRepoRoot,
  base,
  head = 'HEAD',
  validateManifestFn,
} = {}) {
  assert.ok(typeof base === 'string' && base.trim().length > 0, 'base ref is required');
  const headSha = runGit(['rev-parse', '--verify', `${head}^{commit}`], repoRoot).trim();
  const baseSha = runGit(['rev-parse', '--verify', `${base}^{commit}`], repoRoot).trim();
  const mergeBase = runGit(['merge-base', baseSha, headSha], repoRoot).trim();

  if (mergeBase === headSha) {
    return { baseSha, headSha, mergeBase, changedFiles: [], violations: [] };
  }

  const diffOutput = runGit(['diff', '--no-renames', '--name-only', '-z', mergeBase, headSha], repoRoot);
  const changedFiles = diffOutput.split('\0').filter(Boolean);

  const touchedPackageDirs = new Set();
  for (const filePath of changedFiles) {
    if (!filePath.startsWith('packages/')) continue;
    const rest = filePath.slice('packages/'.length);
    const slashIndex = rest.indexOf('/');
    if (slashIndex > 0) touchedPackageDirs.add(rest.slice(0, slashIndex));
  }

  if (touchedPackageDirs.size === 0) {
    return { baseSha, headSha, mergeBase, changedFiles, violations: [] };
  }

  const currentHeadSha = runGit(['rev-parse', '--verify', 'HEAD^{commit}'], repoRoot, { allowFailure: true })?.trim();
  let eligiblePlugins;
  if (headSha === currentHeadSha) {
    const { eligible } = await discoverEligiblePlugins(repoRoot, { validateManifestFn });
    // Read committed head package.json version so diff and version always come from the exact same commit.
    eligiblePlugins = eligible.map((plugin) => {
      const committedPkgText = gitShowOptional(repoRoot, `${headSha}:packages/${plugin.dir}/package.json`);
      const committedVersion = committedPkgText ? JSON.parse(committedPkgText).version : plugin.version;
      return { ...plugin, version: committedVersion };
    });
  } else {
    eligiblePlugins = await discoverEligiblePluginsAtCommit(repoRoot, headSha, touchedPackageDirs, {
      validateManifestFn,
    });
  }

  const readBaseVersion = (dir) => {
    const baseManifestText = gitShowOptional(repoRoot, `${mergeBase}:packages/${dir}/plugin.yaml`);
    if (baseManifestText === null) return null;
    const baseManifest = parseYaml(baseManifestText);
    if (!isSupportedHostContractVersion(baseManifest?.contractVersion)) return null;
    const basePkgText = gitShowOptional(repoRoot, `${mergeBase}:packages/${dir}/package.json`);
    if (basePkgText === null) return null;
    const basePkg = JSON.parse(basePkgText);
    return typeof basePkg.version === 'string' ? basePkg.version : null;
  };

  const violations = findUnbumpedChangedPlugins({
    eligiblePlugins,
    changedFiles,
    readBaseVersion,
  });

  return { baseSha, headSha, mergeBase, changedFiles, violations };
}

function resolveDefaultBaseRef(repoRoot) {
  for (const candidate of ['origin/main', 'main']) {
    if (runGit(['rev-parse', '--verify', `${candidate}^{commit}`], repoRoot, { allowFailure: true })) {
      return candidate;
    }
  }
  return null;
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      head: { type: 'string', default: 'HEAD' },
      'repo-root': { type: 'string' },
    },
  });

  const repoRoot = values['repo-root'] ?? defaultRepoRoot;
  const envBase = process.env.PLUGIN_VERSION_BUMP_BASE_SHA?.trim() || undefined;
  let base = values.base?.trim() || envBase;

  if (!base && process.env.GITHUB_ACTIONS === 'true') {
    const eventName = process.env.GITHUB_EVENT_NAME ?? 'unknown';
    if (eventName === 'pull_request') {
      process.stderr.write(
        '[plugin-version-bump] FAILED: pull_request run requires PLUGIN_VERSION_BUMP_BASE_SHA or --base\n',
      );
      process.exit(1);
    }
    process.stdout.write(`[plugin-version-bump] skipped on non-pull_request event (${eventName})\n`);
    return;
  }

  if (!base) {
    base = resolveDefaultBaseRef(repoRoot);
    if (!base) {
      process.stderr.write(
        '[plugin-version-bump] FAILED: unable to resolve origin/main or main; pass --base <ref>\n',
      );
      process.exit(1);
    }
  }

  const result = await checkPluginVersionBumps({
    repoRoot,
    base,
    head: values.head,
  });

  if (result.violations.length > 0) {
    process.stderr.write(`${formatUnbumpedPluginsError(result.violations)}\n`);
    process.exit(1);
  }

  process.stdout.write(
    `[plugin-version-bump] OK (${result.mergeBase.slice(0, 8)}..${result.headSha.slice(0, 8)}, ${result.changedFiles.length} changed file(s), 0 unbumped eligible plugins)\n`,
  );
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
