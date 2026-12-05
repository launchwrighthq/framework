import { describe, expect, it } from 'vitest';
import { lwTestPlugin } from '../../../src/eslint/index.mts';
import { lwPlaywright } from '../../../src/playwright/index.mts';
import { CONTENT_RULES, ruleValues } from '../../../src/services/rule-values.mts';
import { TIERS } from '../../../src/services/tiers.mts';
import { TIMEOUTS } from '../../../src/services/timeouts.mts';
import { TEMPLATES } from '../../../src/services/templates/index.mts';

const values = ruleValues();

describe('ruleValues', () => {
  it('gives the timeouts that the Playwright preset sets', () => {
    const config = lwPlaywright({ workers: { cpus: 4, memAvailable: 16 * 1024 ** 3, cpuMax: null, cgroupMemory: null, env: {} } });
    expect([config.timeout, config.expect?.timeout]).toEqual([TIMEOUTS.playwright.test * 1000, TIMEOUTS.playwright.expect * 1000]);
  });

  it('writes one tier table row per tier with the sentence of its template', () => {
    const rows = values.tiers.split('\n').slice(2);
    expect(rows).toHaveLength(TIERS.length);
    expect(rows[0]).toBe(`| \`unit\` | \`tests/unit/\` | ${TEMPLATES.unit.when} | yes |`);
    expect(rows.at(-1)).toBe(`| \`live\` | \`tests/live/\` | ${TEMPLATES.live.when} | never; \`lw test --live <provider>\` |`);
  });

  it('names only lint rules that the lw-test plugin has', () => {
    const named = CONTENT_RULES.flatMap(([, enforcement]) => [...enforcement.matchAll(/`lw-test\/([a-z-]+)`/g)].map((m) => m[1] as string));
    expect(named.length).toBeGreaterThan(8);
    expect(named.filter((name) => !(name in (lwTestPlugin.rules ?? {})))).toEqual([]);
  });

  it('shows each tier skeleton with every template placeholder filled', () => {
    for (const tier of TIERS) expect(values.skeletons).toContain(`### ${tier}`);
    expect(values.skeletons).toContain("describe('keyFor', () => {");
    expect(values.skeletons).toContain('def test_states_one_behaviour_of_key_for() -> None:');
    expect(values.skeletons).toContain('test_transport = contract_tests(TRANSPORT_CONTRACT, FakeTransport)');
    expect(values.skeletons).not.toMatch(/\{\{\w+\}\}/);
  });

  it('places each tier with the TS and Python path of its template', () => {
    expect(values.placement.split('\n')).toContain('| `e2e` | `tests/e2e/<stem>.e2e.mts` | none |');
    expect(values.placement.split('\n')).toContain('| `unit` | `tests/unit/<mirror><suffix>` | `tests/unit/<mirrorDir>test_<stem>.py` |');
  });
});
