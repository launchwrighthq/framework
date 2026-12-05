import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLayoutCheck } from '../../src/index.mts';
import { FIXTURES } from './paths.mts';

export interface LayoutCase {
  name: string;
  files: Record<string, string>;
  exitCode: number;
  expected: string[];
}

/** The L1 to L7 cases of `fixtures/layout/cases.json`. */
export const { cases } = JSON.parse(readFileSync(join(FIXTURES, 'layout', 'cases.json'), 'utf8')) as {
  cases: LayoutCase[];
};

/** Writes each case into its own directory and returns the directories in case order. */
export function writeCases(): string[] {
  const root = mkdtempSync(join(tmpdir(), 'lw-env-layout-'));
  return cases.map((item, index) => {
    const directory = join(root, `case${index}`);
    mkdirSync(directory);
    for (const [name, text] of Object.entries(item.files)) writeFileSync(join(directory, name), text);
    return directory;
  });
}

/** Runs the TS layout check on `directories` and keeps its output lines. */
export async function runTs(directories: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runLayoutCheck(directories, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err };
}
