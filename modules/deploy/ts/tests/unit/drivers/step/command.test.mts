import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { CommandStep } from '../../../../src/drivers/step/command.mts';
import type { DeployStep } from '../../../../src/drivers/step/contract.mts';
import { type Environment, FakeStep, MASK, runEnvironment } from '../../../../src/index.mts';
import { FakeProcesses } from '../../../../src/testing/fake-process.mts';
import { memoryRunStore } from '../../../../src/testing/run-store.mts';
import { stepContext } from '../../../../src/testing/step-contract.mts';

const TOKEN = 'cf-token-value-0001';

/** A shell that prints `CLOUDFLARE_API_TOKEN` of its env for `echo $CLOUDFLARE_API_TOKEN`, and exits 2 for `false`. */
function shell(): FakeProcesses {
  return new FakeProcesses().on((call) => {
    const line = call.args[1];
    if (line === 'echo $CLOUDFLARE_API_TOKEN') return { stdout: `token is ${call.env.CLOUDFLARE_API_TOKEN ?? ''}\n` };
    if (line === 'false') return { code: 2, stderr: `refused ${call.env.CLOUDFLARE_API_TOKEN ?? ''}` };
    return undefined;
  });
}

describe('CommandStep', () => {
  it('returns its requires setting as its keys', () => {
    expect(new CommandStep({ run: 'true', requires: ['CLOUDFLARE_API_TOKEN'] }).requires()).toEqual(['CLOUDFLARE_API_TOKEN']);
  });

  it('prints the command in the plan and runs nothing', async () => {
    const sh = shell();
    const ctx = stepContext();
    expect(await new CommandStep({ run: 'pnpm run edges' }, { run: sh.run }).plan(ctx)).toEqual({ state: 'planned', summary: 'pnpm run edges' });
    expect({ lines: ctx.lines, calls: sh.calls }).toEqual({ lines: ['$ pnpm run edges'], calls: [] });
  });

  it('runs the command with sh in the project root with the run env, and exit 0 is changed', async () => {
    const sh = shell();
    const step = new CommandStep({ run: 'echo $CLOUDFLARE_API_TOKEN', requires: ['CLOUDFLARE_API_TOKEN'] }, { run: sh.run });
    const ctx = stepContext({ env: { CLOUDFLARE_API_TOKEN: TOKEN } });
    expect(await step.apply(await step.plan(ctx), ctx)).toEqual({ state: 'changed', summary: 'echo $CLOUDFLARE_API_TOKEN' });
    expect(sh.calls).toEqual([{ command: 'sh', args: ['-c', 'echo $CLOUDFLARE_API_TOKEN'], cwd: ctx.root, env: ctx.env }]);
    expect(ctx.lines).toEqual(['$ echo $CLOUDFLARE_API_TOKEN', `token is ${MASK}`]);
    expect((await step.plan(ctx)).state).toBe('unchanged');
  });

  it('gives each masked lw-progress line of the command as a milestone and not as a log line', async () => {
    const sh = new FakeProcesses().on((call) => ({ stdout: `seeding\nlw-progress Seeded 40 of 120 with ${call.env.CLOUDFLARE_API_TOKEN ?? ''}\n` }));
    const step = new CommandStep({ run: 'npx lw seed tags', requires: ['CLOUDFLARE_API_TOKEN'] }, { run: sh.run });
    const ctx = stepContext({ env: { CLOUDFLARE_API_TOKEN: TOKEN } });
    await step.apply(await step.plan(ctx), ctx);
    expect({ lines: ctx.lines, milestones: ctx.milestones }).toEqual({ lines: ['$ npx lw seed tags', 'seeding'], milestones: [`Seeded 40 of 120 with ${MASK}`] });
  });

  it('has no title of its own, so the run names it by its step name', () => {
    const step: DeployStep = new CommandStep({ run: 'true' });
    expect(step.title).toBeUndefined();
  });

  it('fails with deploy.step.command and the masked last error line on a non-zero exit', async () => {
    const ctx = stepContext({ env: { CLOUDFLARE_API_TOKEN: TOKEN } });
    const step = new CommandStep({ run: 'false', requires: ['CLOUDFLARE_API_TOKEN'] }, { run: shell().run });
    await expect(step.apply(await step.plan(ctx), ctx)).rejects.toMatchObject({ code: 'deploy.step.command', message: `false exited 2: refused ${MASK}` });
  });

  it('refuses a requires entry that is not an env key', () => {
    expect(() => new CommandStep({ run: 'true', requires: ['cloudflare token'] })).toThrow(/must be an env key in upper snake case/);
  });

  it('prints the masked form of an operator key in a run log', async () => {
    const step = new CommandStep({ run: 'echo $CLOUDFLARE_API_TOKEN' }, { run: shell().run });
    const environment: Environment = { name: 'production', runner: 'github', targets: [], steps: [{ kind: 'command', name: 'edges', settings: {} }] };
    const out: string[] = [];
    const { code, record } = await runEnvironment({
      environment,
      buildStep: () => step,
      keys: { values: { CLOUDFLARE_API_TOKEN: TOKEN }, operatorKeys: ['CLOUDFLARE_API_TOKEN'] },
      apply: true,
      commit: 'a'.repeat(40),
      host: 'laptop',
      ci: false,
      root: '/srv/project',
      runId: 'r-20261127-1012-a1b2',
      clock: fakeClock('2026-11-27T10:12:00Z'),
      store: memoryRunStore(),
      out: (l) => out.push(l),
      err: (l) => out.push(l),
    });
    expect({ code, state: record.steps[0]?.state }).toEqual({ code: 0, state: 'changed' });
    expect(out).toContain(`  token is ${MASK}`);
    expect(out.join('\n')).not.toContain(TOKEN);
  });

  it('runs a local check line after the rollout step of an environment, and a failing line fails the run', async () => {
    const sh = new FakeProcesses().on((call) => (call.args[1] === 'npm run cf:bots -- check' ? { code: 1, stderr: 'bots rule is missing' } : undefined));
    const environment: Environment = {
      name: 'production',
      runner: 'github',
      targets: [],
      steps: [
        { kind: 'fake', name: 'rollout', settings: {} },
        { kind: 'command', name: 'cf-bots-check', settings: { run: 'npm run cf:bots -- check' } },
      ],
    };
    const { code, record } = await runEnvironment({
      environment,
      buildStep: (e) => (e.kind === 'command' ? new CommandStep(e.settings, { run: sh.run }) : new FakeStep()),
      keys: { values: {}, operatorKeys: [] },
      apply: true,
      commit: 'a'.repeat(40),
      host: 'laptop',
      ci: false,
      root: '/srv/project',
      runId: 'r-20261127-1012-a1b2',
      clock: fakeClock('2026-11-27T10:12:00Z'),
      store: memoryRunStore(),
      out: () => undefined,
      err: () => undefined,
    });
    expect({ code, states: record.steps.map((s) => `${s.name} ${s.state}`), calls: sh.calls.map((c) => c.args[1]) }).toEqual({
      code: 1,
      states: ['rollout changed', 'cf-bots-check failed'],
      calls: ['npm run cf:bots -- check'],
    });
  });
});
