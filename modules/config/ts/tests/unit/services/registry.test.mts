import { readFileSync } from 'node:fs';
import { z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { defaultOf, defineConfigRegistry, exportConfigDocument, mergeConfigRegistries } from '../../../src/index.mts';
import { registry } from '../../support/registry.mts';
import { contractErrors, DOCUMENT_FIXTURE } from '../../support/paths.mts';
import { SHARE_FAMILY, scopedRegistry } from '../../support/scoped.mts';

const code = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

describe('defineConfigRegistry', () => {
  it('makes one key per leaf, and a refined object is one key', () => {
    expect([...registry.entries.keys()]).toEqual([
      'abuse.blocked_countries',
      'abuse.signup_limit_per_hour',
      'feed.banner',
      'feed.limits',
      'feed.mode',
      'worker.api_key',
      'worker.concurrency',
    ]);
    const limit = registry.entry('abuse.signup_limit_per_hour');
    expect(limit).toMatchObject({ module: 'abuse', scope: 'tenant', default: 20, summary: 'Most sign-ups from one address in one hour', secret: false, bootOnly: false });
    expect(limit.jsonSchema).toMatchObject({ type: 'integer', minimum: 0 });
    expect(limit.jsonSchema).not.toHaveProperty('scope');
    expect(registry.entry('worker.concurrency').bootOnly).toBe(true);
    expect(registry.entry('worker.api_key').secret).toBe(true);
  });

  it('throws config.key.unknown for a key that is not in the registry', () => {
    expect(code(() => registry.entry('abuse.nope'))).toBe('config.key.unknown');
  });

  it('takes the zod default when the defaults object has no value', () => {
    const r = defineConfigRegistry(z.object({ app: z.object({ size: z.number().default(3).describe('Size') }) }));
    expect(r.entry('app.size').default).toBe(3);
  });

  it('refuses a key with no default, a default that fails its schema, and a key with no summary', () => {
    expect(code(() => defineConfigRegistry(z.object({ app: z.object({ size: z.number().describe('Size') }) }), { app: {} }))).toBe('config.registry.default');
    expect(code(() => defineConfigRegistry(z.object({ app: z.object({ size: z.number().describe('Size') }) }), { app: { size: 'x' } }))).toBe('config.registry.default');
    expect(code(() => defineConfigRegistry(z.object({ app: z.object({ size: z.number() }) }), { app: { size: 1 } }))).toBe('config.registry.summary');
  });

  it('refuses a key outside a module section, a key in camelCase and a type that JSON cannot hold', () => {
    expect(code(() => defineConfigRegistry(z.object({ size: z.number().describe('Size') }), { size: 1 }))).toBe('config.registry.key');
    expect(code(() => defineConfigRegistry(z.object({ app: z.object({ bigSize: z.number().describe('Size') }) }), { app: { bigSize: 1 } }))).toBe(
      'config.registry.key',
    );
    expect(code(() => defineConfigRegistry(z.object({ app: z.object({ at: z.date().describe('When') }) }), { app: { at: new Date() } }))).toBe(
      'config.registry.type',
    );
  });

  it('merges registries and refuses a key in two of them', () => {
    const a = defineConfigRegistry(z.object({ a: z.object({ x: z.number().describe('X') }) }), { a: { x: 1 } });
    const b = defineConfigRegistry(z.object({ b: z.object({ y: z.number().describe('Y') }) }), { b: { y: 2 } });
    expect([...mergeConfigRegistries(a, b).entries.keys()]).toEqual(['a.x', 'b.y']);
    expect(code(() => mergeConfigRegistries(a, a))).toBe('config.registry.duplicate');
  });
});

describe('exportConfigDocument', () => {
  const doc = exportConfigDocument(registry);

  it('follows the config document contract schema', () => {
    expect(contractErrors(doc)).toBe('');
  });

  it('leaves out secret keys and marks boot-only keys with restart', () => {
    const keys = doc.entries.map((e) => e.key);
    expect(keys).not.toContain('worker.api_key');
    expect(JSON.stringify(doc)).not.toContain('placeholder-not-a-secret');
    expect(doc.entries.find((e) => e.key === 'worker.concurrency')).toMatchObject({ restart: true, default: 4 });
    expect(doc.entries.find((e) => e.key === 'abuse.signup_limit_per_hour')).toMatchObject({ scope: 'tenant', module: 'abuse', default: 20 });
    expect(doc.entries.find((e) => e.key === 'feed.banner')).toMatchObject({ default: null, schema: { type: ['string', 'null'] } });
  });

  it('matches the fixture that the Python tests read', () => {
    expect(JSON.parse(readFileSync(DOCUMENT_FIXTURE, 'utf8'))).toEqual(doc);
  });
});

describe('key families and custom scopes', () => {
  it('makes one entry per family and finds it from a member key', () => {
    const family = scopedRegistry.entry('proxy.share.webshare');
    expect(family).toMatchObject({ key: SHARE_FAMILY, module: 'proxy', family: true, scopes: ['account'], scope: 'global', default: 0.5 });
    expect(family.jsonSchema).toEqual({ type: 'number', minimum: 0, maximum: 1, description: 'The traffic share of one proxy provider' });
    expect(scopedRegistry.find('proxy.share')).toBeUndefined();
    expect(scopedRegistry.has('proxy.share.web-share')).toBe(true);
    expect(code(() => scopedRegistry.entry('proxy.shares.webshare'))).toBe('config.key.unknown');
  });

  it('sorts the scopes of a key and sets scope tenant when they hold tenant', () => {
    expect(scopedRegistry.entry('proxy.timeout_ms')).toMatchObject({ scopes: ['account', 'group', 'tenant'], scope: 'tenant', family: false });
    expect(scopedRegistry.entry('proxy.region')).toMatchObject({ scopes: [], scope: 'global' });
    expect(scopedRegistry.entry('proxy.timeout_ms').jsonSchema).not.toHaveProperty('scopes');
  });

  it('gives a plain key precedence over a family that matches it', () => {
    const r = defineConfigRegistry(z.object({ app: z.object({ '{name}': z.number().describe('Any'), fixed: z.string().describe('Fixed') }) }), {
      app: { '{name}': 1, fixed: 'x' },
    });
    expect(r.entry('app.fixed').key).toBe('app.fixed');
    expect(r.entry('app.other').key).toBe('app.{name}');
  });

  it('refuses a public family, a bad family segment and a scope that every key has', () => {
    const one = (schema: z.ZodType, name = 'x'): unknown => code(() => defineConfigRegistry(z.object({ app: z.object({ [name]: schema }) }), { app: { [name]: 1 } }));
    expect(one(z.number().describe('X').meta({ public: true }), '{n}')).toBe('config.registry.family');
    expect(one(z.number().describe('X'), '{Name}')).toBe('config.registry.key');
    expect(one(z.number().describe('X').meta({ scopes: ['machine'] }))).toBe('config.registry.scope');
    expect(one(z.number().describe('X').meta({ scopes: ['Account'] }))).toBe('config.registry.scope');
  });
});

describe('prefix family keys', () => {
  it('declares a family with a prefix_{name} segment and finds its members', () => {
    const recipes = defineConfigRegistry(z.object({ recipe: z.object({ 'auto_activate_{channel}': z.boolean().describe('Activate new recipes') }) }), {
      recipe: { 'auto_activate_{channel}': false },
    });
    expect(recipes.entry('recipe.auto_activate_email')).toMatchObject({ key: 'recipe.auto_activate_{channel}', family: true, default: false });
    expect(recipes.find('recipe.email')).toBeUndefined();
  });
});

describe('defineConfigRegistry member defaults and merge', () => {
  const retry = (meta: Record<string, unknown>) =>
    defineConfigRegistry(z.object({ retry: z.object({ limit: z.object({ '{kind}': z.number().int().min(0).describe('Retries').meta(meta) }) }) }), {
      retry: { limit: { '{kind}': 3 } },
    });

  it('gives a member its own default and the other members the family default', () => {
    const entry = retry({ defaults: { 'retry.limit.scan': 5 } }).entry('retry.limit.export');
    expect([defaultOf(entry, 'retry.limit.scan'), defaultOf(entry, 'retry.limit.export')]).toEqual([5, 3]);
    expect(entry.jsonSchema).not.toHaveProperty('defaults');
  });

  it('exports the member defaults and the merge of an entry into the document', () => {
    const doc = exportConfigDocument(retry({ defaults: { 'retry.limit.scan': 5 }, merge: 'min' }));
    expect(doc.entries[0]).toMatchObject({ key: 'retry.limit.{kind}', default: 3, defaults: { 'retry.limit.scan': 5 }, merge: 'min' });
  });

  it('refuses a member default outside the family or outside the schema', () => {
    expect(code(() => retry({ defaults: { 'retry.other.scan': 5 } }))).toBe('config.registry.defaults');
    expect(code(() => retry({ defaults: { 'retry.limit.scan': -1 } }))).toBe('config.registry.defaults');
    const plain = z.object({ retry: z.object({ max: z.number().describe('Retries').meta({ defaults: { 'retry.max': 1 } }) }) });
    expect(code(() => defineConfigRegistry(plain, { retry: { max: 3 } }))).toBe('config.registry.defaults');
  });

  it('refuses a merge on a key that is not a number', () => {
    expect(code(() => retry({ merge: 'sum' }))).toBe('config.registry.merge');
    const text = z.object({ feed: z.object({ mode: z.string().describe('Mode').meta({ merge: 'min' }) }) });
    expect(code(() => defineConfigRegistry(text, { feed: { mode: 'x' } }))).toBe('config.registry.merge');
    const nullable = z.object({ quota: z.object({ cap: z.number().nullable().describe('Cap').meta({ merge: 'max' }) }) });
    expect(code(() => defineConfigRegistry(nullable, { quota: { cap: null } }))).toBe('config.registry.merge');
  });
});
