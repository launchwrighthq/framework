import { RELEASE_ID, z } from '@launchwrighthq/kernel';

/** Time between SIGTERM and SIGKILL when a budget runs out. */
const KILL_GRACE_MS = 2_000;
/** The budget of a short query such as `git rev-parse`. */
const CAPTURE_TIMEOUT_MS = 60_000;
/** A deploy job ends after this many minutes, also when it waits for a runner that never comes. */
export const DEPLOY_TIMEOUT_MINUTES = 60;
/** The budget of one `docker buildx build` of `lw ci run`. */
const BUILD_TIMEOUT_MS = 3_600_000;

/** The budgets of a short child process and of its kill. */
export interface ProcessLimits {
  killGraceMs: number;
  captureTimeoutMs: number;
}

/** The limits of `lw ci run`: the process limits and the budget of a docker build. */
export interface RunLimits extends ProcessLimits {
  buildTimeoutMs: number;
}

/** The limits with the defaults of config section `ci`. */
export const PROCESS_LIMITS: ProcessLimits = { killGraceMs: KILL_GRACE_MS, captureTimeoutMs: CAPTURE_TIMEOUT_MS };
export const RUN_LIMITS: RunLimits = { ...PROCESS_LIMITS, buildTimeoutMs: BUILD_TIMEOUT_MS };

/** A runner label, digits, `.`, `_` and `-`, so it needs no YAML quoting. */
const label = z.string().regex(/^[A-Za-z0-9._-]+$/, 'a runner label holds only letters, digits, ".", "_" and "-"');

/** One step of the gate. */
export const gateStep = z.strictObject({
  /** The name in the gate report, for example `typecheck`. */
  name: z.string().min(1),
  /** The command, run with `bash -c` in the project root. */
  cmd: z.string().min(1),
  /**
   * Path globs relative to the project root. The step runs only when a changed file matches one.
   * Without `when`, the step always runs.
   */
  when: z.array(z.string().min(1)).min(1).optional(),
  /** The time budget of this step in milliseconds. Default `ci.budgetMs`. */
  budgetMs: z.number().int().positive().optional(),
  /** The names of earlier steps this step waits for. It starts when each has ended, whatever its result. */
  after: z.array(z.string().min(1)).min(1).optional(),
  /**
   * Where the step runs. `here` (the default): this machine. `target`: the test target of
   * `lw verify`, through `lw test exec`. On the `local` target both are this machine.
   */
  on: z.enum(['here', 'target']).optional(),
});
export type GateStep = z.infer<typeof gateStep>;

/**
 * Config section `ci`. `runner` picks the `runs-on` of the workflow stubs: `github` gives
 * `ubuntu-24.04`, `ubicloud` gives `ubicloud-standard-4`, and `self-hosted` uses `labels`, which
 * it requires. `labels` also replaces the label of the other two. `gate` lists the steps of
 * `lw verify`. The test target of `lw verify` comes from config section `testing` (`targets.full`).
 */
export const ciConfig = z
  .strictObject({
    runner: z.enum(['github', 'ubicloud', 'self-hosted']).default('github'),
    labels: z.array(label).default([]),
    /** Where `lw ci workflows` writes and where `lw ci run` reads, relative to the project root. */
    workflows: z.string().min(1).default('.github/workflows'),
    /** The branch that `lw verify` and `lw test` compare with for test impact. */
    base: z.string().min(1).default('main'),
    /**
     * The time budget of a gate step without its own `budgetMs`. Default 30 minutes. A step that
     * runs longer is `hung`: the gate kills it. The `lw test` step on a devbox target has no
     * budget: the devbox watchdog limits it.
     */
    budgetMs: z.number().int().positive().default(1_800_000),
    gate: z.array(gateStep).default([]),
    /** The number of gate steps that `lw verify` runs at one time. Default 1: one after another. */
    parallel: z.number().int().min(1).max(32).default(1),
    /** The time between SIGTERM and SIGKILL when the budget of a child process runs out. */
    killGraceMs: z.number().int().positive().default(KILL_GRACE_MS),
    /** The budget of a short query such as `git rev-parse` or a `gh` call. */
    captureTimeoutMs: z.number().int().positive().default(CAPTURE_TIMEOUT_MS),
    /** The `timeout-minutes` of each deploy job of `deploy.yml`. */
    deployTimeoutMinutes: z.number().int().positive().default(DEPLOY_TIMEOUT_MINUTES),
    /** The budget of one `docker buildx build` of the `docker/build-push-action` shim of `lw ci run`. */
    buildTimeoutMs: z.number().int().positive().default(BUILD_TIMEOUT_MS),
    /** The number of `lw test --shard` jobs in the `gate` workflow stub. */
    testShards: z.number().int().min(1).max(64).default(4),
    /** Registry retention: `lw ci prune`. */
    registry: z
      .strictObject({
        default: z.string().min(1).default('fake'),
        drivers: z.record(z.string(), z.record(z.string(), z.unknown())).prefault({}),
        /** The repositories (ghcr.io packages, DOCR repositories) that a prune reads. */
        repositories: z.array(z.string().min(1)).default([]),
        /** Keep every manifest updated within this many days. */
        days: z.number().int().nonnegative().default(14),
        /** Keep this many newest manifests whatever their age. */
        keepNewest: z.number().int().nonnegative().default(5),
        /** The pattern of a tag the pipeline mints per build: the release id `<build>-<sha7>` by default. Any other tag protects its manifest. */
        buildTag: z
          .string()
          .default(RELEASE_ID.source)
          .refine((s) => {
            try {
              new RegExp(s);
              return true;
            } catch (err) {
              if (err instanceof SyntaxError) return false;
              throw err;
            }
          }, 'buildTag must be a regular expression'),
      })
      .prefault({}),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.runner === 'self-hosted' && cfg.labels.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['labels'], message: 'runner self-hosted needs at least one label' });
    }
    const seen = new Set<string>();
    for (const [i, step] of cfg.gate.entries()) {
      if (seen.has(step.name)) ctx.addIssue({ code: 'custom', path: ['gate', i, 'name'], message: `two gate steps have the name ${step.name}` });
      for (const [j, name] of (step.after ?? []).entries()) {
        if (!seen.has(name)) ctx.addIssue({ code: 'custom', path: ['gate', i, 'after', j], message: `${step.name} waits for ${name}, which is not a step before it` });
      }
      seen.add(step.name);
    }
  });
export type CiConfig = z.infer<typeof ciConfig>;
