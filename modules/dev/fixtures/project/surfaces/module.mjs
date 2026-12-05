// A module process: listens on PORT, then writes what it got to $LW_TEST_OUT/<surface>.json.
// It reports the config file of --config (its path, mode and top-level keys) and whether each env
// key is present, never a secret value.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const surface = process.env.LW_SURFACE ?? 'unknown';
const port = Number(process.env.PORT ?? 0);
const config = process.argv[process.argv.indexOf('--config') + 1];
const keys = ['ECHO_TOKEN', 'BASE_URL', 'API_SECRET', 'MAIL_URL'];
const server = createServer((_req, res) => res.end(surface));

server.listen(port, '127.0.0.1', () => {
  const data = JSON.parse(readFileSync(config, 'utf8'));
  const report = {
    pid: process.pid,
    port,
    has: Object.fromEntries(keys.map((k) => [k, process.env[k] !== undefined])),
    mailUrl: process.env.MAIL_URL ?? null,
    config,
    configMode: statSync(config).mode & 0o777,
    configSections: Object.keys(data),
    dbUrlSet: typeof data.db?.url === 'string',
  };
  writeFileSync(join(process.env.LW_TEST_OUT, `${surface}.json`), JSON.stringify(report));
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
