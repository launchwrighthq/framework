import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ExecAnswer } from './scripted-exec.mts';
import { scriptedExec } from './scripted-exec.mts';

export const HEAD = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export interface GhScenario {
  /** `git status --porcelain` output. Default: a clean tree. */
  status?: string[];
  /** The answer of `gh workflow run`. Default: exit 0. */
  dispatch?: ExecAnswer;
  /** The lines of `gh run view <id> --log`. */
  log?: string[];
  /**
   * The files of the `lw-test-record` artifact by their path in it. `gh run download` writes them
   * into its `-D` folder. Default: no artifact, and `gh run download` fails as gh does.
   */
  artifact?: Record<string, string>;
}

/**
 * git and gh for the actions target, with no process: a clean pushed branch `feature`, a dispatch
 * that starts run 42 named after its `lw_dispatch_id`, a run log of `log`, and a record artifact of
 * `artifact`. Run 43, a newer dispatch of another caller on the same commit, and the older run 41
 * are in every run list.
 */
export function ghRun(s: GhScenario) {
  let dispatched: string | null = null;
  return scriptedExec((cmd, args) => {
    const line = [cmd, ...args].join(' ');
    if (line === 'git status --porcelain') return { lines: s.status ?? [] };
    if (line === 'git rev-parse --abbrev-ref HEAD') return { lines: ['feature'] };
    if (line === 'git rev-parse feature' || line === 'git rev-parse feature@{upstream}') return { lines: [HEAD] };
    if (line.startsWith('gh run list ')) {
      const own = dispatched === null ? [] : [{ databaseId: 42, headSha: HEAD, displayTitle: `gate lw test ${dispatched}` }];
      const others = [
        { databaseId: 43, headSha: HEAD, displayTitle: 'gate lw test 999-other' },
        { databaseId: 41, headSha: HEAD, displayTitle: 'gate lw test 998-older' },
      ];
      return { lines: [JSON.stringify([others[0], ...own, others[1]])] };
    }
    if (line.startsWith('gh workflow run ')) {
      const answer = s.dispatch ?? { code: 0 };
      const id = args.find((a) => a.startsWith('lw_dispatch_id='))?.slice('lw_dispatch_id='.length);
      if ((answer.code ?? 0) === 0 && id !== undefined) dispatched = id;
      return answer;
    }
    if (line === 'gh run watch 42 --exit-status') return { lines: ['* test (1)', '* test-count'] };
    if (line === 'gh run view 42 --log') return { lines: s.log ?? [] };
    if (line.startsWith('gh run download 42 -n lw-test-record -D ')) {
      if (s.artifact === undefined) return { lines: ['no valid artifacts found to download'], code: 1 };
      const dir = args.at(-1) as string;
      for (const [path, text] of Object.entries(s.artifact)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      return { lines: [] };
    }
    return { lines: [`no script for: ${line}`], code: 99 };
  });
}

/** One line of `gh run view --log`: job, step, time, text. */
export function logLine(job: string, text: string): string {
  return `${job}\tlw test\t2026-01-01T00:00:00.0000000Z ${text}`;
}
