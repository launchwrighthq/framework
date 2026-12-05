import { CAPABILITY_PROBES, checkCapabilities, presentFromEnv } from './capabilities.mts';
import { currentTestFile } from './current-test.mts';

/**
 * Declares the host capabilities that the tests of this file need, for example
 * `needs('nft', 'ip')` at the top of the file. `lw test` reads the call from the file text and
 * probes each name once before the run, so write the names as plain strings. Here, a name that
 * `lw test` found present (`LW_TEST_CAPABILITIES`) passes, and any other name is probed. A missing
 * capability throws `testing.capability.missing` and fails the file. It never skips.
 */
export function needs(...names: string[]): void {
  const { error } = checkCapabilities({ [currentTestFile() ?? 'this file']: names }, CAPABILITY_PROBES, presentFromEnv(process.env));
  if (error !== null) throw error;
}
