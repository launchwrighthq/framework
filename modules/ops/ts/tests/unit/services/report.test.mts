import { createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import {
  type CostLine,
  CostManager,
  CostReporter,
  FakeCostSource,
  periodOf,
  renderCostJson,
  renderCostText,
} from '../../../src/index.mts';

const NOW = new Date('2026-11-11T12:00:00.000Z');

/** A report over the named sources. Each test puts a fake behind each name with extend(). */
async function reporter(drivers: Record<string, Record<string, unknown>>): Promise<{ r: CostReporter; costs: CostManager }> {
  const costs = new CostManager({ default: 'fake', drivers }, createContainer());
  return { r: new CostReporter(costs, () => NOW), costs };
}

const TWO = {
  aws: { supplier: 'aws', lines: [{ item: 'EC2', amount: 120.46, basis: 'billed' }] },
  hetzner: {
    supplier: 'hetzner',
    lines: [
      { item: 'app-1', amount: 4.51, currency: 'EUR', basis: 'plan' },
      { item: 'egress', amount: 1.2, currency: 'EUR', basis: 'metered' },
    ],
  },
};

describe('cost report', () => {
  it('aggregates every source; totals add each currency on its own, by supplier and by basis', async () => {
    const { r, costs } = await reporter({ aws: {}, hetzner: {} });
    costs.extend('aws', () => new FakeCostSource(TWO.aws)).extend('hetzner', () => new FakeCostSource(TWO.hetzner));
    const report = await r.report('2026-10');
    expect(report.period).toEqual({ month: '2026-10', start: '2026-10-01', end: '2026-11-01' });
    expect(report.lines.map((l) => [l.supplier, l.item, l.basis, l.amount.minor])).toEqual([
      ['aws', 'EC2', 'billed', 12046],
      ['hetzner', 'app-1', 'plan', 451],
      ['hetzner', 'egress', 'metered', 120],
    ]);
    expect(report.totals).toEqual([
      { minor: 571, currency: 'EUR' },
      { minor: 12046, currency: 'USD' },
    ]);
    expect(report.byBasis.map((b) => b.basis)).toEqual(['billed', 'metered', 'plan']);
    expect(report.bySupplier).toEqual([
      { supplier: 'aws', totals: [{ minor: 12046, currency: 'USD' }] },
      { supplier: 'hetzner', totals: [{ minor: 571, currency: 'EUR' }] },
    ]);
    expect(report.unpriced).toEqual([]);
  });

  it('the running month ends after today, and a month not started fails with ops.cost.period', async () => {
    const { r } = await reporter({ fake: {} });
    expect((await r.report()).period).toEqual({ month: '2026-11', start: '2026-11-01', end: '2026-11-12' });
    await expect(r.report('2026-12')).rejects.toMatchObject({ code: 'ops.cost.period' });
    await expect(r.report('2026-13')).rejects.toMatchObject({ code: 'ops.cost.period' });
  });

  it('a source that cannot price the month goes to unpriced and the report names it', async () => {
    const { r, costs } = await reporter({ aws: {}, runpod: { apiKey: 'rp-sekret' } });
    costs.extend('aws', () => new FakeCostSource(TWO.aws)).extend('runpod', () => new FakeCostSource({ supplier: 'runpod', scenario: 'refused' }));
    const report = await r.report('2026-10');
    expect(report.lines).toHaveLength(1);
    expect(report.unpriced).toEqual([{ source: 'runpod', code: 'ops.cost.auth', reason: 'runpod: the supplier rejected the credential (HTTP 401)' }]);
    expect(renderCostText(report).join('\n')).toContain('not priced, so in no total:\n  runpod: runpod: the supplier rejected the credential (HTTP 401) (ops.cost.auth)');
  });

  it('a source that fails with a defect fails the report', async () => {
    const { r, costs } = await reporter({ broken: {} });
    costs.extend('broken', () => {
      const d = new FakeCostSource();
      d.lines = async () => {
        throw new TypeError('x is undefined');
      };
      return d;
    });
    await expect(r.report('2026-10')).rejects.toMatchObject({ code: 'ops.cost.source' });
  });

  describe('a basis on every number', () => {
    it('a line without a basis does not type-check', () => {
      // @ts-expect-error basis is required on a CostLine
      const line: CostLine = { supplier: 'aws', item: 'EC2', amount: { minor: 1, currency: 'USD' }, period: '2026-10' };
      expect(line.supplier).toBe('aws');
    });

    it.each([
      ['missing', undefined],
      ['unknown', 'estimated'],
      ['empty', ''],
    ])('a line with a %s basis fails the report with ops.cost.basis that names the source and item', async (_label, basis) => {
      const { r, costs } = await reporter({ sloppy: {} });
      costs.extend('sloppy', () => {
        const d = new FakeCostSource({ supplier: 'acme' });
        d.lines = async (p) => [{ supplier: 'acme', item: 'widget', amount: { minor: 100, currency: 'USD' }, period: p.month, basis } as unknown as CostLine];
        return d;
      });
      const err = await r.report('2026-10').then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(LaunchwrightError);
      expect((err as LaunchwrightError).code).toBe('ops.cost.basis');
      expect((err as LaunchwrightError).message).toContain('"sloppy"');
      expect((err as LaunchwrightError).context).toMatchObject({ source: 'sloppy', supplier: 'acme', item: 'widget' });
    });

    it('a line for another month fails with ops.cost.line', async () => {
      const { r, costs } = await reporter({ sloppy: {} });
      costs.extend('sloppy', () => {
        const d = new FakeCostSource();
        d.lines = async () => [{ supplier: 'fake', item: 'x', amount: { minor: 1, currency: 'USD' }, period: '2026-09', basis: 'billed' }];
        return d;
      });
      await expect(r.report('2026-10')).rejects.toMatchObject({ code: 'ops.cost.line' });
    });

    it('the text report prints the basis on every line and explains each basis it used', async () => {
      const { r, costs } = await reporter({ aws: {}, hetzner: {} });
      costs.extend('aws', () => new FakeCostSource(TWO.aws)).extend('hetzner', () => new FakeCostSource(TWO.hetzner));
      const text = renderCostText(await r.report('2026-10'));
      expect(text).toEqual([
        'Cost of 2026-10, UTC days 2026-10-01 to 2026-10-31',
        '',
        'supplier  item    basis        amount',
        'aws       EC2     billed   120.46 USD',
        'hetzner   app-1   plan       4.51 EUR',
        'hetzner   egress  metered    1.20 EUR',
        '',
        'aws: 120.46 USD',
        'hetzner: 5.71 EUR',
        'total: 5.71 EUR + 120.46 USD',
        'by basis: billed 120.46 USD; metered 1.20 EUR; plan 4.51 EUR',
        '',
        'basis:',
        "  billed: the supplier's own charge",
        "  metered: measured usage at the supplier's published rate",
        '  plan: a fixed monthly price over the days the item stood',
      ]);
    });

    it('the JSON report carries the basis on every line', async () => {
      const { r, costs } = await reporter({ aws: {}, hetzner: {} });
      costs.extend('aws', () => new FakeCostSource(TWO.aws)).extend('hetzner', () => new FakeCostSource(TWO.hetzner));
      const json = JSON.parse(renderCostJson(await r.report('2026-10'))) as { lines: Array<Record<string, unknown>> };
      expect(json.lines).toHaveLength(3);
      for (const l of json.lines) expect(['billed', 'metered', 'spread', 'plan']).toContain(l.basis);
      expect(json.lines[0]).toEqual({
        supplier: 'aws',
        item: 'EC2',
        basis: 'billed',
        period: '2026-10',
        amount: { minor: 12046, currency: 'USD', text: '120.46 USD' },
      });
    });
  });

  it('periodOf clamps the running month to tomorrow', () => {
    expect(periodOf('2026-11', NOW).end).toBe('2026-11-12');
    expect(periodOf('2026-02', NOW)).toEqual({ month: '2026-02', start: '2026-02-01', end: '2026-03-01' });
  });
});
