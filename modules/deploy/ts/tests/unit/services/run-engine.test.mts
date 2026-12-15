import { LaunchwrightError } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type Environment, FakeStep, type RunInput, type RunRecord, runEnvironment, selectSteps } from '../../../src/index.mts';
import { memoryRunStore } from '../../../src/testing/index.mts';

const SHA = 'a'.repeat(40);

interface World {
  environment: Environment;
  steps: Map<string, FakeStep>;
  store: ReturnType<typeof memoryRunStore>;
  out: string[];
  err: string[];
  input(over?: Partial<RunInput>): RunInput;
}

/** Fake steps by name, in order. One FakeStep per name lives across runs, so a second run sees the first apply. */
function world(specs: Record<string, Record<string, unknown>>, values: Record<string, string> = {}): World {
  const steps = new Map(Object.entries(specs).map(([name, s]) => [name, new FakeStep(s)]));
  const environment: Environment = { name: 'production', branch: 'main', runner: 'github', targets: ['web'], steps: Object.keys(specs).map((name) => ({ kind: 'fake', name, settings: {} })) };
  const store = memoryRunStore();
  const out: string[] = [];
  const err: string[] = [];
  const clock = fakeClock('2026-11-27T10:12:00Z');
  return {
    environment,
    steps,
    store,
    out,
    err,
    input: (over = {}) => ({
      environment,
      buildStep: (e) => steps.get(e.name) as FakeStep,
      keys: { values, operatorKeys: Object.keys(values) },
      apply: false,
      commit: SHA,
      host: 'laptop',
      ci: false,
      root: '/srv/project',
      runId: 'r-20261127-1012-a1b2',
      clock,
      store,
      out: (l) => out.push(l),
      err: (l) => err.push(l),
      ...over,
    }),
  };
}

const FIVE = { network: {}, infra: {}, images: {}, migrate: {}, release: {} };
const states = (r: RunRecord): string[] => r.steps.map((s) => `${s.name}:${s.state}`);

describe('runEnvironment after an infra step', () => {
  /** An infra step, then a step whose plan fails, as verify does before the droplet exists. */
  function fresh(infra: Record<string, unknown>) {
    const w = world({ infra, verify: { fail: 'plan', message: 'no active droplet has the tag web' } });
    const environment: Environment = { ...w.environment, steps: [{ kind: 'infra', name: 'infra', settings: {} }, { kind: 'fake', name: 'verify', settings: {} }] };
    return { w, environment };
  }

  it('plans a step whose plan fails while an infra step plans a change, and keeps the error in its summary', async () => {
    const { w, environment } = fresh({});
    const { code, record } = await runEnvironment(w.input({ environment }));
    expect(code).toBe(0);
    expect(record.steps[1]).toMatchObject({ name: 'verify', state: 'planned', summary: 'waits for step infra: deploy.step.fake: no active droplet has the tag web' });
  });

  it('keeps the plan failure when the infra step plans no change or the run applies', async () => {
    const quiet = fresh({ unchanged: true });
    const applying = fresh({});
    const unchanged = await runEnvironment(quiet.w.input({ environment: quiet.environment }));
    const applied = await runEnvironment(applying.w.input({ environment: applying.environment, apply: true }));
    expect([unchanged.code, unchanged.record.steps[1]?.state, applied.code, applied.record.steps[1]?.state]).toEqual([1, 'failed', 1, 'failed']);
  });
});

describe('runEnvironment and a Terraform state', () => {
  it('gives each step the run id and the allow-empty-state switch of the run', async () => {
    const w = world({ infra: {} });
    await runEnvironment(w.input({ allowEmptyState: true }));
    expect(w.steps.get('infra')?.contexts[0]).toMatchObject({ run: 'r-20261127-1012-a1b2', allowEmptyState: true });
    await runEnvironment(w.input());
    expect(w.steps.get('infra')?.contexts[1]?.allowEmptyState).toBeUndefined();
  });
});

