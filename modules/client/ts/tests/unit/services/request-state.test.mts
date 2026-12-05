import { describe, expect, it } from 'vitest';
import { runInRequestScope } from '../../../src/services/request-scope.mts';
import { requestState } from '../../../src/services/request-state.mts';

/** Resolves on the next turn of the event loop, so two scopes interleave. */
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('requestState', () => {
  it('gives each concurrent request scope its own value', async () => {
    const render = (user: string): Promise<string[]> =>
      runInRequestScope(async () => {
        const seen = requestState<string[]>('user', () => []);
        seen.push(user);
        await tick();
        requestState<string[]>('user', () => []).push(`${user}-after`);
        await tick();
        return requestState<string[]>('user', () => []);
      });
    const [ana, bob] = await Promise.all([render('ana'), render('bob')]);
    expect(ana).toEqual(['ana', 'ana-after']);
    expect(bob).toEqual(['bob', 'bob-after']);
  });

  it('refuses a read on the server outside a request scope', () => {
    expect(() => requestState('user', () => 'x')).toThrow(expect.objectContaining({ code: 'client.request_state.scope' }));
  });
});
