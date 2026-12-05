import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { commandSpecs, projectCommands } from '../../src/main.mts';

describe('commandSpecs', () => {
  it('lists the built-in commands outside a project', async () => {
    const dir = await tmpDir();
    const names = (await commandSpecs({ cwd: dir, home: dir })).map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(['module check', 'doctor', 'new', 'add', 'check']));
  });

  it('registers lw install with the project commands', async () => {
    const dir = await tmpDir();
    const install = projectCommands({ cwd: dir, home: dir }).find((s) => s.name === 'install');
    expect(install?.summary).toContain('LW_FRAMEWORK_DIR');
  });
});
