// Every object of a driver config schema refuses a key it does not declare, so a typo under
// `<kind>.drivers.<name>` fails the boot with `config.key.unknown`. The guard reads each schema
// that a driver file parses its config with, and each exported `*Config` schema of a driver file.
// `OPEN` lists the objects that stay open, each with the reason.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openObjects, type z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

const MODULES = join(ROOT, 'modules');
const PARSE = /\b([A-Za-z_][A-Za-z0-9_]*)\.(?:parse|safeParse)\((?:cfg|settings)\b/g;

/** `<file> <export> <path>` patterns of the objects that stay open, with the reason. */
const OPEN: Record<string, string> = {
  'deploy/ts/src/drivers/target/* * *': 'the deploy service builds the target settings from targets.toml and adds its own keys',
  'deploy/ts/src/drivers/step/infra.mts infraStepConfig state*': 'the state driver checks its settings and refuses an unknown one, and each mirror driver reads the settings it needs',
  'edge/ts/src/drivers/* config (section)': 'each capability parses its part of the shared provider config',
  'payments/ts/src/drivers/payment/google-play.mts googlePlayPaymentConfig serviceAccount': 'a Google service account file carries more keys than the driver reads',
  'secrets/ts/src/drivers/store/instance.mts instanceConfig (section)': 'the keys it does not read go to the store driver, which refuses an unknown one',
  'edge/ts/src/drivers/signedUrl/bunny.mts verifyConfig (section)': 'the bunny signedUrl driver reads one part of the shared provider config',
};

function driverFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return driverFiles(path);
    return name.endsWith('.mts') ? [path] : [];
  });
}

function isSchema(value: unknown): value is z.ZodType {
  return typeof value === 'object' && value !== null && '_zod' in value;
}

function matches(pattern: string, entry: string): boolean {
  return new RegExp(`^${pattern.replace(/[.()]/g, '\\$&').replaceAll('*', '[^ ]*')}$`).test(entry);
}

interface Scan {
  open: string[];
  unexported: string[];
}

/** The schema names that a driver file parses its config with, and that it defines itself. */
function parsedNames(source: string): string[] {
  const names = [...source.matchAll(PARSE)].map((m) => m[1]!);
  return [...new Set(names)].filter((n) => new RegExp(`^(?:export )?const ${n}\\b`, 'm').test(source));
}

async function scan(): Promise<Scan> {
  const out: Scan = { open: [], unexported: [] };
  for (const module of readdirSync(MODULES).sort()) {
    const dir = join(MODULES, module, 'ts', 'src', 'drivers');
    let files: string[];
    try {
      files = driverFiles(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    for (const file of files.sort()) {
      const rel = relative(MODULES, file);
      const exports = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
      const parsed = parsedNames(readFileSync(file, 'utf8'));
      out.unexported.push(...parsed.filter((n) => !(n in exports)).map((n) => `${rel} ${n}`));
      const names = new Set([...parsed.filter((n) => n in exports), ...Object.keys(exports).filter((n) => n.endsWith('Config'))]);
      for (const name of names) {
        const schema = exports[name];
        if (isSchema(schema)) out.open.push(...openObjects(schema).map((path) => `${rel} ${name} ${path}`));
      }
    }
  }
  return out;
}

describe('strict driver config', () => {
  it('exports each schema that a driver file parses its config with', async () => {
    expect((await scan()).unexported).toEqual([]);
  });

  it('refuses unknown keys in every object of a driver config schema', async () => {
    const { open } = await scan();
    expect(open.filter((entry) => !Object.keys(OPEN).some((pattern) => matches(pattern, entry)))).toEqual([]);
  });

  it('keeps each entry of the open register in use', async () => {
    const { open } = await scan();
    expect(Object.keys(OPEN).filter((pattern) => !open.some((entry) => matches(pattern, entry)))).toEqual([]);
  });
});
