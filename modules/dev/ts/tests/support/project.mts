import { cp, mkdir, mkdtemp, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DevContext, FleetPlanner } from '../../src/index.mts';
import { LINUX, NO_GPU } from './host.mts';

/**
 * The planner of module `gpu`, by its path. The tests of `gpu` depend on `dev` through `testing`,
 * so a package dependency here would close a workspace cycle.
 */
const GPU_PLANNER = pathToFileURL(join(import.meta.dirname, '..', '..', '..', '..', 'gpu', 'ts', 'src', 'services', 'dev-fleet.mts')).href;

/** The fixture project. Tests copy it, so run files never land in the source tree. */
export const FIXTURE = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'project');
export const SURFACES = join(FIXTURE, 'surfaces');

export async function tempDir(prefix = 'lw-dev-'): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), prefix)));
}

export interface TestProject {
  root: string;
  configDir: string;
  out: string;
  lines: { out: string[]; err: string[] };
  controller: AbortController;
  ctx(extra?: Partial<DevContext>): DevContext;
}

/** A copy of the fixture project, a temp config dir and a temp output dir for the surface reports. */
export async function testProject(): Promise<TestProject> {
  const base = await tempDir();
  const root = join(base, 'project');
  await cp(FIXTURE, root, { recursive: true });
  const configDir = join(base, 'config');
  const out = join(base, 'out');
  await mkdir(out);
  const lines = { out: [] as string[], err: [] as string[] };
  const controller = new AbortController();
  return {
    root,
    configDir,
    out,
    lines,
    controller,
    ctx(extra = {}) {
      return {
        root,
        commonDir: join(root, '.git'),
        configDir,
        env: { PATH: process.env.PATH, LW_TEST_OUT: out },
        out: (l) => lines.out.push(l),
        err: (l) => lines.err.push(l),
        signal: controller.signal,
        isPortFree: async () => true,
        host: LINUX,
        supervisor: { killAfterMs: 500, backoff: { initialMs: 50, maxMs: 200, resetAfterMs: 2000 }, out: () => undefined },
        compose: async () => ({ code: 0, stdout: '', stderr: '' }),
        // The tests start no git: git ignores the log folder, and any other git call is a test defect.
        git: async (args) => {
          if (args[0] === 'check-ignore') return { code: 0, stdout: '', stderr: '' };
          throw new Error(`git ${args.join(' ')} needs a git of the test`);
        },
        // A machine without a GPU, and no uv: a fleet test gives its own probe and runner.
        gpuProbe: NO_GPU,
        fleetRunner: async (args) => {
          throw new Error(`${args.join(' ')} needs a fleet runner of the test`);
        },
        watchTree: () => ({ stop: () => undefined }),
        // The fixture module gpu names the planner of the gpu package, which the fixture root does not install.
        fleetPlanner: async (spec) => {
          if (spec !== '@launchwrighthq/gpu/dev-fleet') throw new Error(`the planner ${spec} needs a loader of the test`);
          return ((await import(GPU_PLANNER)) as { fleetPlanner: FleetPlanner }).fleetPlanner;
        },
        ...extra,
      };
    },
  };
}

/** The JSON report a surface wrote, or undefined before it wrote one. */
export async function report<T = Record<string, unknown>>(out: string, surface: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(join(out, `${surface}.json`), 'utf8')) as T;
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || cause instanceof SyntaxError) return undefined;
    throw cause;
  }
}
