import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import {
  assertKey,
  checkPresign,
  KEY_PATTERN,
  type KeyTemplate,
  keyTemplatesSchema,
  storageKey,
  TEMPLATE_NAME_PATTERN,
  TEMPLATE_PATTERN,
  withGeneration,
} from '../../../src/index.mts';
import { CONTENT_TYPE_PATTERN, KEY_NOT_PATTERN, TENANT_TEMPLATE_PATTERN } from '../../../src/services/keys.mts';
import { readFixture } from '../../support/emulators.mts';

interface KeyCase {
  name: string;
  template: string | KeyTemplate;
  vars: Record<string, string | number>;
  generation?: number;
  key?: string;
  error?: string;
}
interface GenerationCase {
  key: string;
  n: number;
  result?: string;
  error?: string;
}
interface RuleCase {
  name: string;
  template: KeyTemplate;
  request: { method: 'GET' | 'PUT'; expiresIn?: number; contentType?: string; contentLength?: number };
  expiresIn?: number;
  error?: string;
}
const CASES = readFixture<{ storageKey: KeyCase[]; withGeneration: GenerationCase[]; presignRules: RuleCase[] }>('keys/cases.json');

const SCHEMA_PATH = join(import.meta.dirname, '../../../../../../contracts/storage-keys.schema.json');
const SCHEMA = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof LaunchwrightError) return err.code;
    throw err;
  }
  return undefined;
}

describe('storageKey (fixtures/keys/cases.json, shared with Python)', () => {
  it('gives the key or the error code of every shared case', async () => {
    await sweep(CASES.storageKey, (c) => {
      const run = () => storageKey(c.template, c.vars, c.generation !== undefined ? { generation: c.generation } : {});
      expect(c.error ? codeOf(run) : run(), c.name).toBe(c.error ?? c.key);
    });
  });
});

describe('withGeneration', () => {
  it('gives the key with its generation or the error code of every shared case', async () => {
    await sweep(CASES.withGeneration, (c) => {
      const run = () => withGeneration(c.key, c.n);
      expect(c.error ? codeOf(run) : run(), `${c.key} with ${c.n}`).toBe(c.error ?? c.result);
    });
  });
});

describe('checkPresign', () => {
  it('gives the expiry or the error code of every shared case', async () => {
    await sweep(CASES.presignRules, (c) => {
      const def = keyTemplatesSchema.parse({ t: c.template }).t as KeyTemplate;
      const run = () => checkPresign(def, c.request);
      expect(c.error ? codeOf(run) : run(), c.name).toBe(c.error ?? c.expiresIn);
    });
  });
});

