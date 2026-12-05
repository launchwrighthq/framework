import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { AwsCostSource } from '../../src/services/aws-drivers.mts';
import {
  ContaboCostSource,
  type CostLine,
  type CostSource,
  DigitaloceanCostSource,
  type FakeCostScenario,
  FakeCostSource,
  HetznerCostSource,
  type HttpOptions,
  periodOf,
  RunpodCostSource,
  StaticCostSource,
  VastCostSource,
} from '../../src/index.mts';
import { costContract } from '../../src/testing/index.mts';
import { loadAwsFixture, stubCostExplorer } from '../support/aws-stub.mts';
import { loadFixture, replay } from '../support/replay.mts';

const NOW = new Date('2026-11-11T12:00:00.000Z');
const OCTOBER = periodOf('2026-10', NOW);

runContract(
  costContract({
    arrange: (d, s) => void ((d as FakeCostSource).scenario = s as FakeCostScenario),
    period: OCTOBER,
    healthy: [{ supplier: 'fake', item: 'compute', amount: { minor: 1250, currency: 'USD' }, period: '2026-10', basis: 'billed' }],
  }),
  () => new FakeCostSource(),
);

runContract(
  costContract({
    arrange: () => undefined,
    period: OCTOBER,
    failures: [],
    healthy: [
      { supplier: 'sentry', item: 'team plan', amount: { minor: 2600, currency: 'USD' }, period: '2026-10', basis: 'plan' },
      { supplier: 'contabo', item: 'ops-box (VPS-S)', amount: { minor: 516, currency: 'EUR' }, period: '2026-10', basis: 'plan' },
    ],
  }),
  () =>
    new StaticCostSource({
      items: [
        { supplier: 'sentry', item: 'team plan', monthly: 26 },
        { supplier: 'contabo', item: 'ops-box (VPS-S)', monthly: 10, currency: 'EUR', from: '2026-10-16' },
        { supplier: 'contabo', item: 'old-box (VPS-S)', monthly: 10, currency: 'EUR', to: '2026-09-01' },
      ],
    }),
);

type SourceClass = new (cfg: Record<string, unknown>, opts: HttpOptions) => CostSource;

const HTTP: Array<[string, SourceClass]> = [
  ['digitalocean', DigitaloceanCostSource],
  ['hetzner', HetznerCostSource],
  ['contabo', ContaboCostSource],
  ['runpod', RunpodCostSource],
  ['vast', VastCostSource],
];

for (const [name, Source] of HTTP) {
  const fixture = loadFixture('cost', name);
  const handles = new WeakMap<CostSource, ReturnType<typeof replay>>();
  describe(`cost source ${name}`, () => {
    runContract(
      costContract({ arrange: (d, s) => handles.get(d)?.use(s), period: OCTOBER, healthy: fixture.expected?.healthy as CostLine[] }),
      () => {
        const http = replay(fixture);
        const d = new Source(fixture.config, { fetch: http.fetch });
        handles.set(d, http);
        return d;
      },
    );

    it('sends every request of each scenario and no more', async () => {
      for (const s of Object.keys(fixture.scenarios)) {
        const http = replay(fixture, s);
        await new Source(fixture.config, { fetch: http.fetch }).lines(OCTOBER).then(
          () => undefined,
          () => undefined,
        );
        expect(http.remaining(), `${name} ${s}`).toBe(0);
      }
    });
  });
}

const aws = loadAwsFixture('cost');
const awsStubs = new WeakMap<CostSource, ReturnType<typeof stubCostExplorer>>();
describe('cost source aws', () => {
  runContract(
    costContract({ arrange: (d, s) => awsStubs.get(d)?.use(s), period: OCTOBER, healthy: aws.expected?.healthy as CostLine[] }),
    () => {
      const client = stubCostExplorer(aws);
      const d = new AwsCostSource(aws.config, { client });
      awsStubs.set(d, client);
      return d;
    },
  );
});
