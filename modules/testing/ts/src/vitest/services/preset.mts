import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ViteUserConfig } from 'vitest/config';
import { runnerLane } from '../../services/lanes.mts';
import { runSeed } from '../../services/seed.mts';
import { ancestorWith } from '../../services/tiers.mts';
import { TIMEOUTS } from '../../services/timeouts.mts';
import { type WorkerInputs, workerCount } from '../../services/workers.mts';
import { workspaceProjects } from './projects.mts';
import { LwReporter } from './reporter.mts';

/**
 * An instance of the reporter file that `LW_TEST_VITEST_REPORTER` names, such as the ledger
 * reporter of a devbox runner step. Vitest refuses a reporter file outside the project folder on
 * the command line, so the preset loads it. The file is an ES module with no top-level await.
 */
function namedReporters(): object[] {
  const file = process.env.LW_TEST_VITEST_REPORTER;
  if (!file) return [];
  const Reporter = (createRequire(import.meta.url)(file) as { default: new () => object }).default;
  return [new Reporter()];
}

export interface LwVitestOptions {
  /** The workspace root. Default: the nearest folder with `pnpm-workspace.yaml` above the working folder. */
  root?: string;
  /** Worker formula inputs. Each missing one comes from the host. */
  workers?: Partial<WorkerInputs>;
}

/**
 * The root Vitest config of a Launchwright workspace. It defines every project
 * inline, so no package has its own Vitest config. It also sets `LW_TEST_SEED` for the workers,
 * `VITEST_MAX_WORKERS` for the projects, and `LW_TEST_LANE` when `lw test` did not set it.
 */
export function lwVitest(opts: LwVitestOptions = {}): ViteUserConfig {
  const root = opts.root ?? ancestorWith(process.cwd(), 'pnpm-workspace.yaml') ?? process.cwd();
  const seed = runSeed(process.env);
  process.env.LW_TEST_SEED = String(seed);
  const workers = workerCount(opts.workers);
  // Vitest runs projects of one group only with one worker count. The variable sets it for
  // every project.
  process.env.VITEST_MAX_WORKERS = String(workers.workers);
  runnerLane(process.env, root);
  const recordDir = process.env.LW_TEST_RECORD_DIR || null;
  const projects = workspaceProjects(root, {
    seed,
    live: (process.env.LW_TEST_LIVE ?? '').trim() !== '',
    setupGuards: fileURLToPath(new URL('./setup-guards.mts', import.meta.url)),
    setupDom: fileURLToPath(new URL('./setup-dom.mts', import.meta.url)),
    fsAllow: [root, fileURLToPath(new URL('../../..', import.meta.url))],
  });
  return {
    root,
    test: {
      root,
      projects,
      maxWorkers: workers.workers,
      isolate: true,
      retry: 0,
      allowOnly: false,
      passWithNoTests: false,
      testTimeout: TIMEOUTS.vitest.test * 1000,
      hookTimeout: TIMEOUTS.vitest.hook * 1000,
      sequence: { shuffle: { files: false, tests: true }, seed },
      reporters: [
        'default',
        new LwReporter({ root, seed, workers, recordDir }),
        ...(recordDir === null ? [] : [['junit', { outputFile: join(recordDir, 'vitest-junit.xml') }] as ['junit', { outputFile: string }]]),
        ...namedReporters(),
      ],
    },
  };
}
