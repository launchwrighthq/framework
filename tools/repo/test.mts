#!/usr/bin/env node
/**
 * `pnpm lw-test [args]`: `lw test` for the framework repo itself. The framework is no project (no
 * `launchwright.config.ts`), so `framework-config.mts` holds its `testing` and `ci` config. A
 * package `test` script runs this file with `.`, so `pnpm --filter <package> test` gives the plan
 * of that package.
 */
import { testCommand } from '../../modules/testing/ts/src/commands/test.command.mts';
import { FRAMEWORK_HARNESS, FRAMEWORK_TEST_CONFIG, ROOT } from './framework-config.mts';
import { packageChecks } from './package-checks.mts';

const args = process.argv.slice(2);
// The steps of .devbox/steps come from ci.gate. Only `targets` reads them.
const ci = args[0] === 'targets' ? { ...FRAMEWORK_TEST_CONFIG.ci, gate: packageChecks(ROOT) } : FRAMEWORK_TEST_CONFIG.ci;

const code = await testCommand.run(args, {
  cwd: ROOT,
  here: process.cwd(),
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  // `lw test rules` names the lw test command of the harness section.
  config: { ...FRAMEWORK_TEST_CONFIG, ci, harness: FRAMEWORK_HARNESS },
});
process.exitCode = code;
