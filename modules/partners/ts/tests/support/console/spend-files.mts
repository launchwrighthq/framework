// The spend fixtures of `fixtures/spend/` as the files that the upload step of the DOM tests
// receives.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'spend');

/** A fixture as a browser file of its type. */
export function spendUpload(name: string, type = 'text/csv'): File {
  return new File([new Uint8Array(readFileSync(join(DIR, name)))], name, { type });
}
