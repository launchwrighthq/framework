// The testing rule file: `assets/rules/testing.md` with the values of config
// section `testing`. `lw harness sync` writes the same text to `.claude/rules/lw/testing.md`.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { TestingConfig } from '../config.mts';

/** The folder that holds `harness.toml` and `assets/`: the package folder when published, else the module folder of the repo. */
export function testingModuleDir(from: string = import.meta.url): string {
  const published = fileURLToPath(new URL('../../', from));
  return existsSync(join(published, 'harness.toml')) ? published : fileURLToPath(new URL('../../../', from));
}

/** The source of the rule, with its `{{lw:testing.<key>}}` placeholders. */
export const RULE_SOURCE = join(testingModuleDir(), 'assets', 'rules', 'testing.md');

/** The default of `testCommand` in config section `harness`. */
const TEST_COMMAND = 'lw test';

/**
 * The rule text with each `{{lw:testing.<key>}}` replaced by the value of `cfg`, and
 * `{{lw:harness.testCommand}}` by `testCommand` (the harness default is `lw test`).
 */
export function renderRule(cfg: TestingConfig, testCommand: string = TEST_COMMAND, source: string = RULE_SOURCE): string {
  const sections: Record<string, unknown> = { testing: cfg, harness: { testCommand } };
  return readFileSync(source, 'utf8').replace(/\{\{lw:([\w.-]+)\}\}/g, (whole, key: string) => {
    const [section, ...path] = key.split('.');
    let at: unknown = section === 'testing' || section === 'harness' ? sections[section] : undefined;
    for (const part of path) at = typeof at === 'object' && at !== null && Object.hasOwn(at, part) ? (at as Record<string, unknown>)[part] : undefined;
    if (path.length === 0 || (typeof at !== 'string' && typeof at !== 'number' && typeof at !== 'boolean')) {
      throw new LaunchwrightError('testing.rules', `${source} uses ${whole}, which is no text value of config section testing or harness.testCommand.`, { context: { key } });
    }
    return String(at);
  });
}
