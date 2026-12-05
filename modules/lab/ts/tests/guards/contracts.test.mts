// The committed files of `contracts/lab/` equal the writer output, so a change of a zod schema
// fails here until `pnpm lab-contracts` writes the files again.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { labContracts } from '../../src/services/contracts.mts';

const DIR = join(import.meta.dirname, '../../../../../contracts/lab');

describe('contracts/lab', () => {
  it('holds exactly the files that the writer writes', () => {
    expect(readdirSync(DIR).sort()).toEqual(Object.keys(labContracts()).sort());
  });

  it.each(Object.entries(labContracts()))('keeps %s equal to the zod output; run pnpm lab-contracts', (name, text) => {
    expect(readFileSync(join(DIR, name), 'utf8')).toBe(text);
  });
});
