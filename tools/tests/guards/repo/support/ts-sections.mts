import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { z } from '@launchwrighthq/kernel';
import { ROOT } from '../../../../repo/framework-config.mts';

export const MODULES = join(ROOT, 'modules');
const DECLARATION = /config:\s*\{\s*section:\s*'([^']+)',\s*schema:\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/;

/** The folders of a module that can hold a provider: `ts/src` and each folder right below it. */
function providerFolders(module: string): string[] {
  const src = join(MODULES, module, 'ts', 'src');
  if (!existsSync(src)) return [];
  const below = readdirSync(src, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(src, e.name));
  return [src, ...below].filter((dir) => existsSync(join(dir, 'provider.mts')));
}

/** The schema export `name` of the `config.mts` next to the provider, else of `ts/src/config.mts`. */
async function schemaOf(module: string, dir: string, name: string): Promise<z.ZodType> {
  const src = join(MODULES, module, 'ts', 'src');
  for (const file of [join(dir, 'config.mts'), join(src, 'config.mts')]) {
    if (!existsSync(file)) continue;
    const config = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    if (config[name] !== undefined) return config[name] as z.ZodType;
  }
  throw new Error(`modules/${module}/ts/src: no config.mts next to the provider or in src exports ${name}`);
}

/** Each TS section with its zod schema, from the `config` of each module provider. */
export async function tsSections(): Promise<Record<string, z.ZodType>> {
  const found: Record<string, z.ZodType> = {};
  for (const module of readdirSync(MODULES)) {
    for (const dir of providerFolders(module)) {
      const match = DECLARATION.exec(readFileSync(join(dir, 'provider.mts'), 'utf8'));
      if (!match) continue;
      const [, section, name] = match as unknown as [string, string, string];
      found[section] = await schemaOf(module, dir, name);
    }
  }
  return found;
}
