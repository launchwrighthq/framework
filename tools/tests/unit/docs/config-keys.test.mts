import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from '@launchwrighthq/kernel';
import { chooseConfigExport, configTable, joinConfig, readmeMeanings, schemaKeys } from '../../../docs/config-keys.mts';
import { readModule } from '../../../docs/sources.mts';

const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/docs');
const MINI = resolve(FIXTURES, 'mini-repo');
const MISSING = resolve(FIXTURES, 'missing-meaning');
const BAD = resolve(FIXTURES, 'bad-config');

describe('schemaKeys', () => {
  it('flattens nested objects into dotted paths', () => {
    const keys = schemaKeys(z.object({ worker: z.object({ pollMs: z.number().default(1000) }).prefault({}) }));
    expect(keys).toEqual([{ path: 'worker.pollMs', type: 'number', default: '1000', required: false }]);
  });
  it('stops at a record with a name segment', () => {
    expect(schemaKeys(z.object({ drivers: z.record(z.string(), z.unknown()).default({}) }))[0]?.path).toBe('drivers.<name>');
  });
  it('joins enum values with a bar', () => {
    expect(schemaKeys(z.object({ mode: z.enum(['a', 'b']) }))[0]?.type).toBe('a | b');
  });
});

describe('schemaKeys required', () => {
  it('marks a key required when it has no default and no optional mark', () => {
    expect(schemaKeys(z.object({ secret: z.string() }))[0]?.required).toBe(true);
  });
  it('marks an optional key without a default as not required', () => {
    const [key] = schemaKeys(z.object({ baseUrl: z.string().optional() }));
    expect([key?.required, key?.default]).toEqual([false, null]);
  });
  it('marks a key with a default as not required', () => {
    expect(schemaKeys(z.object({ mode: z.string().default('a') }))[0]?.required).toBe(false);
  });
  it('marks a required key under an optional object as not required', () => {
    const keys = schemaKeys(z.object({ edge: z.object({ host: z.string() }).optional() }));
    expect(keys.map((k) => [k.path, k.required])).toEqual([['edge.host', false]]);
  });
  it('keeps a required key under a required object required', () => {
    const keys = schemaKeys(z.object({ mail: z.object({ from: z.string() }) }));
    expect(keys.map((k) => [k.path, k.required])).toEqual([['mail.from', true]]);
  });
});

describe('schemaKeys custom types', () => {
  it('names a custom type leaf as custom', () => {
    expect(schemaKeys(z.object({ hook: z.custom<() => void>() }))).toEqual([{ path: 'hook', type: 'custom', default: null, required: true }]);
  });
});

describe('chooseConfigExport', () => {
  const one = z.object({ a: z.string() });
  it('takes the export named for the module', () => {
    const named = z.object({ b: z.string() });
    expect(chooseConfigExport('ai-media', { other: one, aiMediaConfig: named })).toBe(named);
  });
  it('takes the single zod object when no name matches', () => {
    expect(chooseConfigExport('config', { configSection: one, helper: 1 })).toBe(one);
  });
  it('refuses two zod objects with no matching name', () => {
    expect(() => chooseConfigExport('x', { a: one, b: z.object({}) })).toThrow(
      'x: ts/src/config.mts exports no xConfig and no single zod object',
    );
  });
});

describe('readmeMeanings', () => {
  it('reads a comma list of record keys from one row', () => {
    const md = '## Config keys\n\n| Key | Default | Meaning |\n|---|---|---|\n| `methods.default`, `methods.drivers.<name>` | x | The methods. |\n';
    expect([...readmeMeanings(md).meanings.keys()]).toEqual(['methods.default', 'methods.drivers.<name>']);
  });
  it('lists a row with no backticked key as unread', () => {
    const md = '## Config keys\n\n| Key | Meaning |\n|---|---|\n| none | Nothing. |\n';
    expect(readmeMeanings(md).unread).toEqual(['none']);
  });
});

describe('configTable', () => {
  it('joins every schema key with its meaning row', async () => {
    const table = await configTable(await readModule(MINI, 'alpha'));
    expect(table.errors).toEqual([]);
    expect(table.rows.map((row) => `${row.path}=${row.meaning}`)).toEqual([
      'default=The driver in use.',
      'drivers.<name>=The config of each driver.',
      'store.ttlMs=The life of a stored item.',
    ]);
  });
  it('gives no table for a module without a config file', async () => {
    expect(await configTable(await readModule(MINI, 'beta'))).toEqual({ rows: [], errors: [] });
  });
  it('names a key with no meaning row', async () => {
    const alpha = await readModule(MISSING, 'alpha');
    expect((await configTable(alpha)).errors).toContain('alpha: config key `store.ttlMs` has no meaning row in README.md');
  });
  it('names a meaning row with no schema key', async () => {
    const alpha = await readModule(MISSING, 'alpha');
    expect((await configTable(alpha)).errors).toContain('alpha: README.md names `ghost`, which the config schema lacks');
  });
  it('names a schema that cannot convert to JSON Schema', async () => {
    const broken = await readModule(BAD, 'broken');
    expect((await configTable(broken)).errors).toEqual([
      'broken: brokenConfig cannot convert to JSON Schema: fixture cannot convert',
    ]);
  });
  it('names a README config row that cannot be read', async () => {
    const unreadable = await readModule(BAD, 'unreadable');
    expect((await configTable(unreadable)).errors).toEqual([
      'unreadable: README.md config row cannot be read: plain words',
    ]);
  });
});

