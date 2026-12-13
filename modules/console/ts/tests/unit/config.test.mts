import { describe, expect, it } from 'vitest';
import { consoleConfig } from '../../src/index.mts';

describe('consoleConfig', () => {
  it('names the settings audit actions console.settings.set and console.settings.reset by default', () => {
    expect(consoleConfig.parse({}).settings.auditActions).toEqual({ set: 'console.settings.set', reset: 'console.settings.reset' });
  });

  it('refuses a settings audit action that is not a dotted name', () => {
    for (const set of ['config', 'Config.Set', '']) {
      expect(consoleConfig.safeParse({ settings: { auditActions: { set } } }).success).toBe(false);
    }
  });
});