describe('runEnvironment', () => {
  it('plans every step and applies none without apply', async () => {
    const w = world(FIVE);
    const { code, record } = await runEnvironment(w.input());
    expect(code).toBe(0);
    expect([...w.steps.values()].map((s) => s.calls)).toEqual([['plan'], ['plan'], ['plan'], ['plan'], ['plan']]);
    expect(states(record)).toEqual(['network:planned', 'infra:planned', 'images:planned', 'migrate:planned', 'release:planned']);
    expect(w.store.lock.calls).toEqual([]);
  });

  it('applies each step before the next one plans', async () => {
    const w = world(FIVE);
    const { code, record } = await runEnvironment(w.input({ apply: true }));
    expect(code).toBe(0);
    expect(states(record)).toEqual(Object.keys(FIVE).map((n) => `${n}:changed`));
    // The last step saw the four steps before it, each one applied already.
    expect(w.steps.get('release')?.contexts[0]?.earlier.map((s) => `${s.name}:${s.state}`)).toEqual(['network:changed', 'infra:changed', 'images:changed', 'migrate:changed']);
  });

  it('stops at a failed step, skips the later ones and exits 1 with the step name and error', async () => {
    const w = world({ ...FIVE, images: { fail: 'apply', message: 'registry refused the push' } });
    const { code, record } = await runEnvironment(w.input({ apply: true }));
    expect(code).toBe(1);
    expect(states(record)).toEqual(['network:changed', 'infra:changed', 'images:failed', 'migrate:skipped', 'release:skipped']);
    expect(w.steps.get('migrate')?.calls).toEqual([]);
    expect(w.err).toEqual(['step images failed: deploy.step.fake: registry refused the push']);
    expect(record.result).toBe('failed');
  });

  it('finishes each step whose plan ran, also after a failed step', async () => {
    const w = world({ ...FIVE, images: { fail: 'apply' } });
    await runEnvironment(w.input({ apply: true }));
    expect([...w.steps.entries()].map(([name, s]) => `${name}:${s.finished}`)).toEqual(['network:1', 'infra:1', 'images:1', 'migrate:0', 'release:0']);
  });

  it('releases the lock and appends the record after a failed step', async () => {
    const w = world({ ...FIVE, images: { fail: 'plan' } });
    await runEnvironment(w.input({ apply: true }));
    expect(w.store.lock.holders.size).toBe(0);
    expect((await w.store.log.read('production')).map((r) => r.result)).toEqual(['failed']);
  });

  it('reports every step unchanged on a second apply with no change', async () => {
    const w = world(FIVE);
    await runEnvironment(w.input({ apply: true }));
    const second = await runEnvironment(w.input({ apply: true, runId: 'r-20261127-1013-b2c3' }));
    expect(second.code).toBe(0);
    expect(states(second.record)).toEqual(Object.keys(FIVE).map((n) => `${n}:unchanged`));
    expect([...w.steps.values()].map((s) => s.applied)).toEqual([1, 1, 1, 1, 1]);
  });

  it('prints one line per step with its name, state and duration, then nothing else on stdout', async () => {
    const w = world({ images: {}, release: {} });
    await runEnvironment(w.input());
    expect(w.out).toEqual(['images       planned      0.0s one change', 'release      planned      0.0s one change']);
  });

  it('gives each step the outputs of the earlier steps', async () => {
    const w = world({ images: { outputs: { digests: { api: `sha256:${'1'.repeat(64)}` } } }, release: {} });
    await runEnvironment(w.input({ apply: true }));
    expect(w.steps.get('release')?.contexts.map((c) => c.earlier)).toEqual([[{ name: 'images', kind: 'fake', state: 'changed', outputs: { digests: { api: `sha256:${'1'.repeat(64)}` } } }]]);
  });

  it('records the release ids that the steps report', async () => {
    const w = world({ release: { releases: { control: 'rel-0412', web: 'rel-0413' } } });
    const { record } = await runEnvironment(w.input({ apply: true }));
    expect(record.releases).toEqual({ control: 'rel-0412', web: 'rel-0413' });
  });

  it('refuses a missing required key before step 1 and prints no value', async () => {
    const w = world({ images: { requires: ['GHCR_USER', 'GHCR_TOKEN'] }, release: {} }, { GHCR_USER: 'octo-operator' });
    await expect(runEnvironment(w.input({ apply: true, targetKeys: ['DEPLOY_SSH_KEY'] }))).rejects.toMatchObject({
      code: 'deploy.run.keys',
      message: 'missing keys: DEPLOY_SSH_KEY, GHCR_TOKEN. Set them in .env.ci, the --env-file, LW_CI_SECRETS or the shell.',
    });
    expect([...w.steps.values()].map((s) => s.calls)).toEqual([[], []]);
    expect(w.store.lock.calls).toEqual([]);
  });

  it('masks every operator value in step output, errors and the record', async () => {
    const secret = 'ghp_0123456789abcdef';
    const w = world({ images: { print: [`login with ${secret}`], fail: 'apply', message: `push refused for ${secret}` } }, { GHCR_TOKEN: secret });
    const { record } = await runEnvironment(w.input({ apply: true }));
    expect(w.out[0]).toBe('  login with ***');
    expect(w.err).toEqual(['step images failed: deploy.step.fake: push refused for ***']);
    expect(JSON.stringify([record, await w.store.log.read('production')])).not.toContain(secret);
  });

  it('refuses a second apply run while the first holds the lock', async () => {
    const w = world({ release: {} });
    await w.store.lock.acquire('production', { run: 'r-other', host: 'ci', commit: SHA, startedAt: '2026-11-27T10:00:00.000Z' });
    await expect(runEnvironment(w.input({ apply: true }))).rejects.toMatchObject({ code: 'deploy.run.locked' });
    expect(w.steps.get('release')?.calls).toEqual([]);
  });

  it('breaks an old lock with breakLock and names its holder', async () => {
    const w = world({ release: {} });
    await w.store.lock.acquire('production', { run: 'r-old', host: 'ci', commit: SHA, startedAt: '2026-11-27T07:00:00.000Z' });
    const { code } = await runEnvironment(w.input({ apply: true, breakLock: true }));
    expect(code).toBe(0);
    expect(w.err).toEqual(['broke the lock of run r-old on ci since 2026-11-27T07:00:00.000Z']);
  });

  it('runs only the release and verify steps of the last good run in a rollback', async () => {
    const w = world({ migrate: {}, release: {}, verify: {} });
    w.environment.steps = [
      { kind: 'migrate', name: 'migrate', settings: {} },
      { kind: 'release', name: 'release', settings: {} },
      { kind: 'verify', name: 'verify', settings: {} },
    ];
    const good: RunRecord = { run: 'r-good', environment: 'production', commit: SHA, host: 'ci', result: 'ok', apply: true, startedAt: '2026-11-26T10:00:00.000Z', steps: [], releases: { web: 'rel-1' } };
    await w.store.log.append('production', good);
    await w.store.log.append('production', { ...good, run: 'r-new', releases: { web: 'rel-2' } });
    const { record } = await runEnvironment(w.input({ rollback: {} }));
    expect(states(record)).toEqual(['release:changed', 'verify:changed']);
    expect(record.rollback).toBe('r-good');
    expect(w.steps.get('migrate')?.calls).toEqual([]);
  });

  it('gives a rollback the targets last first and the releases of the run it returns to', async () => {
    const w = world({ infra: {}, migrate: {}, release: {}, verify: {} });
    w.environment.targets = ['control', 'web'];
    w.environment.steps = ['infra', 'migrate', 'release', 'verify'].map((kind) => ({ kind, name: kind, settings: {} }));
    const good: RunRecord = { run: 'r-good', environment: 'production', commit: SHA, host: 'ci', result: 'ok', apply: true, startedAt: '2026-11-26T10:00:00.000Z', steps: [], releases: { control: 'rel-1', web: 'rel-2' } };
    await w.store.log.append('production', good);
    await w.store.log.append('production', { ...good, run: 'r-bad', result: 'failed', releases: { control: 'rel-3' } });
    await w.store.log.append('production', { ...good, run: 'r-new', releases: { control: 'rel-4', web: 'rel-5' } });
    const { record } = await runEnvironment(w.input({ rollback: {} }));
    const release = w.steps.get('release')?.contexts[0];
    expect([release?.targets, release?.rollback, record.rollback]).toEqual([['web', 'control'], { run: 'r-good', releases: { control: 'rel-1', web: 'rel-2' } }, 'r-good']);
    expect([w.steps.get('infra')?.calls, w.steps.get('migrate')?.calls]).toEqual([[], []]);
    expect(w.store.lock.calls).toEqual(['acquire production r-20261127-1012-a1b2', 'release production r-20261127-1012-a1b2']);
    expect((await w.store.log.read('production')).at(-1)).toMatchObject({ run: 'r-20261127-1012-a1b2', rollback: 'r-good', apply: true });
  });

  it('gives a rollback the release inputs that the release step of that run recorded', async () => {
    const w = world({ release: {}, verify: {} });
    w.environment.steps = ['release', 'verify'].map((kind) => ({ kind, name: kind, settings: {} }));
    const inputs = { web: { id: 'rel-1', commit: SHA, apps: { api: { image: 'ghcr.io/acme/acme-api:in-aaaaaaaaaaaa', digest: `sha256:${'a'.repeat(64)}` } } } };
    const good: RunRecord = { run: 'r-good', environment: 'production', commit: SHA, host: 'ci', result: 'ok', apply: true, startedAt: '2026-11-26T10:00:00.000Z', steps: [{ name: 'release', kind: 'release', state: 'changed', ms: 5, inputs }], releases: { web: 'rel-1' } };
    await w.store.log.append('production', good);
    await w.store.log.append('production', { ...good, run: 'r-new', steps: [], releases: { web: 'rel-2' } });
    await runEnvironment(w.input({ rollback: {} }));
    expect(w.steps.get('release')?.contexts[0]?.rollback).toEqual({ run: 'r-good', releases: { web: 'rel-1' }, inputs });
  });

  it('notes allowUnpushed and the host in the record', async () => {
    const w = world({ release: {} });
    const { record } = await runEnvironment(w.input({ allowUnpushed: true, host: 'ci' }));
    expect(record).toMatchObject({ run: 'r-20261127-1012-a1b2', environment: 'production', commit: SHA, host: 'ci', allowUnpushed: true, apply: false });
  });
});

