// Opens a tunnel on the cloudflared stub, prints the pid of the tool, and exits without close().
// ts/tests/integration/services/process.test.mts runs it and checks that the tool's process group is gone.
import { join } from 'node:path';
import { CloudflaredTunnelDriver, hostFacts } from '../ts/src/index.mts';

const d = new CloudflaredTunnelDriver({ binary: join(import.meta.dirname, 'bin', 'cloudflared'), readiness: 'off', env: { STUB_PIDFILE: process.argv[2] ?? '' } }, { host: hostFacts() });
await d.open(41040);
const [info] = await d.status();
process.stdout.write(`${info?.pid}\n`);
process.exit(0);
