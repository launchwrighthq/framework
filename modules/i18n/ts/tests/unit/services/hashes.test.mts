import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkCatalogs, driftedKeys, fnv1a, missingKeys, sourceHashes } from '../../../src/index.mts';
import { readCatalogs } from '../../../src/services/server.mts';
import { CATALOGS, fixture } from '../../support/paths.mts';

describe('drift hashes', () => {
  it('gives FNV-1a 32 bit over UTF-16 code units (shared fixtures with the Python side)', async () => {
    await sweep(Object.entries(fixture<Record<string, string>>('hash-cases.json')), ([text, hash]) => expect(fnv1a(text)).toBe(hash));
  });

  it('builds a sorted manifest of namespace.path keys', () => {
    const manifest = sourceHashes({ b: { z: 'Z', a: { y: 'Y' } }, a: { x: 'X' } });
    expect(Object.keys(manifest)).toEqual(['a.x', 'b.a.y', 'b.z']);
    expect(manifest['a.x']).toBe(fnv1a('X'));
  });

  it('lists changed, added and removed keys', () => {
    expect(driftedKeys({ a: '1', b: '2', c: '3' }, { a: '1', b: '9', d: '4' })).toEqual(['b', 'c', 'd']);
  });

  it('lists the keys a locale is missing', () => {
    expect(missingKeys({ ns: { a: 'A', b: { c: 'C' } } }, { ns: { a: 'a' } })).toEqual(['ns.b.c']);
  });

  it('checks the fixture catalogs against the committed manifest', async () => {
    const report = checkCatalogs(await readCatalogs(CATALOGS), {
      sourceLocale: 'en-US',
      manifest: fixture<Record<string, string>>('locales/i18n.hashes.json'),
    });
    expect(report.drifted).toEqual(['common.nav.discover', 'common.old']);
    expect(report.missing).toEqual({ 'ru-RU': ['account.signOut', 'account.title', 'common.nav.discover'] });
    expect(report.invalid.map((i) => `${i.locale} ${i.key}`)).toEqual(['de-DE common.greeting']);
  });
});
