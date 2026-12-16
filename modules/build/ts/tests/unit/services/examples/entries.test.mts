import { describe, expect, it } from 'vitest';
import { exampleEntries, exampleEntry } from '../../../../src/services/examples/entries.mts';

const SERVER = { command: 'node serve.mts', readyPath: '/v1/console/me' };
const ADMIN = { title: 'Admin example', kind: 'console', app: 'apps/console', kit: 'react', frame: 'desktop', server: SERVER };
const CLIENT = { ...ADMIN, title: 'Client example', kind: 'client', app: 'apps/client', kit: 'solid', frame: 'phone', fixtures: 'demo/client' };
const SECTIONS = { build: { examples: { client: CLIENT, admin: ADMIN } } };

describe('exampleEntries', () => {
  it('gives each entry by name with its default fixture folder', () => {
    expect(exampleEntries(SECTIONS).map((e) => [e.name, e.fixtures])).toEqual([
      ['admin', 'examples/admin/fixtures'],
      ['client', 'demo/client'],
    ]);
  });

  it('gives no entry for a project without a build section', () => {
    expect(exampleEntries({})).toEqual([]);
  });

  it('throws build.config.invalid for a bad entry', () => {
    expect(() => exampleEntries({ build: { examples: { admin: { ...ADMIN, kind: 'mobile' } } } })).toThrow(expect.objectContaining({ code: 'build.config.invalid' }));
  });
});

describe('exampleEntry', () => {
  it('gives the entry of the name', () => {
    expect(exampleEntry(SECTIONS, 'client')).toMatchObject({ name: 'client', kind: 'client', base: '/', routes: [] });
  });

  it('throws build.example.unknown with the known names', () => {
    expect(() => exampleEntry(SECTIONS, 'mobile')).toThrow(
      expect.objectContaining({ code: 'build.example.unknown', message: 'Config build.examples has no example mobile. Examples: admin, client.' }),
    );
  });
});
