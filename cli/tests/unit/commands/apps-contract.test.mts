import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogueRoot } from '../../../src/catalogue.mts';
import { appsContractCommand } from '../../../src/commands/apps-contract.mts';
import { checkProject } from '../../../src/commands/check.mts';
import { capture, temp } from '../../support/cli.mts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** The `lw check` warning of these projects: they list `queue` and not `db`. */
const QUEUE_NEEDS_DB = {
  file: 'launchwright.config.ts',
  rule: 'modules.requires',
  level: 'warning',
  message: 'module queue requires db, which the project does not list; apps that use it need lw add db',
};

/** The end of the warning for an env key that the config reads and env.toml does not declare. */
const UNDECLARED = (key: string): string =>
  `reads env key ${key}, which env.toml does not declare; contracts/apps.json reads it as unset, so Python does not get it\n`;

const WORKER = "worker: { runtime: 'python', path: 'apps/worker', modules: ['queue'] }";

/** A project with section apps and no module api: one Python app. */
async function project(): Promise<string> {
  const root = await temp();
  await mkdir(join(root, 'apps', 'worker'), { recursive: true });
  await writeFile(join(root, 'pyproject.toml'), '[tool.uv.workspace]\nmembers = ["apps/*"]\n');
  await writeConfig(root, WORKER);
  return root;
}

async function writeConfig(root: string, apps: string): Promise<void> {
  await writeFile(join(root, 'launchwright.config.ts'), `export default { name: 'p', modules: { queue: {} }, apps: { ${apps} } };\n`);
}

async function contract(root: string, args: Record<string, unknown>): Promise<number> {
  return appsContractCommand({ cwd: root, home: root }).run([], args);
}

