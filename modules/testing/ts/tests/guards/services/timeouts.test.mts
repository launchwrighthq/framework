import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TIMEOUTS } from '../../../src/services/timeouts.mts';

const PLUGIN = new URL('../../../../py/src/launchwright/testing/services/plugin.py', import.meta.url);

describe('TIMEOUTS', () => {
  it('equals the timeout that the pytest plugin sets', () => {
    expect(readFileSync(PLUGIN, 'utf8')).toContain(`\nTIMEOUT_SECONDS = ${TIMEOUTS.pytest.test}\n`);
  });
});
