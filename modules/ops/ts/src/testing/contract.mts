import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { type Alert, ALERTS_SPEC_VERSION, type AlertSink } from '../drivers/alerts/contract.mts';
import { BASES, COST_SPEC_VERSION, type CostLine, type CostSource } from '../drivers/cost/contract.mts';
import { STATUS_SPEC_VERSION, type StatusProbe, type StatusReading } from '../drivers/status/contract.mts';
import { checkLine } from '../services/lines.mts';
import type { Period } from '../services/period.mts';

/** The cases file of a kind: `fixtures/contract/<kind>.cases.json` of the module. */
const casesFile = (kind: string): URL => moduleFixture(import.meta.url, `contract/${kind}.cases.json`);

/** Every credential in a fixture holds this mark. No reading, line or error may hold it. */
export const SECRET_MARK = 'sekret';

/** The supplier answers a contract case asks for. */
export type StatusScenario = 'healthy' | 'low' | 'refused' | 'broken';
export type CostScenario = 'healthy' | 'refused' | 'broken';

function expectNoSecret(value: unknown): void {
  const text = value instanceof Error ? JSON.stringify({ message: value.message, context: (value as LaunchwrightError).context }) : JSON.stringify(value);
  expect(text).not.toContain(SECRET_MARK);
}

