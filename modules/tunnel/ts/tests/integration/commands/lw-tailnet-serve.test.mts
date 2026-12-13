import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { alive, BIN, ended, pidIn } from '../../support/stubs.mts';
import { OTHER_SUFFIX, STUB_SUFFIX, stubCalls, writeMachineFile } from '../../support/tailnet-bench.mts';

/** The launcher that the package `bin` names. */
const LAUNCHER = join(import.meta.dirname, '..', '..', '..', 'bin', 'lw-tailnet.mjs');
/** The local port that the handler points at. The stub serves it with no connect. */
const PORT = 41080;

const children: ChildProcess[] = [];

afterEach(async () => {
  // SIGTERM lets a serve clear its handler and lets the stub daemon end its child process.
  const running = children.splice(0).filter((child) => child.exitCode === null && child.signalCode === null);
  await Promise.all(
    running.map((child) => {
      const closed = new Promise((resolve) => child.once('close', resolve));
      child.kill('SIGTERM');
      return closed;
    }),
  );
});

interface Serve {
  child: ChildProcess;
  /** The first stdout line. Rejects when the process exits before it prints one. */
  url: Promise<string>;
  /** The exit code. */
  exit: Promise<number | null>;
  /** The last stderr line. */
  lastError(): string | undefined;
}

/** A machine folder with no machine file, an instance root, and the args file of the stub `tailscale`. */
async function machine(instances: readonly string[]) {
  const dir = await tmpDir();
  const tailnetDir = join(dir, 'tailnet');
  for (const name of instances) await mkdir(join(tailnetDir, name), { recursive: true });
  const machineDir = join(dir, 'machine');
  const argsFile = join(dir, 'args');
  const env = { LW_CONFIG_DIR: machineDir, DEV_TAILNET_DIR: tailnetDir, STUB_ARGS_FILE: argsFile, PATH: `${BIN}:${process.env.PATH ?? ''}` };
  return { tailnetDir, machineDir, argsFile, env, socket: (name: string) => join(tailnetDir, name, 'tailscaled.sock') };
}

/** Runs `lw-tailnet serve <instance> <port>` with Node and the stub binaries first on PATH. */
function serve(env: Record<string, string>, instance: string): Serve {
  const child = spawn(process.execPath, [LAUNCHER, 'serve', instance, String(PORT)], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const exit = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));
  const url = new Promise<string>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      if (stdout.includes('\n')) resolve(stdout.slice(0, stdout.indexOf('\n')));
    });
    void exit.then((code) => reject(new Error(`lw-tailnet serve exited with ${code} before a URL: ${stderr}`)));
  });
  // A case that expects no URL never awaits it, so its rejection needs a handler.
  url.catch(() => undefined);
  return { child, url, exit, lastError: () => stderr.trimEnd().split('\n').at(-1) };
}

/** A stub tailscaled of another owner on the socket of `name`. */
async function outsideDaemon(m: Awaited<ReturnType<typeof machine>>, name: string): Promise<ChildProcess> {
  const daemon = spawn(join(BIN, 'tailscaled'), [`--statedir=${join(m.tailnetDir, name)}`, `--socket=${m.socket(name)}`], { stdio: 'ignore' });
  children.push(daemon);
  await pidIn(m.socket(name));
  return daemon;
}

describe('lw-tailnet serve', () => {
  it('starts the daemon, prints the URL, and on SIGTERM turns the handler off and stops the daemon', async () => {
    const m = await machine(['web']);
    const s = serve(m.env, 'web');
    expect(await s.url).toBe(`https://web-devbox.${STUB_SUFFIX}`);
    const pid = await pidIn(m.socket('web'));
    expect(await stubCalls(m.argsFile)).toContain(`--socket ${m.socket('web')} serve --bg --https=443 http://127.0.0.1:${PORT}`);
    s.child.kill('SIGTERM');
    expect(await s.exit).toBe(0);
    expect((await stubCalls(m.argsFile)).at(-1)).toBe(`--socket ${m.socket('web')} serve --https=443 off`);
    expect(await ended(pid)).toBe(true);
  });

  it('stops on SIGINT the same way and exits 0', async () => {
    const m = await machine(['web']);
    const s = serve(m.env, 'web');
    await s.url;
    const pid = await pidIn(m.socket('web'));
    s.child.kill('SIGINT');
    expect(await s.exit).toBe(0);
    expect(await ended(pid)).toBe(true);
  });

  it('uses a daemon that already answers, and the stop leaves it running', async () => {
    const m = await machine(['web']);
    const daemon = await outsideDaemon(m, 'web');
    const s = serve(m.env, 'web');
    expect(await s.url).toBe(`https://web-devbox.${STUB_SUFFIX}`);
    s.child.kill('SIGTERM');
    expect(await s.exit).toBe(0);
    expect((await stubCalls(m.argsFile)).at(-1)).toBe(`--socket ${m.socket('web')} serve --https=443 off`);
    expect(alive(daemon.pid as number)).toBe(true);
    expect((await readFile(m.socket('web'), 'utf8')).trim()).toBe(String(daemon.pid));
  });

  it('exits 1 with a line when the daemon that it started exits by itself', async () => {
    const m = await machine(['web']);
    const s = serve(m.env, 'web');
    await s.url;
    const pid = await pidIn(m.socket('web'));
    process.kill(pid, 'SIGTERM');
    expect(await s.exit).toBe(1);
    expect(s.lastError()).toBe(`lw-tailnet serve: the tailscaled of instance web (pid ${pid}) exited.`);
  });

  it('fails with tunnel.tailscale.socket and the lw-tailnet add command for an instance with no state folder', async () => {
    const m = await machine([]);
    const s = serve(m.env, 'web');
    expect(await s.exit).toBe(1);
    expect(s.lastError()).toBe(`lw-tailnet serve: tunnel.tailscale.socket: tailscale: no dev tailnet instance web at ${join(m.tailnetDir, 'web')}: run "lw-tailnet add web".`);
    expect(await stubCalls(m.argsFile)).toEqual([]);
  });

  it('refuses an instance on another tailnet than the machine file names with tunnel.tailnet.other', async () => {
    const m = await machine(['web']);
    await writeMachineFile(m.machineDir, `tailnet = "${OTHER_SUFFIX}"\n`);
    await writeFile(join(m.tailnetDir, 'web', 'tailscaled.sock'), 'external');
    const s = serve(m.env, 'web');
    expect(await s.exit).toBe(1);
    expect(s.lastError()).toBe(
      `lw-tailnet serve: tunnel.tailnet.other: Instance web is on the tailnet ${STUB_SUFFIX}, and the machine file names the tailnet ${OTHER_SUFFIX}. Run "lw-tailnet remove web", then "lw-tailnet add web".`,
    );
    expect((await stubCalls(m.argsFile)).filter((line) => line.includes(' serve '))).toEqual([]);
  });
});
