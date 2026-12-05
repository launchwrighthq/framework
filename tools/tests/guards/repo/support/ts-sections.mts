import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { z } from '@launchwrighthq/kernel';
import { ROOT } from '../../../../repo/framework-config.mts';

export const MODULES = join(ROOT, 'modules');
const DECLARATION = /config:\s*\{\s*section:\s*'([^']+)',\s*schema:\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/;

/** Each TS section with its zod schema, from the `config` of each module provider. */
export async function tsSections(): Promise<Record<string, z.ZodType>> {
  const found: Record<string, z.ZodType> = {};
  for (const module of readdirSync(MODULES)) {
    let provider: string;
    try {
      provider = readFileSync(join(MODULES, module, 'ts', 'src', 'provider.mts'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const match = DECLARATION.exec(provider);
    if (!match) continue;
    const [, section, name] = match as unknown as [string, string, string];
    const config = (await import(pathToFileURL(join(MODULES, module, 'ts', 'src', 'config.mts')).href)) as Record<string, unknown>;
    if (config[name] === undefined) throw new Error(`modules/${module}/ts/src/config.mts does not export ${name}`);
    found[section] = config[name] as z.ZodType;
  }
  return found;
}
