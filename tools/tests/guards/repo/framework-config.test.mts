import { MIN_CLIENT_VERSION, protocolOf } from '@launchwrighthq/testing/commands';
import { describe, expect, it } from 'vitest';
import { FRAMEWORK_TEST_CONFIG } from '../../../repo/framework-config.mts';

describe('FRAMEWORK_TEST_CONFIG', () => {
  it('pins a devbox client in package.json that serves the default pin of lw test targets sync', () => {
    const pin = FRAMEWORK_TEST_CONFIG.testing.targets.devbox.version;
    expect(protocolOf(pin)).toBe(protocolOf(MIN_CLIENT_VERSION));
    expect(pin.localeCompare(MIN_CLIENT_VERSION, undefined, { numeric: true })).toBeGreaterThanOrEqual(0);
  });
});
