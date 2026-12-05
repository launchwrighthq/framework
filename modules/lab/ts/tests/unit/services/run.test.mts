import { sweep } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { runRecord } from '../../../src/index.mts';
import { goldenCases } from '../../support/golden.mts';

const cases = goldenCases('run');

describe('runRecord', () => {
  it('accepts each valid golden case and refuses each refused one', async () => {
    expect(cases.filter((c) => c.valid).length).toBeGreaterThan(2);
    await sweep(cases, (c) => {
      expect(runRecord.safeParse(c.doc).success, c.name).toBe(c.valid);
    });
  });

  it('names a result variant that the run did not run', () => {
    const doc = cases.find((c) => c.name === 'refused-result-unknown-variant')!.doc;
    expect(runRecord.safeParse(doc).error?.issues.map((i) => i.message)).toEqual(['result names unknown variant big']);
  });
});
