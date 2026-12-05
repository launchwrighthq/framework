import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readModuleDev } from '../../../src/services/module-dev.mts';
import { moduleProcesses, whenHolds } from '../../../src/services/module-processes.mts';
import { MODULES } from '../../support/modules.mts';

const CONFIG = { modules: { gpu: { budget: { daily: 20 } } }, queue: { lanes: { mail: [] } } };

describe('whenHolds', () => {
  it.each([
    ['always', 'off', true],
    ['fleet != off', 'serve', true],
    ['fleet != off', 'off', false],
    ['fleet = rent', 'rent', true],
    ['fleet = rent', 'local', false],
    ['gpu.budget.daily is set', 'off', true],
    ['gpu.budget.weekly is set', 'off', false],
    ['queue.lanes is set', 'off', true],
    ['mail is set', 'off', false],
  ] as const)('gives %s in fleet mode %s the value %s', (when, fleet, holds) => {
    expect(whenHolds(when, { fleet, config: CONFIG })).toBe(holds);
  });
});

describe('moduleProcesses', () => {
  async function echo() {
    const manifest = await readModuleDev(join(MODULES, 'echo', 'manifest.toml'));
    return [{ module: 'echo', requires: ['kernel', 'base'], dev: manifest.dev }];
  }

  it('leaves out a process whose when is false and keeps it declared', async () => {
    const { active, declared } = moduleProcesses(await echo(), { fleet: 'off', config: {} });
    expect(active.map((p) => p.surface)).toEqual(['echo.echo']);
    expect(declared).toEqual(['echo.echo', 'echo.control']);
    expect(active[0]).toMatchObject({ module: 'echo', name: 'echo', tunnel: 'never', requires: ['kernel', 'base'] });
  });

  it('turns tunnel fleet into required in rent mode only', async () => {
    const tunnelOf = async (fleet: 'serve' | 'rent') => moduleProcesses(await echo(), { fleet, config: {} }).active.find((p) => p.name === 'control')?.tunnel;
    expect([await tunnelOf('serve'), await tunnelOf('rent')]).toEqual(['never', 'required']);
  });
});
