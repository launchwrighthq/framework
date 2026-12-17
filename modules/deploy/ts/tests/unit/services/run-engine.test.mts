import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { type Environment, FakeStep, type RunInput, type RunRecord, runEnvironment, selectSteps, stepLine } from '../../../src/index.mts';
import { logMilestones } from '../../../src/services/progress.mts';
import { STEP_LOG_MAX_BYTES } from '../../../src/services/step-log.mts';
import { memoryRunStore } from '../../../src/testing/index.mts';

const SHA = 'a'.repeat(40);

interface World {
  environment: Environment;
  steps: Map<string, FakeStep>;
  store: ReturnType<typeof memoryRunStore>;
  clock: FakeClock;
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
    clock,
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

  it('prints a start line and an end line per step with the title, state and duration, then nothing else on stdout', async () => {
    const w = world({ images: {}, release: {} });
    await runEnvironment(w.input());
    expect(w.out).toEqual([
      'images       started           images',
      'images       planned      0.0s images: one change',
      'release      started           release',
      'release      planned      0.0s release: one change',
    ]);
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
    expect(w.out[1]).toBe('  login with ***');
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

/** A fake step whose apply logs `before`, waits `waitMs` on the run clock, logs `after`, and gives `summary`. */
class SlowStep extends FakeStep {
  constructor(
    private readonly clock: FakeClock,
    private readonly waitMs: number,
    private readonly lines: { before?: string[]; after?: string[]; summary?: string } = {},
  ) {
    super();
  }

  override async apply(plan: Parameters<FakeStep['apply']>[0], ctx: Parameters<FakeStep['apply']>[1]) {
    for (const line of this.lines.before ?? []) ctx.log(line);
    await this.clock.sleep(this.waitMs);
    for (const line of this.lines.after ?? []) ctx.log(line);
    const result = await super.apply(plan, ctx);
    return this.lines.summary === undefined ? result : { ...result, summary: this.lines.summary };
  }
}

/** A fake step that waits, then logs a line, for each pair of its list. */
class TimedStep extends FakeStep {
  constructor(
    private readonly clock: FakeClock,
    private readonly lines: ReadonlyArray<readonly [number, string]>,
  ) {
    super();
  }

  override async apply(plan: Parameters<FakeStep['apply']>[0], ctx: Parameters<FakeStep['apply']>[1]) {
    for (const [ms, line] of this.lines) {
      await this.clock.sleep(ms);
      ctx.log(line);
    }
    return super.apply(plan, ctx);
  }
}

const progress = (r: RunRecord): string => `${r.result} ${r.steps.map((s) => `${s.name}:${s.state}`).join(',')}`;

describe('runEnvironment live record', () => {
  it('writes the record after the lock, at each step start and end, then the final record before the log', async () => {
    const w = world({ a: {}, b: {}, c: {} });
    const { code } = await runEnvironment(w.input({ apply: true }));
    const logged = await w.store.log.read('production');
    expect(code).toBe(0);
    expect(w.store.writes.map((x) => progress(x.record))).toEqual([
      'running a:queued,b:queued,c:queued',
      'running a:running,b:queued,c:queued',
      'running a:changed,b:queued,c:queued',
      'running a:changed,b:running,c:queued',
      'running a:changed,b:changed,c:queued',
      'running a:changed,b:changed,c:running',
      'running a:changed,b:changed,c:changed',
      'ok a:changed,b:changed,c:changed',
    ]);
    expect(logged).toEqual([w.store.writes.at(-1)?.record]);
    expect(logged[0]).toMatchObject({ result: 'ok', startedAt: '2026-11-27T10:12:00.000Z', finishedAt: '2026-11-27T10:12:00.000Z' });
  });

  it('writes the heartbeat time alone every heartbeatMs while a step runs', async () => {
    const w = world({ a: {} });
    w.steps.set('a', new SlowStep(w.clock, 30_001));
    const run = runEnvironment(w.input({ apply: true, live: { heartbeatMs: 30_000 } }));
    await w.clock.advance(30_001);
    await run;
    expect(w.store.writes.map((x) => `${progress(x.record)} ${x.record.heartbeatAt}`)).toEqual([
      'running a:queued 2026-11-27T10:12:00.000Z',
      'running a:running 2026-11-27T10:12:00.000Z',
      'running a:running 2026-11-27T10:12:30.000Z',
      'running a:changed 2026-11-27T10:12:30.001Z',
      'ok a:changed 2026-11-27T10:12:30.001Z',
    ]);
  });

  it('stores the step log on a flush with new lines and again at the step end', async () => {
    const w = world({ a: {} });
    w.steps.set('a', new SlowStep(w.clock, 10_001, { before: ['one', 'two', 'three'], after: ['four', 'five'] }));
    const run = runEnvironment(w.input({ apply: true, live: { flushMs: 10_000 } }));
    await w.clock.advance(10_001);
    await run;
    const start = stepLine('a', 'started', null, 'a');
    const end = stepLine('a', 'changed', 10_001, 'a: one change');
    expect(w.store.logWrites.map((x) => [x.run, x.step, x.text])).toEqual([
      ['r-20261127-1012-a1b2', 'a', `${start}\none\ntwo\nthree\n`],
      ['r-20261127-1012-a1b2', 'a', `${start}\none\ntwo\nthree\nfour\nfive\n${end}\n`],
    ]);
    expect(w.out.slice(0, 7)).toEqual([start, '  one', '  two', '  three', '  four', '  five', end]);
  });

  it('cuts the middle of a step log past 1 MiB and still prints every line', async () => {
    // 1100 lines of 1024 bytes each, the newline included: 76 lines past 1 MiB.
    const lines = Array.from({ length: 1100 }, (_, i) => `${String(i).padStart(4, '0')}${'x'.repeat(1019)}`);
    const w = world({ a: { print: lines } });
    await runEnvironment(w.input({ apply: true }));
    const start = stepLine('a', 'started', null, 'a');
    const end = stepLine('a', 'changed', 0, 'a: one change');
    const written = Buffer.byteLength([start, ...lines, end].map((l) => `${l}\n`).join(''));
    const stored = w.store.stepLogs.get('production/r-20261127-1012-a1b2/a')?.split('\n') ?? [];
    expect([stored[0], stored[1], stored.at(-3), stored.at(-2)]).toEqual([start, lines[0], lines[1099], end]);
    expect(stored.filter((l) => l.startsWith('... '))).toEqual([`... ${written - STEP_LOG_MAX_BYTES} bytes cut ...`]);
    expect(w.out.filter((l) => l.startsWith('  ')).length).toBe(1100);
  });

  it('masks an operator value in every stored log line, summary and record', async () => {
    const secret = 'ghp_0123456789abcdef';
    const w = world({ a: {} }, { GHCR_TOKEN: secret });
    w.steps.set('a', new SlowStep(w.clock, 0, { before: [`login with ${secret}`], summary: `pushed with ${secret}` }));
    await runEnvironment(w.input({ apply: true }));
    expect(JSON.stringify([w.store.writes, w.store.logWrites, await w.store.log.read('production')])).not.toContain(secret);
    const lines = [stepLine('a', 'started', null, 'a'), 'login with ***', stepLine('a', 'changed', 0, 'a: pushed with ***')];
    expect([w.store.logWrites.map((x) => x.text), w.store.writes.at(-1)?.record.steps[0]?.summary]).toEqual([[`${lines.join('\n')}\n`], 'pushed with ***']);
  });

  it('prints one line per failed live write and still ends ok with its final record', async () => {
    const w = world({ a: { print: ['one'] }, b: {} });
    w.store.failWrites = 'offline';
    const { code } = await runEnvironment(w.input({ apply: true }));
    // Eight writes are queued and each one fails: the start, two records and one log per step, and
    // the final record. The record of a step end goes before its log, so no record write gives way.
    expect(w.err).toEqual(Array.from({ length: 8 }, () => 'deploy: live record not written: run store fake: offline'));
    expect([code, (await w.store.log.read('production')).map(progress), w.store.lock.holders.size]).toEqual([0, ['ok a:changed,b:changed'], 0]);
  });

  it('stops the timers and appends a failed record when the run stops on an error', async () => {
    const w = world({ a: {}, b: {} });
    const out = (line: string): void => {
      if (line === stepLine('a', 'changed', 0, 'a: one change')) throw new LaunchwrightError('test.screen', 'the screen closed');
    };
    await expect(runEnvironment(w.input({ apply: true, out }))).rejects.toMatchObject({ code: 'test.screen' });
    const writes = w.store.writes.length;
    await w.clock.advance(10 * 30_000);
    expect([w.store.writes.length, w.store.lock.holders.size, (await w.store.log.read('production')).map(progress)]).toEqual([writes, 0, ['failed a:changed']]);
  });

  it('writes no live record and no step log in a plan run', async () => {
    const w = world({ a: { print: ['one'] } });
    await runEnvironment(w.input());
    expect([w.store.writes, w.store.logWrites]).toEqual([[], []]);
  });

  it('removes the live records past keepRuns at the end of a run and keeps every logged record', async () => {
    const w = world({ a: {} });
    const runs = ['r-20261127-1012-aaaa', 'r-20261127-1013-bbbb', 'r-20261127-1014-cccc'];
    for (const runId of runs) await runEnvironment(w.input({ apply: true, runId, live: { keepRuns: 2 } }));
    expect([[...(w.store.live.get('production')?.keys() ?? [])].sort(), (await w.store.log.read('production')).map((r) => r.run)]).toEqual([runs.slice(1), runs]);
  });

  it('puts the ci block in each live write and in the final record', async () => {
    const w = world({ a: {} });
    const ci = { provider: 'github' as const, runId: '4242', url: 'https://github.com/acme/app/actions/runs/4242' };
    const { record } = await runEnvironment(w.input({ apply: true, ciRun: ci }));
    expect([...new Set(w.store.writes.map((x) => JSON.stringify(x.record.ci)))]).toEqual([JSON.stringify(ci)]);
    expect(record.ci).toEqual(ci);
  });

  it('rolls back to a record of the live engine and to a record of the old shape', async () => {
    const w = world({ release: { releases: { web: 'rel-2' } }, verify: {} });
    w.environment.steps = ['release', 'verify'].map((kind) => ({ kind, name: kind, settings: {} }));
    // The old engine wrote no heartbeatAt, finishedAt or ci.
    const old: RunRecord = { run: 'r-old', environment: 'production', commit: SHA, host: 'ci', result: 'ok', apply: true, startedAt: '2026-11-26T10:00:00.000Z', steps: [], releases: { web: 'rel-1' } };
    await w.store.log.append('production', old);
    await runEnvironment(w.input({ apply: true, runId: 'r-20261127-1012-new0' }));
    await w.store.log.append('production', { ...old, run: 'r-newest', startedAt: '2026-11-27T11:00:00.000Z', releases: { web: 'rel-3' } });
    const back = await runEnvironment(w.input({ rollback: {}, runId: 'r-20261127-1013-back' }));
    const older = await runEnvironment(w.input({ rollback: { to: 'r-old' }, runId: 'r-20261127-1014-olds' }));
    expect([back.record.rollback, older.record.rollback]).toEqual(['r-20261127-1012-new0', 'r-old']);
    expect(w.steps.get('release')?.contexts.map((c) => c.rollback?.releases)).toEqual([undefined, { web: 'rel-2' }, { web: 'rel-1' }]);
  });
});

/** A fake step kind with a title of its own. */
class TitledStep extends FakeStep {
  readonly title = 'Seeding tags';
}

/** The record writes of a run as `<state of step a> <its milestone>` per write. */
const milestoneWrites = (w: World): string[] => w.store.writes.map((x) => `${x.record.steps[0]?.state} ${x.record.steps[0]?.progress?.text ?? '-'}`);

describe('runEnvironment step lines', () => {
  it('prints the start, done and failed texts of the entry, and the error after the failed text', async () => {
    const w = world({ seed: {}, broken: { fail: 'apply', message: 'no database' }, after: {} });
    w.environment.steps = [
      { kind: 'fake', name: 'seed', settings: {}, messages: { start: 'Starting seeding..', done: 'Seeded categories successfully' } },
      { kind: 'fake', name: 'broken', settings: {}, messages: { failed: 'Seeding failed' } },
      { kind: 'fake', name: 'after', settings: {} },
    ];
    await runEnvironment(w.input({ apply: true }));
    expect(w.out).toEqual([
      stepLine('seed', 'started', null, 'Starting seeding..'),
      stepLine('seed', 'changed', 0, 'Seeded categories successfully'),
      stepLine('broken', 'started', null, 'broken'),
      stepLine('broken', 'failed', 0, 'Seeding failed: deploy.step.fake: no database'),
      stepLine('after', 'skipped', null),
    ]);
  });

  it('ends an unchanged step with its title and summary and leaves out its done text', async () => {
    const w = world({ seed: { unchanged: true } });
    w.environment.steps = [{ kind: 'fake', name: 'seed', settings: {}, messages: { title: 'Seeding tags', done: 'Seeded categories successfully' } }];
    await runEnvironment(w.input({ apply: true }));
    expect(w.out).toEqual([stepLine('seed', 'started', null, 'Seeding tags'), stepLine('seed', 'unchanged', 0, 'Seeding tags: nothing to do')]);
  });

  it('ends a failed step without a failed text with the title and failed', async () => {
    const w = world({ seed: { fail: 'plan', message: 'no database' } });
    await runEnvironment(w.input());
    expect(w.out.at(-1)).toBe(stepLine('seed', 'failed', 0, 'seed failed: deploy.step.fake: no database'));
  });

  it('takes the title of the step kind, and the title of the entry over it', async () => {
    const w = world({ kind: {}, entry: {} });
    w.steps.set('kind', new TitledStep());
    w.steps.set('entry', new TitledStep());
    w.environment.steps = [
      { kind: 'fake', name: 'kind', settings: {} },
      { kind: 'fake', name: 'entry', settings: {}, messages: { title: 'Seeding categories' } },
    ];
    const { record } = await runEnvironment(w.input({ apply: true }));
    expect([w.out[0], w.out[2], record.steps.map((s) => s.title)]).toEqual([
      stepLine('kind', 'started', null, 'Seeding tags'),
      stepLine('entry', 'started', null, 'Seeding categories'),
      ['Seeding tags', 'Seeding categories'],
    ]);
  });

  it('puts the title of each step in the queued, running and final record', async () => {
    const w = world({ a: {}, b: {} });
    w.steps.set('a', new TitledStep());
    await runEnvironment(w.input({ apply: true }));
    expect(w.store.writes.slice(0, 2).map((x) => x.record.steps.map((s) => `${s.state} ${s.title}`))).toEqual([
      ['queued Seeding tags', 'queued b'],
      ['running Seeding tags', 'queued b'],
    ]);
    expect((await w.store.log.read('production'))[0]?.steps.map((s) => s.title)).toEqual(['Seeding tags', 'b']);
  });

  it('masks an operator value in each text of the entry', async () => {
    const secret = 'ghp_0123456789abcdef';
    const w = world({ seed: {} }, { GHCR_TOKEN: secret });
    w.environment.steps = [{ kind: 'fake', name: 'seed', settings: {}, messages: { title: `Seeding ${secret}`, start: `Starting ${secret}`, done: `Done ${secret}` } }];
    const { record } = await runEnvironment(w.input({ apply: true }));
    expect([w.out, record.steps[0]?.title]).toEqual([[stepLine('seed', 'started', null, 'Starting ***'), stepLine('seed', 'changed', 0, 'Done ***')], 'Seeding ***']);
  });

  it('folds each step in a GitHub Actions job and prints its end line after the group', async () => {
    const w = world({ a: { print: ['one'] }, b: { fail: 'plan' }, c: {} });
    await runEnvironment(w.input({ keys: { values: { GITHUB_ACTIONS: 'true' }, operatorKeys: [] } }));
    expect(w.out).toEqual([
      '::group::a: a',
      stepLine('a', 'started', null, 'a'),
      '  one',
      '::endgroup::',
      stepLine('a', 'planned', 0, 'a: one change'),
      '::group::b: b',
      stepLine('b', 'started', null, 'b'),
      '::endgroup::',
      stepLine('b', 'failed', 0, 'b failed: deploy.step.fake: the fake step failed'),
      stepLine('c', 'skipped', null),
    ]);
  });
});

describe('runEnvironment milestones', () => {
  it('prints each milestone, keeps it in the step log and puts the last one in the record', async () => {
    const w = world({ a: { progress: ['Seeded 40 of 120', 'Seeded 80 of 120', 'Seeded 120 of 120'] } });
    const { record } = await runEnvironment(w.input({ apply: true }));
    const milestones = ['  > Seeded 40 of 120', '  > Seeded 80 of 120', '  > Seeded 120 of 120'];
    expect(w.out.slice(1, 4)).toEqual(milestones);
    expect(w.store.stepLogs.get('production/r-20261127-1012-a1b2/a')?.split('\n').slice(1, 4)).toEqual(milestones);
    expect(record.steps[0]?.progress).toEqual({ text: 'Seeded 120 of 120', at: '2026-11-27T10:12:00.000Z' });
  });

  it('gives one milestone per line of a text and none for a blank text', async () => {
    const w = world({ a: { progress: ['first\nsecond', '', '  '] } });
    await runEnvironment(w.input({ apply: true }));
    expect(w.out.slice(1, -1)).toEqual(['  > first', '  > second']);
  });

  it('turns a lw-progress line of step output into a milestone and does not print the line', async () => {
    const w = world({ a: { print: ['building', 'lw-progress Seeded 40 of 120 categories'] } });
    const { record } = await runEnvironment(w.input());
    expect([w.out.slice(1, -1), record.steps[0]?.progress?.text]).toEqual([['  building', '  > Seeded 40 of 120 categories'], 'Seeded 40 of 120 categories']);
  });

  it('stores an output line that looks like a milestone with one more space in the step log', async () => {
    const w = world({ a: { print: ['  > pkg@1.0.0 seed'] } });
    await runEnvironment(w.input({ apply: true }));
    const log = w.store.stepLogs.get('production/r-20261127-1012-a1b2/a') ?? '';
    expect([w.out[1], log.split('\n')[1], logMilestones(log)]).toEqual(['    > pkg@1.0.0 seed', '   > pkg@1.0.0 seed', []]);
  });

  it('keeps the done text of the entry in the record of a changed step', async () => {
    const w = world({ seed: {} });
    w.environment.steps = [{ kind: 'fake', name: 'seed', settings: {}, messages: { done: 'Seeded categories successfully' } }];
    const { record } = await runEnvironment(w.input({ apply: true }));
    expect(record.steps[0]?.done).toBe('Seeded categories successfully');
  });

  it('masks a milestone and keeps 200 characters of it in the record and the whole line in the step log', async () => {
    const secret = 'ghp_0123456789abcdef';
    const w = world({ a: { progress: [`${secret} ${'x'.repeat(279)}`] } }, { GHCR_TOKEN: secret });
    const { record } = await runEnvironment(w.input({ apply: true }));
    const masked = `*** ${'x'.repeat(279)}`;
    expect([w.out[1], record.steps[0]?.progress?.text]).toEqual([`  > ${masked}`, masked.slice(0, 200)]);
    expect(w.store.stepLogs.get('production/r-20261127-1012-a1b2/a')?.split('\n')[1]).toBe(`  > ${masked}`);
    expect(JSON.stringify([w.out, w.store.writes, w.store.logWrites])).not.toContain(secret);
  });

  it('writes a milestone progressMs after the last record write and makes one write for a burst', async () => {
    const w = world({ a: {} });
    w.steps.set('a', new SlowStep(w.clock, 10_001, { before: ['lw-progress Seeded 40 of 120', 'lw-progress Seeded 80 of 120'] }));
    const run = runEnvironment(w.input({ apply: true, live: { flushMs: 10_000, progressMs: 2_000 } }));
    await w.clock.advance(1_999);
    const early = milestoneWrites(w);
    await w.clock.advance(8_002);
    await run;
    expect([early, milestoneWrites(w)]).toEqual([
      ['queued -', 'running -'],
      ['queued -', 'running -', 'running Seeded 80 of 120', 'changed Seeded 80 of 120', 'changed Seeded 80 of 120'],
    ]);
  });

  it('writes a milestone at once when no record write ran in the last progressMs', async () => {
    const w = world({ a: {} });
    w.steps.set('a', new TimedStep(w.clock, [[5_000, 'lw-progress Seeded 40 of 120'], [5_000, 'done']]));
    const run = runEnvironment(w.input({ apply: true, live: { flushMs: 60_000, progressMs: 2_000 } }));
    await w.clock.advance(5_000);
    const atLine = milestoneWrites(w);
    await w.clock.advance(5_000);
    await run;
    expect(atLine).toEqual(['queued -', 'running -', 'running Seeded 40 of 120']);
  });

  it('writes no record on a flush without a new milestone', async () => {
    const w = world({ a: {} });
    w.steps.set('a', new SlowStep(w.clock, 20_001, { before: ['one'] }));
    const run = runEnvironment(w.input({ apply: true, live: { flushMs: 10_000 } }));
    await w.clock.advance(20_001);
    await run;
    expect(milestoneWrites(w)).toEqual(['queued -', 'running -', 'changed -', 'changed -']);
  });
});
