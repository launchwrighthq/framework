import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type ConfigDocumentEntry, defaultOf, defineConfigRegistry, mergeConfigRegistries, pythonConfigRegistry, readConfigDocument, withPythonKeys } from '../../../src/index.mts';
import { BATCH_KEY, DAILY_FAMILY, DAILY_KEY, dailyEntry, LIMIT_FAMILY, projectDocument, pythonEntries, writeDocument } from '../../support/python-document.mts';
import { registry } from '../../support/registry.mts';

const emptyRegistry = defineConfigRegistry(z.object({}));
const section = { pythonKeys: ['app.keys'], document: 'contracts/config.json' };

const row = (overrides: Partial<ConfigDocumentEntry>): ConfigDocumentEntry => ({ ...(pythonEntries[0] as ConfigDocumentEntry), ...overrides });

describe('pythonConfigRegistry', () => {
  it('takes only the entries that the TS export does not hold', () => {
    const py = pythonConfigRegistry(registry, projectDocument(registry));
    expect([...py.entries.keys()]).toEqual([BATCH_KEY, LIMIT_FAMILY]);
  });

  it('gives each Python entry its flags, scopes and default', () => {
    const py = pythonConfigRegistry(registry, projectDocument(registry));
    expect(py.entry(BATCH_KEY)).toMatchObject({ module: 'gpu', default: 8, defaultInput: 8, bootOnly: true, scope: 'global', scopes: [], family: false, python: true, secret: false });
    expect(py.entry('gpu.limit.sdxl')).toMatchObject({ key: LIMIT_FAMILY, family: true, scope: 'tenant', scopes: ['account', 'tenant'] });
    expect(py.entry(BATCH_KEY).jsonSchema).toEqual(pythonEntries[0]?.schema);
  });

  it('checks a value against the JSON Schema of the entry', () => {
    const { schema } = pythonConfigRegistry(registry, projectDocument(registry)).entry(BATCH_KEY);
    expect(schema.safeParse(16)).toMatchObject({ success: true, data: 16 });
    const bad = schema.safeParse(0);
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe('must be >= 1');
    expect(schema.safeParse('8').success).toBe(false);
  });

  it('refuses a schema that ajv cannot compile and a default that fails it', () => {
    const doc = (entry: ConfigDocumentEntry) => ({ version: 1 as const, entries: [entry] });
    expect(() => pythonConfigRegistry(emptyRegistry, doc(row({ schema: { type: 'nope' } })))).toThrow(expect.objectContaining({ code: 'config.registry.type', context: { key: BATCH_KEY } }));
    expect(() => pythonConfigRegistry(emptyRegistry, doc(row({ default: 0 })))).toThrow(expect.objectContaining({ code: 'config.registry.default' }));
    const noDefault = row({});
    delete noDefault.default;
    expect(() => pythonConfigRegistry(emptyRegistry, doc(noDefault))).toThrow(expect.objectContaining({ code: 'config.registry.default' }));
  });

  it('fails with config.key.duplicate for a key that TS and Python both declare', () => {
    const py = pythonConfigRegistry(emptyRegistry, { version: 1, entries: [row({ key: 'feed.mode', module: 'feed', schema: { type: 'string' }, default: 'fast' })] });
    expect(() => mergeConfigRegistries(registry, py)).toThrow(expect.objectContaining({ code: 'config.key.duplicate', context: { key: 'feed.mode' } }));
  });
});

describe('a Python family whose schema is an anyOf', () => {
  const entry = pythonConfigRegistry(emptyRegistry, { version: 1, entries: [dailyEntry] }).entry(DAILY_KEY);

  it.each([[{ amount: '20', currency: 'USD' }], ['none'], [null]])('accepts %j as the value of a member key', (value) => {
    expect(entry).toMatchObject({ key: DAILY_FAMILY, scopes: ['environment'] });
    expect(entry.schema.safeParse(value)).toMatchObject({ success: true, data: value });
  });

  it.each([['all'], [20], [{ amount: '20' }], [{ amount: 20, currency: 'USD' }]])('refuses %j as the value of a member key', (value) => {
    expect(entry.schema.safeParse(value).success).toBe(false);
  });
});

