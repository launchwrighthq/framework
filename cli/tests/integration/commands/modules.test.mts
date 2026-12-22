import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { type AddressInfo, createServer as createTcpServer, type Server as TcpServer } from 'node:net';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { SOURCE_LW } from '../../support/source-lw.mts';
import { capture, fixtureCopy, modproject } from '../../support/cli.mts';

const argv = process.argv;

afterEach(() => {
  vi.restoreAllMocks();
  process.argv = argv;
});

describe('module commands through lw', () => {
  it('boots the app for lw verify, passes the module flags through and ends with lw test', async () => {
    const root = await modproject();
    const io = capture();
    process.argv = [process.execPath, join(root, 'fake-lw.mjs')];
    expect(await main(['verify', '--all'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toMatch(/ok +say/);
    expect(io.out.join('')).toMatch(/ok +lw check/);
    expect(io.out.join('')).toMatch(/ok +lw test/);
  });

  it('evaluates the gate of lw verify with the shell only, never with the env file', async () => {
    const root = await modproject();
    const file = join(root, 'launchwright.config.ts');
    await writeFile(file, (await readFile(file, 'utf8')).replace("name: 'say'", "name: process.env.LW_TEST_STEP ?? 'say'").replace('  dev: {', "  dev: {\n    envFiles: { local: 'app.env' },"));
    await writeFile(join(root, 'app.env'), '# App\nLW_TEST_STEP=from-file\n');
    const io = capture();
    process.argv = [process.execPath, join(root, 'fake-lw.mjs')];
    expect(await main(['verify', '--no-test'], { cwd: root }), io.err.join('')).toBe(0);
    expect(io.out.join('')).toMatch(/ok +say/);
  });

  it('keeps the shell-only config in an lw step of the gate, which is a process of its own', async () => {
    const root = await modproject();
    const file = join(root, 'launchwright.config.ts');
    const gate = `gate: [{ name: 'mark', cmd: process.env.LW_TEST_STEP ?? 'echo shell' }, { name: 'child', cmd: ${JSON.stringify(`${SOURCE_LW} mark > mark.txt`)} }]`;
    await writeFile(file, (await readFile(file, 'utf8')).replace(/gate: \[.*\]/, gate).replace('  dev: {', "  dev: {\n    envFiles: { local: 'app.env' },"));
    await writeFile(join(root, 'app.env'), '# App\nLW_TEST_STEP=echo file\n');
    await writeFile(
      join(root, 'apps/api/src/commands/mark.command.mts'),
      "export default { name: 'mark', summary: 'Print the first gate command', async run(_args: string[], opts: { out(line: string): void; config: { ci: { gate: Array<{ cmd: string }> } } }): Promise<number> { opts.out(opts.config.ci.gate[0]?.cmd ?? ''); return 0; } };\n",
    );
    const io = capture();
    process.argv = [process.execPath, join(root, 'fake-lw.mjs')];
    expect(await main(['verify', '--no-test'], { cwd: root }), io.text()).toBe(0);
    expect(await readFile(join(root, 'mark.txt'), 'utf8')).toBe('echo shell\n');
    expect(await main(['--env', 'local', 'mark'], { cwd: root })).toBe(0);
    expect(io.out.at(-1)).toBe('echo file\n');
  });

  it('gets the EdgeManager of the booted app for lw edge', async () => {
    const root = await fixtureCopy(
      'lw-edge-fixture',
      ['edge', 'http', 'i18n', 'storage'],
      "import { defineConfig } from '@launchwrighthq/kernel';\nexport default defineConfig({ name: 'edgeproject', modules: { i18n: { locales: ['en'] }, edge: { capabilities: { purge: 'fake' } } } });\n",
    );
    const io = capture();
    expect(await main(['edge', 'purge', '--all'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('purged everything on fake');
  });

  it('gives lw harness its section and the manifests of the installed modules, ops skills too', async () => {
    const root = await modproject();
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    pkg.dependencies['@launchwrighthq/harness'] = '0.1.0';
    pkg.dependencies['@launchwrighthq/ops'] = '0.1.0';
    await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg)}\n`);
    await writeFile(join(root, 'AGENTS.md'), '# fixture\n');
    await writeFile(join(root, 'launchwright.config.ts'), "export default { name: 'h', modules: { harness: { baseBranch: 'trunk' }, ops: {} } };\n");
    const io = capture();
    expect(await main(['harness', 'sync'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toMatch(/harness: \d+ hooks, \d+ rules, 13 skills/);
    // The testing module of the fixture gives its rule the values of its parsed config section.
    expect(await readFile(join(root, '.claude/rules/lw/testing.md'), 'utf8')).toContain('Vitest stops a hung test after 60 s and a hung hook after 120 s.');
    expect(await readFile(join(root, '.claude/skills/lw-infra-cost/SKILL.md'), 'utf8')).toContain('name: lw-infra-cost');
    expect(await readFile(join(root, '.claude/skills/lw-fleet-billing/SKILL.md'), 'utf8')).toContain('name: lw-fleet-billing');
    expect(await readFile(join(root, '.agents/harness.toml'), 'utf8')).toContain('baseBranch = "trunk"');
  });

  it('gives lw env get the environment of lw --env and prints a fingerprint, never the value', async () => {
    const root = await modproject();
    const value = 'stored-token-value';
    await writeFile(join(root, '.env.staging'), `# App\nAPI_TOKEN=${value}\n`);
    const io = capture();
    const code = await main(['--env', 'staging', 'env', 'get', 'API_TOKEN'], { cwd: join(root, 'apps') });
    const out = io.out.join('');
    expect({ code, out }).toEqual({
      code: 0,
      out: `API_TOKEN in .env.staging: set, ${value.length} chars, sha256:${createHash('sha256').update(value).digest('hex').slice(0, 8)}\n`,
    });
    expect(out + io.err.join('')).not.toContain(value);
  });
});

describe('lw --env <name> db reset', () => {
  /** A project whose database folder comes from the env file of `staging`. */
  async function stagingProject(): Promise<{ root: string; data: string }> {
    const root = await modproject();
    const data = join(root, '.lw', 'staging');
    const file = join(root, 'launchwright.config.ts');
    await writeFile(file, (await readFile(file, 'utf8')).replace(/dataDir: "[^"]*"/, 'dataDir: process.env.LW_TEST_DATA'));
    await writeFile(join(root, '.env.staging'), `# App\nLW_TEST_DATA=${data}\n`);
    await writeFile(file, (await readFile(file, 'utf8')).replace('  dev: {', "  dev: {\n    envFiles: { named: '.env.{name}' },"));
    return { root, data };
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['DELETE', 0, 'reset the staging database'],
    ['yes', 2, ''],
  ])('reads the word %s from a pipe and exits with %i', async (word, code, line) => {
    vi.stubEnv('LW_ENV', undefined);
    const { root, data } = await stagingProject();
    const io = capture();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(Readable.from([`${word}\n`]) as unknown as typeof process.stdin);
    expect(await main(['--env', 'staging', 'db', 'reset'], { cwd: root }), io.text()).toBe(code);
    expect(io.err.join('')).toContain(`PGlite in ${data}`);
    expect(io.out.join('')).toContain(line);
  });
});

/** A project with the edge module, the fake compute driver and, with `storage`, the storage module and its config. */
async function edgeProject(name: string, storage?: (root: string) => string): Promise<string> {
  const root = await fixtureCopy(name, ['edge', 'http', 'i18n', ...(storage !== undefined ? ['storage'] : [])], '');
  const modules = `i18n: { locales: ['en'] }, edge: { capabilities: { compute: 'fake' } }${storage !== undefined ? `, storage: ${storage(root)}` : ''}`;
  await writeFile(join(root, 'launchwright.config.ts'), `import { defineConfig } from '@launchwrighthq/kernel';\nexport default defineConfig({ name: 'edgeproject', modules: { ${modules} } });\n`);
  await writeFile(join(root, 'edge-app.mts'), "import { createEdgeApp } from '@launchwrighthq/edge/app';\nexport default createEdgeApp({ origin: 'https://origin.example.test' });\n");
  return root;
}

async function publicFolder(root: string, files: Record<string, string>): Promise<void> {
  await rm(join(root, 'public'), { recursive: true, force: true });
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, 'public', path, '..'), { recursive: true });
    await writeFile(join(root, 'public', path), text);
  }
}

async function edgeDeploy(root: string): Promise<{ code: number; json: { deployments: Array<{ assets: number; retention: unknown }> }; err: string }> {
  vi.restoreAllMocks();
  const io = capture();
  const code = await main(['--env', 'local', 'edge', 'deploy', '--entry', 'edge-app.mts', '--name', 'lw-edge', '--assets', 'public', '--json'], { cwd: root });
  vi.restoreAllMocks();
  return { code, json: JSON.parse(io.out.join('') || '{}') as never, err: io.err.join('') };
}

describe('lw edge deploy and lw edge probe through lw', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    for (const s of servers.splice(0)) await new Promise((done) => s.close(done));
  });

  it('archives through the storage driver of the environment, so the next deploy carries the old chunk', async () => {
    const root = await edgeProject('lw-edge-retain', (r) => `{ default: 'local', drivers: { local: { root: ${JSON.stringify(join(r, '.lw', 'archive'))} } } }`);
    await publicFolder(root, { 'index.html': '<p>1', 'assets/app-a1.js': 'one' });
    const first = await edgeDeploy(root);
    expect({ code: first.code, err: first.err }).toEqual({ code: 0, err: '' });
    await publicFolder(root, { 'index.html': '<p>2', 'assets/app-b2.js': 'two' });
    const second = await edgeDeploy(root);
    expect({ code: second.code, err: second.err }).toEqual({ code: 0, err: '' });
    expect(second.json.deployments[0]).toMatchObject({ assets: 3, retention: { status: 'retained', merged: 1, archived: 1, pruned: 0 } });
  });

  it('warns when the environment picks no storage driver', async () => {
    const root = await edgeProject('lw-edge-no-pick', () => '{}');
    await publicFolder(root, { 'assets/app-a1.js': 'one' });
    const r = await edgeDeploy(root);
    expect(r.code).toBe(0);
    expect(r.err).toBe('warn retention skipped: no storage driver for env local; run lw add storage or set drivers.local.storage\n');
    expect(r.json.deployments[0]?.retention).toMatchObject({ status: 'skipped' });
  });

  it('probes a loopback host without booting the edge app', async () => {
    const server = createServer((req, res) => {
      if (req.url?.startsWith('/assets/')) res.writeHead(404, { 'content-type': 'text/plain' }).end('no');
      else res.writeHead(200, { 'content-type': 'text/html' }).end('<p>');
    });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    const root = await edgeProject('lw-edge-probe');
    const io = capture();
    expect(await main(['edge', 'probe', `http://127.0.0.1:${port}`], { cwd: root })).toBe(0);
    expect(io.out.join('').trim().split('\n')).toEqual([
      `ok   http://127.0.0.1:${port}/ 200 text/html`,
      `ok   http://127.0.0.1:${port}/lw-probe-route 200 text/html`,
      `ok   http://127.0.0.1:${port}/assets/lw-probe-missing.js 404 text/plain`,
    ]);
  });
});

