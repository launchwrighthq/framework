import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { workerAssetsConfig } from '../../../src/index.mts';

describe('workerAssetsConfig', () => {
  it('excludes the default asset prefix from the Worker routes', () => {
    expect(workerAssetsConfig()).toEqual({ not_found_handling: 'none', run_worker_first: ['/*', '!/assets/*'] });
  });

  it('excludes a configured prefix from the Worker routes', () => {
    expect(workerAssetsConfig('/static/js/').run_worker_first).toEqual(['/*', '!/static/js/*']);
  });

  it.each(['assets/', '/assets', '/', '//', '/a*/', ''])('refuses the prefix %j with edge.assets.prefix', (prefix) => {
    const err = (() => {
      try {
        workerAssetsConfig(prefix);
        return undefined;
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('edge.assets.prefix');
  });
});
