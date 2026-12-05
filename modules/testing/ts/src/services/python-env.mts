// The Python environment check of `lw test`: pytest needs the packages of `uv.lock`.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { runChild } from './process.mts';

/** `uv sync --check` reads the lockfile and the environment; it takes seconds. */
const UV_CHECK_TIMEOUT_MS = 120_000;

/** The command that makes the Python environment match `uv.lock`. */
export const PYTHON_SYNC_COMMAND = 'uv sync --all-packages --frozen';

/**
 * Checks, without a sync, that the environment matches `uv.lock`. Returns null when it matches or
 * when the project has no `uv.lock`, else the message that names the sync command.
 */
export async function pythonEnvProblem(root: string, env: Record<string, string | undefined>): Promise<string | null> {
  if (!existsSync(join(root, 'uv.lock'))) return null;
  const r = await runChild('uv', ['sync', '--all-packages', '--frozen', '--check'], { cwd: root, env: { ...process.env, ...env }, timeoutMs: UV_CHECK_TIMEOUT_MS });
  if (r.code === 0) return null;
  return `the Python environment does not match uv.lock, so pytest cannot import every package. Run ${PYTHON_SYNC_COMMAND}, then run lw test again`;
}