describe('lw contract with module config', () => {
  it('writes contracts/config.json with the TS keys and the keys that Python declares', async () => {
    const config = [
      "import { defineConfig } from '@launchwrighthq/kernel';",
      "export default defineConfig({ name: 'keys', modules: { db: { driver: 'pglite' }, config: { pythonKeys: ['lw_contract_keys'], pythonPath: ['keys'] }, api: {} }, apps: { api: { runtime: 'node' } } });",
      '',
    ].join('\n');
    const root = await fixtureCopy('lw-contract-keys', ['api', 'audit', 'http', 'rbac', 'secrets'], config);
    await mkdir(join(root, 'keys'), { recursive: true });
    const python = 'from launchwright.config import config_key\n\nDAILY_EXPORTS = config_key("quota.daily_exports", {"type": "integer", "minimum": 0}, "Most exports per day", default=10, scopes=("team",))\n';
    await writeFile(join(root, 'keys', 'lw_contract_keys.py'), python);
    const io = capture();
    expect(await main(['contract'], { cwd: root }), io.err.join('')).toBe(0);
    expect(io.out.join('')).toContain('wrote contracts/config.json');
    const doc = JSON.parse(await readFile(join(root, 'contracts/config.json'), 'utf8')) as { entries: Array<{ key: string; scopes?: string[]; default?: unknown }> };
    expect(doc.entries.map((e) => e.key).sort()).toEqual(['app.banner', 'quota.daily_exports']);
    expect(doc.entries.find((e) => e.key === 'quota.daily_exports')).toMatchObject({ scopes: ['team'], default: 10 });
    expect(await main(['contract', '--check'], { cwd: root })).toBe(0);
  });
});

