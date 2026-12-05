// The contract suite of the `testing.target` driver kind. Every target runs it:
// `runContract(targetSuite({ arrange, cwd }), make)`. A project's own target runs it through
// `@launchwrighthq/testing/testing`.
import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { TARGET_SPEC_VERSION, type TargetResult, type TestTarget } from '../drivers/target/contract.mts';
import type { RunRecord } from '../services/record.mts';

/**
 * What a case needs the target to do. `green` and `red`: the remote `lw test` passes or fails.
 * `unreachable`: the host does not answer. `missing`: the remote is not set up on this machine
 * (for devbox, no `.devbox.env`), so a client without strict mode would run the tests here.
 */
export type TargetScenario = 'green' | 'red' | 'unreachable' | 'missing';

export interface TargetContractOptions {
  /** Readies the target for a scenario and returns the target to run. */
  arrange(target: TestTarget, scenario: TargetScenario): TestTarget | Promise<TestTarget>;
  /** The project root of each run. */
  cwd: () => string;
}

/** The arguments of every contract run. */
export const CONTRACT_ARGS = ['--all'];

/** A run record for a scripted scenario: `green` exits 0, `red` exits 1 with one failed file. */
export function scenarioRecord(scenario: 'green' | 'red'): RunRecord {
  const red = scenario === 'red';
  return {
    id: '2026-01-01T00-00-00-000Z',
    started: '2026-01-01T00:00:00.000Z',
    commit: '0000000',
    dirty: false,
    seed: 7,
    target: 'local',
    machine: 'remote',
    plan: { reason: 'full: --all', full: true, packages: [], tiers: ['unit'], files: ['modules/a/ts/tests/unit/a.test.mts'] },
    workers: { workers: 1, cpus: 2, memory: 0, cap: 16, env: null, devbox: null },
    files: [
      {
        path: 'modules/a/ts/tests/unit/a.test.mts',
        runner: 'vitest',
        tier: 'unit',
        status: red ? 'fail' : 'pass',
        durationMs: 5,
        tests: 1,
        failures: red ? ['adds two numbers'] : [],
      },
    ],
    skips: 0,
    xfails: [],
    warnings: [],
    status: red ? 'red' : 'green',
    exitCode: red ? 1 : 0,
  };
}

async function runIn(opts: TargetContractOptions, target: TestTarget, scenario: TargetScenario): Promise<TargetResult> {
  const ready = await opts.arrange(target, scenario);
  return ready.run(CONTRACT_ARGS, { cwd: opts.cwd(), onLine: () => undefined });
}

/** The suite of `testing.target`, with the case names of `fixtures/contract/target.cases.json`. */
export function targetSuite(opts: TargetContractOptions) {
  return defineContract<TestTarget>(
    'testing.target',
    TARGET_SPEC_VERSION,
    [
      {
        name: 'returns a record for a green run',
        async run(target) {
          const r = await runIn(opts, target, 'green');
          expect(r).toMatchObject({ kind: 'ran', code: 0, record: { status: 'green', exitCode: 0 } });
        },
      },
      {
        name: 'returns a record for a red run with code 1',
        async run(target) {
          const r = await runIn(opts, target, 'red');
          expect(r).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red', exitCode: 1 } });
        },
      },
      {
        name: 'maps an unreachable host to infra unreachable',
        async run(target) {
          const r = await runIn(opts, target, 'unreachable');
          // The local target has no host: it is this machine, so it runs.
          if (!target.supports('isolated')) {
            expect(r.kind).toBe('ran');
            return;
          }
          expect(r).toMatchObject({ kind: 'infra', code: 'unreachable' });
          expect(r.kind === 'infra' && r.message.length > 0).toBe(true);
        },
      },
      {
        name: 'never runs locally when the remote is missing',
        async run(target) {
          const r = await runIn(opts, target, 'missing');
          if (!target.supports('isolated')) {
            expect(r.kind).toBe('ran');
            return;
          }
          expect(r.kind).toBe('infra');
          expect(r.kind === 'infra' && r.message.length > 0).toBe(true);
        },
      },
    ],
    { casesFile: moduleFixture(import.meta.url, 'contract/target.cases.json') },
  );
}
