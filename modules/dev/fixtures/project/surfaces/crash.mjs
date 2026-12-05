// A surface that crashes at once. Each start appends a time to $LW_TEST_OUT/<surface>.starts.
// With CRASH_TIMES=<n>, the start after the n-th crash stays up until SIGTERM.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const starts = join(process.env.LW_TEST_OUT, `${process.env.LW_SURFACE}.starts`);
appendFileSync(starts, `${Date.now()}\n`);
const crashes = Number(process.env.CRASH_TIMES ?? Infinity);
if (readFileSync(starts, 'utf8').trim().split('\n').length <= crashes) process.exit(3);
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