describe('appsContractCommand', () => {
  it('writes contracts/apps.json without module api', async () => {
    const root = await project();
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    expect(io.out.join('')).toBe('wrote contracts/apps.json\n');
    const written = JSON.parse(await readFile(join(root, 'contracts', 'apps.json'), 'utf8')) as { apps: Record<string, { modules: string[] }> };
    expect(written.apps['worker']?.modules).toEqual(['queue']);
  });

  it('copies the job kind contract that a module of the config ships', async () => {
    const root = await project();
    const frameworkRoot = await temp('lw-catalogue-');
    const kinds = join(frameworkRoot, 'modules', 'queue', 'contracts', 'jobs', 'kinds');
    const text = `${JSON.stringify({ kind: 'queue.demo', owner: 'worker', payload: { type: 'object' } })}\n`;
    await cp(join(await catalogueRoot(), 'modules', 'queue', 'module.toml'), join(frameworkRoot, 'modules', 'queue', 'module.toml'));
    await mkdir(kinds, { recursive: true });
    await writeFile(join(kinds, 'queue.demo.json'), text);
    const io = capture();
    expect(await appsContractCommand({ cwd: root, home: root, frameworkRoot }).run([], {})).toBe(0);
    expect(io.out.join('')).toBe('wrote contracts/apps.json\nwrote    contracts/jobs/kinds/queue.demo.json (job kind contract of module queue)\n');
    expect(await readFile(join(root, 'contracts', 'jobs', 'kinds', 'queue.demo.json'), 'utf8')).toBe(text);
  });

  it('exits 1 on --check when a kind contract copy differs from its module', async () => {
    const root = await project();
    const frameworkRoot = await temp('lw-catalogue-');
    const kinds = join(frameworkRoot, 'modules', 'queue', 'contracts', 'jobs', 'kinds');
    await cp(join(await catalogueRoot(), 'modules', 'queue', 'module.toml'), join(frameworkRoot, 'modules', 'queue', 'module.toml'));
    await mkdir(kinds, { recursive: true });
    await writeFile(join(kinds, 'queue.demo.json'), `${JSON.stringify({ kind: 'queue.demo', owner: 'worker', payload: { type: 'object' } })}\n`);
    const run = (args: Record<string, unknown>) => appsContractCommand({ cwd: root, home: root, frameworkRoot }).run([], args);
    const io = capture();
    expect(await run({})).toBe(0);
    await writeFile(join(root, 'contracts', 'jobs', 'kinds', 'queue.demo.json'), '{}\n');
    expect(await run({ check: true })).toBe(1);
    expect(io.err.join('')).toBe('contracts/jobs/kinds/queue.demo.json differs from the job kind contract of module queue. Run lw apps contract.\n');
    expect(await run({})).toBe(0);
    expect(await run({ check: true })).toBe(0);
  });

  it('exits 1 with the first differing path after an apps edit and 0 after a write', async () => {
    const before = await project();
    const io = capture();
    expect(await contract(before, {})).toBe(0);
    // The edited config lives in a second folder: the first config import stays cached in this process.
    const root = await project();
    await writeConfig(root, WORKER.replace("modules: ['queue']", 'modules: []'));
    await mkdir(join(root, 'contracts'));
    await writeFile(join(root, 'contracts', 'apps.json'), await readFile(join(before, 'contracts', 'apps.json'), 'utf8'));
    expect(await contract(root, { check: true })).toBe(1);
    expect(io.err.join('')).toBe('contracts/apps.json differs at apps.worker.modules. Run lw apps contract.\n');
    expect(await contract(root, {})).toBe(0);
    expect(await contract(root, { check: true })).toBe(0);
  });

  it('prints each module that the requires of the manifests add to an app', async () => {
    const root = await project();
    await writeFile(join(root, 'launchwright.config.ts'), `export default { name: 'p', modules: { queue: {}, db: {} }, apps: { ${WORKER} } };\n`);
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    expect(io.out.join('')).toBe('apps.worker: added db (required by its modules)\nwrote contracts/apps.json\n');
    const written = JSON.parse(await readFile(join(root, 'contracts', 'apps.json'), 'utf8')) as { apps: Record<string, { modules: string[] }> };
    expect(written.apps['worker']?.modules).toEqual(['queue', 'db']);
  });

  it('writes the modules of a process closed over requires and prints each added module', async () => {
    const root = await project();
    const worker = "worker: { runtime: 'python', path: 'apps/worker', modules: ['queue', 'db'], processes: { jobs: { command: 'j', modules: ['queue'] } } }";
    await writeFile(join(root, 'launchwright.config.ts'), `export default { name: 'p', modules: { queue: {}, db: {} }, apps: { ${worker} } };\n`);
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    expect(io.out.join('')).toBe('apps.worker.processes.jobs: added db (required by its modules)\nwrote contracts/apps.json\n');
    const written = JSON.parse(await readFile(join(root, 'contracts', 'apps.json'), 'utf8')) as { apps: Record<string, { processes: Record<string, { modules: string[] }> }> };
    expect(written.apps['worker']?.processes['jobs']?.modules).toEqual(['queue', 'db']);
  });

  /** A project with a Python app worker of module queue, a node app api of module http, and env key QUEUE_URL. */
  async function sectionsProject(queue: string): Promise<string> {
    const root = await project();
    await mkdir(join(root, 'apps', 'api'), { recursive: true });
    await writeFile(join(root, 'env.toml'), '[keys.QUEUE_URL]\ntype = "url"\nsecret = true\nblock = "Queue"\nsummary = "The queue URL"\n');
    const apps = `${WORKER}, api: { runtime: 'node', path: 'apps/api', modules: ['http'] }`;
    const config = `export default { name: 'p', modules: { queue: ${queue}, http: { timeoutMs: 1 } }, kernel: { deployedEnvs: ['production'] }, apps: { ${apps} } };\n`;
    await writeFile(join(root, 'launchwright.config.ts'), config);
    return root;
  }

  it('writes the sections of a Python app with each env key as $env and never its value', async () => {
    const root = await sectionsProject('{ url: process.env.QUEUE_URL, retries: 3 }');
    vi.stubEnv('QUEUE_URL', 'amqp://user:queue-secret-value@q/1');
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    const text = await readFile(join(root, 'contracts', 'apps.json'), 'utf8');
    expect(text).not.toContain('queue-secret-value');
    expect((JSON.parse(text) as { sections: unknown }).sections).toEqual({ queue: { url: { $env: 'QUEUE_URL' }, retries: 3 }, kernel: { deployedEnvs: ['production'] } });
    expect(process.env['QUEUE_URL']).toBe('amqp://user:queue-secret-value@q/1');
    expect(await contract(root, { check: true })).toBe(0);
    expect(io.err.join('')).toBe('');
  });

  it('reads an env key that env.toml does not declare as unset, writes no value of it and names the key', async () => {
    const queue = "{ url: process.env.QUEUE_URL, token: process.env['UNDECLARED_SECRET'], mode: process.env.UNDECLARED_SECRET ?? 'none', hosts: JSON.parse(process.env['UNDECLARED_HOSTS'] ?? '[]') }";
    const root = await sectionsProject(queue);
    vi.stubEnv('UNDECLARED_SECRET', 'undeclared-secret-value');
    vi.stubEnv('UNDECLARED_HOSTS', '["undeclared-host-value"]');
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    const text = await readFile(join(root, 'contracts', 'apps.json'), 'utf8');
    expect(text).not.toMatch(/undeclared-(secret|host)-value/);
    expect((JSON.parse(text) as { sections: Record<string, unknown> }).sections['queue']).toEqual({ url: { $env: 'QUEUE_URL' }, mode: 'none', hosts: [] });
    expect(io.err.join('')).toBe(
      `warning: sections.queue.token ${UNDECLARED('UNDECLARED_SECRET')}` +
        `warning: sections.queue.mode ${UNDECLARED('UNDECLARED_SECRET')}` +
        `warning: the config ${UNDECLARED('UNDECLARED_HOSTS')}`,
    );
  });

  it('gives no warning for LW_HTTP_FORWARD_TARGETS, which only node processes get', async () => {
    const root = await sectionsProject("{ url: process.env.QUEUE_URL, hosts: JSON.parse(process.env['LW_HTTP_FORWARD_TARGETS'] ?? '{}') }");
    vi.stubEnv('LW_HTTP_FORWARD_TARGETS', '{"admin.serve":"http://127.0.0.1:4101"}');
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    const text = await readFile(join(root, 'contracts', 'apps.json'), 'utf8');
    expect((JSON.parse(text) as { sections: Record<string, unknown> }).sections['queue']).toEqual({ url: { $env: 'QUEUE_URL' }, hosts: {} });
    expect(io.err.join('')).toBe('');
  });

  it('loads a config that reads the declared LW_HTTP_FORWARD_TARGETS with forwardTargets', async () => {
    const root = await sectionsProject('{ url: process.env.QUEUE_URL, hosts: forwardTargets(process.env) }');
    const declared = '\n[keys.LW_HTTP_FORWARD_TARGETS]\ntype = "string"\nsecret = false\nblock = "Forward"\nsummary = "The forward targets"\n';
    await writeFile(join(root, 'env.toml'), `${await readFile(join(root, 'env.toml'), 'utf8')}${declared}`);
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    await writeFile(join(root, 'launchwright.config.ts'), `import { forwardTargets } from ${JSON.stringify(pathToFileURL(createRequire(import.meta.url).resolve('@launchwrighthq/http')).href)};\n${config}`);
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    const text = await readFile(join(root, 'contracts', 'apps.json'), 'utf8');
    expect((JSON.parse(text) as { sections: Record<string, unknown> }).sections['queue']).toEqual({ url: { $env: 'QUEUE_URL' }, hosts: {} });
    expect(io.err.join('')).toBe('');
  });

  it('warns with the section path for an undeclared key that the shell does not set', async () => {
    const root = await sectionsProject("{ url: process.env.QUEUE_URL, region: process.env.UNDECLARED_REGION ?? 'eu' }");
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    const text = await readFile(join(root, 'contracts', 'apps.json'), 'utf8');
    expect((JSON.parse(text) as { sections: Record<string, unknown> }).sections['queue']).toEqual({ url: { $env: 'QUEUE_URL' }, region: 'eu' });
    expect(io.err.join('')).toBe(`warning: sections.queue.region ${UNDECLARED('UNDECLARED_REGION')}`);
  });

  it('lets lw check keep the sections of the file and compare the apps', async () => {
    const root = await sectionsProject('{ retries: 3 }');
    capture();
    expect(await contract(root, {})).toBe(0);
    expect(await checkProject(root)).toEqual([QUEUE_NEEDS_DB]);
  });

  it('leaves out a value that holds an env key inside other text and names it', async () => {
    const root = await sectionsProject('{ url: process.env.QUEUE_URL, dsn: `x-${process.env.QUEUE_URL}` }');
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    expect(io.err.join('')).toBe('sections.queue.dsn builds its value from env key QUEUE_URL, so Python does not get it. Read the key whole.\n');
    const written = JSON.parse(await readFile(join(root, 'contracts', 'apps.json'), 'utf8')) as { sections: Record<string, unknown> };
    expect(written.sections['queue']).toEqual({ url: { $env: 'QUEUE_URL' } });
  });

  /** `sectionsProject` with key `environments` of the config set to `environments`. */
  async function overlayProject(environments: string): Promise<string> {
    const root = await sectionsProject('{ retries: 3 }');
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    await writeFile(join(root, 'launchwright.config.ts'), config.replace("kernel: {", `environments: ${environments}, kernel: {`));
    return root;
  }

  it('writes the Python overlays of each environment with each env key as $env', async () => {
    const root = await overlayProject("{ production: { queue: { default: 'redis', url: process.env.QUEUE_URL }, http: { timeoutMs: 5 } }, staging: { http: { timeoutMs: 6 } } }");
    vi.stubEnv('QUEUE_URL', 'amqp://user:queue-secret-value@q/1');
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    const text = await readFile(join(root, 'contracts', 'apps.json'), 'utf8');
    expect(text).not.toContain('queue-secret-value');
    expect((JSON.parse(text) as { environments: unknown }).environments).toEqual({ production: { queue: { default: 'redis', url: { $env: 'QUEUE_URL' } } }, staging: {} });
    expect(await contract(root, { check: true })).toBe(0);
    expect(io.err.join('')).toBe('');
  });

  it('exits 1 with the overlay path after an environments edit and 0 after a write', async () => {
    const before = await overlayProject("{ production: { queue: { default: 'redis' } } }");
    const io = capture();
    expect(await contract(before, {})).toBe(0);
    // The edited config lives in a second folder: the first config import stays cached in this process.
    const root = await overlayProject("{ production: { queue: { default: 'postgres' } } }");
    await mkdir(join(root, 'contracts'));
    await writeFile(join(root, 'contracts', 'apps.json'), await readFile(join(before, 'contracts', 'apps.json'), 'utf8'));
    expect(await contract(root, { check: true })).toBe(1);
    expect(io.err.join('')).toBe('contracts/apps.json differs at environments.production.queue.default. Run lw apps contract.\n');
    expect(await contract(root, {})).toBe(0);
    expect(await contract(root, { check: true })).toBe(0);
    expect(await checkProject(root)).toEqual([QUEUE_NEEDS_DB]);
  });

  it('names the overlay path of an undeclared key and of a value that it leaves out', async () => {
    const root = await overlayProject("{ production: { queue: { token: process.env.UNDECLARED_TOKEN ?? 'none', dsn: `x-${process.env.QUEUE_URL}` } } }");
    const io = capture();
    expect(await contract(root, {})).toBe(0);
    expect(io.err.join('')).toBe(
      `warning: environments.production.queue.token ${UNDECLARED('UNDECLARED_TOKEN')}` +
        'environments.production.queue.dsn builds its value from env key QUEUE_URL, so Python does not get it. Read the key whole.\n',
    );
  });

  it('lets lw check name apps.contract.stale until the contract is written', async () => {
    const root = await project();
    capture();
    expect(await checkProject(root)).toEqual([
      { file: 'contracts/apps.json', rule: 'apps.contract.stale', message: 'contracts/apps.json is missing; run lw apps contract' },
      QUEUE_NEEDS_DB,
    ]);
    expect(await contract(root, {})).toBe(0);
    expect(await checkProject(root)).toEqual([QUEUE_NEEDS_DB]);
  });
});
