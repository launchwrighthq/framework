// Driver profiles whose fetch answers from the recorded HTTP files in fixtures/http/.
import { fileURLToPath } from 'node:url';
import type { DriverProfile } from '../../src/index.mts';
import { loadExchanges, replay } from '../../src/testing/index.mts';

/** The exchanges of fixtures/http/<name>.json. */
export const http = (name: string) => loadExchanges(fileURLToPath(new URL(`../../../fixtures/http/${name}.json`, import.meta.url)));

/** A profile whose fetch answers every request with HTTP 200 and `body` as JSON. */
export function answering(body: unknown): DriverProfile {
  const fetch = async () => Response.json(body, { headers: { 'request-id': 'req_test' } });
  return { name: 'p', timeoutMs: 5_000, bindsSchema: true, alwaysThinks: false, noTemperature: false, fetch: fetch as unknown as typeof globalThis.fetch };
}

/** A profile named `name` whose fetch replays fixtures/http/<fixture>.json. */
export function profile(name: string, fixture: string, extra: Partial<DriverProfile> = {}): DriverProfile {
  return { name, timeoutMs: 5_000, bindsSchema: true, alwaysThinks: false, noTemperature: false, fetch: replay(http(fixture)).fetch, ...extra };
}
