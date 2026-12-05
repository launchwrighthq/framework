import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configCommand, defineConfigRegistry, renderConfigTypes } from '../../../src/index.mts';
import { createTestConfig } from '../../../src/testing/index.mts';
import { typedConfig } from '../../../../fixtures/golden/config-types/config.gen.mts';
import { TYPES_IMPORT, typesRegistry } from '../../support/types.mts';
import { FIXTURES } from '../../support/paths.mts';

let cwd: string;
beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'lw-config-types-'));
});
afterAll(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('lw config types', () => {
  it('writes src/config.gen.mts, or --out, with the --import specifier', async () => {
    const out: string[] = [];
    const run = (args: string[]) => configCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => out.push(l), registry: typesRegistry });
    expect(await run(['types'])).toBe(0);
    expect(await readFile(join(cwd, 'src/config.gen.mts'), 'utf8')).toBe(renderConfigTypes(typesRegistry));
    expect(await run(['types', '--out', 'gen/cfg.mts', '--import', TYPES_IMPORT])).toBe(0);
    expect(out).toEqual(['wrote src/config.gen.mts (11 keys)', 'wrote gen/cfg.mts (11 keys)']);
    expect(await readFile(join(cwd, 'gen/cfg.mts'), 'utf8')).toBe(await readFile(join(FIXTURES, 'golden', 'config-types', 'config.gen.mts'), 'utf8'));
    expect(renderConfigTypes(typesRegistry)).toContain('from "@launchwrighthq/config";');
  });

  it('gives the values at run time through the service', async () => {
    const t = await createTestConfig(typesRegistry);
    try {
      const cfg = typedConfig(t.config);
      expect(cfg.feed.mode()).toBe('safe');
      await t.config.set('feed.mode', 'fast', 'ann', 'typed read');
      expect(cfg.feed.mode()).toBe('fast');
      expect(cfg['edge-cache'].ttl_ms()).toBe(1000);
      expect(cfg.feed.pilot({ tenantId: 'tenant-pilot' })).toBe(true);
      expect(cfg.billing.beta({ tenantId: 't1' })).toBe(false);
    } finally {
      await t.close();
    }
  });

  it('leaves out the helpers that a registry does not need', () => {
    const empty = renderConfigTypes(defineConfigRegistry(z.object({})));
    expect(empty).toContain('export type FlagKey = never;');
    expect(empty).toContain('typedConfig(_config: ConfigService)');
    expect(empty).not.toContain('const get');
    expect(empty).not.toContain('FlagActor');
  });
});
