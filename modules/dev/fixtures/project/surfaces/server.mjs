// A surface: listens on PORT, then writes what it got to $LW_TEST_OUT/<surface>.json.
// It writes whether each env key is present, never a secret value.
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const surface = process.env.LW_SURFACE ?? 'unknown';
const port = Number(process.env.PORT ?? 0);
const keys = ['DATABASE_URL', 'API_SECRET', 'WEB_TITLE', 'SHARED_FLAG', 'FOREIGN_EXPORT'];
const server = createServer((_req, res) => res.end(surface));

/** The user and database of the service URL that lw dev gives, without the password. */
function postgresOf(url) {
  if (url === undefined) return null;
  const u = new URL(url);
  return { user: u.username, database: u.pathname.slice(1) };
}

server.listen(port, '127.0.0.1', () => {
  const report = {
    pid: process.pid,
    port,
    has: Object.fromEntries(keys.map((k) => [k, process.env[k] !== undefined])),
    webTitle: process.env.WEB_TITLE ?? null,
    envFile: process.env.LW_ENV_FILE ?? null,
    env: process.env.LW_ENV ?? null,
    appEnv: process.env.APP_ENV ?? null,
    tunnelUrl: process.env.LW_TUNNEL_URL ?? null,
    tunnelUrls: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('LW_TUNNEL_URL_'))),
    tunnelHosts: process.env.LW_TUNNEL_HOSTS ?? null,
    remoteDb: process.env.LW_REMOTE_DB ?? null,
    rentMark: process.env.LW_RENT_MARK ?? null,
    forwardTargets: process.env.LW_HTTP_FORWARD_TARGETS ?? null,
    replica: process.env.LW_REPLICA ?? null,
    pathHead: (process.env.PATH ?? '').split(':')[0],
    cwd: process.cwd(),
    postgres: postgresOf(process.env.LW_SERVICE_POSTGRES_URL),
  };
  writeFileSync(join(process.env.LW_TEST_OUT, `${surface}.json`), JSON.stringify(report));
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
