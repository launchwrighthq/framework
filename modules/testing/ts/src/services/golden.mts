import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { currentTestFile } from './current-test.mts';
import { rawFs } from './raw-fs.mts';
import { ancestorWith, moduleRootOf } from './tiers.mts';

export interface GoldenOptions {
  /** The test file that compares. Its module root holds `fixtures/golden/`. */
  testFile: string;
  /** `LW_TEST_UPDATE_GOLDEN` and `CI` come from here. */
  env: Record<string, string | undefined>;
  /** The folder that the update command runs from. Default: the folder with `pnpm-workspace.yaml`. */
  repoRoot?: string;
}

function text(value: string | object): string {
  return typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
}

/** A line diff: `- ` for a golden line, `+ ` for a new line, two spaces for a common line. */
export function lineDiff(expected: string, actual: string): string {
  const a = expected.split('\n');
  const b = actual.split('\n');
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = lcs[i] as number[];
      row[j] = a[i] === b[j] ? (lcs[i + 1]?.[j + 1] ?? 0) + 1 : Math.max(lcs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (i < a.length && (j >= b.length || (lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0))) {
      out.push(`- ${a[i]}`);
      i++;
    } else {
      out.push(`+ ${b[j]}`);
      j++;
    }
  }
  return out.join('\n');
}

/** Compares `value` with `fixtures/golden/<name>`, or writes the file when `LW_TEST_UPDATE_GOLDEN=1`. */
export function checkGolden(name: string, value: string | object, opts: GoldenOptions): void {
  const file = join(moduleRootOf(opts.testFile), 'fixtures', 'golden', name);
  const actual = text(value);
  if (opts.env.LW_TEST_UPDATE_GOLDEN === '1') {
    if (opts.env.CI === 'true') {
      throw new LaunchwrightError('testing.golden', 'lw test refuses --update-golden when CI is true. Update the golden files on your machine and commit them.');
    }
    rawFs().mkdirSync(dirname(file), { recursive: true });
    rawFs().writeFileSync(file, actual);
    return;
  }
  const root = opts.repoRoot ?? ancestorWith(dirname(opts.testFile), 'pnpm-workspace.yaml') ?? moduleRootOf(opts.testFile);
  const command = `lw test ${relative(root, opts.testFile)} --update-golden`;
  if (!existsSync(file)) {
    throw new LaunchwrightError('testing.golden', `The golden file ${file} does not exist. Write it with: ${command}`);
  }
  const expected = readFileSync(file, 'utf8');
  if (expected !== actual) {
    throw new LaunchwrightError('testing.golden', `The value differs from ${file}:\n${lineDiff(expected, actual)}\nIf the change is right, run: ${command}`);
  }
}

/** Compares `value` with the golden file `fixtures/golden/<name>` of the running test's module. */
export function expectGolden(name: string, value: string | object): void {
  const testFile = currentTestFile();
  if (testFile === null) throw new LaunchwrightError('testing.golden', 'expectGolden runs only inside a test.');
  checkGolden(name, value, { testFile, env: process.env });
}
