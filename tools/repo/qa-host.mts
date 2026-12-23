// The host half of `pnpm lw-qa`: `node --import tsx tools/repo/qa-host.mts <request>` in the devbox
// workspace. It runs the rows on the playground QA stack, prints the report folder as an archive
// and exits with the code of the pass.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { messageOf } from '@launchwrighthq/kernel';
import { ROOT } from './framework-config.mts';
import { archiveLines } from './qa-archive.mts';

/** The exit code of a wrong flag, row, leg or plan. The host prints one line that names it. */
export const REFUSED = 2;

/** What the workstation asks the host to run. */
export interface HostRequest {
  slug: string;
  /** The text of the plan. A plan under `.lw/` does not reach the host with the sync. */
  plan: string;
  /** `--only` and `--legs` with their values. */
  filter: string[];
}

/** The request as one shell-safe word. */
export const encodeRequest = (request: HostRequest): string => gzipSync(JSON.stringify(request)).toString('base64');

export const decodeRequest = (word: string): HostRequest => JSON.parse(gunzipSync(Buffer.from(word, 'base64')).toString('utf8')) as HostRequest;

/** The playground folder of the report. `.devbox/exclude` keeps the sync away from it. */
const reportFolder = (slug: string): string => join('.lw', 'lw-qa', slug);

function runOnHost(request: HostRequest): number {
  const playground = join(ROOT, 'playground');
  const folder = reportFolder(request.slug);
  const dir = join(playground, folder);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const plan = `${request.slug}.shots.json`;
  writeFileSync(join(dir, plan), request.plan);
  const pass = spawnSync(process.execPath, ['--import', 'tsx', 'tests/support/qa-rows-main.mts', join(folder, plan), ...request.filter], { cwd: playground, stdio: 'inherit' });
  if (pass.error) throw pass.error;
  const code = pass.status ?? 1;
  if (code === REFUSED) return code;
  if (!existsSync(join(dir, 'assets', request.slug, 'evidence.lock.json'))) {
    process.stderr.write(`lw-qa: the pass exited ${code} and recorded no evidence\n`);
    return code === 0 ? 1 : code;
  }
  for (const line of archiveLines(dir)) process.stdout.write(`${line}\n`);
  return code;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = runOnHost(decodeRequest(process.argv[2] ?? ''));
  } catch (error) {
    process.stderr.write(`lw-qa: ${messageOf(error)}\n`);
    process.exitCode = 1;
  }
}
