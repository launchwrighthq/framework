import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { metaOf } from '@launchwrighthq/db';
import { opsCommand, opsProvider } from '../../src/index.mts';
import { opsTables } from '../../src/schema.mts';
import { opsStatusBotProvider, opsStatusProvider, opsStatusSinkProvider, statusTables } from '../../src/status/index.mts';

const MODULE = join(import.meta.dirname, '..', '..', '..');

describe('module.toml', () => {
  it('names the provider, the commands and the harness skills that exist', async () => {
    const m = await readManifest(MODULE);
    expect(m.name).toBe('ops');
    expect(m.contributes.providers).toEqual([
      `${opsProvider.name}Provider`,
      `${opsStatusProvider.name}Provider`,
      `${opsStatusSinkProvider.name}Provider`,
      `${opsStatusBotProvider.name}Provider`,
    ]);
    expect(m.contributes.tables).toEqual([...statusTables, ...opsTables].map((t) => `${metaOf(t).module}.${metaOf(t).key}`));
    expect(Object.keys((m as { submodules?: Record<string, unknown> }).submodules ?? {})).toEqual(['status']);
    expect(m.contributes.commands).toEqual([`lw ${opsCommand.name} status`, `lw ${opsCommand.name} cost`]);
    const harness = m.contributes.harness as string[];
    expect(harness).toEqual(['skills/lw-infra-cost', 'skills/lw-fleet-billing']);
    for (const item of harness) {
      const skill = join(MODULE, 'harness', item, 'SKILL.md');
      expect([skill, existsSync(skill)]).toEqual([skill, true]);
      const text = readFileSync(skill, 'utf8');
      expect(text).toMatch(new RegExp(`^---\\nname: ${item.split('/')[1]}\\ndescription: `));
      expect(text).not.toContain('\u2014');
    }
  });
});