const schemaKey = (path: string): { path: string; type: string; default: string | null; required: boolean } => ({ path, type: 'string', default: null, required: true });
const readme = (...rows: string[]): string => `## Config\n\n| Key | Default | Meaning |\n|---|---|---|\n${rows.join('\n')}\n`;
const join = (module: string, paths: string[], md: string): ReturnType<typeof joinConfig> =>
  joinConfig(module, paths.map(schemaKey), readmeMeanings(md).meanings);
const pairs = (rows: { path: string; meaning: string }[]): string[] => rows.map((r) => `${r.path}=${r.meaning}`);

describe('README config notation', () => {
  it('reads a bracket name as a dotted path', () => {
    const md = readme("| `targets['devbox-ssh']`, `targets[\"x\"]` | none | Targets. |");
    expect([...readmeMeanings(md).meanings.keys()]).toEqual(['targets.devbox-ssh', 'targets.x']);
  });
  it('continues the previous path of a cell at its last segment', () => {
    const md = readme('| `risk.thresholds.allow`, `.review`, `.block` | 0 | Scores. |', '| `a.b`, `.c`, `.d.e` | 1 | More. |');
    expect([...readmeMeanings(md).meanings.keys()]).toEqual([
      'risk.thresholds.allow', 'risk.thresholds.review', 'risk.thresholds.block', 'a.b', 'a.c', 'a.d.e',
    ]);
  });
  it('drops the module section prefix when the schema has no such top segment', () => {
    const md = readme('| `cache.default` | memory | The driver. |');
    expect(pairs(join('cache', ['default'], md).rows)).toEqual(['default=The driver.']);
  });
  it('keeps the section prefix when the schema has that top segment', () => {
    const md = readme('| `cache.default` | memory | The driver. |');
    expect(join('cache', ['cache.default'], md).errors).toEqual([]);
  });
  it('camel-cases a module name for the section prefix', () => {
    const md = readme('| `aiMedia.default` | x | The driver. |');
    expect(join('ai-media', ['default'], md).errors).toEqual([]);
  });
  it('drops the parent section and key of an extension module', () => {
    const md = readme('| `qa.intake.default` | github | The driver. |', '| `qa.intake.drivers.<n>` | none | Drivers. |');
    const out = join('qa-intake', ['default', 'drivers.<name>'], md);
    expect(out.errors).toEqual([]);
    expect(pairs(out.rows)).toEqual(['default=The driver.', 'drivers.<name>=Drivers.']);
  });
  it('gives a placeholder row meaning to each schema path that it matches', () => {
    const md = readme('| `<kind>.default` | x | Kind default. |', '| `<kind>.drivers.<name>` | x | Kind driver. |', '| `stt.default` | x | Own row. |');
    const out = join('ai-media', ['stt.default', 'tts.default', 'stt.drivers.<name>'], md);
    expect(out.errors).toEqual([]);
    expect(pairs(out.rows)).toEqual(['stt.default=Own row.', 'tts.default=Kind default.', 'stt.drivers.<name>=Kind driver.']);
  });
  it('renders a record inner path as an extra row with empty type and default', () => {
    const md = readme('| `drivers.<name>`, `trainer.drivers.<name>` | {} | Drivers. |', '| `drivers.s3.endpoint` | none | The store URL. |', '| `trainer.drivers.<name>.cwd` | x | The folder. |');
    const out = join('x', ['drivers.<name>', 'trainer.drivers.<name>'], md);
    expect(out.errors).toEqual([]);
    expect(out.rows.slice(2)).toEqual([
      { path: 'drivers.s3.endpoint', type: '', default: '', required: false, meaning: 'The store URL.' },
      { path: 'trainer.drivers.<name>.cwd', type: '', default: '', required: false, meaning: 'The folder.' },
    ]);
  });
  it('gives a parent row meaning to children without a row', () => {
    const md = readme('| `scopes.aliases` | {} | Aliases. |', '| `scopes.aliases.x` | none | Own. |');
    const out = join('api', ['scopes.aliases.x', 'scopes.aliases.y', 'scopes.aliases.<name>'], md);
    expect(out.errors).toEqual([]);
    expect(pairs(out.rows)).toEqual(['scopes.aliases.x=Own.', 'scopes.aliases.y=Aliases.', 'scopes.aliases.<name>=Aliases.']);
  });
  it('keeps the lacks error for a path that no rule matches', () => {
    const md = readme('| `ghost.deep` | x | Nothing. |', '| `drivers.s3` | x | A concrete name only. |');
    expect(join('x', ['drivers.<name>'], md).errors).toEqual([
      'x: config key `drivers.<name>` has no meaning row in README.md',
      'x: README.md names `ghost.deep`, which the config schema lacks',
      'x: README.md names `drivers.s3`, which the config schema lacks',
    ]);
  });
});
