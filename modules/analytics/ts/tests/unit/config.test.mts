import { describe, expect, it } from 'vitest';
import { analyticsConfig } from '../../src/config.mts';

describe('analyticsConfig', () => {
  it('refuses the old key analytics.stats with stats.config.moved and names the new keys', () => {
    let error: unknown;
    try {
      analyticsConfig.parse({ stats: { cron: '*/5 * * * *' } });
    } catch (e) {
      error = e;
    }
    expect(error).toMatchObject({ code: 'stats.config.moved' });
    expect((error as Error).message).toContain('"stats.cron"');
    expect((error as Error).message).toContain('"stats.snapshotsCron"');
  });

  it('takes up to 3 prop names in eventDims', () => {
    expect(analyticsConfig.parse({ eventDims: ['plan', 'country'] }).eventDims).toEqual(['plan', 'country']);
    expect(analyticsConfig.safeParse({ eventDims: ['a', 'b', 'c', 'd'] }).success).toBe(false);
  });
});
