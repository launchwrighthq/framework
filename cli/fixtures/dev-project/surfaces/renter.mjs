// A surface that rents machines: it writes its rent mark, reports, and hands its rentals over
// (removes the mark) when the file $LW_TEST_OUT/handover appears. On SIGTERM it exits.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mark = process.env.LW_RENT_MARK;
const out = process.env.LW_TEST_OUT;
writeFileSync(mark, 'renting\n');
writeFileSync(join(out, 'renter.json'), JSON.stringify({ pid: process.pid, polling: process.env.CHOKIDAR_USEPOLLING ?? null }));
const timer = setInterval(() => {
  if (existsSync(join(out, 'handover'))) {
    rmSync(mark, { force: true });
    clearInterval(timer);
    writeFileSync(join(out, 'handed-over'), '');
    setInterval(() => {}, 1000);
  }
}, 20);
process.on('SIGTERM', () => process.exit(0));
