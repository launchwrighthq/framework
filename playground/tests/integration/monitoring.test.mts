// `lw monitoring render` on the playground writes a stack that `docker compose config`
// accepts. The render runs in a copy of the project under `.lw/` (git ignores it). The compose
// check needs `docker compose` on the machine, as the gate does (docker is in DEVBOX_REQUIRES). The
// monitoring module's tools test (modules/monitoring/tests/unit/tools.test.mts) runs promtool,
// amtool, vmalert -dryRun and caddy validate on a full config.
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lw, PLAYGROUND } from '../support/playground.mts';

const scratch: string[] = [];
afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

interface Rendered {
  dir: string;
  files: string[];
  secrets: Array<{ env: string; secret: string }>;
}

async function render(): Promise<Rendered> {
  await mkdir(join(PLAYGROUND, '.lw'), { recursive: true });
  const dir = await mkdtemp(join(PLAYGROUND, '.lw', 'monitoring-'));
  scratch.push(dir);
  for (const part of ['launchwright.config.ts', 'package.json', 'env.toml', 'apps/api']) await cp(join(PLAYGROUND, part), join(dir, part), { recursive: true });
  const run = lw(['monitoring', 'render', '--json'], dir);
  if (run.status !== 0) throw new Error(`lw monitoring render failed: ${run.stdout}${run.stderr}`);
  return JSON.parse(run.stdout) as Rendered;
}

describe('lw monitoring render', () => {
  // Both checks read the same stack, so `lw` boots once for the file.
  let r: Rendered;
  beforeAll(async () => {
    r = await render();
  });

  it('writes the compose file and the config of each tool', async () => {
    expect(r.files).toEqual(expect.arrayContaining(['compose.yml', 'victoriametrics/scrape.yml', 'alertmanager/alertmanager.yml', 'caddy/Caddyfile']));
    expect(await readFile(join(r.dir, 'compose.yml'), 'utf8')).toMatch(/^services:/m);
  });

  it('routes every alert to the status app webhook with its bearer token from the store', async () => {
    const alertmanager = await readFile(join(r.dir, 'alertmanager', 'alertmanager.yml'), 'utf8');
    expect(alertmanager).toContain('https://status.playground.test/ops/status/alertmanager');
    expect(r.secrets.map((s) => s.secret)).toContain('STATUS_ALERTMANAGER_TOKEN');
  });

  it('docker compose config accepts the rendered stack', () => {
    const env = { ...process.env, ...Object.fromEntries(r.secrets.map((s) => [s.env, 'x'])) };
    const check = spawnSync('docker', ['compose', '-f', join(r.dir, 'compose.yml'), 'config', '--quiet'], { encoding: 'utf8', env, timeout: 60_000 });
    if (check.error) throw check.error;
    expect([check.status, check.stdout + check.stderr]).toEqual([0, expect.any(String)]);
  });
});