describe('withPythonKeys', () => {
  it('joins the Python keys of the document file with the TS registry', async () => {
    const root = await tmpDir();
    await writeDocument(join(root, 'contracts/config.json'), projectDocument(registry));
    const merged = withPythonKeys(registry, { root, section });
    expect(merged.entry(BATCH_KEY).python).toBe(true);
    expect(merged.entry('feed.mode')).toBe(registry.entry('feed.mode'));
  });

  it('returns the TS registry without pythonKeys or without the file', async () => {
    const root = await tmpDir();
    expect(withPythonKeys(registry, { root, section })).toBe(registry);
    await writeDocument(join(root, 'contracts/config.json'), projectDocument(registry));
    expect(withPythonKeys(registry, { root, section: { ...section, pythonKeys: [] } })).toBe(registry);
  });

  it('fails with config.key.duplicate for a Python entry of a secret TS key', async () => {
    const root = await tmpDir();
    const secret = row({ key: 'worker.api_key', module: 'worker', schema: { type: 'string' }, default: 'x' });
    await writeDocument(join(root, 'contracts/config.json'), projectDocument(registry, [secret]));
    expect(() => withPythonKeys(registry, { root, section })).toThrow(expect.objectContaining({ code: 'config.key.duplicate', context: { key: 'worker.api_key' } }));
  });
});

describe('readConfigDocument', () => {
  it('refuses a file that is not a config document', async () => {
    const root = await tmpDir();
    const file = join(root, 'config.json');
    await writeFile(file, '{"version": 2, "entries": []}');
    expect(() => readConfigDocument(file)).toThrow(expect.objectContaining({ code: 'config.document.invalid' }));
    await writeFile(file, 'not json');
    expect(() => readConfigDocument(file)).toThrow(expect.objectContaining({ code: 'config.document.invalid' }));
    expect(readConfigDocument(join(root, 'missing.json'))).toBeUndefined();
  });
});

describe('Python family parts', () => {
  it('refuses a member key whose part is outside the parts of the entry', () => {
    const doc = { version: 1 as const, entries: [row({ key: LIMIT_FAMILY, schema: { type: 'integer' }, default: 2, parts: { model: ['sdxl', 'flux'] } })] };
    const py = pythonConfigRegistry(emptyRegistry, doc);
    expect(py.entry('gpu.limit.sdxl')).toMatchObject({ key: LIMIT_FAMILY, parts: { model: ['flux', 'sdxl'] } });
    expect(() => py.entry('gpu.limit.bogus')).toThrow(expect.objectContaining({ code: 'config.key.unknown', context: { key: 'gpu.limit.bogus' } }));
  });
});

describe('pythonConfigRegistry member defaults and merge', () => {
  const doc = (entry: ConfigDocumentEntry) => ({ version: 1 as const, entries: [entry] });
  const family = row({ key: 'gpu.cap.{model}', schema: { type: 'integer', minimum: 1 }, default: 4, restart: false });

  it('reads the member defaults and the merge of a Python entry', () => {
    const py = pythonConfigRegistry(emptyRegistry, doc({ ...family, defaults: { 'gpu.cap.sdxl': 2 }, merge: 'min' }));
    const entry = py.entry('gpu.cap.flux');
    expect([defaultOf(entry, 'gpu.cap.sdxl'), defaultOf(entry, 'gpu.cap.flux'), entry.merge]).toEqual([2, 4, 'min']);
  });

  it('refuses a member default that fails the schema and a merge on a string', () => {
    expect(() => pythonConfigRegistry(emptyRegistry, doc({ ...family, defaults: { 'gpu.cap.sdxl': 0 } }))).toThrow(expect.objectContaining({ code: 'config.registry.defaults' }));
    expect(() => pythonConfigRegistry(emptyRegistry, doc(row({ schema: { type: 'string' }, default: 'x', merge: 'max' })))).toThrow(expect.objectContaining({ code: 'config.registry.merge' }));
  });
});
