// The one-off run of a Compose service of a release on a node, over SSH.
import { type Clock, LaunchwrightError, messageOf, systemClock } from '@launchwrighthq/kernel';
import type { OnceRequest, OnceResult } from '../drivers/target/contract.mts';
import { type ExecResult, lastLines, shq, type SshSession } from './ssh.mts';

/** The number of last output lines that a one-off run gives back in `tail`. */
export const ONCE_TAIL_LINES = 20;

/** The keys of a Compose service that only one container may hold. */
const FIXED_SERVICE_KEYS = ['container_name', 'ports', 'mac_address'];
/** The keys of a network entry of a service that only one container may hold. */
const FIXED_NETWORK_KEYS = ['ipv4_address', 'ipv6_address', 'mac_address'];

function without(entry: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entry).filter(([key]) => !keys.includes(key)));
}

/**
 * A rendered Compose service for a one-off container that runs beside the running one. It keeps the
 * image, the env files, `environment`, the volumes and each network with its aliases, and drops the
 * fixed addresses, the container name and the ports, which the running container holds.
 */
export function oneOffService(service: Record<string, unknown>): Record<string, unknown> {
  const out = without(service, FIXED_SERVICE_KEYS);
  const networks = service.networks;
  if (typeof networks !== 'object' || networks === null || Array.isArray(networks)) return out;
  out.networks = Object.fromEntries(
    Object.entries(networks as Record<string, unknown>).map(([name, join]) => [name, typeof join === 'object' && join !== null ? without(join as Record<string, unknown>, FIXED_NETWORK_KEYS) : join]),
  );
  return out;
}

/** The shell line of a one-off run in `dir`: `<compose> run --rm --no-deps -T --name <name> <service> <command>`, each value quoted. */
export function onceCommand(dir: string, compose: string, request: Pick<OnceRequest, 'service' | 'command' | 'name'>): string {
  const args = [request.service, ...request.command].map(shq).join(' ');
  return `cd ${shq(dir)} && ${compose} run --rm --no-deps -T --name ${shq(request.name)} ${args}`;
}

/** The error of a one-off run that passed its timeout. It names the node, the service and the timeout, never the command. */
export function onceTimeoutError(node: string, request: OnceRequest, detail = '', cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('deploy.release.migrate-timeout', `${node}: the one-off run of service ${request.service} passed its timeout of ${request.timeoutMs} ms; ${detail || `container ${request.name} removed`}`, {
    ...(cause === undefined ? {} : { cause }),
    context: { node, service: request.service, timeoutMs: request.timeoutMs, name: request.name },
  });
}

/** Splits the output chunks of each stream into lines, gives each line to `log` and keeps the last lines. */
class OnceOutput {
  private readonly partial = { stdout: '', stderr: '' };
  private readonly lines: string[] = [];
  private streamed = false;
  private closed = false;

  constructor(private readonly log: (line: string) => void) {}

  add(text: string, stream: 'stdout' | 'stderr'): void {
    if (this.closed) return;
    this.streamed = true;
    const parts = (this.partial[stream] + text).split('\n');
    this.partial[stream] = parts.pop() as string;
    for (const line of parts) this.line(line);
  }

  /** Logs the rest of each stream. A session that gave no chunk gives its output here, at the end. */
  end(result: ExecResult): string[] {
    if (!this.streamed) {
      this.add(result.stdout, 'stdout');
      this.add(result.stderr, 'stderr');
    }
    for (const stream of ['stdout', 'stderr'] as const) if (this.partial[stream] !== '') this.line(this.partial[stream]);
    this.closed = true;
    return this.lines.slice(-ONCE_TAIL_LINES);
  }

  /** Stops the log: output after a timeout does not reach it. */
  close(): void {
    this.closed = true;
  }

  private line(line: string): void {
    this.lines.push(line);
    this.log(line);
  }
}

type Outcome = { kind: 'done'; result: ExecResult } | { kind: 'error'; error: unknown } | { kind: 'timeout' } | { kind: 'aborted' };

/**
 * Runs the shell line `line` of a one-off container on `node` and gives each output line to
 * `request.log`. A nonzero exit is a result, not a throw. A run past `request.timeoutMs` removes
 * the container with `docker rm -f` and throws `deploy.release.migrate-timeout`.
 */
export async function runOnceOn(session: SshSession, node: string, line: string, request: OnceRequest, clock: Pick<Clock, 'sleep'> = systemClock): Promise<OnceResult> {
  const output = new OnceOutput(request.log);
  const timer = new AbortController();
  const run = session.exec(line, { onOutput: (text, stream) => output.add(text, stream) }).then(
    (result): Outcome => ({ kind: 'done', result }),
    (error: unknown): Outcome => ({ kind: 'error', error }),
  );
  // The abort below ends the sleep when the run ends first. That rejection is the expected end of the timer.
  const timeout = clock.sleep(request.timeoutMs, timer.signal).then(
    (): Outcome => ({ kind: 'timeout' }),
    (): Outcome => ({ kind: 'aborted' }),
  );
  const first = await Promise.race([run, timeout]);
  timer.abort();
  if (first.kind === 'error') throw first.error;
  if (first.kind === 'done') return { exit: first.result.code, tail: output.end(first.result) };
  output.close();
  await removeContainer(session, node, request);
  throw onceTimeoutError(node, request);
}

/** Removes the container of a one-off run that passed its timeout. A failed removal throws the timeout error with the reason. */
async function removeContainer(session: SshSession, node: string, request: OnceRequest): Promise<void> {
  let removed: ExecResult;
  try {
    removed = await session.exec(`docker rm -f ${shq(request.name)}`);
  } catch (err) {
    throw onceTimeoutError(node, request, `docker rm -f ${request.name} failed: ${messageOf(err)}`, err);
  }
  if (removed.code !== 0) throw onceTimeoutError(node, request, `docker rm -f ${request.name} exited ${removed.code}: ${lastLines(removed.stderr)}`);
}
