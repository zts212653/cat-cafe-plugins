import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

import { buildGateSteps, LANES, laneSteps, loadArtifactToolchainEnv } from './ci-gate.mjs';

const workflowText = readFileSync(
  new URL('../.github/workflows/contract-ci.yml', import.meta.url),
  'utf8',
);
const workspacePackage = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

const jobs = parse(workflowText).jobs;

test('the lanes of Contract CI run every gate step exactly once', () => {
  assert.deepEqual(jobs.checks.strategy.matrix.lane, Object.keys(LANES));
  assert.equal(jobs.checks.steps.at(-1).run, 'pnpm gate:ci --lane ${{ matrix.lane }}');
  assert.equal(jobs.checks.strategy['fail-fast'], false);

  const setup = ['Verify artifact toolchain', 'Install dependencies', 'Build', 'SDK build'];
  const ran = Object.keys(LANES).flatMap((lane) => {
    const names = laneSteps(lane).map((step) => step.name);
    assert.deepEqual(names.slice(0, 4), setup, `${lane} starts from a clean checkout`);
    return names.slice(4).filter((name) => name !== 'Build what this lane reads');
  });
  assert.deepEqual(ran.sort(), buildGateSteps().map((step) => step.name).filter((name) => !setup.includes(name)).sort());
  assert.throws(() => laneSteps('no-such-lane'), /unknown lane "no-such-lane"; lanes: contract/);
});

test('the required status is red unless every other validation job succeeded', () => {
  const { validate } = jobs;
  assert.equal(validate.name, 'Typecheck + Conformance', 'the name the ruleset of main requires');
  const validation = Object.keys(jobs).filter((id) => id !== 'validate');
  assert.deepEqual(validate.needs, validation);
  // A job whose `needs` failed is skipped, and GitHub counts a skipped required check as passed.
  assert.equal(validate.if, 'always()');

  const [first] = validate.steps;
  assert.equal(first.env.RESULTS, "${{ join(needs.*.result, ' ') }}");
  const exit = (results) =>
    spawnSync('bash', ['-e', '-c', first.run], { env: { PATH: process.env.PATH, RESULTS: results.join(' ') } }).status;
  assert.equal(exit(validation.map(() => 'success')), 0);
  for (const result of ['failure', 'cancelled', 'skipped', '']) {
    for (const red of validation.keys()) {
      assert.notEqual(exit(validation.map((_, i) => (i === red ? result : 'success'))), 0, `${validation[red]}: ${result}`);
    }
  }
});

test('artifact toolchain env is read from the workflow, not duplicated', () => {
  const env = loadArtifactToolchainEnv(workflowText);
  assert.deepEqual(env, {
    ARTIFACT_NODE_VERSION: '24.18.0',
    ARTIFACT_NPM_VERSION: '11.16.0',
    ARTIFACT_ZLIB_VERSION: '1.3.1-e00f703',
  });
  assert.match(workflowText, /node-version: \$\{\{ env\.ARTIFACT_NODE_VERSION \}\}/);
});

test('toolchain env parser rejects a workflow without pinned versions', () => {
  assert.throws(
    () => loadArtifactToolchainEnv('name: Contract CI\n'),
    /ARTIFACT_NODE_VERSION missing/,
  );
});

test('gate starts with the artifact toolchain check and ends at pack:gate', () => {
  const steps = buildGateSteps();
  assert.equal(steps[0].name, 'Verify artifact toolchain');
  assert.equal(steps[0].env, 'artifact-toolchain');
  assert.equal(steps[1].name, 'Install dependencies');
  assert.equal(steps[1].command, 'pnpm install --frozen-lockfile');
  assert.equal(steps.at(-1).command, 'pnpm pack:gate');
});

test('machine catalog validation runs after SDK build and before final packing', () => {
  const steps = buildGateSteps();
  const catalog = steps.findIndex(entry => entry.name === 'Machine catalog');
  assert.ok(catalog > steps.findIndex(entry => entry.name === 'SDK build'));
  assert.equal(steps[catalog].command, 'pnpm catalog:check');
  assert.equal(steps[catalog + 1].command, 'pnpm pack:gate');
});

test('catalog check builds workspace packages and special release targets before packing', () => {
  const command = workspacePackage.scripts['catalog:check'];
  assert.ok(
    command.includes("pnpm --filter './packages/*' build"),
    'standalone catalog check must build all workspace packages before packing',
  );
  assert.ok(
    command.includes('pnpm --filter @clowder-ai/genoffice-docx build:renderer'),
    'catalog check must build the frozen GenOffice renderer',
  );
  assert.ok(
    command.includes('pnpm --filter @clowder-ai/memory-plugin run build:release'),
    'catalog check must build the release memory bundle',
  );
});

test('every package gate runs typecheck, test, lint, and build like the workflow', () => {
  const steps = buildGateSteps();
  for (const name of [
    'Dot plugin gates',
    'Feishu intake gates',
    'Video analysis gates',
    'Video generation gates',
    'Weixin MP gates',
    'WeChat visible reader gates',
    'GitHub operations gates',
  ]) {
    const step = steps.find((entry) => entry.name === name);
    assert.ok(step, `${name} must run in the shared local/CI gate`);
    for (const script of ['typecheck', 'test', 'lint', 'build']) {
      assert.ok(step.command.includes(` ${script}`), `${name} missing ${script}`);
    }
  }
  const github = steps.find(entry => entry.name === 'GitHub operations gates');
  assert.ok(github.command.indexOf(' build') < github.command.indexOf(' test'), 'GitHub tests load the declared built entrypoint');
  const genoffice = steps.find((entry) => entry.name === 'GenOffice typecheck and tests');
  assert.ok(genoffice.command.includes('typecheck'));
  assert.ok(genoffice.command.includes('test'));
  assert.ok(!genoffice.command.includes('lint'), 'workflow runs no GenOffice lint');
});

