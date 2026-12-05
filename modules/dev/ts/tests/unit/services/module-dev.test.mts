import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectModules, readModuleDev } from '../../../src/services/module-dev.mts';
import { fixtureManifest, MODULES } from '../../support/modules.mts';
import { rejection } from '../../support/process.mts';

describe('readModuleDev', () => {
  it('reads requires and the dev table of a module manifest', async () => {
    const m = await readModuleDev(join(MODULES, 'echo', 'manifest.toml'));
    expect(m.requires).toEqual(['kernel', 'base']);
    expect(Object.keys(m.dev.processes)).toEqual(['echo', 'control']);
    expect(m.dev.processes.control).toEqual({ runtime: 'python', command: 'lw-echo --config {config} control', port: false, tunnel: 'fleet', when: 'fleet != off', optional: false, worker: false });
    expect(m.dev.services.mailpit).toMatchObject({ image: 'axllent/mailpit:v1.27', ports: { smtp: 1025, http: 8025 }, health: { cmd: 'wget -qO- http://127.0.0.1:8025/livez' } });
  });

  it('gives an empty dev table to a manifest without one', async () => {
    expect(await readModuleDev(join(MODULES, 'base', 'manifest.toml'))).toEqual({ requires: ['kernel'], dev: { processes: {}, services: {} } });
  });

  it('reads the fleet hook of a module manifest', async () => {
    const m = await readModuleDev(join(MODULES, 'gpu', 'manifest.toml'));
    expect(m.fleet).toEqual({
      status: 'lw-fleet --config {config} status --json',
      stop: 'lw-fleet --config {config} down',
      drain: 'control',
      planner: '@launchwrighthq/gpu/dev-fleet',
    });
  });

  it('names the file and the key of a fleet hook command without the config file', async () => {
    const file = join(MODULES, 'bad-hook', 'manifest.toml');
    const err = await rejection(readModuleDev(file));
    expect(err.code).toBe('dev.module.manifest');
    expect(err.message).toContain(file);
    expect(err.message).toContain('contributes.dev_fleet.status must hold {config}');
  });

  it('names the file and each bad key of a dev table', async () => {
    const file = join(MODULES, 'bad', 'manifest.toml');
    const err = await rejection(readModuleDev(file));
    expect(err.code).toBe('dev.module.manifest');
    expect(err.message).toContain(file);
    expect(err.message).toContain('dev.processes.worker.runtime');
    expect(err.message).toContain('restart');
  });
});

describe('projectModules', () => {
  it('gives each installed module with a dev table and every module it requires', async () => {
    const config = { modules: { base: {}, echo: {}, kernel: {} } };
    const modules = await projectModules('/project', config, fixtureManifest);
    expect(modules.map((m) => [m.module, m.requires])).toEqual([['echo', ['kernel', 'base']]]);
  });

  it('reads no manifest of a module that the project does not enable', async () => {
    const asked: string[] = [];
    const modules = await projectModules('/project', { modules: { base: {} } }, async (m) => {
      asked.push(m);
      return fixtureManifest(m);
    });
    expect([modules, asked]).toEqual([[], ['base']]);
  });
});
