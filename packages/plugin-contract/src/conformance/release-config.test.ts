import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

interface ContractPackage {
  private?: boolean;
  version?: string;
  exports?: Record<string, unknown>;
}

interface BehaviorSuite {
  _meta?: {
    contractVersion?: string;
  };
}

const contractPackage = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as ContractPackage;

const contractWorkflow = readFileSync(
  new URL('../../../../.github/workflows/contract-ci.yml', import.meta.url),
  'utf8',
);

const releaseCatalogWorkflow = readFileSync(
  new URL('../../../../.github/workflows/release-catalog.yml', import.meta.url),
  'utf8',
);

const localGate = readFileSync(new URL('../../../../scripts/ci-gate.mjs', import.meta.url), 'utf8');

function assertRequiredStatusRunsTheGate(workflow = contractWorkflow): void {
  const checksJob = workflow.match(/^  checks:\n(?:    .*\n|\n)*/m)?.[0];
  assert.ok(checksJob, 'checks job must be active');
  assert.match(checksJob, /^        run: pnpm gate:ci --lane \$\{\{ matrix\.lane \}\}$/m);
  assert.match(workflow, /^  validate:\n    name: Typecheck \+ Conformance\n    needs: \[checks, browser\]$/m);
}

const githubActionsDirUrl = new URL('../../../../.github/actions', import.meta.url);

const artifactToolchainVerifierUrl = new URL(
  '../../scripts/verify-artifact-toolchain.mjs',
  import.meta.url,
);

const codeowners = readFileSync(
  new URL('../../../../.github/CODEOWNERS', import.meta.url),
  'utf8',
);

const releaseDependencyInputs = [
  '.npmrc',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'scripts/pack-publish-artifact.mjs',
];

const familyOwnedInputs = [
  'plugins/foreground-cat/',
  'assets/foreground-cat/',
  'LICENSE-ASSETS',
];

const messagingBehaviorSuite = JSON.parse(
  readFileSync(
    new URL('../../fixtures/behavior/messaging/adversarial-invariants.json', import.meta.url),
    'utf8',
  ),
) as BehaviorSuite;

function assertValidationBaseline(workflow: string): void {
  const validateJob = workflow.match(/^  validate:\n[\s\S]*$/m)?.[0];
  assert.ok(validateJob, 'validate job must be active');
  assert.equal(
    workflow.match(/uses: actions\/setup-node@v6/g)?.length,
    3,
    'gate lanes, browser journeys, and validation must use setup-node v6',
  );
  assert.equal(
    workflow.match(/node-version: \$\{\{ env\.ARTIFACT_NODE_VERSION \}\}/g)?.length,
    3,
    'all Node jobs in Contract CI must consume the exact artifact-producing Node pin',
  );
  assert.match(workflow, /^  ARTIFACT_NODE_VERSION: '24\.18\.0'$/m);
  assert.match(workflow, /^  ARTIFACT_NPM_VERSION: '11\.16\.0'$/m);
  assert.match(workflow, /^  ARTIFACT_ZLIB_VERSION: '1\.3\.1-e00f703'$/m);
  assert.ok(
    localGate.indexOf('node packages/plugin-contract/scripts/verify-artifact-toolchain.mjs') >= 0,
    'the local gate must verify Node, npm, and zlib before producing package bytes',
  );
  assert.equal(existsSync(artifactToolchainVerifierUrl), true, 'artifact toolchain verifier must be committed');
  const verifier = readFileSync(artifactToolchainVerifierUrl, 'utf8');
  assert.match(verifier, /process\.version\.replace\(\/\^v\//);
  assert.match(verifier, /execFileSync\('npm', \['--version'\]/);
  assert.match(verifier, /zlib: process\.versions\.zlib/);
  assert.match(verifier, /actual\[name\] !== expected\[name\]/);
  assertRequiredStatusRunsTheGate(workflow);
  assert.doesNotMatch(
    workflow,
    /NPM_TOKEN|NODE_AUTH_TOKEN|\bnpm\s+publish\b/,
    'Contract CI must never receive an npm write token or publish to npm',
  );
}

function replaceWorkflowOnce(search: string, replacement: string): string {
  const mutated = contractWorkflow.replace(search, replacement);
  assert.notEqual(mutated, contractWorkflow, `mutation target missing: ${search}`);
  return mutated;
}

test('package releases preserve the broker protocol version', () => {
  assert.equal(contractPackage.version, '0.4.0-candidate.14');
  assert.equal(contractPackage.private, false);
  assert.equal(messagingBehaviorSuite._meta?.contractVersion, '0.1.0');
});

test('host and SDK consumers can import the conformance and behavior boundaries', () => {
  assert.deepEqual(contractPackage.exports?.['./conformance'], {
    types: './dist/conformance/index.d.ts',
    import: './dist/conformance/index.js',
  });
  assert.equal(
    contractPackage.exports?.['./fixtures/behavior/messaging/adversarial-invariants'],
    './fixtures/behavior/messaging/adversarial-invariants.json',
  );
});

test('Contract CI uses the pinned toolchain and retires npm publishing', () => {
  assertValidationBaseline(contractWorkflow);
  assert.equal(existsSync(githubActionsDirUrl), false, 'legacy npm publish action directory must remain retired');
});

test('Release Catalog workflow publishes GitHub Release archives and updates catalog branch on main pushes', () => {
  assert.match(releaseCatalogWorkflow, /^  push:\n    branches: \[main\]/m);
  assert.match(releaseCatalogWorkflow, /runs-on: macos-15/);
  assert.match(releaseCatalogWorkflow, /node scripts\/release-catalog\.mjs/);
  assert.doesNotMatch(
    releaseCatalogWorkflow,
    /NPM_TOKEN|NODE_AUTH_TOKEN|\b(?:npm|pnpm|yarn)\s+publish\b/,
    'Release Catalog must publish via GitHub Releases without npm registry publishing',
  );
});

test('artifact toolchain verifier accepts the exact runtime tuple', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(artifactToolchainVerifierUrl)], {
    env: {
      ...process.env,
      ARTIFACT_NODE_VERSION: process.version.replace(/^v/, ''),
      ARTIFACT_NPM_VERSION: execFileSync('npm', ['--version'], {
        encoding: 'utf8',
      }).trim(),
      ARTIFACT_ZLIB_VERSION: process.versions.zlib,
    },
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
});

test('artifact toolchain verifier rejects runtime drift', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(artifactToolchainVerifierUrl)], {
    env: {
      ...process.env,
      ARTIFACT_NODE_VERSION: process.version.replace(/^v/, ''),
      ARTIFACT_NPM_VERSION: execFileSync('npm', ['--version'], {
        encoding: 'utf8',
      }).trim(),
      ARTIFACT_ZLIB_VERSION: '0.0.0-drifted',
    },
    encoding: 'utf8',
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /artifact zlib version mismatch/);
});

