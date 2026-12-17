import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION } from '../drivers/step/contract.mts';
import { milestoneLines, progressText } from '../services/progress.mts';
import { SECRET_MARK } from './contract.mts';

/** The context of a step test: `lines` collects the log, `milestones` each milestone. */
export type StepTestContext = RunContext & { lines: string[]; milestones: string[] };

/**
 * A run context for a step test. Every env value holds `SECRET_MARK`. As in a run, a log line
 * `lw-progress <text>` goes to `milestones` and not to `lines`.
 */
export function stepContext(overrides: Partial<RunContext> = {}): StepTestContext {
  const lines: string[] = [];
  const milestones: string[] = [];
  const progress = (text: string): void => {
    milestones.push(...milestoneLines(text));
  };
  return {
    environment: 'production',
    commit: '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d',
    apply: true,
    ci: false,
    root: '/srv/project',
    env: { DEPLOY_TOKEN: `token-${SECRET_MARK}-1` },
    targets: [],
    earlier: [],
    log: (line) => {
      const text = progressText(line);
      if (text === undefined) lines.push(line);
      else progress(text);
    },
    progress,
    ...overrides,
    lines,
    milestones,
  };
}

/**
 * The deploy step contract. `context` gives the run context of the driver under test, with a
 * value for each key the step requires; each value holds `SECRET_MARK`.
 */
export function stepContract(opts: { context?: (d: DeployStep) => RunContext & { lines: string[] } } = {}) {
  const contextOf = (d: DeployStep): RunContext & { lines: string[] } => opts.context?.(d) ?? stepContext({ env: Object.fromEntries(d.requires().map((k) => [k, `${k}-${SECRET_MARK}`])) });
  return defineContract<DeployStep>(
    'deploy.step',
    STEP_SPEC_VERSION,
    [
      {
        name: 'requires names each key in upper snake case',
        async run(d) {
          const keys = d.requires();
          expect(keys.every((k) => /^[A-Z][A-Z0-9_]*$/.test(k))).toBe(true);
        },
      },
      {
        name: 'a plan after an apply says unchanged',
        async run(d) {
          const ctx = contextOf(d);
          const plan = await d.plan(ctx);
          if (plan.state === 'planned') await d.apply(plan, ctx);
          expect((await d.plan(ctx)).state).toBe('unchanged');
        },
      },
      {
        name: 'no log line, plan or result holds a key value',
        async run(d) {
          const ctx = contextOf(d);
          const plan = await d.plan(ctx);
          const result = plan.state === 'planned' ? await d.apply(plan, ctx) : null;
          const milestones = 'milestones' in ctx ? ctx.milestones : [];
          expect(JSON.stringify({ lines: ctx.lines, milestones, plan, result })).not.toContain(SECRET_MARK);
        },
      },
    ],
    { casesFile: moduleFixture(import.meta.url, 'contract/step.cases.json') },
  );
}
