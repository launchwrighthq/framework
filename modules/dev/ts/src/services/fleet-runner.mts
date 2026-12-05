// The calls of a run to Python console scripts of modules: the `status` and `stop` commands of each
// fleet hook, and the publish of the code watch of a planner. Each goes
// through one runner.
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { FLEET_TIMEOUT_MS } from '../config.mts';
import { runShortCommand } from './short-command.mts';
import type { RunnerResult } from './compose.mts';

/** Runs a Python console script with its arguments in the project root `cwd`. Tests give a fake. */
export type FleetRunner = (args: string[], opts: { cwd: string }) => Promise<RunnerResult>;

/**
 * The real runner: `uv run --no-sync <args>`, as a module process of `runtime = "python"` runs.
 * `timeoutMs` is the budget of each call (`dev.fleet.commandTimeoutMs`).
 */
export function fleetRunner(timeoutMs: number): FleetRunner {
  return (args, opts) =>
    runShortCommand('uv', ['run', '--no-sync', ...args], {
      cwd: opts.cwd,
      capture: true,
      timeoutMs,
      startError: (cause) => {
        const missing = cause.code === 'ENOENT';
        return new LaunchwrightError(missing ? 'dev.fleet.uv' : 'dev.fleet.run', missing ? 'uv is not on PATH. Install uv to run the GPU fleet.' : `Cannot run ${args[0]}.`, { cause });
      },
    });
}

/** The real runner with the default budget of `dev.fleet.commandTimeoutMs`. */
export const uvFleetRunner: FleetRunner = fleetRunner(FLEET_TIMEOUT_MS);

/** One live host of the `status` command of a fleet hook. */
export interface FleetHost {
  id: string;
  pool: string;
  shape: string;
  provider: string;
  state: string;
}

/** One fleet hook of a run: its module, and the argv of `status` and `stop` with the config file of the run. */
export interface RunFleetHook {
  module: string;
  status: string[];
  stop: string[];
}

/** The argv of one hook command: its words, with `{config}` replaced by the path `config`. */
export function hookArgv(command: string, config: string): string[] {
  return command
    .trim()
    .split(/\s+/)
    .map((word) => word.replaceAll('{config}', config));
}

const statusOutput = z.object({
  hosts: z.array(z.object({ id: z.string(), pool: z.string(), shape: z.string(), provider: z.string(), state: z.string() })),
});

/** The hosts of the JSON of a `status` command. Throws `dev.fleet.status` for other output. */
export function parseHosts(stdout: string): FleetHost[] {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch (cause) {
    throw new LaunchwrightError('dev.fleet.status', 'The fleet status gave no JSON.', { cause });
  }
  const result = statusOutput.safeParse(data);
  if (!result.success) throw new LaunchwrightError('dev.fleet.status', 'The fleet status JSON has no list "hosts" of hosts with id, pool, shape, provider and state.', { cause: result.error });
  return result.data.hosts.map(({ id, pool, shape, provider, state }) => ({ id, pool, shape, provider, state }));
}

function lastLine(text: string): string {
  return text.trim().split('\n').at(-1) ?? '';
}

/** The live hosts of one fleet hook of a run. Throws `dev.fleet.status` when its `status` command fails. */
export async function fleetHosts(runner: FleetRunner, root: string, hook: RunFleetHook): Promise<FleetHost[]> {
  const r = await runner(hook.status, { cwd: root });
  if (r.code !== 0) {
    throw new LaunchwrightError('dev.fleet.status', `The fleet status of module ${hook.module} failed: ${lastLine(r.stderr) || `exit code ${r.code}`}`, { context: { module: hook.module, code: r.code } });
  }
  return parseHosts(r.stdout);
}

/**
 * Releases every live host of one fleet hook of a run with its `stop` command, and waits for it.
 * On a failure, gives one line per host that still lives, with its id, provider and the error.
 * `ok` is false then.
 */
export async function releaseFleet(runner: FleetRunner, root: string, hook: RunFleetHook): Promise<{ ok: boolean; lines: string[] }> {
  const down = await runner(hook.stop, { cwd: root });
  if (down.code === 0) return { ok: true, lines: [`fleet: ${lastLine(down.stdout) || 'hosts released'}`] };
  const error = lastLine(down.stderr) || `the fleet stop of module ${hook.module} exit code ${down.code}`;
  let left: FleetHost[];
  try {
    left = await fleetHosts(runner, root, hook);
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError)) throw cause;
    return { ok: false, lines: [`fleet: release failed: ${error}`, `fleet: cannot list the hosts that still live: ${cause.message}`] };
  }
  const lines = left.map((h) => `fleet: release failed: host ${h.id} provider ${h.provider}: ${error}`);
  return { ok: false, lines: lines.length > 0 ? lines : [`fleet: release failed: ${error}`] };
}

