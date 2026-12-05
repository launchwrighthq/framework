// Test helpers of the http module, exported as `@launchwrighthq/http/testing`.
import { provider } from '@launchwrighthq/kernel';
import { readSizing, type Sizing } from '../services/sizing.mts';
import { HTTP_SIZING } from '../tokens.mts';

/** The sizing of a container of 2 CPUs and 4 GiB. It reads no file of the host. */
export const FIXED_SIZING: Sizing = readSizing({ read: () => undefined, hostCpus: () => 2, hostMemory: () => 4 * 1024 ** 3 });

/**
 * Binds `FIXED_SIZING` as `HTTP_SIZING`. It registers after `http`, whose own binding reads the
 * cgroup files of the host, which the host guard of the test runner refuses.
 */
export const fixedSizingProvider = provider({
  name: 'http-test-sizing',
  requires: ['http'],
  register(app) {
    app.instance(HTTP_SIZING, FIXED_SIZING);
  },
});
export { forwardAuthContract } from './contract.mts';
