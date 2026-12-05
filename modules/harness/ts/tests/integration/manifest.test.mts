import { join } from 'node:path';
import { readManifest } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { harnessCommand, harnessProvider } from '../../src/index.mts';

const MODULE = join(import.meta.dirname, '..', '..', '..');

describe('module.toml', () => {
  it('names the provider and the five commands', async () => {
    const m = await readManifest(MODULE);
    expect(m.name).toBe('harness');
    expect(m.contributes.providers).toEqual([`${harnessProvider.name}Provider`]);
    expect(m.contributes.commands).toEqual(['sync', 'check', 'lint', 'selftest', 'comments'].map((s) => `lw ${harnessCommand.name} ${s}`));
  });
});
