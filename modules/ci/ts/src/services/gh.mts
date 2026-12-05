// The `gh` CLI as one injectable function, so a test gives a fake and reaches no GitHub.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { PROCESS_LIMITS, type ProcessLimits } from '../config.mts';
import { runProcess } from './process.mts';

export interface GhResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs `gh <args>` and gives its exit code and output. It rejects only when gh cannot start or runs past its budget. */
export type GhRunner = (args: readonly string[]) => Promise<GhResult>;

/** The `gh` of the PATH, run in `root`. The `gh` login or `GH_TOKEN` gives the access. */
export function ghRunner(root: string, limits: ProcessLimits = PROCESS_LIMITS): GhRunner {
  return async (args) => {
    const out: string[] = [];
    const err: string[] = [];
    const r = await runProcess('gh', [...args], { cwd: root, onLine: (l) => out.push(l), onErrLine: (l) => err.push(l), timeoutMs: limits.captureTimeoutMs, killGraceMs: limits.killGraceMs });
    if (r.timedOut) {
      throw new LaunchwrightError('ci.gh.timeout', `gh ${args.join(' ')} ran past its ${limits.captureTimeoutMs} ms budget and was killed`, { context: { args: args.join(' ') } });
    }
    return { code: r.code, stdout: out.join('\n'), stderr: err.join('\n') };
  };
}

/** The JSON that a gh call printed. Throws `ci.gh.json` that names the call. */
export function ghJson(args: readonly string[], r: GhResult): unknown {
  try {
    return JSON.parse(r.stdout || 'null');
  } catch (cause) {
    throw new LaunchwrightError('ci.gh.json', `gh ${args.join(' ')} printed no JSON`, { cause, context: { args: args.join(' ') } });
  }
}

/** The last line of the stderr of a failed gh call, for a finding. */
export function ghReason(r: GhResult): string {
  return r.stderr.trim().split('\n').at(-1) || `exit ${r.code}`;
}
