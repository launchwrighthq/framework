// A fleet process of the fixture module gpu: the broker (with PORT) or the control loop. It reports
// section gpu of its --config file to $LW_TEST_OUT/<surface>.json. The control writes its rent mark
// while a pool has min above 0, one line per host, as lw-fleet control does for a rented host.
// On SIGTERM it writes $LW_TEST_OUT/<surface>.ended, removes the mark and exits. With
// LW_TEST_HOLD_TERM=1 a renting control first runs on with its mark until $LW_TEST_OUT/release
// appears, as lw-fleet control does while it still holds a live rented host.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const surface = process.env.LW_SURFACE ?? 'unknown';
const out = process.env.LW_TEST_OUT;
const mark = process.env.LW_RENT_MARK;
const config = process.argv[process.argv.indexOf('--config') + 1];
const gpu = JSON.parse(readFileSync(config, 'utf8')).gpu;
const renting = surface === 'gpu.control' && Object.values(gpu.plan?.pools ?? {}).some((p) => p.min > 0);
if (renting) writeFileSync(mark, 'host-1 runpod\n');
const report = () => writeFileSync(join(out, `${surface}.json`), JSON.stringify({ pid: process.pid, config, gpu, renting }));

if (process.env.PORT) createServer((_req, res) => res.end(surface)).listen(Number(process.env.PORT), '127.0.0.1', report);
else {
  report();
  setInterval(() => {}, 1000);
}

const end = () => {
  writeFileSync(join(out, `${surface}.ended`), '');
  rmSync(mark, { force: true });
  process.exit(0);
};
let holding = false;
process.on('SIGTERM', () => {
  if (!renting || process.env.LW_TEST_HOLD_TERM !== '1') end();
  else if (!holding) {
    holding = true;
    setInterval(() => existsSync(join(out, 'release')) && end(), 20);
  }
});
