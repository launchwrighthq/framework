import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ProjectStatusProbe, type StatusProbeDef } from '@launchwrighthq/ops/status';
import { readFixture, replay, statusContract } from '@launchwrighthq/ops/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { capture } from '../../support/cli.mts';

// The project sits in cli/node_modules/.cache, so the probe file resolves the workspace packages.
const cache = fileURLToPath(new URL('../../../node_modules/.cache', import.meta.url));
const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function project(apps: string): Promise<string> {
  const root = join(cache, `status-probe-${process.pid}-${roots.length}`);
  roots.push(root);
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'launchwright.config.ts'), `export default { modules: {}, apps: ${apps} };\n`);
  return root;
}

describe('lw make:status-probe', () => {
  it('writes a probe, its test and a fixture on which the status contract suite passes', async () => {
    const root = await project("{ api: { runtime: 'node', path: 'apps/api' }, status: { runtime: 'node', path: 'apps/status' } }");
    const io = capture();
    expect(await main(['make:status-probe', 'acme'], { cwd: root })).toBe(0);
    for (const path of ['apps/status/src/status/acme.probe.mts', 'apps/status/tests/unit/status/acme.probe.test.mts', 'apps/status/fixtures/acme/answers.json']) {
      expect(io.out.join('')).toContain(`wrote ${path}\n`);
    }
    expect(await readFile(join(root, 'apps/status/tests/unit/status/acme.probe.test.mts'), 'utf8')).toContain('runContract(');
    const probe = ((await import(pathToFileURL(join(root, 'apps/status/src/status/acme.probe.mts')).href)) as { default: StatusProbeDef }).default;
    const fixture = readFixture(join(root, 'apps/status/fixtures/acme/answers.json'));
    const answers = replay(fixture);
    const healthy = fixture.expected?.['healthy'] as { balance: { minor: number; currency: string } };
    const suite = statusContract({ arrange: (_d, s) => answers.use(s), healthy });
    for (const c of suite.cases) await c.run(new ProjectStatusProbe(probe, fixture.config, { fetch: answers.fetch }));
    expect(suite.cases.length).toBeGreaterThan(0);
  });

  it('refuses a project without the status app and names the template command', async () => {
    const root = await project("{ api: { runtime: 'node', path: 'apps/api' } }");
    const io = capture();
    expect(await main(['make:status-probe', 'acme'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('the project has no app status; add the status app with lw add app status --template status');
  });
});
