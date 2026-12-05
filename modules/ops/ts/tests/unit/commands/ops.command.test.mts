import { createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { FakeCostSource, OPS_COST, opsCommand, opsProvider } from '../../../src/index.mts';

async function run(args: string[], ops: Record<string, unknown> = {}) {
  const app = createApp({ providers: [opsProvider], config: { ops: { alerts: { default: 'fake' }, ...ops } } });
  await app.boot();
  const out: string[] = [];
  const err: string[] = [];
  const code = await opsCommand.run(args, { app, out: (l) => out.push(l), err: (l) => err.push(l) });
  await app.shutdown();
  return { code, out, err };
}

describe('lw ops', () => {
  it('status prints one row per supplier and exits 0 when all read ok', async () => {
    const r = await run(['status'], { status: { drivers: { fake: {} } } });
    expect(r.code).toBe(0);
    expect(r.out).toEqual(['supplier  state  balance     detail', 'fake      ok     100.00 USD  100.00 USD balance']);
  });

  it('status exits 1 when a supplier needs a person, and --json prints the results', async () => {
    const r = await run(['status', '--json'], { status: { drivers: { fake: { scenario: 'refused' } } } });
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out.join('\n'))).toEqual([
      { supplier: 'fake', ok: false, detail: 'fake: the supplier rejected the credential (HTTP 401)', error: 'ops.status.auth', alerted: true },
    ]);
  });

  it('cost --month prints the month with a basis per line', async () => {
    const r = await run(['cost', '--month', '2026-10'], { cost: { drivers: { fake: {} } } });
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe('Cost of 2026-10, UTC days 2026-10-01 to 2026-10-31');
    expect(r.out).toContain('fake      compute  billed  12.50 USD');
  });

  it('cost --month=YYYY-MM --json prints JSON', async () => {
    const r = await run(['cost', '--month=2026-10', '--json'], { cost: { drivers: { fake: {} } } });
    expect(JSON.parse(r.out.join('\n')).lines[0]).toMatchObject({ supplier: 'fake', basis: 'billed' });
  });

  it('a bad month or an unknown argument exits 2 with usage', async () => {
    const bad = await run(['cost', '--month', '10-2026']);
    expect(bad.code).toBe(2);
    expect(bad.err[0]).toBe('"10-2026" is not a month; use YYYY-MM');
    expect((await run(['status', '--all'])).code).toBe(2);
    expect((await run([])).err[0]).toMatch(/^usage: lw ops status/);
  });

  it('cost with no source configured prints no lines', async () => {
    const app = createApp({ providers: [opsProvider], config: {} });
    await app.boot();
    expect(app.get(OPS_COST).configured()).toEqual([]);
    expect(new FakeCostSource().name).toBe('fake');
    const out: string[] = [];
    expect(await opsCommand.run(['cost', '--month', '2026-10'], { app, out: (l) => out.push(l), err: () => undefined })).toBe(0);
    expect(out).toContain('no cost lines');
  });
});
