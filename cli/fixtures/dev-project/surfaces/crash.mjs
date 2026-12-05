// A surface that crashes at once. Each start appends a time to $LW_TEST_OUT/<surface>.starts.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

appendFileSync(join(process.env.LW_TEST_OUT, `${process.env.LW_SURFACE}.starts`), `${Date.now()}\n`);
process.exit(3);