describe('the contract file', () => {
  it('has the patterns that the code uses', () => {
    expect(SCHEMA.properties.templates.propertyNames.pattern).toBe(TEMPLATE_NAME_PATTERN);
    expect(SCHEMA.$defs.template.properties.template.pattern).toBe(TEMPLATE_PATTERN);
    expect(SCHEMA.$defs.template.anyOf[2].properties.template.pattern).toBe(TENANT_TEMPLATE_PATTERN);
    expect(SCHEMA.$defs.key.pattern).toBe(KEY_PATTERN);
    expect(SCHEMA.$defs.key.not.pattern).toBe(KEY_NOT_PATTERN);
    expect(SCHEMA.$defs.presignRule.properties.contentTypes.items.pattern).toBe(CONTENT_TYPE_PATTERN);
  });

  it('accepts its examples in the zod mirror, and the keys that the examples make are valid', () => {
    for (const example of SCHEMA.examples) {
      const templates = keyTemplatesSchema.parse(example.templates);
      for (const t of Object.values(templates)) {
        const key = storageKey(t, { tenant: 't1', module: 'media', id: 42 }, t.generation ? { generation: 1 } : {});
        expect(assertKey(key)).toBe(key);
      }
    }
  });

  it('agrees with ajv on templates', () => {
    const requireFromPackage = createRequire(join(import.meta.dirname, '../../../package.json'));
    const { Ajv2020 } = requireFromPackage('ajv/dist/2020') as {
      Ajv2020: new (o: object) => { compile(s: object): ((d: unknown) => boolean) };
    };
    const validate = new Ajv2020({ strict: true }).compile(SCHEMA);
    const docs = [
      { templates: { 'media.poster': { template: '{tenant}/{module}/{id}/poster.jpg', visibility: 'public', generation: true } } },
      { templates: { 'Bad.Name': { template: '{tenant}/a.jpg', visibility: 'public' } } },
      { templates: { a: { template: '{tenant}/{User}/a.jpg', visibility: 'public' } } },
      { templates: { a: { template: '{tenant}/{day}/.cache/v=2/a.jpg', visibility: 'public' } } },
      { templates: { a: { template: '{tenant}/../a.jpg', visibility: 'public' } } },
      { templates: { a: { template: '{tenant}/a.jpg', visibility: 'secret' } } },
      { templates: { a: { template: '{tenant}/a.jpg', visibility: 'public', extra: 1 } } },
      { templates: { a: { template: '{tenant}/a.jpg', visibility: 'public', presign: { put: { maxTtlSeconds: 0 } } } } },
      { templates: { a: { template: '{tenant}/Exports/Q4.CSV', visibility: 'private' } } },
      { templates: { a: { template: '{tenant}/My Exports/a.csv', visibility: 'private' } } },
      { templates: { a: { template: 'Assets/{id}/logo.svg', visibility: 'private', scope: 'global' } } },
      { templates: { a: { template: 'assets/{id}/logo.svg', visibility: 'private' } } },
      { templates: { a: { template: 'assets/{id}/logo.svg', visibility: 'private', scope: 'tenant' } } },
      { templates: { a: { template: '{tenantId}/a.jpg', visibility: 'private' } } },
      { templates: { a: { template: '{tenant}', visibility: 'private', scope: 'tenant' } } },
      { templates: { a: { template: 'assets/a.jpg', visibility: 'public', scope: 'region' } } },
    ];
    for (const doc of docs) {
      expect(keyTemplatesSchema.safeParse(doc.templates).success, JSON.stringify(doc)).toBe(validate(doc));
    }
  });

  it('agrees with ajv on keys with an equals sign, a leading dot and a zero generation', () => {
    const requireFromPackage = createRequire(join(import.meta.dirname, '../../../package.json'));
    const { Ajv2020 } = requireFromPackage('ajv/dist/2020') as {
      Ajv2020: new (o: object) => { compile(s: object): ((d: unknown) => boolean) };
    };
    const validate = new Ajv2020({ strict: true }).compile({ ...SCHEMA.$defs.key, $schema: SCHEMA.$schema });
    const keys = { 't1/dt=2026-11-20/a.parquet': true, 't1/.thumbs/a.jpg': true, '.well-known/x': true, 't1/..': false, 't1/./a': false, '../a': false, 't1/.g0/a.jpg': false, 't1/a.g0': false };
    for (const [key, valid] of Object.entries(keys)) {
      expect(validate(key), key).toBe(valid);
      expect(codeOf(() => assertKey(key)), key).toBe(valid ? undefined : 'storage.key.invalid');
    }
  });

  it('refuses a private template that does not start with {tenant}', () => {
    expect(keyTemplatesSchema.safeParse({ a: { template: 'shared/{id}/a.jpg', visibility: 'private' } }).success).toBe(false);
    expect(keyTemplatesSchema.safeParse({ a: { template: 'shared/{id}/a.jpg', visibility: 'private', scope: 'tenant' } }).success).toBe(false);
    expect(keyTemplatesSchema.safeParse({ a: { template: 'shared/{id}/a.jpg', visibility: 'public' } }).success).toBe(true);
  });

  it('accepts a private template without {tenant} when its scope is global', () => {
    expect(keyTemplatesSchema.safeParse({ a: { template: 'Assets/{id}/logo.svg', visibility: 'private', scope: 'global' } }).success).toBe(true);
  });
});
