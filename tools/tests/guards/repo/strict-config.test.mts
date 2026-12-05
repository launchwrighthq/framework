// Every object of a module config schema refuses a key it does not declare, so a typo fails the
// boot with `config.key.unknown`. A section that feeds a provider body passes its `extra` key
// through. `OPEN` lists the objects that stay open, each with the schema that checks the rest.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openObjects, type z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const MODULES = join(ROOT, 'modules');

/** `<module> <export> <path>` patterns of the objects that stay open, with the reason. */
const OPEN: Record<string, string> = {
  'env envStore (section)': 'the agent-harness engine owns the keys of each store kind',
  'env envNamedStore (section)': 'the agent-harness engine owns the keys of each store kind',
  'env envConfig store': 'the agent-harness engine owns the keys of each store kind',
  'env envConfig stores.*': 'the agent-harness engine owns the keys of each store kind',
  'proxy proxyConfig profiles.*': 'the proxy driver of the profile checks its own keys at boot',
  'edge edgeConfig capabilities.*': 'each capability driver reads its part of the selection and of the shared provider config',
  'ops statusAccount (section)': 'the status driver of the account checks its own keys',
  'ops opsConfig status.accounts.*': 'the status driver of the account checks its own keys',
  'qa qaConfig *': 'the qa-engine package owns the qa section schema',
};

function isSchema(value: unknown): value is z.ZodType {
  return typeof value === 'object' && value !== null && '_zod' in value;
}

function matches(pattern: string, entry: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.()]/g, '\\$&').replaceAll('*', '[^ ]*')}$`);
  return re.test(entry);
}

/** `<module> <export> <path>` of each open object of the schemas that each config.mts exports. */
async function openEntries(): Promise<string[]> {
  const out: string[] = [];
  for (const module of readdirSync(MODULES).sort()) {
    const file = join(MODULES, module, 'ts', 'src', 'config.mts');
    if (!existsSync(file)) continue;
    const exports = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    for (const [name, value] of Object.entries(exports)) {
      if (isSchema(value)) out.push(...openObjects(value).map((path) => `${module} ${name} ${path}`));
    }
  }
  return out;
}

describe('strict config', () => {
  it('refuses unknown keys in every object of a module config schema', async () => {
    const open = await openEntries();
    expect(open.filter((entry) => !Object.keys(OPEN).some((pattern) => matches(pattern, entry)))).toEqual([]);
  });

  it('keeps each entry of the open register in use', async () => {
    const open = await openEntries();
    expect(Object.keys(OPEN).filter((pattern) => !open.some((entry) => matches(pattern, entry)))).toEqual([]);
  });
});
