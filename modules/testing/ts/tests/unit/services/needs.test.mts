import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { needs } from '../../../src/services/needs.mts';
import { withEnv } from '../../../src/services/with-env.mts';

// The names go through a spread: a plain call in this file would make lw test probe them for it.
const FOUND = ['nft', 'ip'];
const UNKNOWN = ['gpu'];

describe('needs', () => {
  it('passes for the names that lw test found present', async () => {
    await withEnv({ LW_TEST_CAPABILITIES: 'ip,nft' }, async () => {
      expect(() => needs(...FOUND)).not.toThrow();
    });
  });

  it('throws testing.capability.unknown and names this file for a name with no probe', () => {
    let thrown: unknown = null;
    try {
      needs(...UNKNOWN);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(LaunchwrightError);
    expect((thrown as LaunchwrightError).code).toBe('testing.capability.unknown');
    expect((thrown as LaunchwrightError).message).toContain('needs.test.mts');
  });
});
