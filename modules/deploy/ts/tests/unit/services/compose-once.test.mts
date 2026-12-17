import { LaunchwrightError } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import type { OnceRequest } from '../../../src/drivers/target/contract.mts';
import { ONCE_TAIL_LINES, runOnceOn } from '../../../src/services/compose-once.mts';
import type { ExecOptions, ExecResult, SshSession } from '../../../src/services/ssh.mts';
import { CONTRACT_RELEASES, FakeDockerHost } from '../../../src/testing/index.mts';
import { composeWorld } from '../../support/worlds.mts';

const [r1] = CONTRACT_RELEASES;
const NAME = 'lw-migrate-r1';

function request(lines: string[], extra: Partial<OnceRequest> = {}): OnceRequest {
  return { service: 'web', command: ['node', 'src/db/migrate.ts'], name: NAME, timeoutMs: 60_000, log: (line) => lines.push(line), ...extra };
}

/** A session that answers every command with `chunks` on stdout, one onOutput call each, and exit `code`. */
function chunkSession(chunks: string[], code = 0): SshSession {
  return {
    exec: async (_command: string, opts: ExecOptions = {}): Promise<ExecResult> => {
      for (const c of chunks) opts.onOutput?.(c, 'stdout');
      return { code, stdout: chunks.join(''), stderr: '' };
    },
    close: async () => undefined,
  };
}

describe('ComposeNodes.runOnce', () => {
  it('runs the one-off container from the Compose file of the release with each argument shell-quoted', async () => {
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(r1));
    await target.runOnce('app-1', r1, request([], { command: ['sh', '-c', "echo it's done"] }));
    // The fake host runs no Docker: this line is the exact command that a real node gets.
    expect(ssh.host('h1').onceRuns).toEqual([`cd '/srv/app' && docker compose -p 'app' -f '/srv/app/releases/r1/compose.yaml' run --rm --no-deps -T --name '${NAME}' 'web' 'sh' '-c' 'echo it'\\''s done'`]);
    expect(ssh.host('h2').onceRuns).toEqual([]);
  });

  it('sends each output line to the log and returns the exit code with the last lines', async () => {
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(r1));
    const out = Array.from({ length: ONCE_TAIL_LINES + 5 }, (_, i) => `step ${i}`);
    ssh.host('h1').onceOutput = out;
    ssh.host('h1').onceExit = 2;
    const lines: string[] = [];
    const result = await target.runOnce('app-1', r1, request(lines));
    expect(lines).toEqual(out);
    expect(result).toEqual({ exit: 2, tail: out.slice(-ONCE_TAIL_LINES) });
  });

  it('removes the container and throws deploy.release.migrate-timeout after timeoutMs', async () => {
    const host = new FakeDockerHost();
    host.files.set('/srv/app/releases/r1/compose.yaml', JSON.stringify({ services: { web: { image: `ghcr.io/acme/app@${r1.digest}` } } }));
    host.onceHangs = true;
    const clock = fakeClock();
    const session: SshSession = { exec: (command, opts) => host.run(command, opts), close: async () => undefined };
    const line = `cd '/srv/app' && docker compose -p 'app' -f '/srv/app/releases/r1/compose.yaml' run --rm --no-deps -T --name '${NAME}' 'web' 'lw' 'db' 'migrate'`;
    const run = runOnceOn(session, 'app-1', line, request([], { timeoutMs: 5000 }), clock).then(
      () => null,
      (err: unknown) => err,
    );
    await clock.advance(5000);
    const err = await run;
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err).toMatchObject({ code: 'deploy.release.migrate-timeout', context: { node: 'app-1', service: 'web', timeoutMs: 5000, name: NAME } });
    expect((err as Error).message).toBe(`app-1: the one-off run of service web passed its timeout of 5000 ms; container ${NAME} removed`);
    expect(host.removed).toEqual([NAME]);
  });

  it('joins a line that two output chunks split, and logs a last line without a newline', async () => {
    const lines: string[] = [];
    const result = await runOnceOn(chunkSession(['first li', 'ne\nsecond\n\nlast']), 'app-1', 'run', request(lines), fakeClock());
    expect(lines).toEqual(['first line', 'second', '', 'last']);
    expect(result).toEqual({ exit: 0, tail: ['first line', 'second', '', 'last'] });
  });

  it('logs the output of a session that gives no output chunks when the command ends', async () => {
    const session: SshSession = { exec: async () => ({ code: 1, stdout: 'out\n', stderr: 'err\n' }), close: async () => undefined };
    const lines: string[] = [];
    expect(await runOnceOn(session, 'app-1', 'run', request(lines), fakeClock())).toEqual({ exit: 1, tail: ['out', 'err'] });
    expect(lines).toEqual(['out', 'err']);
  });
});
