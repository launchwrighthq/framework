// The case list of fixtures/contract/pool.cases.json. The Python suites read the same file.
import { ProxyEndpoint } from '../../src/drivers/proxy/contract.mts';
import { fixture } from './recorded.mts';

export interface PoolCase {
  name: string;
  input: { rule: string } & Record<string, any>;
  expect: any;
}

export const POOL_CASES = fixture<{ now: string; cases: PoolCase[] }>('contract', 'pool.cases.json');

/** The rules that run without a service, in tests/contract. */
export const CONTRACT_RULES = ['closeness', 'nearest', 'rank', 'leaseOptions', 'pick', 'leaseBook', 'breaker'];

/** The rules that run the pool on the test Postgres, in tests/integration. */
export const INTEGRATION_RULES = ['assign'];

export function casesOf(rule: string): PoolCase[] {
  return POOL_CASES.cases.filter((c) => c.input.rule === rule);
}

/** The port of a case proxy. No test dials it. */
const PROXY_PORT = 8000;

/** A dialable endpoint of the fake profile for a proxy of a case. */
export function endpoint(p: { id: string; country?: string }): ProxyEndpoint {
  return new ProxyEndpoint({
    id: p.id,
    profile: 'fake',
    driver: 'fake',
    scheme: 'http',
    host: '192.0.2.1',
    port: PROXY_PORT,
    ...(p.country !== undefined ? { country: p.country } : {}),
  });
}
