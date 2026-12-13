// `lw ops status edge build|deploy` runs the edge build, which starts the esbuild binary.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EdgeManager, edgeConfig } from '@launchwrighthq/edge';
import { FakeComputeDriver } from '@launchwrighthq/edge/testing';
import type { Stamp } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { statusEdge, type StatusEdgeOptions } from '../../../src/commands/status-edge.mts';

const STAMP: Stamp = { version: '1.4.0', release: '1842-a1b2c3d', commit: null, builtAt: '2026-12-13T10:00:00Z' };
const TARGETS = [
  { name: 'api-prod', url: 'https://api.example.test/health', confirmations: 2 },
  { name: 'web-prod', url: 'https://web.example.test/', expect: 301, body: 'Moved' },
];
const CONFIG = { stamp: STAMP, opsStatus: { chatId: -1002003004, appUrl: 'https://status.example.test/', uptime: { targets: TARGETS } } };
const ENV = { STATUS_EDGE_SECRET: 'test-edge-secret-0123456789abcdef', STATUS_BOT_TOKEN: '123456:TEST-bot-token' };

async function project(): Promise<string> {
  const cwd = await tmpDir();
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ name: '@acme/shop', private: true }));
  return cwd;
}

async function run(args: string[], extra: Partial<StatusEdgeOptions> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const cwd = extra.cwd ?? (await project());
  const code = await statusEdge(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l), config: CONFIG, envFileValues: ENV, ...extra });
  return { code, out, err, cwd };
}

describe('lw ops status edge', () => {
  it('prints the bundle, its triggers, the bindings and the targets in a dry run, and no secret value', async () => {
    const r = await run(['deploy', '--dry-run']);
    expect(r.code).toBe(0);
    expect(r.out[1]).toMatch(new RegExp(`^bundle ${join(r.cwd, 'dist', 'edge', 'shop-status.mjs').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(\\d+ bytes\\)$`));
    expect([r.out[0], ...r.out.slice(2)]).toEqual([
      'worker shop-status',
      'cron * * * * *',
      'email handler',
      'kv STATUS_KV -> namespace shop-status-kv',
      'var STATUS_APP_URL https://status.example.test',
      'var STATUS_TARGETS: 2 targets',
      '  target api-prod https://api.example.test/health expect 200',
      '  target web-prod https://web.example.test/ expect 301',
      'secret STATUS_EDGE_SECRET set',
      'secret STATUS_BOT_TOKEN set',
      'secret STATUS_HOME_CHAT_ID set',
    ]);
    expect(r.out.join('\n')).not.toContain(ENV.STATUS_BOT_TOKEN);
  });

  it('deploys one Worker with both handlers, the secrets, the cron, the KV binding and the targets', async () => {
    const fake = new FakeComputeDriver();
    const edge = new EdgeManager(edgeConfig.parse({ capabilities: { compute: 'acme' } })).extend('compute', 'acme', () => fake);
    const r = await run(['deploy', '--name', 'shop-alerts'], { edge });
    expect({ code: r.code, out: r.out, err: r.err }).toEqual({ code: 0, out: ['deployed shop-alerts (1)', 'cron * * * * *', 'email handler'], err: [] });
    const bundle = fake.deployed.get('shop-alerts');
    expect(bundle?.secrets).toEqual({ ...ENV, STATUS_HOME_CHAT_ID: '-1002003004' });
    expect(bundle?.crons).toEqual(['* * * * *']);
    expect(bundle?.kvNamespaces).toEqual({ STATUS_KV: 'shop-alerts-kv' });
    expect(bundle?.vars).toEqual({
      LW_VERSION: STAMP.version,
      LW_RELEASE: STAMP.release,
      LW_BUILT_AT: STAMP.builtAt,
      STATUS_APP_URL: 'https://status.example.test',
      STATUS_TARGETS: JSON.stringify([
        { name: 'api-prod', url: 'https://api.example.test/health', expect: 200 },
        { name: 'web-prod', url: 'https://web.example.test/', expect: 301, body: 'Moved' },
      ]),
    });
    expect(bundle?.code).toMatch(/scheduled/);
    expect(bundle?.code).toContain(STAMP.release);
  });

  it('refuses the deploy and deploys nothing when the env file lacks a Worker secret', async () => {
    const fake = new FakeComputeDriver();
    const edge = new EdgeManager(edgeConfig.parse({ capabilities: { compute: 'acme' } })).extend('compute', 'acme', () => fake);
    const r = await run(['deploy'], { edge, envFileValues: { STATUS_BOT_TOKEN: ENV.STATUS_BOT_TOKEN } });
    expect({ code: r.code, err: r.err }).toEqual({ code: 1, err: ['lw ops status edge deploy: the env file has no value for STATUS_EDGE_SECRET; set each one with lw env set'] });
    expect(fake.deployed.size).toBe(0);
  });

  it('refuses a run without the status app URL', async () => {
    await expect(run(['build'], { config: { opsStatus: { chatId: 1 } } })).rejects.toMatchObject({ message: 'the status app URL is missing: pass --app-url URL or set opsStatus.appUrl' });
  });
});
