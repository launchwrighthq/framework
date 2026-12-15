import { describe, expect, it } from 'vitest';
import { assetsSection } from '../../src/commands/assets-context.mts';
import { assetsConfig } from '../../src/index.mts';

const STORES = { exp: { driver: 's3', bucket: 'team-exp', region: 'auto', endpoint: 'https://acct.r2.example.com' }, nas: { driver: 'local', root: '/mnt/team' } };

/** The message of the first config issue, as `lw assets` prints it. */
function problem(section: unknown): string {
  try {
    assetsSection({ assets: section });
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('the section is valid');
}

describe('assetsConfig', () => {
  it('accepts stores and sets of both modes', () => {
    const section = { stores: STORES, sets: { 'lab-runs': { paths: ['lab/*/runs'], store: 'exp', mode: 'mirror' }, training: { paths: ['apps/ml/data'], store: 'nas', mode: 'locked' } } };
    expect(assetsConfig.parse(section).sets['lab-runs']).toEqual({ paths: ['lab/*/runs'], store: 'exp', mode: 'mirror' });
  });

  it('fills an empty section with no stores and no sets', () => {
    expect(assetsConfig.parse({})).toEqual({ stores: {}, sets: {} });
  });

  it('names the set field of an unknown store', () => {
    expect(problem({ stores: STORES, sets: { runs: { paths: ['runs'], store: 'gone', mode: 'mirror' } } })).toBe('config key "assets.sets.runs.store" names the unknown store "gone"; stores: exp, nas');
  });

  it('names the path field of a set path that leaves the repository', () => {
    expect(problem({ stores: STORES, sets: { runs: { paths: ['../outside'], store: 'nas', mode: 'mirror' } } })).toMatch(/^config key "assets\.sets\.runs\.paths\.0" path "\.\.\/outside"/);
  });

  it('names the key of a bad set name', () => {
    expect(problem({ stores: STORES, sets: { Runs: { paths: ['runs'], store: 'nas', mode: 'mirror' } } })).toMatch(/^config key "assets\.sets\.Runs"/);
  });

  it('refuses a credential in a store', () => {
    expect(problem({ stores: { exp: { ...STORES.exp, secretAccessKey: 'x' } } })).toMatch(/^config key "assets\.stores\.exp/);
  });
});
