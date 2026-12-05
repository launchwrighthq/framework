// A surface that ignores SIGTERM. With RENT=1 it marks itself as renting first ($LW_RENT_MARK).
// With CHILD=1 it also starts a child in its process group. It writes its pids to $LW_TEST_OUT/<surface>.json.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

if (process.env.RENT === '1') writeFileSync(process.env.LW_RENT_MARK, '');
let child = null;
if (process.env.CHILD === '1') {
  child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid;
}
process.on('SIGTERM', () => {
  if (process.env.EXIT_ON_TERM === '1') process.exit(0);
});
writeFileSync(join(process.env.LW_TEST_OUT, `${process.env.LW_SURFACE}.json`), JSON.stringify({ pid: process.pid, child }));
setInterval(() => {}, 1000);