test('local gate runs every Chrome package check from its dedicated CI workflow', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/personal-chrome-companion-ci.yml', import.meta.url),
    'utf8',
  );
  const commands = [...workflow.matchAll(
    /^        run: (pnpm --filter @clowder-ai\/personal-chrome-companion \w+)$/gm,
  )].map(match => match[1]);
  assert.equal(commands.length, 4, 'dedicated CI must retain all four package checks');
  const steps = buildGateSteps();
  const index = steps.findIndex(step => step.name === 'Personal Chrome companion gates');
  assert.ok(index > steps.findIndex(step => step.name === 'SDK build'),
    'Chrome tests require built SDK and Contract dependencies');
  assert.equal(steps[index]?.command, commands.join(' && '));
});

test('both validation workflows have no package command missing from the local gate', () => {
  const gate = buildGateSteps().map(step => step.command).join(' && ');
  const externalSteps = new Set([
    'Assert tested HEAD is the PR\'s live head',
    // Needs the PR's exact base object, like the live-HEAD check above. The
    // production command has its own Git-backed lifecycle regression journey.
    'Fetch PR base commit',
    'Validate release destinations before merge',
    'Companion browser layout contract',
    'Xiangqi browser journey',
    'Require every check',
    'Capture exact-head pack evidence',
    'Capture exact-head SDK pack evidence',
    'Verify immutable published package identity',
  ]);
  for (const filename of ['contract-ci.yml', 'personal-chrome-companion-ci.yml']) {
    const workflow = parse(readFileSync(new URL(`../.github/workflows/${filename}`, import.meta.url), 'utf8'));
    const steps = ['checks', 'browser', 'validate'].flatMap((id) => workflow.jobs[id]?.steps ?? []);
    for (const step of steps) {
      if (!step.run || step.run.startsWith('pnpm gate:ci') || externalSteps.has(step.name)) continue;
      for (const command of step.run.trim().split(/\s*&&\s*/u)) {
        assert.ok(gate.includes(command), `${filename}: ${step.name}: missing ${command}`);
      }
    }
  }
});

test('Memory plugin builds and tests its package before inventory checks its entrypoint', () => {
  const steps = buildGateSteps();
  const memory = steps.findIndex(step => step.name === 'Memory plugin gates');
  assert.ok(memory > steps.findIndex(step => step.name === 'SDK build'));
  assert.ok(memory < steps.findIndex(step => step.name === 'Package inventory'));
  assert.equal(steps[memory].command, 'pnpm --filter @clowder-ai/memory-plugin test && pnpm --filter @clowder-ai/memory-plugin typecheck');
});

test('Collective runs its full package tests and installed artifact checks after its build', () => {
  const command = buildGateSteps().find(step => step.name === 'Collective connector gates').command;
  assert.deepEqual(command.split(' && '), [
    'pnpm --filter @clowder-ai/collective-connector build',
    'pnpm --filter @clowder-ai/collective-connector typecheck',
    'pnpm --filter @clowder-ai/collective-connector test',
    'pnpm --filter @clowder-ai/collective-connector test:source',
    'pnpm --filter @clowder-ai/collective-connector test:installed',
  ]);
});

test('inventory finds every package built, in the full gate and in its own lane', () => {
  const steps = buildGateSteps();
  const inventory = steps.findIndex(step => step.name === 'Package inventory');
  assert.equal(steps[inventory].command, "pnpm --filter './packages/agent-*' build && pnpm test:package-inventory");
  assert.ok(inventory > steps.findIndex(step => step.name === 'Collective connector gates'));
  const lane = laneSteps('inventory');
  assert.ok(lane[4].command.startsWith("pnpm --filter './packages/*' build && "));
  assert.equal(lane.at(-1).name, 'Package inventory');
});

test('contract lane enforces plugin version bumps with PR base commit available', () => {
  const step = laneSteps('contract').find((entry) => entry.name === 'Plugin version bumps');
  assert.equal(step?.command, 'node scripts/check-plugin-version-bump.mjs');

  const checkoutStep = jobs.checks.steps.find((entry) => entry.uses === 'actions/checkout@v4');
  assert.equal(
    checkoutStep?.with?.['fetch-depth'],
    "${{ (matrix.lane != 'contract' || github.event_name != 'pull_request') && 1 || 0 }}",
  );

  const fetchStep = jobs.checks.steps.find((entry) => entry.name === 'Fetch PR base commit');
  assert.ok(fetchStep, 'checks job must fetch the PR base commit for merge-base diffing');
  assert.equal(fetchStep.if, "github.event_name == 'pull_request' && matrix.lane == 'contract'");

  const gateStep = jobs.checks.steps.at(-1);
  assert.equal(gateStep?.env?.PLUGIN_VERSION_BUMP_BASE_SHA, '${{ github.event.pull_request.base.sha }}');
});