// A stand-in for uv: it reads the config file of `lw-secrets-reseal`, connects to `db.url` as the
// Python store does, and exits 0 only when the run names the env file `.env.staging`.
const FAKE_UV = `#!/usr/bin/env python3
import json, socket, sys
from urllib.parse import urlsplit
args = sys.argv[1:]
with open(args[args.index("--config") + 1], encoding="utf-8") as f:
    url = urlsplit(json.load(f)["db"]["url"])
socket.create_connection((url.hostname, url.port), timeout=10).close()
named = "--env-file" in args and args[args.index("--env-file") + 1] == ".env.staging"
sys.exit(0 if named else 3)
`;

describe('lw secrets reseal --plan through lw', () => {
  let tcp: TcpServer | undefined;
  afterEach(async () => {
    vi.unstubAllEnvs();
    if (tcp) await new Promise((done) => tcp!.close(done));
    tcp = undefined;
  });

  it('gives the plan the DATABASE_URL of the env file when the shell has none', async () => {
    const root = await modproject();
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    pkg.dependencies['@launchwrighthq/secrets'] = '0.1.0';
    await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg)}\n`);
    const config = (await readFile(join(root, 'launchwright.config.ts'), 'utf8'))
      .replace(/db: \{ driver: 'pglite'[^}]*\}/, "db: { driver: 'pg' }")
      .replace('env: {},', 'env: {},\n    secrets: {},')
      .replace('  dev: {', "  apps: { reports: { runtime: 'python' } },\n  dev: {\n    envFiles: { named: '.env.{name}' },");
    await writeFile(join(root, 'launchwright.config.ts'), config);
    await mkdir(join(root, 'contracts'), { recursive: true });
    await mkdir(join(root, 'apps', 'reports'), { recursive: true });
    await writeFile(join(root, 'contracts', 'apps.json'), JSON.stringify({ apps: { reports: { runtime: 'python', path: 'apps/reports' } } }));
    let connections = 0;
    tcp = createTcpServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((done) => tcp!.listen(0, '127.0.0.1', done));
    const { port } = tcp.address() as AddressInfo;
    await writeFile(join(root, '.env.staging'), `# Database\nDATABASE_URL=postgres://fake:fake-pass@127.0.0.1:${port}/fake\n`);
    const bin = join(root, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'uv'), FAKE_UV, { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}:${process.env['PATH'] ?? ''}`);
    vi.stubEnv('DATABASE_URL', undefined);
    vi.stubEnv('LW_ENV', undefined);
    const io = capture();
    const code = await main(['--env', 'staging', 'secrets', 'reseal', '--plan', 'core.sealed:RESEAL_PLAN', '--app', 'reports', '--dry-run'], { cwd: root });
    expect({ code, connected: connections > 0, err: io.err.join('') }).toEqual({ code: 0, connected: true, err: '' });
    expect(io.text()).not.toContain('fake-pass');
  });
});
