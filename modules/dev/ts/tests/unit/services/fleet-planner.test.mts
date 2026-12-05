import { describe, expect, it } from 'vitest';
import { checkRentPools, importPlanner } from '../../../src/services/fleet-planner.mts';
import { testProject } from '../../support/project.mts';

describe('checkRentPools', () => {
  it('names the unknown pool and the pools of the plans', () => {
    expect(() => checkRentPools(['speech', 'chat'], { vision: 1 })).toThrow(expect.objectContaining({ code: 'dev.fleet.pool', message: 'The fleet plan has no pool vision. Pools: speech, chat.' }));
    expect(() => checkRentPools(['speech'], { speech: 1 })).not.toThrow();
  });
});

describe('importPlanner', () => {
  it('fails with dev.fleet.planner for a package that the project does not install', async () => {
    const t = await testProject();
    await expect(importPlanner('@launchwrighthq/absent/dev-fleet', t.root)).rejects.toMatchObject({ code: 'dev.fleet.planner' });
  });
});
