// The `github` context of a local run, read from the project's git checkout.
import { basename } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { PROCESS_LIMITS, type ProcessLimits } from '../config.mts';
import { capture } from './process.mts';

export interface GithubContextOptions {
  /** `github.event_name`. Default `push`. */
  event?: string;
  /** `github.base_ref` for a `pull_request` event. Default empty. */
  baseRef?: string;
  /** The time source of `github.run_id`. Default: `systemClock`. */
  clock?: Clock;
  /** The budgets of each git call. Default: the defaults of config section `ci`. */
  limits?: ProcessLimits;
}

/**
 * The repository variables of Actions, read with `gh variable list --json name,value` in `root`.
 * The `gh` login or `GH_TOKEN` gives the access. A failed call rejects with `ci.run.vars`, so a
 * run never reads an empty variable that GitHub holds.
 */
export function githubVars(root: string, env?: NodeJS.ProcessEnv, limits: ProcessLimits = PROCESS_LIMITS): { list(): Promise<Record<string, string>> } {
  return {
    async list() {
      const text = await capture('gh', ['variable', 'list', '--json', 'name,value'], root, env, limits).catch((cause: unknown) => {
        throw new LaunchwrightError('ci.run.vars', 'gh variable list failed: GitHub must answer, or the vars of the run are unknown', { cause });
      });
      let rows: unknown;
      try {
        rows = JSON.parse(text || '[]');
      } catch (cause) {
        throw new LaunchwrightError('ci.run.vars', 'gh variable list printed no JSON', { cause });
      }
      if (!Array.isArray(rows)) throw new LaunchwrightError('ci.run.vars', 'gh variable list printed no list');
      const out: Record<string, string> = {};
      for (const row of rows as Array<{ name?: unknown; value?: unknown }>) {
        if (typeof row.name === 'string' && typeof row.value === 'string') out[row.name] = row.value;
      }
      return out;
    },
  };
}

/** `owner/repo` from a GitHub remote URL in SSH or HTTPS form, or null for another host. */
export function repositoryOf(url: string): string | null {
  const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? (m[1] as string) : null;
}

async function remoteUrl(root: string, limits: ProcessLimits): Promise<string | null> {
  const remotes = (await capture('git', ['remote'], root, undefined, limits)).split('\n').filter(Boolean);
  if (!remotes.includes('origin')) return null;
  return capture('git', ['remote', 'get-url', 'origin'], root, undefined, limits);
}

/**
 * The context that Actions would give a push of the current HEAD. `repository` comes from the
 * `origin` remote, else it is `local/<folder name>`.
 */
export async function localGithubContext(root: string, opts: GithubContextOptions = {}): Promise<Record<string, unknown>> {
  const limits = opts.limits ?? PROCESS_LIMITS;
  const sha = await capture('git', ['rev-parse', 'HEAD'], root, undefined, limits);
  const branch = await capture('git', ['rev-parse', '--abbrev-ref', 'HEAD'], root, undefined, limits);
  const url = await remoteUrl(root, limits);
  const repository = (url && repositoryOf(url)) ?? `local/${basename(root)}`;
  const [owner] = repository.split('/');
  return {
    sha,
    ref: branch === 'HEAD' ? sha : `refs/heads/${branch}`,
    ref_name: branch === 'HEAD' ? sha : branch,
    ref_type: 'branch',
    head_ref: '',
    base_ref: opts.baseRef ?? '',
    repository,
    repository_owner: owner,
    event_name: opts.event ?? 'push',
    actor: 'local',
    run_id: String((opts.clock ?? systemClock).now()),
    run_number: '1',
    server_url: 'https://github.com',
    event: {},
  };
}
