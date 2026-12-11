import { join } from 'node:path';
import { tunnelConfig } from '@launchwrighthq/tunnel';
import { describe, expect, it } from 'vitest';
import { parseDevConfig, runDev } from '../../../src/index.mts';
import { installModules } from '../../support/modules.mts';
import { testProject } from '../../support/project.mts';

const BASE = parseDevConfig({}).appPortBase;
const CLICKHOUSE = { image: 'clickhouse/clickhouse-server:25.8', ports: { http: 8123 } };

/** A project with an app process, a module process and a module service, two image services and a dev surface. */
const CONFIG = {
  modules: { echo: {}, base: {}, queue: { lanes: { mail: ['mail.*'], video: ['video.*'] } } },
  apps: { api: { runtime: 'node', path: '.', modules: [], processes: { api: { command: 'node surfaces/server.mjs', port: true } } } },
  db: {},
  dev: {
    project: 'fixture',
    envFiles: { local: 'fixture.env', named: 'fixture-{name}.env' },
    services: { postgres: { when: 'DATABASE_URL is loopback' }, clickhouse: CLICKHOUSE },
    surfaces: { bot: { cmd: 'node surfaces/server.mjs' } },
  },
};

/** A dry run. With `fleet`, the project also enables module gpu, which the fleet modes need. */
async function dryRun(fleet?: 'serve') {
  const t = await testProject();
  await installModules(t.root, fleet ? ['echo', 'base', 'gpu'] : ['echo', 'base']);
  const config = fleet ? { ...CONFIG, modules: { ...CONFIG.modules, gpu: {} } } : CONFIG;
  expect(await runDev(t.ctx({ config }), { dryRun: true, ...(fleet ? { fleet } : {}) })).toBe(0);
  return t;
}

describe('plan', () => {
  it('lists every item of the run in start order with its source', async () => {
    const t = await dryRun();
    expect(t.lines.out).toEqual([
      `project fixture (${t.root}), env local, env file ${join(t.root, 'fixture.env')}`,
      'service postgres (dev.services.postgres, port 5432, image postgres:17)',
      `service clickhouse (dev.services.clickhouse, ports http=${CLICKHOUSE.ports.http}, image ${CLICKHOUSE.image})`,
      'service mailpit (module echo, ports smtp=1025 http=8025, image axllent/mailpit:v1.27)',
      'database migrations check',
      `surface api.api (app api, port ${BASE}, tunnel never, env slice api.api): node surfaces/server.mjs`,
      `surface echo.echo (module echo, port ${BASE + 1}, tunnel never): node surfaces/module.mjs --config {config}`,
      'surface bot (dev.surfaces.bot, tunnel never): node surfaces/server.mjs',
      'fleet off',
    ]);
  });

  it('warns once about a queue lane that no surface consumes', async () => {
    const t = await dryRun();
    expect(t.lines.err).toEqual(['dev.lane.unconsumed: lane video has no consumer in this run']);
  });

  it('lists a module process whose when names the fleet mode of the run', async () => {
    const t = await dryRun('serve');
    expect(t.lines.out).toContain('surface echo.control (module echo, tunnel never): uv run --no-sync lw-echo --config {config} control');
    expect(t.lines.out.at(-1)).toBe('fleet serve (environment dev-test-box)');
  });

  it('names the driver and the instance of each tunnel', async () => {
    const t = await testProject();
    const surface = { cmd: 'node surfaces/server.mjs', tunnel: 'always' };
    const config = {
      dev: { project: 'fixture', envFiles: CONFIG.dev.envFiles, surfaces: { phone: { ...surface, tunnelInstance: 'phone' }, hook: { ...surface, tunnelDriver: 'ngrok' }, web: surface, bot: { cmd: 'node surfaces/server.mjs' } } },
      tunnel: {},
    };
    expect(await runDev(t.ctx({ config }), { dryRun: true })).toBe(0);
    expect(t.lines.out.filter((line) => line.startsWith('tunnel '))).toEqual([
      'tunnel phone (tunnel always via tailscale, instance phone)',
      'tunnel hook (tunnel always via ngrok)',
      `tunnel web (tunnel always via ${tunnelConfig.parse({}).default})`,
    ]);
    t.lines.out.length = 0;
    expect(await runDev(t.ctx({ config }), { dryRun: true, tunnel: 'none' })).toBe(0);
    expect(t.lines.out.filter((line) => line.startsWith('tunnel '))).toEqual(['tunnel phone (tunnel always)', 'tunnel hook (tunnel always)', 'tunnel web (tunnel always)']);
  });
});
