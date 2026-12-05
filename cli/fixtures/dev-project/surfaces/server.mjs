// A surface: listens on PORT, then writes what it got to $LW_TEST_OUT/<surface>.json.
// It writes whether each env key is present, never a secret value.
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const surface = process.env.LW_SURFACE ?? 'unknown';
const port = Number(process.env.PORT ?? 0);
const keys = ['DATABASE_URL', 'API_SECRET', 'WEB_TITLE', 'SHARED_FLAG', 'FOREIGN_EXPORT'];
const server = createServer((_req, res) => res.end(surface));

server.listen(port, '127.0.0.1', () => {
  const report = {
    pid: process.pid,
    port,
    has: Object.fromEntries(keys.map((k) => [k, process.env[k] !== undefined])),
    webTitle: process.env.WEB_TITLE ?? null,
    envFile: process.env.LW_ENV_FILE ?? null,
    env: process.env.LW_ENV ?? null,
    tunnelUrl: process.env.LW_TUNNEL_URL ?? null,
    rentMark: process.env.LW_RENT_MARK ?? null,
  };
  writeFileSync(join(process.env.LW_TEST_OUT, `${surface}.json`), JSON.stringify(report));
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
