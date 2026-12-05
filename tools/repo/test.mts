#!/usr/bin/env node
/**
 * `pnpm lw-test [args]`: `lw test` for the framework repo itself. The framework is no project (no
 * `launchwright.config.ts`), so `framework-config.mts` holds its `testing` and `ci` config. A
 * package `test` script runs this file with `.`, so `pnpm --filter <package> test` gives the plan
 * of that package.
 */
import { testCommand } from '../../modules/testing/ts/src/commands/test.command.mts';
import { FRAMEWORK_HARNESS, FRAMEWORK_TEST_CONFIG, ROOT } from './framework-config.mts';

const code = await testCommand.run(process.argv.slice(2), {
  cwd: ROOT,
  here: process.cwd(),
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  // `lw test rules` names the lw test command of the harness section.
  config: { ...FRAMEWORK_TEST_CONFIG, harness: FRAMEWORK_HARNESS },
});
process.exitCode = code;
