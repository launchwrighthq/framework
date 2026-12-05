import { fileURLToPath } from 'node:url';
import { recordedFetch } from '@launchwrighthq/testing';
import type { FetchLike } from '../../src/index.mts';

/** A FetchLike that answers from `fixtures/http/<driver>/<case>.json` of this module. */
export function recorded(rel: string): FetchLike & { remaining(): number } {
  const rf = recordedFetch(fileURLToPath(new URL(`../../../fixtures/http/${rel}`, import.meta.url)));
  return Object.assign((url: string, init: { method: string; headers: Record<string, string>; body?: string }) => rf(url, init), {
    remaining: () => rf.remaining(),
  });
}
