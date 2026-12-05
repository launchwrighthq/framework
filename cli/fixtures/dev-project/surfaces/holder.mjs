// An earlier `lw dev` run for the --replace and lw stop tests: it writes a run record with the
// nonce in argv[5] to the pid file in argv[2], and on SIGTERM removes the file and exits. With
// STUBBORN=1 it ignores SIGTERM. The test adds the matching entry to the run registry.
import { unlinkSync, writeFileSync } from 'node:fs';

const [file, checkout, env, nonce] = process.argv.slice(2);
const record = { pid: process.pid, start: null, nonce, entry: process.argv[1], project: 'fixture', commonDir: checkout, checkout, env, startedAt: new Date().toISOString(), surfaces: [] };
writeFileSync(file, `${JSON.stringify(record)}\n`);
process.on('SIGTERM', () => {
  if (process.env.STUBBORN === '1') return;
  unlinkSync(file);
  process.exit(0);
});
process.stdout.write('ready\n');
setInterval(() => {}, 1000);
