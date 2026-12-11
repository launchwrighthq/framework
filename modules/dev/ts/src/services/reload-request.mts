// The handshake of `lw dev reload`. The command writes a request file in the private
// config dir, sends SIGHUP to the run, and waits for the result file of the run. Both files carry
// the run nonce in their names, so a file of an older run never matches. On Windows a hangup
// request file stands for the SIGHUP.
import { join } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import type { Platform } from '@launchwrighthq/tunnel';
import { RELOAD_SLACK_MS } from '../config.mts';
import { privateDir, readJson, removeFile, writeAtomic } from './files.mts';
import { hostPlatform } from './host.mts';
import { askRun } from './run-requests.mts';
import { newNonce, runAlive, type RunRecord, type RunRegistry } from './runs.mts';

export interface ReloadRequest {
  id: string;
  timeoutMs: number;
}

export interface ReloadResult {
  id: string;
  ok: boolean;
  lines: string[];
}

function files(configDir: string, nonce: string): { request: string; result: string } {
  const dir = join(configDir, 'reload');
  return { request: join(dir, `${nonce}.json`), result: join(dir, `${nonce}.result.json`) };
}

/** The pending request of the run `nonce`, or null. The run removes it as it takes it. */
export async function takeReloadRequest(configDir: string, nonce: string): Promise<ReloadRequest | null> {
  const { request } = files(configDir, nonce);
  const data = await readJson<Partial<ReloadRequest> | null>(request, null);
  await removeFile(request);
  if (data === null || typeof data.id !== 'string' || typeof data.timeoutMs !== 'number') return null;
  return { id: data.id, timeoutMs: data.timeoutMs };
}

/** Writes the result of a reload for the waiting command. */
export async function writeReloadResult(configDir: string, nonce: string, result: ReloadResult): Promise<void> {
  await privateDir(join(configDir, 'reload'));
  await writeAtomic(files(configDir, nonce).result, `${JSON.stringify(result)}\n`, 0o600);
}

export interface RequestOptions {
  configDir: string;
  timeoutMs: number;
  /** The wait beyond `timeoutMs` for the migrations and the restarts. Default: `dev.limits.reloadSlackMs`, 10 minutes. */
  slackMs?: number;
  kill?: (pid: number, sig: NodeJS.Signals) => void;
  clock?: Clock;
  /** Picks the SIGHUP or the hangup request file. Default: the platform of this machine. */
  platform?: Platform;
}

/**
 * Asks a run to reload and waits for its result. The run must be in `registry` with the same pid
 * and nonce, and its process must be verified, as for `stopRun`. Throws `dev.reload.run` for a
 * run that gets no signal, `dev.reload.ended` when the run ends first, and `dev.reload.wait`
 * when no result comes within the drain wait plus 10 minutes.
 */
export async function requestReload(run: RunRecord, registry: RunRegistry, opts: RequestOptions): Promise<ReloadResult> {
  const trusted = await registry.trusted(run, { checkout: run.checkout, env: run.env });
  if (!trusted) throw new LaunchwrightError('dev.reload.run', `lw dev pid ${run.pid} (${run.checkout}, env ${run.env}) is not a live registered run; it gets no signal.`, { context: { pid: run.pid } });
  const clock = opts.clock ?? systemClock;
  const { request, result } = files(opts.configDir, trusted.nonce);
  const id = newNonce();
  await privateDir(join(opts.configDir, 'reload'));
  await removeFile(result);
  await writeAtomic(request, `${JSON.stringify({ id, timeoutMs: opts.timeoutMs } satisfies ReloadRequest)}\n`, 0o600);
  const asked = await askRun(trusted, 'hangup', { platform: opts.platform ?? hostPlatform(), configDir: opts.configDir, ...(opts.kill ? { kill: opts.kill } : {}) });
  if (!asked) throw new LaunchwrightError('dev.reload.ended', `lw dev pid ${trusted.pid} ended before the reload.`, { context: { pid: trusted.pid } });
  const slackMs = opts.slackMs ?? RELOAD_SLACK_MS;
  const until = clock.now() + opts.timeoutMs + slackMs;
  for (;;) {
    const answer = await readJson<Partial<ReloadResult> | null>(result, null);
    if (answer?.id === id) {
      await removeFile(result);
      return { id, ok: answer.ok === true, lines: Array.isArray(answer.lines) ? answer.lines.filter((l) => typeof l === 'string') : [] };
    }
    if (!runAlive(trusted, registry.psTimeoutMs)) throw new LaunchwrightError('dev.reload.ended', `lw dev pid ${trusted.pid} ended during the reload.`, { context: { pid: trusted.pid } });
    if (clock.now() > until) {
      await removeFile(request);
      throw new LaunchwrightError('dev.reload.wait', `lw dev pid ${trusted.pid} gave no reload result in ${Math.round((opts.timeoutMs + slackMs) / 1000)} s.`, { context: { pid: trusted.pid } });
    }
    await clock.sleep(50);
  }
}