describe('selectSteps', () => {
  const steps = Object.keys(FIVE).map((name) => ({ kind: name, name, settings: {} }));
  const names = (sel: Parameters<typeof selectSteps>[1]): string[] => selectSteps(steps, sel).map((s) => s.name);

  it('keeps only the steps that --only names, in file order', () => {
    expect(names({ only: ['release', 'images'] })).toEqual(['images', 'release']);
  });

  it('drops the steps that --skip names', () => {
    expect(names({ skip: ['network'] })).toEqual(['infra', 'images', 'migrate', 'release']);
  });

  it('starts at the step that --from names', () => {
    expect(names({ from: 'migrate' })).toEqual(['migrate', 'release']);
  });

  it('refuses an unknown name and lists the steps', () => {
    expect(() => selectSteps(steps, { only: ['image'] })).toThrow('--only names image, which is not a step (steps: network, infra, images, migrate, release)');
  });
});

describe('runEnvironment step targets', () => {
  it('gives a step its own targets in the environment order and the rest every target', async () => {
    const w = world({ gateways: {}, all: {} });
    w.environment.targets = ['control', 'web', 'edge'];
    w.environment.steps = [
      { kind: 'fake', name: 'gateways', settings: {}, targets: ['edge', 'control'] },
      { kind: 'fake', name: 'all', settings: {} },
    ];
    await runEnvironment(w.input());
    expect([w.steps.get('gateways')?.contexts[0]?.targets, w.steps.get('all')?.contexts[0]?.targets]).toEqual([['control', 'edge'], ['control', 'web', 'edge']]);
  });

  it('keeps the scope of a step in a rollback, last first', async () => {
    const w = world({ release: {} });
    w.environment.targets = ['control', 'web', 'edge'];
    w.environment.steps = [{ kind: 'release', name: 'release', settings: {}, targets: ['control', 'edge'] }];
    const good: RunRecord = { run: 'r-good', environment: 'production', commit: SHA, host: 'ci', result: 'ok', apply: true, startedAt: '2026-11-26T10:00:00.000Z', steps: [], releases: { control: 'rel-1' } };
    await w.store.log.append('production', good);
    await w.store.log.append('production', { ...good, run: 'r-new', releases: { control: 'rel-2' } });
    await runEnvironment(w.input({ rollback: {} }));
    expect(w.steps.get('release')?.contexts[0]?.targets).toEqual(['edge', 'control']);
  });
});