test('release dependency inputs require contract owner review', () => {
  const ownerRules = new Set(
    codeowners
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  );

  for (const input of releaseDependencyInputs) {
    assert.ok(
      ownerRules.has(`/${input} @mindfn @zts212653`),
      `${input} must require both contract owners`,
    );
  }
});

test('release governance inputs require contract owner review', () => {
  assert.match(codeowners, /^\/\.github\/CODEOWNERS @mindfn @zts212653$/m);
  assert.match(codeowners, /^\.github\/workflows\/ @mindfn @zts212653$/m);
  assert.match(codeowners, /^\/scripts\/release-catalog\* @mindfn @zts212653$/m);
});

test('family assets require cross-party review without owning ordinary plugin paths', () => {
  const ownerRules = new Set(
    codeowners
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  );

  for (const input of familyOwnedInputs) {
    assert.ok(
      ownerRules.has(`/${input} @zts212653 @mindfn`),
      `${input} must keep family-first ownership with cross-party review`,
    );
  }

  assert.equal(
    [...ownerRules].some((line) => line.startsWith('* ')),
    false,
    'ordinary plugin paths must remain unowned so their authors can merge after CI',
  );
});

test('contract validation reports on every pull request', () => {
  assert.match(contractWorkflow, /^  pull_request: \{\}$/m);
});

test('SDK changes execute pull-request validation', () => {
  assert.match(contractWorkflow, /^  pull_request: \{\}$/m);
  assertRequiredStatusRunsTheGate();
  for (const command of [
    'pnpm --filter @clowder-ai/plugin-sdk typecheck',
    'pnpm --filter @clowder-ai/plugin-sdk test',
    'pnpm --filter @clowder-ai/plugin-sdk build',
  ]) {
    assert.ok(
      localGate.includes(`'${command}'`),
      `local gate must run ${command}`,
    );
  }
  assert.ok(
    localGate.indexOf('pnpm --filter @clowder-ai/plugin-contract build') <
      localGate.indexOf('pnpm --filter @clowder-ai/plugin-sdk typecheck'),
    'SDK checks must run after the contract build that provides their conformance import',
  );
});

