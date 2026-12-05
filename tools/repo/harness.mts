#!/usr/bin/env node
/**
 * `pnpm harness sync|check|selftest|lint <path ...>`: `lw harness` for the framework repo itself.
 * The framework is no project (no `launchwright.config.ts`), so `framework-config.mts` holds its
 * `harness` and `testing` config. Sync writes `.agents/harness.toml`, then installs the pinned
 * agent-harness package of `modules/harness` with the manifests of `modules/testing` and `tools/docs`. That writes `.claude/`, `.codex/`,
 * `.agents/skills/`, `.githooks/` and the marked block in `AGENTS.md`. Change the pin, a module or
 * the config, then sync.
 */
import { join } from 'node:path';
import { harnessCommand } from '../../modules/harness/ts/src/index.mts';
import { testingConfig } from '../../modules/testing/ts/src/config.mts';
import { FRAMEWORK_HARNESS, FRAMEWORK_TEST_CONFIG, ROOT } from './framework-config.mts';

const code = await harnessCommand.run(process.argv.slice(2), {
  cwd: ROOT,
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  config: FRAMEWORK_HARNESS,
  modules: [
    { name: 'testing', dir: join(ROOT, 'modules', 'testing') },
    { name: 'docs', dir: join(ROOT, 'tools', 'docs') },
  ],
  section: async (name) => (name === 'testing' ? testingConfig.parse(FRAMEWORK_TEST_CONFIG.testing) : undefined),
});
process.exitCode = code;
