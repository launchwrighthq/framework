// The files of `lw make:status-probe <name>`: a project probe of the status app, a unit test that
// runs the ops status contract suite on it, and a fixture of supplier answers that the test replays.
import { camel } from '@launchwrighthq/kernel/text';
import type { Generated } from '../commands/make.mts';

/** The credential of the fixture holds the secret mark of the contract suite, so a leak fails the test. */
const FIXTURE_KEY = 'sekret-test-key';

function probeText(name: string): string {
  return `// The status probe ${name}: one balance read from the supplier API. Put in the URL, the header and
// the body schema that the supplier documents, then record its answers in fixtures/${name}/answers.json.
// Set its config in launchwright.config.ts: ops.status.drivers.${name}, for example the apiKey.
import { z } from '@launchwrighthq/kernel';
import { balanceReading, money, readBody, requestJson } from '@launchwrighthq/ops';
import { defineStatusProbe } from '@launchwrighthq/ops/status';

/** Only the fields that the probe reads. */
const account = z.object({ balance: z.number(), currency: z.string().length(3) });

export default defineStatusProbe({
  name: '${name}',
  capabilities: ['auth', 'balance'],
  config: z.strictObject({
    apiKey: z.string().min(1),
    /** The balance in major units below which the account needs a person. */
    minBalance: z.number().default(10),
    url: z.url().default('https://api.${name}.example/v1'),
  }),
  async probe(cfg, ctx) {
    const { body } = await requestJson(ctx.fetch, 'status', '${name}', { url: \`\${cfg.url}/account\`, headers: { authorization: \`Bearer \${cfg.apiKey}\` } });
    const { balance, currency } = readBody(account, body, 'status', '${name}', 'account');
    return balanceReading(money(balance, currency), cfg.minBalance);
  },
});
`;
}

function testText(name: string): string {
  const id = camel(name);
  return `import { runContract } from '@launchwrighthq/kernel/testing';
import { ProjectStatusProbe } from '@launchwrighthq/ops/status';
import { readFixture, replay, statusContract } from '@launchwrighthq/ops/testing';
import ${id}Probe from '../../../src/status/${name}.probe.mts';

const fixture = readFixture(new URL('../../../fixtures/${name}/answers.json', import.meta.url));
const answers = replay(fixture);
const healthy = fixture.expected?.['healthy'] as { balance: { minor: number; currency: string } };

runContract(
  statusContract({ arrange: (_probe, scenario) => answers.use(scenario), healthy }),
  () => new ProjectStatusProbe(${id}Probe, fixture.config, { fetch: answers.fetch }),
);
`;
}

function fixtureText(name: string): string {
  const request = { method: 'GET', url: `https://api.${name}.example/v1/account`, headers: { authorization: `Bearer ${FIXTURE_KEY}` } };
  const answer = (status: number, json: unknown): unknown => [{ request, response: { status, json } }];
  const fixture = {
    supplier: name,
    source: `a starter fixture of lw make:status-probe; replace each answer with a recorded answer of ${name}`,
    config: { apiKey: FIXTURE_KEY },
    scenarios: {
      healthy: answer(200, { balance: 50, currency: 'USD' }),
      low: answer(200, { balance: 2, currency: 'USD' }),
      refused: answer(401, { error: 'invalid key' }),
      broken: answer(200, { unexpected: true }),
    },
    expected: { healthy: { balance: { minor: 5000, currency: 'USD' } } },
  };
  return `${JSON.stringify(fixture, null, 2)}\n`;
}

/** The probe file, its unit test and its fixture, in the app folder `app` (for example `apps/status`). */
export function statusProbeFiles(name: string, app: string): Generated[] {
  return [
    { path: `${app}/src/status/${name}.probe.mts`, text: probeText(name) },
    { path: `${app}/tests/unit/status/${name}.probe.test.mts`, text: testText(name) },
    { path: `${app}/fixtures/${name}/answers.json`, text: fixtureText(name) },
  ];
}
