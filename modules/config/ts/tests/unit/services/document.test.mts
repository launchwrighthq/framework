import { describe, expect, it } from 'vitest';
import { type ConfigDocument, type ConfigDocumentEntry, configDocumentDrift, configDocumentText, exportConfigDocument, mergeConfigDocuments } from '../../../src/index.mts';
import { contractErrors } from '../../support/paths.mts';
import { SHARE_FAMILY, scopedRegistry } from '../../support/scoped.mts';

const pythonDoc: ConfigDocument = {
  version: 1,
  entries: [{ key: 'gpu.batch_size', module: 'gpu', scope: 'global', schema: { type: 'integer' }, default: 8, summary: 'Images in one batch' }],
};

describe('exportConfigDocument', () => {
  it('writes the family pattern and the custom scopes of each key', () => {
    expect(exportConfigDocument(scopedRegistry).entries).toEqual([
      { key: 'proxy.region', module: 'proxy', scope: 'global', schema: { type: 'string', description: 'The proxy region' }, default: 'eu', summary: 'The proxy region' },
      {
        key: SHARE_FAMILY,
        module: 'proxy',
        scope: 'global',
        scopes: ['account'],
        schema: { type: 'number', minimum: 0, maximum: 1, description: 'The traffic share of one proxy provider' },
        default: 0.5,
        summary: 'The traffic share of one proxy provider',
      },
      {
        key: 'proxy.timeout_ms',
        module: 'proxy',
        scope: 'tenant',
        scopes: ['account', 'group', 'tenant'],
        schema: { type: 'integer', minimum: 1, maximum: 9007199254740991, description: 'The proxy timeout' },
        default: 1000,
        summary: 'The proxy timeout',
      },
    ]);
  });

  it('writes a document with a family and custom scopes that follows the contract', () => {
    expect(contractErrors(mergeConfigDocuments(exportConfigDocument(scopedRegistry), pythonDoc))).toBe('');
  });

  it('refuses a scopes list with global or machine under the contract', () => {
    const doc = { version: 1, entries: [{ ...pythonDoc.entries[0], scopes: ['machine'] }] };
    expect(contractErrors(doc)).not.toBe('');
  });
});

describe('mergeConfigDocuments', () => {
  it('joins the entries of each document sorted by key', () => {
    const merged = mergeConfigDocuments(exportConfigDocument(scopedRegistry), pythonDoc);
    expect(merged.entries.map((e) => e.key)).toEqual(['gpu.batch_size', 'proxy.region', SHARE_FAMILY, 'proxy.timeout_ms']);
  });

  it('throws config.registry.duplicate for a key in two documents', () => {
    expect(() => mergeConfigDocuments(pythonDoc, pythonDoc)).toThrow(expect.objectContaining({ code: 'config.registry.duplicate', context: { key: 'gpu.batch_size' } }));
  });
});

describe('configDocumentText', () => {
  it('writes JSON with two spaces and a final newline', () => {
    expect(configDocumentText(pythonDoc)).toBe(`${JSON.stringify(pythonDoc, null, 2)}\n`);
  });
});

describe('configDocumentDrift', () => {
  const doc = mergeConfigDocuments(exportConfigDocument(scopedRegistry), pythonDoc);
  const batch = pythonDoc.entries[0] as ConfigDocumentEntry;

  it('finds no drift in the text that configDocumentText gives', () => {
    expect(configDocumentDrift(doc, configDocumentText(doc))).toBeUndefined();
  });

  it('names the missing, extra and changed keys of a stale file', () => {
    const changed = exportConfigDocument(scopedRegistry).entries.map((entry) => (entry.key === 'proxy.region' ? { ...entry, default: 'us' } : entry));
    const stale: ConfigDocument = { version: 1, entries: [...changed, { ...batch, key: 'gpu.old' }] };
    expect(configDocumentDrift(doc, configDocumentText(stale))).toBe('misses gpu.batch_size; has the extra keys gpu.old; differs at proxy.region');
  });

  it('reports a missing file, a file that is not JSON and a change of format', () => {
    expect(configDocumentDrift(doc, undefined)).toBe('does not exist');
    expect(configDocumentDrift(doc, 'nope')).toBe('is not JSON');
    expect(configDocumentDrift(doc, JSON.stringify(doc))).toBe('differs in format or key order');
  });
});
