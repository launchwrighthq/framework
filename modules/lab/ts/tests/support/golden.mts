// The golden cases of `modules/lab/fixtures/golden/<kind>/`. A file named `valid-*` must parse,
// and a file named `refused-*` must fail. The Python tests read the same files.
import { readdirSync, readFileSync } from 'node:fs';

export interface GoldenCase {
  name: string;
  valid: boolean;
  doc: unknown;
}

export function goldenCases(kind: 'meta' | 'answer' | 'run'): GoldenCase[] {
  const dir = new URL(`../../../fixtures/golden/${kind}/`, import.meta.url);
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => ({
      name: file.replace(/\.json$/, ''),
      valid: file.startsWith('valid-'),
      doc: JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as unknown,
    }));
}