/** A fake step whose plan says that only its apply gives the output public_key. */
class PendingStep extends FakeStep {
  override async plan(ctx: Parameters<FakeStep['plan']>[0]) {
    return { ...(await super.plan(ctx)), pending: ['public_key'] };
  }
}

const SCRIPT_SECRET = 'wg-private-0123456789';

/** A fake step whose apply reads a secret script output: it gives the value to the run and names the key secret. */
class SecretStep extends FakeStep {
  override async plan(ctx: Parameters<FakeStep['plan']>[0]) {
    return { ...(await super.plan(ctx)), secretOutputs: ['private_key'] };
  }

  override async apply(plan: Parameters<FakeStep['apply']>[0], ctx: Parameters<FakeStep['apply']>[1]) {
    ctx.addSecrets?.([SCRIPT_SECRET]);
    return { ...(await super.apply(plan, ctx)), outputs: { private_key: SCRIPT_SECRET } };
  }
}

describe('runEnvironment secret outputs', () => {
  it('masks a secret output in every later line, error and the record, and names it secret to later steps', async () => {
    const w = world({ install: {}, after: { print: [`peer ${SCRIPT_SECRET}`], fail: 'apply', message: `refused ${SCRIPT_SECRET}` } });
    w.steps.set('install', new SecretStep());
    const { record } = await runEnvironment(w.input({ apply: true }));
    expect([w.out.filter((l) => l.startsWith('  peer')), w.err, w.steps.get('after')?.contexts[0]?.earlier[0]?.secretOutputs]).toEqual([
      ['  peer ***'],
      ['step after failed: deploy.step.fake: refused ***'],
      ['private_key'],
    ]);
    expect(JSON.stringify([record, await w.store.log.read('production')])).not.toContain(SCRIPT_SECRET);
  });
});

