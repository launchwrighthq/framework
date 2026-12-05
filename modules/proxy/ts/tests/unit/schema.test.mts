import { buildSnapshot } from '@launchwrighthq/db';
import { describe, expect, it } from 'vitest';
import { proxyTables } from '../../src/schema.mts';
import { fixture } from '../support/recorded.mts';

describe('proxyTables', () => {
  it('match fixtures/schema/pool-snapshot.json, which the Python table test reads', () => {
    expect(buildSnapshot(proxyTables)).toEqual(fixture('schema', 'pool-snapshot.json'));
  });
});
