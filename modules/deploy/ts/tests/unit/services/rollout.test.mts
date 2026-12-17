import { LaunchwrightError } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import type { Release, ReleaseMigrate, RolloutEvent } from '../../../src/drivers/target/contract.mts';
import { type GateOptions, rollout } from '../../../src/services/rollout.mts';
import { fakeNodeOps, planOf } from '../../support/node-ops.mts';

const MIGRATE: ReleaseMigrate = { service: 'api', command: ['node', 'migrate.mjs'], timeoutMs: 600_000 };
const RELEASE: Release = { id: 'c-1a2b3c4d5e6f', image: 'ghcr.io/acme/acme-api:in-aaaaaaaaaaaa', digest: `sha256:${'a'.repeat(64)}`, migrate: MIGRATE };
const GATE: GateOptions = { attempts: 1, intervalMs: 0, sleep: async () => undefined };
/** The time that each one-off run takes on the fake clock. */
const RUN_MS = 1500;

describe('rollout with a migration', () => {
  it('prepares and checks every node, runs the migration on the first node to update, then switches node by node', async () => {
    const ops = fakeNodeOps();
    const result = await rollout(planOf(RELEASE, { a: 'update', b: 'update' }), ops, GATE);
    expect([result.status, ops.calls]).toEqual(['applied', ['prepare a', 'prepare b', 'digest a', 'digest b', 'once a', 'switch a', 'switch b']]);
  });

  it('runs the migration once for two nodes, in a container named after the release', async () => {
    const ops = fakeNodeOps();
    await rollout(planOf(RELEASE, { a: 'update', b: 'update' }), ops, GATE);
    expect(ops.once.map((c) => ({ node: c.node, service: c.request.service, command: c.request.command, name: c.request.name, timeoutMs: c.request.timeoutMs }))).toEqual([
      { node: 'a', service: 'api', command: MIGRATE.command, name: `lw-migrate-${RELEASE.id}`, timeoutMs: MIGRATE.timeoutMs },
    ]);
  });

  it('runs the migration on the node that the migration names', async () => {
    const ops = fakeNodeOps();
    await rollout(planOf({ ...RELEASE, migrate: { ...MIGRATE, node: 'b' } }, { a: 'update', b: 'update' }), ops, GATE);
    expect(ops.once.map((c) => c.node)).toEqual(['b']);
  });

  it('prepares a named migration node that the plan keeps, runs the migration there and never switches it', async () => {
    // Its one-off container needs the Compose file of the new release, which only the prepare writes.
    const ops = fakeNodeOps();
    const result = await rollout(planOf({ ...RELEASE, migrate: { ...MIGRATE, node: 'b' } }, { a: 'update', b: 'keep' }), ops, GATE);
    expect([result.status, ops.calls]).toEqual(['applied', ['prepare a', 'prepare b', 'digest a', 'digest b', 'once b', 'switch a']]);
  });

  it('runs no migration when no node is to update', async () => {
    const ops = fakeNodeOps();
    const result = await rollout(planOf(RELEASE, { a: 'keep', b: 'keep' }), ops, GATE);
    expect([result.status, ops.calls, result.migrate]).toEqual(['applied', [], undefined]);
  });

  it('gives the node, the service, the exit code and the run time of the migration in the result', async () => {
    const clock = fakeClock();
    const ops = fakeNodeOps(async () => (await clock.advance(RUN_MS), { exit: 0, tail: [] }));
    const result = await rollout(planOf(RELEASE, { a: 'update' }), ops, { ...GATE, now: () => clock.now() });
    expect(result.migrate).toEqual({ node: 'a', service: 'api', exit: 0, ms: RUN_MS });
  });

  it('sends each output line of the migration as a migrate event of its node', async () => {
    const ops = fakeNodeOps(async ({ request }) => (request.log('applied 0042_users'), { exit: 0, tail: ['applied 0042_users'] }));
    const events: RolloutEvent[] = [];
    await rollout(planOf(RELEASE, { a: 'update' }), ops, GATE, { onEvent: (e) => events.push(e) });
    expect(events.filter((e) => e.step === 'migrate')[0]).toEqual({ node: 'a', step: 'migrate', ok: true, detail: 'applied 0042_users' });
  });

  it('stops before any switch with deploy.release.migrate on a nonzero exit, and names node, service, exit code and tail', async () => {
    const ops = fakeNodeOps(async () => ({ exit: 3, tail: ['error: relation users exists'] }));
    const result = await rollout(planOf(RELEASE, { a: 'update', b: 'update' }), ops, GATE);
    expect([result.status, result.code, ops.calls.filter((c) => c.startsWith('switch'))]).toEqual(['stopped', 'deploy.release.migrate', []]);
    expect(result.reason).toBe('a: the migration in service api exited 3, no node changed. Last lines:\nerror: relation users exists');
    expect(result.migrate).toMatchObject({ node: 'a', service: 'api', exit: 3 });
  });

  it('stops before any switch with the code of a thrown timeout', async () => {
    const ops = fakeNodeOps(async () => {
      throw new LaunchwrightError('deploy.release.migrate-timeout', 'no exit within 600000 ms');
    });
    const result = await rollout(planOf(RELEASE, { a: 'update', b: 'update' }), ops, GATE);
    expect([result.status, result.code, ops.calls.filter((c) => c.startsWith('switch'))]).toEqual(['stopped', 'deploy.release.migrate-timeout', []]);
  });

  it('stops with deploy.step.config before any write when the nodes cannot run a one-off container', async () => {
    const ops = fakeNodeOps();
    delete ops.runOnce;
    const result = await rollout(planOf(RELEASE, { a: 'update' }), ops, GATE);
    expect([result.status, result.code, ops.calls]).toEqual(['stopped', 'deploy.step.config', []]);
  });

  it('stops with deploy.step.config before any write when the migration names a node of no plan', async () => {
    const ops = fakeNodeOps();
    const result = await rollout(planOf({ ...RELEASE, migrate: { ...MIGRATE, node: 'z' } }, { a: 'update', b: 'update' }), ops, GATE);
    expect([result.status, result.code, result.reason, ops.calls]).toEqual(['stopped', 'deploy.step.config', 'the migration names node z, which target web lacks (nodes: a, b); no node changed', []]);
  });
});
