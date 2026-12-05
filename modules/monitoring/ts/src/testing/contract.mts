import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { APP_METRICS_SPEC_VERSION, type AppMetricsDriver, type MetricKind } from '../drivers/app-metrics/contract.mts';
import { type StackTarget, TARGET_SPEC_VERSION } from '../drivers/target/contract.mts';

/** The cases file of a kind: `fixtures/contract/<kind>.cases.json` of the module. */
const casesFile = (kind: string): URL => moduleFixture(import.meta.url, `contract/${kind}.cases.json`);

/** Every secret value in a contract case holds this mark. No result or error may hold it. */
export const SECRET_MARK = 'sekret';

/** What a target placed: the stack files by path, and the env it wrote. */
export interface Placed {
  files: Record<string, string>;
  env: Record<string, string>;
}

async function rejection(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

function noSecret(value: unknown): void {
  const text = value instanceof LaunchwrightError ? JSON.stringify({ message: value.message, context: value.context }) : JSON.stringify(value);
  expect(text).not.toContain(SECRET_MARK);
}

const COMPOSE = 'name: s\nservices: {}\n';

/**
 * The stack target contract. `placed` reads back what the driver put in place: the folder for a
 * real target, the memory for the fake.
 */
export function targetContract(opts: { placed(d: StackTarget): Promise<Placed> | Placed }) {
  return defineContract<StackTarget>('monitoring.targets', TARGET_SPEC_VERSION, [
    {
      name: 'apply places every file with its content and lists the paths sorted',
      async run(d) {
        const files = { 'compose.yml': COMPOSE, 'vmalert/rules/b.yml': 'groups: []\n', 'vmalert/rules/a.yml': 'groups: []\n' };
        const r = await d.apply({ project: 's', files, env: {} });
        expect(r.target).toBe(d.name);
        expect(r.files).toEqual(['compose.yml', 'vmalert/rules/a.yml', 'vmalert/rules/b.yml']);
        expect(typeof r.location).toBe('string');
        expect((await opts.placed(d)).files).toEqual(files);
      },
    },
    {
      name: 'apply delivers the env and never returns a value',
      async run(d) {
        const env = { MON_TOKEN: `${SECRET_MARK}-1`, MON_HASH: `$2a$14$${SECRET_MARK}` };
        const r = await d.apply({ project: 's', files: { 'compose.yml': COMPOSE }, env });
        expect((await opts.placed(d)).env).toEqual(env);
        noSecret(r);
      },
    },
    {
      name: 'a path outside the stack folder throws monitoring.target.path and writes nothing',
      async run(d) {
        for (const bad of ['../evil.yml', '/etc/evil.yml', 'a/../../evil.yml', '.env', 'a//b.yml']) {
          const err = await rejection(d.apply({ project: 's', files: { 'ok.yml': 'x: 1\n', [bad]: 'x: 1\n' }, env: {} }));
          expect(err.code).toBe('monitoring.target.path');
        }
        expect((await opts.placed(d)).files['ok.yml']).toBeUndefined();
      },
    },
    {
      name: 'a value the env file cannot hold throws monitoring.target.env that names the key, not the value',
      async run(d) {
        const err = await rejection(d.apply({ project: 's', files: { 'compose.yml': COMPOSE }, env: { MON_BAD: `it's ${SECRET_MARK}` } }));
        expect(err.code).toBe('monitoring.target.env');
        expect(err.message).toContain('MON_BAD');
        noSecret(err);
      },
    },
    {
      name: 'a second apply replaces the files and removes the ones that went away',
      async run(d) {
        await d.apply({ project: 's', files: { 'compose.yml': COMPOSE, 'vmalert/rules/certs.yml': 'groups: []\n' }, env: {} });
        const r = await d.apply({ project: 's', files: { 'compose.yml': 'name: s2\nservices: {}\n' }, env: {} });
        expect(r.files).toEqual(['compose.yml']);
        expect((await opts.placed(d)).files).toEqual({ 'compose.yml': 'name: s2\nservices: {}\n' });
      },
    },
    {
      name: 'started is true exactly when the driver has the start capability',
      async run(d) {
        const r = await d.apply({ project: 's', files: { 'compose.yml': COMPOSE }, env: {} });
        expect(r.started).toBe(d.supports('start'));
      },
    },
  ], { casesFile: casesFile('targets') });
}

const KINDS: readonly MetricKind[] = ['counter', 'gauge', 'histogram'];
/** A series name that VictoriaMetrics stores and a PromQL selector reads, the dots of `victoriametrics` included. */
const SERIES = /^[a-zA-Z_:][a-zA-Z0-9_:.]*$/;

/** The app metrics driver contract: what the default rules read from a driver. */
export function appMetricsContract() {
  return defineContract<AppMetricsDriver>(
    'monitoring.app-metrics',
    APP_METRICS_SPEC_VERSION,
    [
      {
        name: 'serviceLabel is a PromQL label name',
        run(d) {
          expect(d.serviceLabel).toMatch(/^[a-zA-Z_][a-zA-Z0-9_]*$/);
        },
      },
      {
        name: 'counterFunction is increase or sum_over_time',
        run(d) {
          expect(['increase', 'sum_over_time']).toContain(d.counterFunction);
        },
      },
      {
        name: 'storedName gives a series name for each kind, also for a name with dashes',
        run(d) {
          for (const kind of KINDS) for (const name of ['http.requests', 'http.latency-ms']) expect(d.storedName(name, kind)).toMatch(SERIES);
        },
      },
      {
        name: 'storedName gives two metrics of one kind two names',
        run(d) {
          for (const kind of KINDS) expect(d.storedName('queue.depth', kind)).not.toBe(d.storedName('queue.dead', kind));
        },
      },
    ],
    { casesFile: casesFile('app-metrics') },
  );
}
