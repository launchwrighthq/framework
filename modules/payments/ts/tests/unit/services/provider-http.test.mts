import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { requestJson } from '../../../src/services/provider-http.mts';

describe('requestJson', () => {
  it('refuses a redirect and sends the key to no other host', async () => {
    const trap = await redirectTrap();
    const call = requestJson((input, init) => fetch(input, init), {
      driver: 'stripe',
      operation: 'checkout.read',
      method: 'GET',
      url: `${trap.origin}/v1/checkout/sessions/cs_1`,
      headers: { authorization: 'Bearer sk_test_fixture' },
    });
    await expect(call).rejects.toMatchObject({ code: 'payments.provider.redirect', context: { driver: 'stripe', status: 302 } });
    expect(trap.reached).toEqual([]);
  });
});