describe('runEnvironment pending outputs', () => {
  it('gives later steps the pending outputs of a plan run and none after an apply', async () => {
    const w = world({ install: {}, after: {} });
    w.steps.set('install', new PendingStep());
    await runEnvironment(w.input());
    await runEnvironment(w.input({ apply: true }));
    expect(w.steps.get('after')?.contexts.map((c) => c.earlier[0]?.pending)).toEqual([['public_key'], undefined]);
  });
});

/** A fake step on a target whose nodesFrom output an earlier plan declares pending. */
class NodesWaitStep extends FakeStep {
  override async plan(): Promise<never> {
    throw new LaunchwrightError('deploy.target.nodes_from_waits', 'target gateways: nodesFrom waits for routes.gateways', { context: { target: 'gateways', waits: 'routes.gateways' } });
  }
}

describe('runEnvironment nodesFrom that waits', () => {
  it('plans the step as waiting in a plan run, makes its outputs wait, and fails it in an apply', async () => {
    const w = world({ install: {}, after: {} });
    w.steps.set('install', new NodesWaitStep());
    const planned = await runEnvironment(w.input());
    expect([planned.code, planned.record.steps[0], w.steps.get('after')?.contexts[0]?.earlier[0]?.pending]).toEqual([
      0,
      expect.objectContaining({ name: 'install', state: 'planned', summary: 'waits for routes.gateways' }),
      ['*'],
    ]);
    const applied = await runEnvironment(w.input({ apply: true }));
    expect([applied.code, applied.record.steps[0]?.state]).toEqual([1, 'failed']);
  });
});
