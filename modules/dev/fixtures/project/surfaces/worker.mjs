// A queue worker for the replica, reload and log tests. Each start appends "<pid> <code>" to
// $LW_TEST_OUT/<surface>-<replica>.starts, where <code> is the text of worker-code.txt beside this
// file. It prints one line per start. On SIGTERM it exits, or with --ignore-term it keeps running.
// The handler comes before the start record, so a test that sees the record can send SIGTERM.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

process.on('SIGTERM', () => {
  if (process.argv.includes('--ignore-term')) return;
  process.exit(0);
});
const surface = process.env.LW_SURFACE ?? 'unknown';
const replica = process.env.LW_REPLICA ?? 'none';
const code = readFileSync(join(import.meta.dirname, 'worker-code.txt'), 'utf8').trim();
appendFileSync(join(process.env.LW_TEST_OUT, `${surface}-${replica}.starts`), `${process.pid} ${code}\n`);
process.stdout.write(`worker ${replica} started with code ${code}\n`);
setInterval(() => {}, 1000);
