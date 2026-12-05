import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from '@launchwrighthq/kernel';
import * as observe from '../../src/index.mts';

export interface ConfigCase {
  name: string;
  input: { kind: 'logs' | 'metrics'; driver: string; config: Record<string, unknown> };
  expect: { refusedKey: string | null };
}

/** The cases of `fixtures/contract/config.cases.json` that the test file of `kind` runs. The Python tests read the same file. */
export function configCases(kind: ConfigCase['input']['kind']): ConfigCase[] {
  const file = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'contract', 'config.cases.json');
  const cases = (JSON.parse(readFileSync(file, 'utf8')) as { cases: ConfigCase[] }).cases;
  return cases.filter((c) => c.input.kind === kind);
}

/** The key of the first field that the config of the exported driver class `driver` refuses, or null. */
export function refusedKey(driver: string, config: Record<string, unknown>): string | null {
  const Driver = (observe as unknown as Record<string, (new (cfg: Record<string, unknown>) => unknown) | undefined>)[driver];
  if (Driver === undefined) throw new Error(`observe exports no driver class ${driver}`);
  try {
    new Driver(config);
    return null;
  } catch (err) {
    if (err instanceof z.ZodError) return String(err.issues[0]?.path[0]);
    throw err;
  }
}
