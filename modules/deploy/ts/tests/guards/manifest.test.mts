import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readManifest } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { deployCommand, deployProvider, TargetManager, TERRAFORM_SOURCE } from '../../src/index.mts';

const MODULE = join(import.meta.dirname, '..', '..', '..');

describe('module.toml', () => {
  it('names the provider, the commands and one harness skill per target that exists', async () => {
    const m = await readManifest(MODULE);
    expect(m.name).toBe('deploy');
    expect(m.contributes.providers).toEqual([`${deployProvider.name}Provider`]);
    expect(m.contributes.commands).toEqual(['plan', 'apply', 'status', 'rollback', 'apps', 'services', 'tenant', 'backup', 'cloudflare-ips', 'static', 'run', 'runs', 'state'].map((v) => `lw ${deployCommand.name} ${v}`));
    const harness = m.contributes.harness as string[];
    const targets = Object.keys((new TargetManager({ default: 'fake', drivers: {} }, undefined as never) as unknown as { drivers: Record<string, unknown> }).drivers).filter((d) => d !== 'fake');
    expect(harness).toEqual(targets.map((t) => `skills/lw-deploy-${t}`));
    for (const item of harness) {
      const skill = join(MODULE, 'harness', item, 'SKILL.md');
      expect([skill, existsSync(skill)]).toEqual([skill, true]);
      const text = readFileSync(skill, 'utf8');
      expect(text).toMatch(new RegExp(`^---\\nname: ${item.split('/')[1]}\\ndescription: `));
      expect(text).not.toContain('\u2014');
    }
  });

  it('README and Terraform comments hold no em dash', () => {
    expect(readFileSync(join(MODULE, 'README.md'), 'utf8')).not.toContain('\u2014');
    const files = readdirSync(TERRAFORM_SOURCE, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
    expect(files.length).toBeGreaterThan(40);
    expect(files.filter((f) => /\u2014|__APP_NAME__/.test(readFileSync(join(f.parentPath, f.name), 'utf8'))).map((f) => f.name)).toEqual([]);
  });
});
