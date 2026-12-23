/**
 * The config sections of the framework repo. The framework is no project (no
 * `launchwright.config.ts`), so `tools/repo/test.mts` and `tools/repo/harness.mts` read them here.
 * `tools/repo/harness.mts` writes the `harness` section to `.agents/harness.toml`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The devbox client release that the root devDependency pins: the tag of
 * `github:launchwrighthq/devbox-client#v<version>` in package.json. A pin moves in that one line.
 */
function devboxPin(): string {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { devDependencies?: Record<string, string> };
  const tag = /^github:launchwrighthq\/devbox-client#v(\d+\.\d+\.\d+)$/.exec(pkg.devDependencies?.['@launchwrighthq/devbox-client'] ?? '')?.[1];
  if (tag === undefined) throw new Error('package.json pins @launchwrighthq/devbox-client at no github:launchwrighthq/devbox-client#v<x.y.z> tag.');
  return tag;
}

/** The sections that `lw test` reads. */
export const FRAMEWORK_TEST_CONFIG = {
  testing: {
    // The playground is a project of its own: the playground step of tools/repo/gate.sh runs its tests.
    exclude: ['playground'],
    // The binaries of the integration tests of cli/ and tools/, which have no module.toml.
    binaries: ['bash', 'docker', 'git', 'npm', 'pnpm', 'python3', 'tar', 'uv'],
    // `lw test` runs devbox verify, the steps of .devbox/steps, and a selection names some of them.
    // tools/repo/gate.sh passes --direct, so a step never starts a second gate.
    targets: {
      default: 'devbox-ssh',
      full: 'devbox-ssh',
      devbox: {
        version: devboxPin(),
        command: 'pnpm lw-test',
        // devbox caps the steps that run at once by tokens only, not by the workspace memory. More
        // tokens let more vitest steps run at once than the memory holds.
        wantTokens: 6,
        // The release install test serves these store tarballs. Written in a test hook on a cold
        // host, they passed the 120 s hook limit in a full gate.
        setup: 'node tools/release/warm-stores.mjs',
        setupOutputs: ['~/.cache/lw-release-install/store', '~/.cache/lw-release-install/runtime-store'],
        // memory is the peak of a step, and the peak of one worker of a test step. The workspace
        // slows every process above its soft limit, so a step that reserves less than it uses slows
        // the whole gate.
        steps: {
          'ts:*': { memory: '2G' },
          'typecheck:*': { memory: '1G' },
          'typecheck:partners': { memory: '2G' },
          'typecheck:playground-api': { memory: '3G' },
          'typecheck:playground-console': { memory: '2G' },
          'typecheck:playground-status': { memory: '2G' },
          'lint:*': { memory: '1G' },
          'consumer-types:*': { memory: '1G' },
          'consumer-types:partners': { memory: '2G' },
          // Their integration tests start no Redis, so they stay out of the chain of the Redis steps.
          'ts:cli': { services: [] },
          // Its tests run the built CLI. A step that devbox carries leaves no cli/dist in a new
          // workspace, so this step builds it when it is missing.
          'ts:tools': { services: [], after: ['cli'], prepare: '../tools/repo/cli-dist.sh' },
        },
        // The playground deploy tests read the tree of HEAD (git rev-parse HEAD:playground).
        gitObjects: 'head',
      },
      // A pod runs the workspace image of the devbox client release. The provisioning adds uv
      // 0.11.30 and the corepack shims when the image lacks them, so pnpm comes from
      // packageManager. uv sync installs Python 3.12 from .python-version.
      'devbox-runpod': {
        cpus: 16,
        maxHourly: 1,
        idleSeconds: 7200,
        provision:
          'command -v uv >/dev/null || curl -fsSL https://github.com/astral-sh/uv/releases/download/0.11.30/uv-x86_64-unknown-linux-gnu.tar.gz | tar -xz --strip-components=1 -C /usr/local/bin && corepack enable',
      },
    },
  },
  ci: { base: 'main' },
};

/**
 * The `harness` section. `pnpm lw-test` is `lw test` in this repo. The repo has no `lw` binary on
 * the path, so the env command is the agent-harness engine itself. lw-land runs `devbox verify`,
 * the steps of .devbox/steps, before it lands. devbox is on no PATH here, so the command names the
 * client that pnpm install puts in node_modules.
 */
export const FRAMEWORK_HARNESS = {
  baseBranch: 'main',
  gateCommand: 'node_modules/.bin/devbox verify',
  land: {
    // The probe gets the failed test files of a red gate as arguments, in a new worktree of the
    // merged base. That worktree has no node_modules and no gate record, so the files run in its
    // devbox workspace, with the red record of the branch worktree (LAND_ROOT).
    probeCommand:
      '"$LAND_CHECKOUT/node_modules/.bin/devbox" probe --record --from "$LAND_ROOT" --wait 600',
    // `devbox result --log` takes one step, so the loop prints the log end of each failed step.
    explainCommand:
      'for step in $(node_modules/.bin/devbox result --failed-steps); do echo "== devbox step $step"; node_modules/.bin/devbox result --log "$step" | tail -n 60; done',
    // This list replaces the default of the module, so it repeats the first two entries.
    gateFiles: ['.github/workflows/**', '.agents/harness.toml', '.devbox/**', 'tools/repo/**', 'tools/fixtures/**', 'tools/tests/guards/**'],
  },
  verifySkill: 'lw-verify',
  testCommand: 'pnpm lw-test',
  envCommand: 'python3 .claude/agent-harness/bin/ah env',
  // The sibling repositories that the workspace tools read, at any depth beside the folder of this
  // repo, and the private notes repository at `private/`, which a public clone does not have.
  workspace: { repos: ['../../*', 'private'] },
  // The specs and the implementation plans live in the private notes repository.
  // Its research notes cite specs of other repositories, so the pointer check leaves them out.
  // The notes repository reads each pathspec from its own top, so `research/` is its folder.
  specs: {
    dirs: ['private/specs', 'private/plans'],
    pointerFiles: ['*.md', ':(exclude)research/**'],
  },
};