test('connector changes execute the aggregate package gate', () => {
  const connectorDirectories = [
    'connector-dingtalk',
    'connector-feishu',
    'connector-telegram',
    'connector-wecom-agent',
    'connector-wecom-bot',
    'connector-weixin',
    'connector-xiaoyi',
  ];

  assert.match(contractWorkflow, /^      - 'packages\/\*\*'$/m);
  for (const directory of connectorDirectories) {
    assert.ok(
      localGate.includes(`'@clowder-ai/${directory}'`),
      `local gate must gate @clowder-ai/${directory}`,
    );
  }
  assert.match(localGate, /name: 'Connector package gates'/);
  for (const script of ['typecheck', 'test', 'build']) {
    assert.ok(
      localGate.includes(`pnpm --filter "$package" ${script}`),
      `connector package gates must run ${script}`,
    );
  }
});

test('loopback fixture changes execute pull-request validation', () => {
  assertRequiredStatusRunsTheGate();
  assert.match(
    localGate,
    /chain\('@clowder-ai\/loopback-fixture-plugin', \['typecheck', 'test', 'lint', 'build'\]\)/,
    'local gate must run the loopback fixture typecheck, tests, lint, and build',
  );
  assert.ok(
    localGate.indexOf('pnpm --filter @clowder-ai/plugin-sdk build') <
      localGate.indexOf("chain('@clowder-ai/loopback-fixture-plugin'"),
    'loopback validation must run after its SDK dependency is built',
  );
});

test('official Feishu intake changes execute pull-request validation', () => {
  assertRequiredStatusRunsTheGate();
  assert.match(
    localGate,
    /chain\('@clowder-ai\/feishu-meeting-intake', \['typecheck', 'test', 'lint', 'build'\]\)/,
    'local gate must run Feishu intake typecheck, tests, lint, and build',
  );
  assert.match(
    localGate,
    /node --test packages\/feishu-meeting-intake\/test\/installed-directory\.test\.mjs/,
    'local gate must exercise the exact packed meeting archive in an empty consumer',
  );
  assert.ok(
    localGate.indexOf('pnpm --filter @clowder-ai/plugin-sdk build') <
      localGate.indexOf("chain('@clowder-ai/feishu-meeting-intake'"),
    'Feishu intake validation must run after its SDK dependency is built',
  );
});

test('official video analysis changes execute pull-request validation', () => {
  assertRequiredStatusRunsTheGate();
  assert.match(
    localGate,
    /chain\('@clowder-ai\/video-analysis', \['typecheck', 'test', 'lint', 'build'\]\)/,
    'local gate must run video analysis typecheck, tests, lint, and build',
  );
  assert.ok(
    localGate.includes("'pnpm catalog:check'"),
    'local gate must run pnpm catalog:check',
  );
});

test('public consumer packages contain no workspace protocol and CI installs packed artifacts', () => {
  const npmrc = readFileSync(new URL('../../../../.npmrc', import.meta.url), 'utf8');
  const sdkPackage = JSON.parse(
    readFileSync(new URL('../../../../packages/plugin-sdk/package.json', import.meta.url), 'utf8'),
  ) as { dependencies: Record<string, string> };
  const feishuPackage = JSON.parse(
    readFileSync(
      new URL('../../../../packages/feishu-meeting-intake/package.json', import.meta.url),
      'utf8',
    ),
  ) as { dependencies: Record<string, string> };
  const videoPackage = JSON.parse(
    readFileSync(new URL('../../../../packages/video-analysis/package.json', import.meta.url), 'utf8'),
  ) as { dependencies: Record<string, string> };
  for (const dependencies of [sdkPackage.dependencies, feishuPackage.dependencies, videoPackage.dependencies]) {
    assert.equal(
      Object.values(dependencies).some((version) => version.startsWith('workspace:')),
      false,
    );
  }
  assert.match(npmrc, /^link-workspace-packages=true$/m);
  assert.match(localGate, /pnpm test:fresh-consumer/);
});

test('validation guards reject a dropped gate and a write token in any validation job', () => {
  for (const [target, replacement] of [
    ['\n  checks:\n', '\n  renamed:\n'],
    ['    needs: [checks, browser]\n', ''],
    ['    needs: [checks, browser]\n', '    needs: [browser]\n'],
    ['        run: pnpm gate:ci --lane ${{ matrix.lane }}\n', '        run: true\n'],
    ...['checks', 'browser', 'validate'].map((job) => [
      `\n  ${job}:\n`,
      `\n  ${job}:\n    env:\n      NODE_AUTH_TOKEN: \${{ secrets.NPM_TOKEN }}\n`,
    ]),
  ] as Array<[string, string]>) {
    assert.throws(
      () => assertValidationBaseline(replaceWorkflowOnce(target, replacement)),
      `must reject ${JSON.stringify(target)} -> ${JSON.stringify(replacement)}`,
    );
  }
});