async function rejection(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

/**
 * The status probe contract. `arrange` makes the driver's supplier answer the scenario: a
 * recorded fixture for a real driver, the `scenario` field for the fake. `healthy` is the
 * balance or quota the healthy fixture holds. `needsPerson: false` marks a probe that proves a
 * credential only and has no answer that needs a person: the `low` parts then end without a check.
 */
export function statusContract(opts: { arrange(d: StatusProbe, s: StatusScenario): void; healthy?: Pick<StatusReading, 'balance' | 'quota'> | undefined; needsPerson?: boolean }) {
  const needsPerson = opts.needsPerson ?? true;
  return defineContract<StatusProbe>('ops.status', STATUS_SPEC_VERSION, [
    {
      name: 'a funded account reads ok, with the balance or quota that its capabilities name',
      async run(d) {
        opts.arrange(d, 'healthy');
        const r = await d.probe();
        expect(r.ok).toBe(true);
        expect(d.supports('auth')).toBe(true);
        expect(typeof r.detail).toBe('string');
        if (d.supports('balance')) {
          expect(Number.isInteger(r.balance?.minor)).toBe(true);
          expect(r.balance?.currency).toMatch(/^[A-Z]{3}$/);
        } else {
          expect(r.balance).toBeUndefined();
        }
        if (d.supports('quota')) {
          expect(r.quota?.used).toBeLessThanOrEqual(r.quota?.limit ?? Number.NaN);
          expect(r.quota?.unit).toBeTruthy();
        } else {
          expect(r.quota).toBeUndefined();
        }
        if (opts.healthy?.balance) expect(r.balance).toEqual(opts.healthy.balance);
        if (opts.healthy?.quota) expect(r.quota).toEqual(opts.healthy.quota);
      },
    },
    {
      name: 'an account that needs a person reads not ok, with a detail',
      async run(d) {
        if (!needsPerson) return;
        opts.arrange(d, 'low');
        const r = await d.probe();
        expect(r.ok).toBe(false);
        expect(r.detail?.length).toBeGreaterThan(0);
      },
    },
    {
      name: 'a rejected credential rejects with ops.status.auth, and the error holds no credential',
      async run(d) {
        opts.arrange(d, 'refused');
        const err = await rejection(d.probe());
        expect(err.code).toBe('ops.status.auth');
        expectNoSecret(err);
      },
    },
    {
      name: 'an unreadable answer rejects with ops.status.read',
      async run(d) {
        opts.arrange(d, 'broken');
        const err = await rejection(d.probe());
        expect(err.code).toBe('ops.status.read');
        expectNoSecret(err);
      },
    },
    {
      name: 'no reading holds the credential',
      async run(d) {
        opts.arrange(d, 'healthy');
        expectNoSecret(await d.probe());
        if (!needsPerson) return;
        opts.arrange(d, 'low');
        expectNoSecret(await d.probe());
      },
    },
  ], { casesFile: casesFile('status') });
}

/**
 * The cost source contract. `arrange` makes the supplier answer the scenario. `healthy` is the
 * list of lines the healthy fixture gives for `period`. `failures` lists the failure scenarios the
 * source can meet: a source with no supplier call (such as `static`) has none.
 */
export function costContract(opts: {
  arrange(d: CostSource, s: CostScenario): void;
  period: Period;
  healthy: CostLine[];
  failures?: Array<'refused' | 'broken'>;
}) {
  const failures = opts.failures ?? ['refused', 'broken'];
  return defineContract<CostSource>('ops.cost', COST_SPEC_VERSION, [
    {
      name: 'lines carry supplier, item, an amount in minor units, the month and a basis',
      async run(d) {
        opts.arrange(d, 'healthy');
        const lines = await d.lines(opts.period);
        for (const l of lines) checkLine(d.name, opts.period.month, l);
        expect(lines).toEqual(opts.healthy);
      },
    },
    {
      name: 'every line states a basis: billed, metered, spread or plan',
      async run(d) {
        opts.arrange(d, 'healthy');
        const lines = await d.lines(opts.period);
        expect(lines.length).toBeGreaterThan(0);
        for (const l of lines) expect(BASES).toContain(l.basis);
      },
    },
    {
      name: 'no line holds the credential',
      async run(d) {
        opts.arrange(d, 'healthy');
        expectNoSecret(await d.lines(opts.period));
      },
    },
    {
      name: 'a rejected credential rejects with ops.cost.auth, and the error holds no credential',
      async run(d) {
        // A source without a credential has nothing to refuse: its suite leaves 'refused' out.
        if (!failures.includes('refused')) return;
        opts.arrange(d, 'refused');
        const err = await rejection(d.lines(opts.period));
        expect(err.code).toBe('ops.cost.auth');
        expectNoSecret(err);
      },
    },
    {
      name: 'an unreadable answer rejects with ops.cost.read',
      async run(d) {
        // A source that reads no answer has nothing to misread: its suite leaves 'broken' out.
        if (!failures.includes('broken')) return;
        opts.arrange(d, 'broken');
        const err = await rejection(d.lines(opts.period));
        expect(err.code).toBe('ops.cost.read');
        expectNoSecret(err);
      },
    },
  ], { casesFile: casesFile('cost') });
}

/** The alert sink contract. `sent` reads back the alerts the sink delivered, from its channel. */
export function alertsContract(sent: (d: AlertSink) => Alert[]) {
  const at = new Date('2026-11-11T12:00:00.000Z');
  return defineContract<AlertSink>('ops.alerts', ALERTS_SPEC_VERSION, [
    {
      name: 'deliver keeps key, severity, message, time and the suppressed count',
      async run(d) {
        await d.deliver({ key: 'ops.status.runpod', severity: 'critical', message: 'runpod: 3.00 USD left', at, suppressed: 2 });
        expect(sent(d)).toEqual([{ key: 'ops.status.runpod', severity: 'critical', message: 'runpod: 3.00 USD left', at, suppressed: 2 }]);
      },
    },
    {
      name: 'delivers every severity, in order',
      async run(d) {
        for (const severity of ['info', 'warning', 'critical'] as const) {
          await d.deliver({ key: `k.${severity}`, severity, message: severity, at, suppressed: 0 });
        }
        expect(sent(d).map((a) => [a.key, a.severity])).toEqual([
          ['k.info', 'info'],
          ['k.warning', 'warning'],
          ['k.critical', 'critical'],
        ]);
      },
    },
  ], { casesFile: casesFile('alerts') });
}
