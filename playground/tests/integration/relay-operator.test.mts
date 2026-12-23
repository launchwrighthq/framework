import { expect, it } from 'vitest';
import { operatorExample } from '../../examples/relay-operator.mts';

it('opens a sample route through the relay and checks worker status', async () => {
  expect(await operatorExample()).toMatchObject({
    plans: { applied: true, report: [{ plan: 'standard', connection: 'merchant' }] },
    routes: { applied: true, ready: true },
    work: { received: 0, delivered: 0, polled: 0 },
    status: { merchants: [{ connection: 'merchant', ready: true }], writes: [], sales: [] },
  });
});
