import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { FORWARD_AUTH_SPEC_VERSION, type ForwardAuthDriver, type ForwardRequest } from '../drivers/forward-auth/contract.mts';

const ACTOR = { id: 'u1', userId: 'u1', tenantId: 't1', sessionId: 's1', via: 'session' };
const AT = Date.parse('2026-11-16T10:00:00Z');
const request = (over: Partial<ForwardRequest> = {}): ForwardRequest => ({ method: 'GET', path: '/api/items?page=2', actor: ACTOR, nowMs: AT, ...over });
const lower = (headers: Record<string, string>): string[] => Object.keys(headers).map((h) => h.toLowerCase());

/** The forward auth driver contract: the headers that a forward route sends to the app process. */
export function forwardAuthContract() {
  return defineContract<ForwardAuthDriver>(
    'http.forward-auth',
    FORWARD_AUTH_SPEC_VERSION,
    [
      {
        name: 'headers sets only headers that the driver owns',
        run(d) {
          const owned = d.owned.map((h) => h.toLowerCase());
          for (const name of [...lower(d.headers(request())), ...lower(d.headers(request({ actor: undefined })))]) expect(owned).toContain(name);
        },
      },
      {
        name: 'headers gives a request without an actor a header',
        run(d) {
          expect(Object.keys(d.headers(request({ actor: undefined }))).length).toBeGreaterThan(0);
        },
      },
      {
        name: 'headers gives two actors two values',
        run(d) {
          expect(d.headers(request())).not.toEqual(d.headers(request({ actor: { ...ACTOR, id: 'u2', userId: 'u2' } })));
        },
      },
      {
        name: 'owned holds lower case header names',
        run(d) {
          for (const name of d.owned) expect(name).toMatch(/^[a-z0-9-]+$/);
        },
      },
    ],
    { casesFile: moduleFixture(import.meta.url, 'contract/forward-auth.cases.json') },
  );
}
